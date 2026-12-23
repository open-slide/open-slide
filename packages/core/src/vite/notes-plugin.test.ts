import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSource } from '../editing/babel-walk.ts';
import {
  pageLayoutOfSource,
  reorderDefaultExportPagesInSource,
  reorderNotesArrayInSource,
} from '../editing/slide-ops.ts';
import { withFileLock } from './file-lock.ts';
import { applyNotesEdit, readPageLayout, renderNoteLiteral, saveNotes } from './notes-plugin.ts';
import { hasRecentWrite, RECENT_WRITE_WINDOW_MS, recordWrite } from './recent-writes.ts';

describe('renderNoteLiteral', () => {
  it('returns undefined for empty strings', () => {
    expect(renderNoteLiteral('')).toBe('undefined');
  });

  it('uses JSON-quoted strings for single-line text', () => {
    expect(renderNoteLiteral('hello')).toBe('"hello"');
    expect(renderNoteLiteral('with "quotes"')).toBe('"with \\"quotes\\""');
  });

  it('uses template literals for multi-line text and escapes specials', () => {
    expect(renderNoteLiteral('a\nb')).toBe('`a\nb`');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal `${}` is the test input
    expect(renderNoteLiteral('back`tick\nand ${interp}')).toBe('`back\\`tick\nand \\${interp}`');
    expect(renderNoteLiteral('back\\slash\nhere')).toBe('`back\\\\slash\nhere`');
  });
});

describe('applyNotesEdit / page notes', () => {
  const edit = (source: string, index: number, text: string, hasOwnNotes?: boolean) => {
    const result = applyNotesEdit(source, index, text, { hasOwnNotes });
    if (!result.ok) throw new Error(result.error);
    return result.source;
  };

  const deck = [
    "import type { Page } from '@open-slide/core';",
    '',
    'const Cover: Page = () => <div />;',
    '',
    'function Body() {',
    '  return <div />;',
    '}',
    '',
    'export default [Cover, Body] satisfies Page[];',
    '',
  ].join('\n');

  it('assigns the notes under the page declaration', () => {
    expect(edit(deck, 0, 'hello')).toContain(
      'const Cover: Page = () => <div />;\nCover.notes = "hello";\n\nfunction Body() {',
    );
    expect(edit(deck, 1, 'a\nb')).toContain('}\nBody.notes = `a\nb`;\n\nexport default');
  });

  it('joins the static assignments the page already has', () => {
    const source = deck.replace(
      'export default',
      'Cover.transition = fade;\nBody.transition = fade;\n\nexport default',
    );
    expect(edit(source, 0, 'hello')).toContain(
      'Cover.transition = fade;\nCover.notes = "hello";\nBody.transition = fade;',
    );
  });

  it.each([
    "import Cover from './cover';",
    "import { Intro as Cover } from './cover';",
    "import Intro from './cover';\nconst Cover = Intro;",
  ])('keeps notes in the consuming deck for %s', (declaration) => {
    const source = `${declaration}\nexport default [Cover];\n`;
    const next = edit(source, 0, 'hello', false);
    expect(next).not.toContain('Cover.notes');
    expect(next).toContain('export const notes: (string | undefined)[] = [\n  "hello",\n];');
    expect(edit(next, 0, '', false)).toContain('export const notes: (string | undefined)[] = [];');
  });

  it.each(['[A, A]', '[A, ...[A]]', '[A, A as Page]'])(
    'refuses edits and clears of a shared assignment in %s',
    (pages) => {
      const source = [
        'const A = () => null;',
        "A.notes = 'shared';",
        `export default ${pages};`,
        'export const notes = ["first", "last"];',
      ].join('\n');
      for (const text of ['new', '']) {
        expect(applyNotesEdit(source, 1, text)).toMatchObject({ ok: false, status: 422 });
      }
    },
  );

  it.each([
    'export function A() {}',
    'export class A {}',
    'export const A = () => null;',
    'const A = () => null; export { A };',
    'const A = () => null; export { A as Intro };',
    'const A = () => null; export const Intro = A;',
    'const A = () => null; const Alias = A; export { Alias as Intro };',
  ])('isolates deck notes for a named export: %s', (binding) => {
    const source = `${binding}\nexport default [A];\n`;
    const saved = edit(source, 0, 'private');
    expect(saved).not.toContain('A.notes');
    expect(saved).toContain('export const notes: (string | undefined)[] = [\n  "private",\n];');
    const own = `${source}A.notes = 'shared';\nexport const notes = ['stale'];\n`;
    for (const text of ['replacement', '']) {
      expect(applyNotesEdit(own, 0, text)).toMatchObject({ ok: false, status: 422 });
    }
  });

  it('does not mistake a re-export from another module for the local page', () => {
    const source = "const A = () => null;\nexport { A } from './other';\nexport default [A];";
    expect(edit(source, 0, 'local')).toContain('A.notes = "local";');
  });

  it('refuses to change an existing assignment on an imported object', () => {
    const source = "import A from './a';\nA.notes = 'shared';\nexport default [A];";
    for (const text of ['new', '']) {
      expect(applyNotesEdit(source, 0, text)).toMatchObject({ ok: false, status: 422 });
    }
  });

  it('uses runtime identity for a component repeated inside a dynamic spread', () => {
    const source = "const A = () => null;\nA.notes = 'shared';\nexport default [A, ...tail];";
    const result = applyNotesEdit(source, 0, 'new', { shared: true, hasOwnNotes: true });
    expect(result).toMatchObject({ ok: false, status: 422 });
    const bare = source.replace("A.notes = 'shared';", '');
    const next = applyNotesEdit(bare, 0, 'new', { shared: true });
    expect(next).toMatchObject({ ok: true, source: expect.stringContaining('export const notes') });
  });

  it('rewrites existing notes in place', () => {
    const source = deck.replace('export default', "Cover.notes = 'old';\n\nexport default");
    const next = edit(source, 0, 'new');
    expect(next).toContain('Cover.notes = "new";\n\nexport default');
    expect(next).not.toContain('old');
  });

  it.each(['||=', '??=', '+=', '&&='])('clears %s along with plain assignments', (op) => {
    const source = [
      'function A() {}',
      "A.notes = 'old';",
      `A['notes'] ${op} 'fallback';`,
      "A[key] = 'keep';",
      'export default [A];',
    ].join('\n');
    expect(edit(source, 0, '')).toBe("function A() {}\nA[key] = 'keep';\nexport default [A];");
    expect(edit(source, 0, 'new')).toContain('A[\'notes\'] = "new";');
  });

  it.each(['(setup())', '[1].map(setup)', 'setup()', '/* keep */ (setup())', '`hello`'])(
    'preserves the statement boundary before %s',
    (next) => {
      const source = `const A = () => null\nA.notes = 'old';\n${next}\nexport default [A];`;
      const cleared = edit(source, 0, '');
      expect(parseSource(cleared)?.program.body.map((stmt) => stmt.type)).toEqual([
        'VariableDeclaration',
        'ExpressionStatement',
        'ExportDefaultDeclaration',
      ]);
      expect(cleared).not.toContain('A.notes');
    },
  );

  it('uses separate legacy slots when a shared assignment ends in undefined', () => {
    const source = [
      'function A() {}',
      "A.notes = 'masked';",
      'A.notes = undefined;',
      'export default [A, A];',
      'export const notes = ["first", "second"];',
    ].join('\n');
    const saved = edit(source, 1, 'new');
    expect(saved).toContain('A.notes = undefined;');
    expect(saved).toContain('  "first",\n  "new",');
    expect(edit(saved, 1, '')).toContain('export const notes = [\n  "first",\n];');
  });

  it('refuses both occurrences of an aliased component without client hints', () => {
    const source = "function A() {}\nA.notes = 'old';\nconst B = A;\nexport default [A, B];";
    for (const index of [0, 1]) {
      for (const text of ['new', '']) {
        expect(applyNotesEdit(source, index, text)).toMatchObject({ ok: false, status: 422 });
      }
    }
  });

  it('removes the assignment when the notes are cleared', () => {
    const source = deck.replace('export default', "Cover.notes = 'old';\n\nexport default");
    expect(edit(source, 0, '')).toBe(deck);
    expect(edit(deck, 0, '')).toBe(deck);
  });

  it('removes every assignment so an earlier one cannot resurface', () => {
    const source = deck.replace(
      'export default',
      "Cover.notes = 'first';\nCover.notes = 'second';\n\nexport default",
    );
    expect(edit(source, 0, '')).toBe(deck);
  });

  it('falls back to the array when a spread hides which page an entry is', () => {
    const source = 'const End = () => null;\n\nexport default [...intro, End];\n';
    const next = edit(source, 1, 'second intro page');
    expect(next).not.toContain('End.notes');
    expect(next).toContain(
      'export const notes: (string | undefined)[] = [\n  undefined,\n  "second intro page",\n];',
    );
  });

  it.each([
    ['[...[], A]', 0],
    ['[...[B, C], A]', 2],
    ['[B, ...([C, ...[A]] as const), ...tail]', 2],
  ] as const)('edits and clears existing page notes in %s', (pages, index) => {
    const source = `const A = () => null;\nA.notes = 'old';\nexport default ${pages};\n`;
    expect(edit(source, index, 'new')).toBe(source.replace("'old'", '"new"'));
    expect(edit(source, index, '')).toBe(source.replace("A.notes = 'old';\n", ''));
  });

  it('clears stale array notes at the expanded index without touching adjacent pages', () => {
    const source = [
      'const A = () => null;',
      "A.notes = 'own';",
      'export default [...[B, C], A];',
      'export const notes = ["first", "second", "stale"];',
    ].join('\n');
    expect(edit(source, 2, '')).toBe(
      'const A = () => null;\nexport default [...[B, C], A];\nexport const notes = [\n  "first",\n  "second",\n];',
    );
  });

  it('keeps new notes local to one occurrence of a spread page', () => {
    const source = 'export default [...[A], A];\n';
    const next = edit(source, 1, 'second');
    expect(next).not.toContain('A.notes');
    expect(next).toContain('  undefined,\n  "second",');
  });

  it('keeps the array fallback for pages without notes after a nested dynamic spread', () => {
    const source = "A.notes = 'own';\nexport default [...[A, ...intro], B];\n";
    const next = edit(source, 2, 'body');
    expect(next).toContain("A.notes = 'own';");
    expect(next).not.toContain('B.notes');
    expect(next).toContain('  undefined,\n  undefined,\n  "body",');
  });

  it('still edits the notes of a page listed before a spread', () => {
    const source = "const A = () => null;\nA.notes = 'old';\n\nexport default [A, ...tail];\n";
    expect(edit(source, 0, 'new')).toContain('A.notes = "new";');
    expect(edit(source, 0, '')).toBe('const A = () => null;\n\nexport default [A, ...tail];\n');

    const bare = 'const A = () => null;\n\nexport default [A, ...tail];\n';
    const next = edit(bare, 0, 'first');
    expect(next).not.toContain('A.notes');
    expect(next).toContain('export const notes: (string | undefined)[] = [\n  "first",\n];');
  });

  it('treats a quoted `notes` key as the page notes', () => {
    const source = deck.replace('export default', "Cover['notes'] = 'old';\n\nexport default");
    expect(edit(source, 0, 'new')).toContain('Cover[\'notes\'] = "new";');
    expect(edit(source, 0, '')).toBe(deck);
  });

  it('keeps writing the deprecated array in a deck that has one', () => {
    const source = `${deck}\nexport const notes = ["cover"];\n`;
    const next = edit(source, 1, 'body');
    expect(next).toContain('export const notes = [\n  "cover",\n  "body",\n];');
    expect(next).not.toContain('Body.notes');
  });

  it('edits the page notes over the array and clears the array slot', () => {
    const source = `${deck}\nCover.notes = 'own';\n\nexport const notes = ["stale", "body"];\n`;
    const next = edit(source, 0, 'new');
    expect(next).toContain('Cover.notes = "new";');
    expect(next).toContain('export const notes = [\n  undefined,\n  "body",\n];');

    const cleared = edit(source, 0, '');
    expect(cleared).not.toContain('Cover.notes');
    expect(cleared).toContain('export const notes = [\n  undefined,\n  "body",\n];');
  });

  it('falls back to the array for a page listed more than once', () => {
    const source = 'const A = () => null;\n\nexport default [A, A];\n';
    const next = edit(source, 1, 'second');
    expect(next).not.toContain('A.notes');
    expect(next).toContain(
      'export const notes: (string | undefined)[] = [\n  undefined,\n  "second",\n];',
    );
  });
});

describe('applyNotesEdit / array fallback', () => {
  it('inserts a notes export padded to the target index when the page has no name', () => {
    const source = `import type { Page } from '@open-slide/core';\n\nexport default [];\n`;
    const result = applyNotesEdit(source, 2, 'hello');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain(
      'export const notes: (string | undefined)[] = [\n' +
        '  undefined,\n' +
        '  undefined,\n' +
        '  "hello",\n' +
        '];',
    );
  });

  it('places the export after the last import', () => {
    const source = `import a from 'a';\nimport b from 'b';\n\nexport default [];\n`;
    const result = applyNotesEdit(source, 0, 'first');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const importEnd = result.source.indexOf("import b from 'b';") + "import b from 'b';".length;
    const exportStart = result.source.indexOf('export const notes');
    expect(exportStart).toBeGreaterThan(importEnd);
    expect(result.source.indexOf('export default [];')).toBeGreaterThan(exportStart);
  });

  it('is a no-op when text is empty and there is no export', () => {
    const source = `export default [];\n`;
    const result = applyNotesEdit(source, 3, '');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe(source);
  });
});

describe('applyNotesEdit / deprecated notes array', () => {
  it('updates an existing slot in place', () => {
    const source = [
      "import type { Page } from '@open-slide/core';",
      '',
      'export default [];',
      '',
      'export const notes = [',
      '  "old",',
      '  undefined,',
      '];',
      '',
    ].join('\n');
    const result = applyNotesEdit(source, 0, 'new');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain('"new"');
    expect(result.source).not.toContain('"old"');
  });

  it('pads with undefined when extending past current length', () => {
    const source = `export const notes = ["a"];\nexport default [];\n`;
    const result = applyNotesEdit(source, 3, 'd');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain('[\n  "a",\n  undefined,\n  undefined,\n  "d",\n]');
  });

  it('clears a slot back to undefined and trims trailing undefined entries', () => {
    const source = `export const notes = ["a", "b", "c"];\nexport default [];\n`;
    const result = applyNotesEdit(source, 2, '');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain('[\n  "a",\n  "b",\n]');
    expect(result.source).not.toContain('"c"');
  });

  it('preserves existing element source formatting (template literals, comments)', () => {
    const original = '`multi\nline old`';
    const source = `export const notes = [\n  ${original},\n  "kept",\n];\n`;
    const result = applyNotesEdit(source, 0, 'replaced');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain('"replaced"');
    expect(result.source).toContain('"kept"');
    expect(result.source).not.toContain('multi\nline old');
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: literal `${}` is the test input
  it('round-trips strings with backticks and ${} via template literals', () => {
    const source = `export const notes = [];\n`;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal `${}` is the test input
    const text = 'has `backticks` and ${vars}\nover lines';
    const result = applyNotesEdit(source, 0, text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal `${}` is the test input
    expect(result.source).toContain('`has \\`backticks\\` and \\${vars}\nover lines`');
  });

  it('rejects non-array notes export', () => {
    const source = `export const notes = "oops";\n`;
    const result = applyNotesEdit(source, 0, 'x');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(422);
  });
});

describe('applyNotesEdit / unparseable source', () => {
  it('rejects a source whose syntax error the parser only recovered from', () => {
    // `notes` itself is well-formed; the damage is elsewhere in the module, so
    // errorRecovery would still hand back offsets to splice by.
    const source = [
      "export const notes = ['first'];",
      'const a = 1 const b = 2',
      'export default [];',
      '',
    ].join('\n');
    const r = applyNotesEdit(source, 0, 'second');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(422);
  });
});

describe('recent-writes window', () => {
  it('reports a freshly recorded write as recent for the whole window', () => {
    const file = '/slides/recent-a/index.tsx';
    const now = 1_000_000;
    recordWrite(file, now);
    expect(hasRecentWrite(file, now)).toBe(true);
    expect(hasRecentWrite(file, now + RECENT_WRITE_WINDOW_MS - 1)).toBe(true);
  });

  it('treats an unrecorded file as not recent', () => {
    expect(hasRecentWrite('/slides/never-written/index.tsx', 1)).toBe(false);
  });

  it('expires entries after the window so a later genuine edit is not suppressed', () => {
    const file = '/slides/recent-b/index.tsx';
    const now = 2_000_000;
    recordWrite(file, now);
    expect(hasRecentWrite(file, now + RECENT_WRITE_WINDOW_MS)).toBe(false);
    // The expired entry is pruned, so a subsequent check stays false too.
    expect(hasRecentWrite(file, now + RECENT_WRITE_WINDOW_MS + 5_000)).toBe(false);
  });
});

describe('saveNotes', () => {
  async function slideFile(source: string) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'open-slide-notes-'));
    const file = path.join(dir, 'index.tsx');
    await fs.writeFile(file, source, 'utf8');
    return file;
  }

  it.each([
    "A.notes = 'old';\nexport default [...intro, A];\nexport const notes = ['stale'];",
    "import A from './a';\nexport default [A];\nexport const notes = ['stale'];",
    "import A from './a';\nexport default [A];",
    'export function A() {}\nexport default [A];',
    'const A = () => null;\nexport default [A, A];',
    "class A { static notes = 'old'; }\nexport default [A];",
    "function A() {}\nObject.assign(A, { notes: 'old' });\nexport default [A];",
    "function A() {}\nA[key] = 'old';\nexport default [A];",
  ])('refuses masked writes without touching the file: %s', async (source) => {
    const file = await slideFile(source);
    for (const text of ['new', '']) {
      const result = await saveNotes(file, 0, text, undefined, { hasOwnNotes: true });
      expect(result).toMatchObject({
        ok: false,
        status: 422,
        error: expect.stringContaining('notes'),
      });
    }
    expect(await fs.readFile(file, 'utf8')).toBe(source);
  });

  it('refuses direct imported page writes without an explicit ownership hint', async () => {
    const source = "import A from './a';\nexport default [A];\nexport const notes = ['legacy'];";
    const file = await slideFile(source);
    for (const text of ['new', '']) {
      expect(await saveNotes(file, 0, text)).toMatchObject({ ok: false, status: 422 });
    }
    expect(await fs.readFile(file, 'utf8')).toBe(source);
    expect(await saveNotes(file, 0, 'new', undefined, { hasOwnNotes: false })).toMatchObject({
      ok: true,
    });
  });

  it('does not expose a fallback hidden inside a spread on clear', async () => {
    const source = [
      'function A() {}',
      "A.notes = 'old';",
      'export default [B, C, A];',
      "export const notes = [...['one', 'two', 'stale']];",
    ].join('\n');
    const file = await slideFile(source);
    expect(await saveNotes(file, 2, '')).toMatchObject({ ok: false, status: 422 });
    expect(await fs.readFile(file, 'utf8')).toBe(source);
  });

  it('recovers a lost clear after reorder without relying on server memory', async () => {
    const source = "function A() {}\nA.notes = 'old';\nfunction B() {}\nexport default [A, B];";
    const file = await slideFile(source);
    const hints = { hasOwnNotes: true };
    expect((await saveNotes(file, 0, '', undefined, hints)).ok).toBe(true);
    const cleared = await fs.readFile(file, 'utf8');
    const moved = reorderDefaultExportPagesInSource(cleared, [1, 0]);
    if (!moved) throw new Error('reorder failed');
    await fs.writeFile(file, moved, 'utf8');
    for (const path of [file, await slideFile(moved)]) {
      const layout = pageLayoutOfSource(moved);
      expect(await saveNotes(path, 1, '', layout, hints)).toEqual({ ok: true, changed: false });
      expect(await saveNotes(path, 1, 'new', layout, hints)).toEqual({ ok: true, changed: true });
      expect(await fs.readFile(path, 'utf8')).toContain('A.notes = "new";');
    }
  });

  it.each(['', "export const notes = ['stale'];\n"])(
    'accepts a lost clear response and a replacement with stale ownership: %s',
    async (legacy) => {
      const source = `const A = () => null;\nA.notes = 'old';\nexport default [A];\n${legacy}`;
      const file = await slideFile(source);
      const save = (text: string) => saveNotes(file, 0, text, undefined, { hasOwnNotes: true });
      expect(await save('')).toEqual({ ok: true, changed: true });
      expect(await save('')).toEqual({ ok: true, changed: false });
      expect(await save('new')).toEqual({ ok: true, changed: true });
      const saved = await fs.readFile(file, 'utf8');
      expect(saved).toContain('"new"');
      expect(saved).not.toContain('old');
      expect(saved).not.toContain('stale');
    },
  );

  it('accepts a replacement after a lost clear and a write to another page', async () => {
    const file = await slideFile(
      "function A() {}\nA.notes = 'old';\nfunction B() {}\nexport default [A, B];\n",
    );
    const hints = { hasOwnNotes: true };
    expect((await saveNotes(file, 0, '', undefined, hints)).ok).toBe(true);
    expect((await saveNotes(file, 1, 'other')).ok).toBe(true);
    expect((await saveNotes(file, 0, 'replacement', undefined, hints)).ok).toBe(true);
    const saved = await fs.readFile(file, 'utf8');
    expect(saved).toContain('A.notes = "replacement";');
    expect(saved).toContain('B.notes = "other";');
  });

  it('does not reuse a committed clear after a page is replaced outside the drawer', async () => {
    const file = await slideFile("function A() {}\nA.notes = 'old';\nexport default [A];");
    const hints = { hasOwnNotes: true };
    expect((await saveNotes(file, 0, '', undefined, hints)).ok).toBe(true);
    const imported = "import A from './other';\nexport default [A];";
    await fs.writeFile(file, imported, 'utf8');
    const result = await saveNotes(file, 0, 'replacement', undefined, hints);
    expect(result).toMatchObject({ ok: false, status: 422 });
    expect(await fs.readFile(file, 'utf8')).toBe(imported);
  });

  it('keeps every edit when saves to one file run in parallel', async () => {
    const file = await slideFile(
      'function A() {}\nfunction B() {}\nfunction C() {}\nexport default [A, B, C];\n',
    );
    const results = await Promise.all([
      saveNotes(file, 0, 'zero'),
      saveNotes(file, 1, 'one'),
      saveNotes(file, 2, 'two'),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    const source = await fs.readFile(file, 'utf8');
    for (const assignment of ['A.notes = "zero";', 'B.notes = "one";', 'C.notes = "two";']) {
      expect(source).toContain(assignment);
    }
  });

  it('applies a save queued behind a page reorder to the reordered file', async () => {
    const file = await slideFile('export default [A, B];\n\nexport const notes = ["a", "b"];\n');
    let release = () => {};
    let read = () => {};
    const sourceRead = new Promise<void>((resolve) => (read = resolve));
    const reorder = withFileLock(file, async () => {
      const source = await fs.readFile(file, 'utf8');
      const released = new Promise<void>((resolve) => (release = resolve));
      read();
      await released;
      const pages = reorderDefaultExportPagesInSource(source, [1, 0]);
      const next = pages && reorderNotesArrayInSource(pages, [1, 0]);
      if (next) await fs.writeFile(file, next, 'utf8');
    });
    const save = saveNotes(file, 0, 'b2');
    await sourceRead;
    release();
    await Promise.all([reorder, save]);
    const source = await fs.readFile(file, 'utf8');
    expect(source).toContain('export default [B, A]');
    expect(source).toContain('"b2",\n  "a",');
  });

  it('refuses a save made against a page list that has since changed', async () => {
    const file = await slideFile('export default [A, B];\n\nexport const notes = ["a", "b"];\n');
    const before = await readPageLayout(file);
    const source = await fs.readFile(file, 'utf8');
    const pages = reorderDefaultExportPagesInSource(source, [1, 0]);
    const reordered = pages && reorderNotesArrayInSource(pages, [1, 0]);
    if (!reordered || !before) throw new Error('setup failed');
    await fs.writeFile(file, reordered, 'utf8');

    const stale = await saveNotes(file, 0, 'a2', before);
    expect(stale).toEqual({
      ok: false,
      status: 409,
      error: expect.any(String),
      layout: pageLayoutOfSource(reordered),
    });
    expect(await fs.readFile(file, 'utf8')).toBe(reordered);

    const fresh = await saveNotes(file, 0, 'b2', pageLayoutOfSource(reordered));
    expect(fresh).toEqual({ ok: true, changed: true });
    expect(await fs.readFile(file, 'utf8')).toContain('"b2",\n  "a",');
  });

  it('keeps the page-list fingerprint across notes edits', () => {
    const source = 'export default [A, B];\n';
    const edited = applyNotesEdit(source, 1, 'note');
    if (!edited.ok) throw new Error('edit failed');
    expect(pageLayoutOfSource(edited.source)).toBe(pageLayoutOfSource(source));
    expect(pageLayoutOfSource('export default [B, A];\n')).not.toBe(pageLayoutOfSource(source));
  });
});
