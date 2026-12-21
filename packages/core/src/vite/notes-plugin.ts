import { hash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as t from '@babel/types';
import type { Plugin, ViteDevServer } from 'vite';
import { parseSource } from '../editing/babel-walk.ts';
import { applySplices, type Splice, spliceRange } from '../editing/edit-ops.ts';
import { staticAssignments } from '../editing/page-ops.ts';
import { pageLayoutOfSource, resolveSlideEntry } from '../editing/slide-ops.ts';
import { defaultExportArray, unwrapExpression } from '../editing/structure-ops.ts';
import { validateMutationRequest } from '../http/request-guard.ts';
import { withFileLock } from './file-lock.ts';
import { hasRecentWrite, recordWrite } from './recent-writes.ts';
import { json, readBody, readSlideSource } from './routes/context.ts';

type PageHints = { hasOwnNotes?: boolean; shared?: boolean };

type NotesBody = PageHints & {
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

type PageRef = {
  name: string;
  hasSpread: boolean;
  repeated: boolean;
  statics: t.ExpressionStatement[];
};

function expandPageSpreads(array: t.ArrayExpression): t.ArrayExpression['elements'] {
  return array.elements.flatMap((element) => {
    if (!t.isSpreadElement(element)) return [element];
    const argument = unwrapExpression(element.argument);
    return t.isArrayExpression(argument) ? expandPageSpreads(argument) : [element];
  });
}

function findPageRef(ast: t.File, index: number): PageRef | null {
  const array = defaultExportArray(ast);
  if (!array) return null;
  const hasSpread = array.elements.some((el) => t.isSpreadElement(el));
  const elements = hasSpread ? expandPageSpreads(array) : array.elements;
  if (elements.some((el, i) => i <= index && t.isSpreadElement(el))) return null;
  const entry = unwrapExpression(elements[index]);
  if (!t.isIdentifier(entry)) return null;
  const { name } = entry;
  return {
    name,
    hasSpread,
    repeated: elements.some(
      (el, i) => i !== index && t.isIdentifier(unwrapExpression(el), { name }),
    ),
    statics: staticAssignments(ast, name),
  };
}

function isNotesProperty(left: t.MemberExpression): boolean {
  return left.computed
    ? t.isStringLiteral(left.property, { value: 'notes' })
    : t.isIdentifier(left.property, { name: 'notes' });
}

type OwnNotes = { statement: t.ExpressionStatement; value: t.Expression };

// The last `Name.notes = …` is the one the runtime ends up with.
function findOwnNotes(page: PageRef): OwnNotes | null {
  let found: OwnNotes | null = null;
  for (const statement of page.statics) {
    const expression = statement.expression;
    if (!t.isAssignmentExpression(expression, { operator: '=' })) continue;
    const left = expression.left;
    if (!t.isMemberExpression(left) || !isNotesProperty(left)) continue;
    found = { statement, value: expression.right };
  }
  return found;
}

function removeStatementSplice(source: string, statement: t.Statement): Splice {
  const from = statement.start ?? 0;
  let to = statement.end ?? 0;
  if (source[to] === '\n') to++;
  if (source.slice(0, from).endsWith('\n\n') && source[to] === '\n') to++;
  return { from, to, text: '' };
}

// Every `Name.notes = …` goes, or an earlier one would become the page's notes.
function clearOwnNotes(source: string, index: number): ApplyNotesEditResult {
  let current = source;
  for (;;) {
    const ast = parseSource(current);
    const page = ast && findPageRef(ast, index);
    const own = page && findOwnNotes(page);
    if (!own) return { ok: true, source: current };
    const edited = applySplices(current, [removeStatementSplice(current, own.statement)]);
    if (!edited.ok) return edited;
    current = edited.source;
  }
}

function namedExports(ast: t.File): Set<string> {
  const exported = new Set<string>();
  const aliases = new Map<string, string>();
  for (const statement of ast.program.body) {
    if (t.isExportNamedDeclaration(statement)) {
      if (statement.source || statement.exportKind === 'type') continue;
      for (const specifier of statement.specifiers) {
        if (t.isExportSpecifier(specifier) && specifier.exportKind !== 'type') {
          exported.add(specifier.local.name);
        }
      }
    }
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (!t.isVariableDeclaration(declaration)) continue;
    for (const binding of declaration.declarations) {
      const init = unwrapExpression(binding.init);
      if (!t.isIdentifier(binding.id) || !t.isIdentifier(init)) continue;
      aliases.set(binding.id.name, init.name);
      if (t.isExportNamedDeclaration(statement)) exported.add(binding.id.name);
    }
  }
  for (const name of exported) {
    const target = aliases.get(name);
    if (target) exported.add(target);
  }
  return exported;
}

function localPageEnd(ast: t.File, name: string): number | null {
  if (namedExports(ast).has(name)) return null;
  for (const declaration of ast.program.body) {
    if (t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration)) {
      if (declaration.id?.name === name) return declaration.end ?? null;
    }
    if (!t.isVariableDeclaration(declaration)) continue;
    for (const binding of declaration.declarations) {
      if (!t.isIdentifier(binding.id, { name })) continue;
      const init = unwrapExpression(binding.init);
      if (
        t.isArrowFunctionExpression(init) ||
        t.isFunctionExpression(init) ||
        t.isClassExpression(init)
      ) {
        return declaration.end ?? null;
      }
    }
  }
  return null;
}

function insertOwnNotesSplice(end: number, page: PageRef, literal: string): Splice {
  const assignment = `${page.name}.notes = ${literal};`;
  const at = Math.max(end, ...page.statics.map((statement) => statement.end ?? end));
  return { from: at, to: at, text: `\n${assignment}` };
}

function clearNotesArraySlot(source: string, index: number): ApplyNotesEditResult {
  const ast = parseSource(source);
  const found = ast && findNotesExport(ast);
  if (!found || 'error' in found) return { ok: true, source };
  const element = found.elements[index];
  if (!element || t.isIdentifier(element, { name: 'undefined' })) return { ok: true, source };
  return editNotesArray(source, found, index, '');
}

export function applyNotesEdit(
  source: string,
  index: number,
  text: string,
  hints: PageHints = {},
): ApplyNotesEditResult {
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

  const page = findPageRef(ast, index);
  const own = page && findOwnNotes(page);
  const localEnd = page && !page.repeated && !hints.shared ? localPageEnd(ast, page.name) : null;
  if ((own && localEnd === null) || (hints.hasOwnNotes && !own)) {
    return {
      ok: false,
      status: 422,
      error: 'Cannot edit these notes independently. Use a separate local page component.',
    };
  }

  const literal = renderNoteLiteral(text);
  if (own) {
    const edited =
      text === ''
        ? clearOwnNotes(source, index)
        : applySplices(source, [spliceRange(own.value, literal)]);
    // The page's own notes win at runtime, so an entry left in the array
    // would resurface once they are cleared.
    return edited.ok && found ? clearNotesArraySlot(edited.source, index) : edited;
  }

  if (found) return editNotesArray(source, found, index, text);
  if (text === '') return { ok: true, source };
  if (page && !page.hasSpread && localEnd !== null) {
    return applySplices(source, [insertOwnNotesSplice(localEnd, page, literal)]);
  }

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

function editNotesArray(
  source: string,
  found: NotesExport,
  index: number,
  text: string,
): ApplyNotesEditResult {
  const literal = renderNoteLiteral(text);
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

// A lost response leaves the drawer reporting the old owner. Only trust a clear
// while the file still matches the last revision written by the notes service.
const committedClears = new Map<string, { revision: string; indices: Set<number> }>();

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
  hints: PageHints = {},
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
    let cleared = committedClears.get(file);
    if (cleared && cleared.revision !== hash('sha256', source)) {
      committedClears.delete(file);
      cleared = undefined;
    }
    const result = applyNotesEdit(source, index, text, {
      ...hints,
      hasOwnNotes: hints.hasOwnNotes && !cleared?.indices.has(index),
    });
    if (!result.ok) return result;
    const changed = result.source !== source;
    if (changed) {
      recordWrite(file);
      await fs.writeFile(file, result.source, 'utf8');
      if (text === '' && hints.hasOwnNotes) {
        cleared ??= { revision: '', indices: new Set<number>() };
        cleared.indices.add(index);
      }
      if (cleared) {
        cleared.revision = hash('sha256', result.source);
        committedClears.set(file, cleared);
      }
    }
    return { ok: true, changed };
  });
}

export type NotesPluginOptions = {
  userCwd: string;
  slidesDir?: string;
};

export function notesPlugin(opts: NotesPluginOptions): Plugin {
  const slidesRoot = path.resolve(opts.userCwd, opts.slidesDir ?? 'slides');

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
            const file = resolveSlideEntry(slidesRoot, url.searchParams.get('slideId') ?? '');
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
          const file = resolveSlideEntry(slidesRoot, slideId);
          if (!file) return json(res, 400, { error: 'invalid slideId' });
          if (typeof body.index !== 'number') return json(res, 400, { error: 'missing index' });
          if (typeof body.text !== 'string') return json(res, 400, { error: 'missing text' });
          if (body.layout !== undefined && typeof body.layout !== 'string') {
            return json(res, 400, { error: 'invalid layout' });
          }

          const result = await saveNotes(file, body.index, body.text, body.layout, {
            hasOwnNotes: body.hasOwnNotes === true,
            shared: body.shared === true,
          });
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
