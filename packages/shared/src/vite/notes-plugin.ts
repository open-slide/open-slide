import fs from 'node:fs/promises';
import * as t from '@babel/types';
import type { Plugin, ViteDevServer } from 'vite';
import { parseSource } from '../editing/babel-walk.ts';
import { pageLayoutOfSource } from '../editing/slide-ops.ts';
import { validateMutationRequest } from '../http/request-guard.ts';
import { json, readBody, readSlideSource, resolveSlidePath } from './api-context.ts';
import { withFileLock } from './file-lock.ts';
import { hasRecentWrite, recordWrite } from './recent-writes.ts';

type NotesBody = {
  slideId?: string;
  index?: number;
  text?: string;
  layout?: string;
};

export type ApplyNotesEditResult =
  | { ok: true; source: string }
  | { ok: false; status: number; error: string };

type NotesExport = {
  declStart: number;
  declEnd: number;
  arrayStart: number;
  arrayEnd: number;
  elements: Array<t.Expression | t.SpreadElement | null>;
};

function findNotesExport(ast: t.File): NotesExport | { error: string } | null {
  for (const stmt of ast.program.body) {
    if (!t.isExportNamedDeclaration(stmt)) continue;
    const decl = stmt.declaration;
    if (!decl || !t.isVariableDeclaration(decl)) continue;
    for (const d of decl.declarations) {
      if (!t.isVariableDeclarator(d)) continue;
      if (!t.isIdentifier(d.id) || d.id.name !== 'notes') continue;
      if (!d.init) return { error: '`notes` export has no initializer' };
      if (!t.isArrayExpression(d.init)) {
        return { error: '`notes` export is not an array literal' };
      }
      const arr = d.init;
      if (typeof stmt.start !== 'number' || typeof stmt.end !== 'number') {
        return { error: '`notes` export missing source range' };
      }
      if (typeof arr.start !== 'number' || typeof arr.end !== 'number') {
        return { error: '`notes` array missing source range' };
      }
      return {
        declStart: stmt.start,
        declEnd: stmt.end,
        arrayStart: arr.start,
        arrayEnd: arr.end,
        elements: arr.elements,
      };
    }
  }
  return null;
}

// Render a string as a TS literal. Prefer template literals for multi-line
// strings so the source stays readable; otherwise a JSON-quoted single-line
// string keeps escapes minimal.
export function renderNoteLiteral(text: string): string {
  if (text === '') return 'undefined';
  const hasNewline = /\n/.test(text);
  if (hasNewline) {
    const escaped = text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    return `\`${escaped}\``;
  }
  return JSON.stringify(text);
}

function findInsertionOffset(ast: t.File, source: string): number {
  let lastImportEnd = -1;
  for (const stmt of ast.program.body) {
    if (t.isImportDeclaration(stmt) && typeof stmt.end === 'number') {
      lastImportEnd = Math.max(lastImportEnd, stmt.end);
    }
  }
  if (lastImportEnd >= 0) return lastImportEnd;
  return source.length;
}

export function applyNotesEdit(source: string, index: number, text: string): ApplyNotesEditResult {
  if (!Number.isInteger(index) || index < 0) {
    return { ok: false, status: 400, error: 'invalid index' };
  }

  // Notes are spliced in by AST offset, so a tree recovered from a syntax
  // error must not reach the write.
  const ast = parseSource(source);
  if (!ast) return { ok: false, status: 422, error: 'could not parse source' };

  const found = findNotesExport(ast);
  if (found && 'error' in found) {
    return { ok: false, status: 422, error: found.error };
  }

  const literal = renderNoteLiteral(text);

  if (!found) {
    if (text === '') return { ok: true, source };

    const padding = Array.from({ length: index }, () => 'undefined');
    const items = [...padding, literal];
    const block = [
      '',
      '',
      'export const notes: (string | undefined)[] = [',
      ...items.map((s) => `  ${s},`),
      '];',
      '',
    ].join('\n');

    const offset = findInsertionOffset(ast, source);
    const next = source.slice(0, offset) + block + source.slice(offset);
    return { ok: true, source: next };
  }

  const elementTexts: string[] = [];
  for (const el of found.elements) {
    if (el === null) {
      elementTexts.push('undefined');
      continue;
    }
    if (typeof el.start !== 'number' || typeof el.end !== 'number') {
      return { ok: false, status: 422, error: '`notes` element missing source range' };
    }
    elementTexts.push(source.slice(el.start, el.end));
  }

  while (elementTexts.length <= index) elementTexts.push('undefined');
  elementTexts[index] = literal;

  while (elementTexts.length > 0 && elementTexts[elementTexts.length - 1] === 'undefined') {
    elementTexts.pop();
  }

  const replacement =
    elementTexts.length === 0 ? '[]' : `[\n${elementTexts.map((s) => `  ${s},`).join('\n')}\n]`;

  const next = source.slice(0, found.arrayStart) + replacement + source.slice(found.arrayEnd);
  return { ok: true, source: next };
}

export type SaveNotesResult =
  | { ok: true; changed: boolean }
  | { ok: false; status: number; error: string; layout?: string };

export function readPageLayout(file: string): Promise<string | null> {
  return withFileLock(file, async () => {
    const source = await readSlideSource(file);
    return source === null ? null : pageLayoutOfSource(source);
  });
}

export function saveNotes(
  file: string,
  index: number,
  text: string,
  layout?: string,
): Promise<SaveNotesResult> {
  return withFileLock(file, async () => {
    const source = await readSlideSource(file);
    if (source === null) return { ok: false, status: 404, error: 'slide not found' };
    if (layout !== undefined) {
      const current = pageLayoutOfSource(source);
      if (current !== layout) {
        return {
          ok: false,
          status: 409,
          error: 'pages changed since these notes were edited',
          layout: current,
        };
      }
    }
    const result = applyNotesEdit(source, index, text);
    if (!result.ok) return result;
    const changed = result.source !== source;
    if (changed) {
      recordWrite(file);
      await fs.writeFile(file, result.source, 'utf8');
    }
    return { ok: true, changed };
  });
}

export type NotesPluginOptions = {
  userCwd: string;
  slidesDir?: string;
  entryFile?: string;
};

export function notesPlugin(opts: NotesPluginOptions): Plugin {
  const userCwd = opts.userCwd;
  const slidesDir = opts.slidesDir ?? 'slides';
  const entryFile = opts.entryFile ?? 'index.tsx';

  return {
    name: 'open-slide:notes',
    apply: 'serve',
    handleHotUpdate(ctx) {
      // Suppress HMR for our own writes — RFR bails on the slide's mixed
      // exports and remounts the tree, stealing textarea focus mid-typing.
      if (hasRecentWrite(ctx.file)) return [];
      return undefined;
    },
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/__notes', async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://local');
        const method = req.method ?? 'GET';
        if (url.pathname !== '/') return next();
        if (method === 'GET') {
          try {
            const file = resolveSlidePath(
              userCwd,
              slidesDir,
              url.searchParams.get('slideId') ?? '',
              entryFile,
            );
            if (!file) return json(res, 400, { error: 'invalid slideId' });
            const layout = await readPageLayout(file);
            if (layout === null) return json(res, 404, { error: 'slide not found' });
            return json(res, 200, { layout });
          } catch (err) {
            return json(res, 500, { error: String((err as Error).message ?? err) });
          }
        }
        if (method !== 'PUT') return next();
        const requestCheck = validateMutationRequest(req, { requireJsonBody: true });
        if (!requestCheck.ok) return json(res, requestCheck.status, { error: requestCheck.error });

        try {
          const body = (await readBody(req)) as NotesBody;
          const slideId = body.slideId ?? '';
          const file = resolveSlidePath(userCwd, slidesDir, slideId, entryFile);
          if (!file) return json(res, 400, { error: 'invalid slideId' });
          if (typeof body.index !== 'number') return json(res, 400, { error: 'missing index' });
          if (typeof body.text !== 'string') return json(res, 400, { error: 'missing text' });
          if (body.layout !== undefined && typeof body.layout !== 'string') {
            return json(res, 400, { error: 'invalid layout' });
          }

          const result = await saveNotes(file, body.index, body.text, body.layout);
          if (!result.ok) {
            return json(res, result.status, { error: result.error, layout: result.layout });
          }
          return json(res, 200, { ok: true, changed: result.changed });
        } catch (err) {
          json(res, 500, { error: String((err as Error).message ?? err) });
        }
      });
    },
  };
}
