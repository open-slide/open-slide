import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse as babelParse } from '@babel/parser';

export const SLIDE_ID_RE = /^[a-z0-9_-]+$/i;

/**
 * True when a directory under root already uses this id, including a
 * different case. ext4 keeps `Cover` and `cover` as two folders; macOS
 * and Windows usually collapse them. Listing names catches both.
 */
async function slideIdTaken(root: string, slideId: string): Promise<boolean> {
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return false;
  }
  const want = slideId.toLowerCase();
  return names.some((name) => name.toLowerCase() === want);
}

type MetaTitleRead =
  | { kind: 'found'; title: string }
  | { kind: 'missing' }
  | { kind: 'unsupported' };

export function validateSlideName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (trimmed.length < 1 || trimmed.length > 80) return null;
  return trimmed;
}

function unwrapExpression(
  node: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  let current = node;
  while (
    current &&
    (current.type === 'TSAsExpression' || current.type === 'TSSatisfiesExpression')
  ) {
    current = current.expression as Record<string, unknown> | undefined;
  }
  return current;
}

export function readMetaTitleInSource(source: string): MetaTitleRead {
  let ast: unknown;
  try {
    ast = babelParse(source, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: true,
    });
  } catch {
    return { kind: 'unsupported' };
  }

  const body = (ast as { program?: { body?: Array<Record<string, unknown>> } }).program?.body ?? [];
  for (const stmt of body) {
    if (stmt.type !== 'ExportNamedDeclaration') continue;
    const decl = stmt.declaration as Record<string, unknown> | undefined;
    if (decl?.type !== 'VariableDeclaration') continue;
    const declarations = (decl.declarations as Array<Record<string, unknown>> | undefined) ?? [];
    for (const d of declarations) {
      const id = d.id as Record<string, unknown> | undefined;
      if (id?.type !== 'Identifier' || id.name !== 'meta') continue;
      const init = unwrapExpression(d.init as Record<string, unknown> | undefined);
      if (init?.type !== 'ObjectExpression') return { kind: 'unsupported' };
      const properties = (init.properties as Array<Record<string, unknown>> | undefined) ?? [];
      for (const property of properties) {
        if (property.type !== 'ObjectProperty' || property.computed) continue;
        const key = property.key as Record<string, unknown> | undefined;
        const keyName =
          key?.type === 'Identifier'
            ? key.name
            : key?.type === 'StringLiteral'
              ? key.value
              : undefined;
        if (keyName !== 'title') continue;

        const value = property.value as Record<string, unknown> | undefined;
        if (value?.type === 'StringLiteral' && typeof value.value === 'string') {
          return { kind: 'found', title: value.value };
        }
        if (value?.type === 'TemplateLiteral') {
          const expressions = (value.expressions as unknown[] | undefined) ?? [];
          const quasis = (value.quasis as Array<Record<string, unknown>> | undefined) ?? [];
          const firstValue = quasis[0]?.value as Record<string, unknown> | undefined;
          const cooked = firstValue?.cooked;
          const raw = firstValue?.raw;
          if (expressions.length === 0 && typeof (cooked ?? raw) === 'string') {
            return { kind: 'found', title: (cooked ?? raw) as string };
          }
        }
        return { kind: 'unsupported' };
      }
      return { kind: 'missing' };
    }
  }

  return { kind: 'missing' };
}

export async function rmSlideDir(slidesRoot: string, slideId: string): Promise<boolean> {
  if (!SLIDE_ID_RE.test(slideId)) return false;
  const dir = path.resolve(slidesRoot, slideId);
  if (!dir.startsWith(slidesRoot + path.sep)) return false;
  try {
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

export async function duplicateSlideDir(
  slidesRoot: string,
  slideId: string,
  desiredId?: string,
): Promise<{ ok: true; slideId: string } | { ok: false; status: number; error: string }> {
  if (!SLIDE_ID_RE.test(slideId)) return { ok: false, status: 400, error: 'invalid slideId' };

  const root = path.resolve(slidesRoot);
  const srcDir = path.resolve(root, slideId);
  if (!srcDir.startsWith(root + path.sep)) {
    return { ok: false, status: 400, error: 'invalid slideId' };
  }

  try {
    await fs.access(path.join(srcDir, 'index.tsx'));
  } catch {
    return { ok: false, status: 404, error: 'slide not found' };
  }

  let newId: string;
  if (desiredId !== undefined) {
    if (!SLIDE_ID_RE.test(desiredId)) return { ok: false, status: 400, error: 'invalid newId' };
    newId = desiredId;
    const dstDir = path.resolve(root, newId);
    if (!dstDir.startsWith(root + path.sep)) {
      return { ok: false, status: 400, error: 'invalid newId' };
    }
    if (await slideIdTaken(root, newId)) {
      return { ok: false, status: 409, error: 'slide already exists' };
    }
  } else {
    let suffix = 1;
    while (true) {
      newId = suffix === 1 ? `${slideId}-copy` : `${slideId}-copy-${suffix}`;
      if (await slideIdTaken(root, newId)) {
        suffix++;
        continue;
      }
      break;
    }
  }

  const dstDir = path.resolve(root, newId);
  if (!dstDir.startsWith(root + path.sep)) {
    return { ok: false, status: 400, error: 'invalid newId' };
  }

  const srcEntry = path.join(srcDir, 'index.tsx');
  let copiedEntrySource: string;
  try {
    const source = await fs.readFile(srcEntry, 'utf8');
    const metaTitle = readMetaTitleInSource(source);
    if (metaTitle.kind === 'unsupported') {
      return { ok: false, status: 422, error: 'could not update copied slide title' };
    }
    const title = metaTitle.kind === 'found' ? metaTitle.title : slideId;
    const updated = updateMetaTitleInSource(source, `${title} (copy)`);
    if (updated === null) {
      return { ok: false, status: 422, error: 'could not update copied slide title' };
    }
    copiedEntrySource = updated;
  } catch {
    return { ok: false, status: 404, error: 'slide not found' };
  }

  try {
    await fs.cp(srcDir, dstDir, { recursive: true, errorOnExist: true, force: false });
    await fs.writeFile(path.join(dstDir, 'index.tsx'), copiedEntrySource, 'utf8');
    return { ok: true, slideId: newId };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      return { ok: false, status: 409, error: 'slide already exists' };
    }
    return { ok: false, status: 500, error: String((err as Error).message ?? err) };
  }
}

export const BLANK_SLIDE_TITLE = 'Untitled';

function blankSlideSource(createdAt: string): string {
  return `import type { Page, SlideMeta } from '@open-slide/core';

export const meta: SlideMeta = { title: ${JSON.stringify(BLANK_SLIDE_TITLE)}, createdAt: ${JSON.stringify(createdAt)} };

const Blank: Page = () => <div style={{ width: '100%', height: '100%', background: '#ffffff' }} />;

export default [Blank] satisfies Page[];
`;
}

export async function createBlankSlideDir(
  slidesRoot: string,
): Promise<
  { ok: true; slideId: string; file: string } | { ok: false; status: number; error: string }
> {
  const root = path.resolve(slidesRoot);
  await fs.mkdir(root, { recursive: true });
  for (let suffix = 1; suffix < 1000; suffix++) {
    const slideId = suffix === 1 ? 'untitled' : `untitled-${suffix}`;
    if (await slideIdTaken(root, slideId)) continue;
    const dir = path.join(root, slideId);
    try {
      await fs.mkdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      return { ok: false, status: 500, error: String((err as Error).message ?? err) };
    }
    const file = path.join(dir, 'index.tsx');
    await fs.writeFile(file, blankSlideSource(new Date().toISOString()), 'utf8');
    return { ok: true, slideId, file };
  }
  return { ok: false, status: 409, error: 'no free slide id' };
}

export function slugifyTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}

export async function renameSlideDir(
  slidesRoot: string,
  slideId: string,
  desiredId: string,
): Promise<
  | { ok: true; slideId: string; from: string; to: string }
  | { ok: false; status: number; error: string }
> {
  if (!SLIDE_ID_RE.test(slideId) || !SLIDE_ID_RE.test(desiredId)) {
    return { ok: false, status: 400, error: 'invalid slideId' };
  }
  const root = path.resolve(slidesRoot);
  const from = path.resolve(root, slideId);
  if (!from.startsWith(root + path.sep))
    return { ok: false, status: 400, error: 'invalid slideId' };
  try {
    await fs.access(path.join(from, 'index.tsx'));
  } catch {
    return { ok: false, status: 404, error: 'slide not found' };
  }
  for (let suffix = 1; suffix < 1000; suffix++) {
    const candidate = suffix === 1 ? desiredId : `${desiredId}-${suffix}`;
    if (candidate === slideId) return { ok: false, status: 409, error: 'slide id unchanged' };
    if (await slideIdTaken(root, candidate)) continue;
    const to = path.join(root, candidate);
    try {
      await fs.rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST' || code === 'ENOTEMPTY') continue;
      return { ok: false, status: 500, error: String((err as Error).message ?? err) };
    }
    return { ok: true, slideId: candidate, from, to };
  }
  return { ok: false, status: 409, error: 'no free slide id' };
}

function isInsideDir(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolveSlideSourceFile(
  slidesRoot: string,
  slideId: string,
  relPath?: string | null,
): string | null {
  if (!SLIDE_ID_RE.test(slideId)) return null;
  const root = path.resolve(slidesRoot);
  const dir = path.resolve(root, slideId);
  if (!isInsideDir(root, dir)) return null;

  const raw = relPath == null || relPath === '' ? 'index.tsx' : relPath;
  const posix = raw.replace(/\\/g, '/');
  if (path.isAbsolute(raw) || path.isAbsolute(posix) || /^[a-zA-Z]:/.test(posix)) return null;
  if (!posix.endsWith('.tsx') || posix.includes('\0')) return null;
  const parts = posix.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null;

  const file = path.resolve(dir, ...parts);
  if (!isInsideDir(dir, file)) return null;
  return file;
}

export function resolveSlideEntry(slidesRoot: string, slideId: string): string | null {
  // Notes/assets/meta stay on the entry. Inspector writes use resolveSlideSourceFile.
  return resolveSlideSourceFile(slidesRoot, slideId, 'index.tsx');
}

export async function listSlideSourceFiles(
  slidesRoot: string,
  slideId: string,
): Promise<Array<{ abs: string; rel: string }>> {
  const entry = resolveSlideSourceFile(slidesRoot, slideId, 'index.tsx');
  if (!entry) return [];
  const dir = path.dirname(entry);
  const out: Array<{ abs: string; rel: string }> = [];

  async function walk(absDir: string, relDir: string): Promise<void> {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'assets' || ent.name.startsWith('.')) continue;
        await walk(abs, rel);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!rel.endsWith('.tsx') || rel.endsWith('.d.ts') || rel.endsWith('.test.tsx')) continue;
      if (!resolveSlideSourceFile(slidesRoot, slideId, rel)) continue;
      out.push({ abs, rel });
    }
  }

  await walk(dir, '');
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

function escapeSingleQuoted(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Rewrite (or insert) the `title` field in the slide module's `export const meta`.
 *
 * Strategy:
 *   1. Find `export const meta` and brace-match its object literal.
 *   2. If the object already has a `title: '...'` entry, replace the literal.
 *   3. If the object exists but has no title, inject a new `title: '...'` line
 *      as the first property (preserving the author's surrounding indentation).
 *   4. If there is no `meta` export at all, insert a fresh one right before
 *      `export default`.
 *
 * Returns the rewritten source, or `null` if the file shape was too surprising
 * to touch safely (e.g. `export default` missing when we'd need to inject meta).
 */
export function updateMetaTitleInSource(source: string, title: string): string | null {
  const newLiteral = `'${escapeSingleQuoted(title)}'`;

  const metaStart = source.search(/export\s+const\s+meta\b/);
  if (metaStart !== -1) {
    const eqIdx = source.indexOf('=', metaStart);
    if (eqIdx === -1) return null;
    const openBrace = source.indexOf('{', eqIdx);
    if (openBrace === -1) return null;

    let depth = 0;
    let closeBrace = -1;
    for (let i = openBrace; i < source.length; i++) {
      const ch = source[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          closeBrace = i;
          break;
        }
      }
    }
    if (closeBrace === -1) return null;

    const body = source.slice(openBrace + 1, closeBrace);
    const titleRe = /(^|[\s,{])(title\s*:\s*)(['"`])((?:\\.|(?!\3).)*)\3/;
    const match = body.match(titleRe);
    if (match) {
      const newBody = body.replace(titleRe, `${match[1]}${match[2]}${newLiteral}`);
      return source.slice(0, openBrace + 1) + newBody + source.slice(closeBrace);
    }

    // No title yet — inject as the first property, copying the indentation of
    // the first existing property (or a sensible default for an empty object).
    const firstIndentMatch = body.match(/\n([ \t]+)\S/);
    const indent = firstIndentMatch ? firstIndentMatch[1] : '  ';
    const trimmedBody = body.replace(/^\s*\n?/, '');
    const needsSeparator = trimmedBody.trim().length > 0;
    const insertion = `\n${indent}title: ${newLiteral}${needsSeparator ? ',' : ''}`;
    return source.slice(0, openBrace + 1) + insertion + body + source.slice(closeBrace);
  }

  const exportDefaultIdx = source.search(/export\s+default\b/);
  if (exportDefaultIdx === -1) return null;
  const insertion = `export const meta: SlideMeta = { title: ${newLiteral} };\n\n`;
  return source.slice(0, exportDefaultIdx) + insertion + source.slice(exportDefaultIdx);
}

type ArrayElementRange = { start: number; end: number };

function findDefaultExportArray(
  source: string,
): { elements: ArrayElementRange[]; arrayStart: number; arrayEnd: number } | null {
  let ast: unknown;
  try {
    ast = babelParse(source, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: true,
    });
  } catch {
    return null;
  }
  const body = (ast as { program?: { body?: Array<Record<string, unknown>> } }).program?.body ?? [];
  for (const node of body) {
    if (node.type !== 'ExportDefaultDeclaration') continue;
    let inner = node.declaration as Record<string, unknown> | undefined;
    while (inner && (inner.type === 'TSAsExpression' || inner.type === 'TSSatisfiesExpression')) {
      inner = inner.expression as Record<string, unknown> | undefined;
    }
    if (inner?.type !== 'ArrayExpression') return null;
    const arrayStart = inner.start as number;
    const arrayEnd = inner.end as number;
    const rawElements = (inner.elements as Array<Record<string, unknown> | null>) ?? [];
    const elements: ArrayElementRange[] = [];
    for (const el of rawElements) {
      if (!el || typeof el.start !== 'number' || typeof el.end !== 'number') return null;
      elements.push({ start: el.start as number, end: el.end as number });
    }
    return { elements, arrayStart, arrayEnd };
  }
  return null;
}

// Notes are stored by page index, so a save names the page list it was made
// against and is refused once that list has changed.
export function pageLayoutOfSource(source: string): string {
  const found = findDefaultExportArray(source);
  const pages = found ? found.elements.map((el) => source.slice(el.start, el.end)) : null;
  return createHash('sha1').update(JSON.stringify(pages)).digest('hex').slice(0, 16);
}

/**
 * Rewrite `export default [...]` so its elements appear in the requested order.
 *
 * `order[i]` is the original index that should land at new position `i`. The
 * function preserves each element's exact source slice (including any inline
 * comments that hug an identifier) and keeps the inter-element separator slots
 * in their original positions, so a 3-page array `[A, B, C]` reordered to
 * `[2, 0, 1]` becomes `[C, A, B]` with the same indentation and trailing
 * commas the author wrote.
 *
 * Returns `null` when the file's default export isn't an array literal, or the
 * order is not a valid permutation of `[0, n-1]`.
 */
export function reorderDefaultExportPagesInSource(source: string, order: number[]): string | null {
  const found = findDefaultExportArray(source);
  if (!found) return null;
  const { elements, arrayStart, arrayEnd } = found;
  const n = elements.length;
  if (order.length !== n) return null;
  const seen = new Set<number>();
  for (const idx of order) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= n) return null;
    if (seen.has(idx)) return null;
    seen.add(idx);
  }
  if (n === 0) return source;

  let identity = true;
  for (let i = 0; i < n; i++) {
    if (order[i] !== i) {
      identity = false;
      break;
    }
  }
  if (identity) return source;

  const prefix = source.slice(arrayStart, elements[0].start);
  const suffix = source.slice(elements[n - 1].end, arrayEnd);
  const separators: string[] = [];
  for (let i = 0; i < n - 1; i++) {
    separators.push(source.slice(elements[i].end, elements[i + 1].start));
  }
  const elementText = elements.map((el) => source.slice(el.start, el.end));

  let rebuilt = prefix + elementText[order[0]];
  for (let i = 1; i < n; i++) {
    rebuilt += separators[i - 1] + elementText[order[i]];
  }
  rebuilt += suffix;

  return source.slice(0, arrayStart) + rebuilt + source.slice(arrayEnd);
}

// Module exports that hold one entry per page, index-aligned with
// `export default [...]`, and must follow every page reorder/delete/duplicate.
export const PAGE_ALIGNED_EXPORTS = ['notes', 'durations'] as const;
export type PageAlignedExport = (typeof PAGE_ALIGNED_EXPORTS)[number];

// Every comment in the array belongs to an entry so a rebuild never drops
// one: own-line comments lead the entry below them, a same-line comment
// trails the entry it labels (`30, // Cover`), and comments after the last
// entry stay at the end of the array.
type PageAlignedEntry = { leading: string[]; text: string; trailing: string | null };

type PageAlignedArrayInfo = {
  arrayStart: number;
  arrayEnd: number;
  entries: PageAlignedEntry[];
  tail: string[];
};

const EMPTY_ENTRY: PageAlignedEntry = { leading: [], text: 'undefined', trailing: null };

function findPageAlignedArray(
  source: string,
  exportName: PageAlignedExport,
): PageAlignedArrayInfo | null | 'invalid' {
  let ast: unknown;
  try {
    ast = babelParse(source, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: true,
    });
  } catch {
    return 'invalid';
  }
  const comments = (ast as { comments?: Array<Record<string, unknown>> }).comments ?? [];
  const body = (ast as { program?: { body?: Array<Record<string, unknown>> } }).program?.body ?? [];
  for (const stmt of body) {
    if (stmt.type !== 'ExportNamedDeclaration') continue;
    const decl = stmt.declaration as Record<string, unknown> | undefined;
    if (decl?.type !== 'VariableDeclaration') continue;
    const declarations = (decl.declarations as Array<Record<string, unknown>> | undefined) ?? [];
    for (const d of declarations) {
      const id = d.id as Record<string, unknown> | undefined;
      if (id?.type !== 'Identifier' || id.name !== exportName) continue;
      let init = d.init as Record<string, unknown> | undefined;
      while (init && (init.type === 'TSAsExpression' || init.type === 'TSSatisfiesExpression')) {
        init = init.expression as Record<string, unknown> | undefined;
      }
      if (init?.type !== 'ArrayExpression') return 'invalid';
      const arrayStart = init.start as number | undefined;
      const arrayEnd = init.end as number | undefined;
      if (typeof arrayStart !== 'number' || typeof arrayEnd !== 'number') return 'invalid';

      const inside: Array<{ start: number; end: number }> = [];
      for (const c of comments) {
        const start = c.start as number | undefined;
        const end = c.end as number | undefined;
        if (typeof start !== 'number' || typeof end !== 'number') continue;
        if (start > arrayStart && end < arrayEnd) inside.push({ start, end });
      }
      const commentText = (i: number) => source.slice(inside[i].start, inside[i].end);

      const rawElements = (init.elements as Array<Record<string, unknown> | null>) ?? [];
      const entries: PageAlignedEntry[] = [];
      let k = 0;
      for (let i = 0; i < rawElements.length; i++) {
        const el = rawElements[i];
        if (el === null) {
          entries.push(EMPTY_ENTRY);
          continue;
        }
        if (el.type === 'SpreadElement') return 'invalid';
        const start = el.start as number | undefined;
        const end = el.end as number | undefined;
        if (typeof start !== 'number' || typeof end !== 'number') return 'invalid';
        const following = rawElements.slice(i + 1).find((next) => next !== null);
        const boundary = (following?.start as number | undefined) ?? arrayEnd;

        const leading: string[] = [];
        while (k < inside.length && inside[k].end <= start) leading.push(commentText(k++));
        // Comments inside the element are already part of its source text.
        while (k < inside.length && inside[k].end <= end) k++;
        const trailing: string[] = [];
        while (
          k < inside.length &&
          inside[k].end <= boundary &&
          !source.slice(end, inside[k].start).includes('\n')
        ) {
          trailing.push(commentText(k++));
        }
        entries.push({
          leading,
          text: source.slice(start, end),
          trailing: trailing.length > 0 ? trailing.join(' ') : null,
        });
      }
      const tail: string[] = [];
      while (k < inside.length) tail.push(commentText(k++));
      return { arrayStart, arrayEnd, entries, tail };
    }
  }
  return null;
}

/**
 * Reorder a page-aligned export (`export const notes = [...]`,
 * `export const durations = [...]`) to follow the page-array reorder.
 *
 * `order[i]` is the original page index that should land at new position `i`.
 * The array is index-aligned with the pages array but may be shorter
 * (trailing `undefined` slots are routinely trimmed). Missing elements are
 * treated as `undefined`, and trailing `undefined` is trimmed again after
 * reordering to keep the file tidy. Comments move with the entry they belong
 * to.
 *
 * Returns the rewritten source, the original source if the export doesn't
 * exist or the reorder is a no-op, or `null` if the export's shape is too
 * surprising to touch safely.
 */
export function reorderPageAlignedArrayInSource(
  source: string,
  exportName: PageAlignedExport,
  order: number[],
): string | null {
  for (const idx of order) {
    if (!Number.isInteger(idx) || idx < 0) return null;
  }
  const found = findPageAlignedArray(source, exportName);
  if (found === 'invalid') return null;
  if (found === null) return source;

  const { entries } = found;
  const pick = (i: number): PageAlignedEntry =>
    i >= 0 && i < entries.length ? entries[i] : EMPTY_ENTRY;
  return rebuildPageAlignedArray(source, found, order.map(pick), found.tail);
}

/**
 * Remove the entry aligned with the page at `index` so a page-aligned export
 * stays index-aligned with `export default [...]` after a page deletion.
 * Mirrors {@link removePageFromDefaultExportInSource}. The entry's same-line
 * comment goes with it; own-line comments above it pass to the next entry so
 * section headings survive.
 *
 * Returns the rewritten source, the original source if the export doesn't
 * exist or the index falls past the recorded entries, or `null` if the
 * export's shape is too surprising to touch safely.
 */
export function removePageAlignedElementInSource(
  source: string,
  exportName: PageAlignedExport,
  index: number,
): string | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const found = findPageAlignedArray(source, exportName);
  if (found === 'invalid') return null;
  if (found === null) return source;

  const { entries } = found;
  if (index >= entries.length) return source;
  const next = entries.slice();
  const [removed] = next.splice(index, 1);
  let tail = found.tail;
  if (index < next.length) {
    next[index] = { ...next[index], leading: [...removed.leading, ...next[index].leading] };
  } else {
    tail = [...removed.leading, ...tail];
  }
  return rebuildPageAlignedArray(source, found, next, tail);
}

/**
 * Duplicate the entry aligned with the page at `index`, inserting the copy
 * right after it so a page-aligned export stays index-aligned with
 * `export default [...]` after a page duplication. Mirrors
 * {@link duplicatePageInDefaultExportInSource}. The copy keeps the entry's
 * same-line comment but not the own-line comments above it.
 *
 * Returns the rewritten source, the original source if the export doesn't
 * exist or the index falls past the recorded entries (the new slot and
 * everything after it are absent, so nothing shifts), or `null` if the shape
 * is too surprising.
 */
export function duplicatePageAlignedElementInSource(
  source: string,
  exportName: PageAlignedExport,
  index: number,
): string | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const found = findPageAlignedArray(source, exportName);
  if (found === 'invalid') return null;
  if (found === null) return source;

  const { entries } = found;
  if (index >= entries.length) return source;
  const next = entries.slice();
  next.splice(index + 1, 0, { ...next[index], leading: [] });
  return rebuildPageAlignedArray(source, found, next, found.tail);
}

/**
 * Open an empty slot at `index` so a page-aligned export stays index-aligned
 * with `export default [...]` after a page is inserted there. Own-line
 * comments above the entry at `index` move with it. Returns the original
 * source when the export doesn't exist or the slot falls past the recorded
 * entries, or `null` if the shape is too surprising.
 */
export function insertPageAlignedElementInSource(
  source: string,
  exportName: PageAlignedExport,
  index: number,
): string | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const found = findPageAlignedArray(source, exportName);
  if (found === 'invalid') return null;
  if (found === null) return source;

  const { entries } = found;
  if (index >= entries.length) return source;
  const next = entries.slice();
  next.splice(index, 0, EMPTY_ENTRY);
  return rebuildPageAlignedArray(source, found, next, found.tail);
}

function rebuildPageAlignedArray(
  source: string,
  { arrayStart, arrayEnd }: PageAlignedArrayInfo,
  entries: PageAlignedEntry[],
  tail: string[],
): string {
  const trimmed = entries.slice();
  while (trimmed.length > 0) {
    const last = trimmed[trimmed.length - 1];
    if (last.text !== 'undefined' || last.trailing !== null || last.leading.length > 0) break;
    trimmed.pop();
  }
  const lines: string[] = [];
  for (const e of trimmed) {
    for (const c of e.leading) lines.push(`  ${c}`);
    lines.push(`  ${e.text},${e.trailing === null ? '' : ` ${e.trailing}`}`);
  }
  for (const c of tail) lines.push(`  ${c}`);
  const replacement = lines.length === 0 ? '[]' : `[\n${lines.join('\n')}\n]`;
  if (replacement === source.slice(arrayStart, arrayEnd)) return source;
  return source.slice(0, arrayStart) + replacement + source.slice(arrayEnd);
}

/**
 * Remove the element at `index` from `export default [...]`.
 *
 * Preserves the source slice of every other element, dropping the separator
 * immediately following the removed element (or the preceding one when the
 * removed element is the last). Returns `null` when the default export isn't
 * an array literal or `index` is out of range.
 */
export function removePageFromDefaultExportInSource(source: string, index: number): string | null {
  const found = findDefaultExportArray(source);
  if (!found) return null;
  const { elements, arrayStart, arrayEnd } = found;
  const n = elements.length;
  if (!Number.isInteger(index) || index < 0 || index >= n) return null;

  if (n === 1) {
    return `${source.slice(0, arrayStart)}[]${source.slice(arrayEnd)}`;
  }

  const prefix = source.slice(arrayStart, elements[0].start);
  const suffix = source.slice(elements[n - 1].end, arrayEnd);
  const separators: string[] = [];
  for (let i = 0; i < n - 1; i++) {
    separators.push(source.slice(elements[i].end, elements[i + 1].start));
  }
  const elementText = elements.map((el) => source.slice(el.start, el.end));

  const keptElements: string[] = [];
  const keptSeparators: string[] = [];
  for (let i = 0; i < n; i++) {
    if (i === index) continue;
    keptElements.push(elementText[i]);
  }
  for (let i = 0; i < n - 1; i++) {
    // Drop the separator that follows the removed element. When the removed
    // element is the last one, the separator preceding it (i = index-1) is
    // the trailing separator and gets dropped instead.
    if (index === n - 1 ? i === n - 2 : i === index) continue;
    keptSeparators.push(separators[i]);
  }

  let rebuilt = prefix + keptElements[0];
  for (let i = 1; i < keptElements.length; i++) {
    rebuilt += keptSeparators[i - 1] + keptElements[i];
  }
  rebuilt += suffix;

  return source.slice(0, arrayStart) + rebuilt + source.slice(arrayEnd);
}

function chooseInsertSeparator(prefix: string, existingSeparators: string[]): string {
  const sample = existingSeparators.find((s) => s.includes(','));
  if (sample) return sample;
  if (prefix.includes('\n')) {
    const m = prefix.match(/\n([ \t]*)$/);
    const indent = m ? m[1] : '  ';
    return `,\n${indent}`;
  }
  return ', ';
}

/**
 * Duplicate the element at `index` in `export default [...]`, inserting the
 * copy immediately after the original. Reuses an existing inter-element
 * separator when one is available so the cloned entry matches the surrounding
 * indentation. Returns `null` when the default export isn't an array literal
 * or `index` is out of range.
 */
export function duplicatePageInDefaultExportInSource(source: string, index: number): string | null {
  const found = findDefaultExportArray(source);
  if (!found) return null;
  const { elements, arrayStart, arrayEnd } = found;
  const n = elements.length;
  if (!Number.isInteger(index) || index < 0 || index >= n) return null;

  const prefix = source.slice(arrayStart, elements[0].start);
  const suffix = source.slice(elements[n - 1].end, arrayEnd);
  const separators: string[] = [];
  for (let i = 0; i < n - 1; i++) {
    separators.push(source.slice(elements[i].end, elements[i + 1].start));
  }
  const elementText = elements.map((el) => source.slice(el.start, el.end));

  const insertSep = chooseInsertSeparator(prefix, separators);

  const newElements: string[] = [];
  const newSeparators: string[] = [];
  for (let i = 0; i < n; i++) {
    newElements.push(elementText[i]);
    if (i === index) {
      newElements.push(elementText[i]);
      newSeparators.push(insertSep);
    }
    if (i < n - 1) newSeparators.push(separators[i]);
  }

  let rebuilt = prefix + newElements[0];
  for (let i = 1; i < newElements.length; i++) {
    rebuilt += newSeparators[i - 1] + newElements[i];
  }
  rebuilt += suffix;

  return source.slice(0, arrayStart) + rebuilt + source.slice(arrayEnd);
}
