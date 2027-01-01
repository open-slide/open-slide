import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installReactSkills, runtimePackage, sanitizeDirName } from './init.ts';

describe('runtimePackage', () => {
  it('maps framework choices to their runtime packages', () => {
    expect(runtimePackage('react')).toBe('@open-slide/react');
    expect(runtimePackage('svelte')).toBe('@open-slide/svelte');
  });
});

describe('sanitizeDirName', () => {
  it('leaves safe names untouched', () => {
    expect(sanitizeDirName('my-slides')).toBe('my-slides');
    expect(sanitizeDirName('decks/2026-q2')).toBe('decks/2026-q2');
    expect(sanitizeDirName('Open_Slide.workspace')).toBe('Open_Slide.workspace');
  });

  it('preserves "." and ".."', () => {
    expect(sanitizeDirName('.')).toBe('.');
    expect(sanitizeDirName('..')).toBe('..');
  });

  it('replaces spaces with hyphens', () => {
    expect(sanitizeDirName('future of open slide and how can i help')).toBe(
      'future-of-open-slide-and-how-can-i-help',
    );
  });

  it('collapses runs of whitespace into a single hyphen', () => {
    expect(sanitizeDirName('foo   bar\tbaz')).toBe('foo-bar-baz');
  });

  it('replaces shell-unfriendly characters', () => {
    expect(sanitizeDirName("my deck's notes")).toBe('my-deck-s-notes');
    expect(sanitizeDirName('cool$deck')).toBe('cool-deck');
    expect(sanitizeDirName('a&b|c;d')).toBe('a-b-c-d');
  });

  it('trims leading and trailing hyphens', () => {
    expect(sanitizeDirName('  hello  ')).toBe('hello');
    expect(sanitizeDirName('!!!hi!!!')).toBe('hi');
  });

  it('falls back to "my-slides" when nothing usable remains', () => {
    expect(sanitizeDirName('!!!')).toBe('my-slides');
    expect(sanitizeDirName('   ')).toBe('my-slides');
  });

  it('keeps path separators intact', () => {
    expect(sanitizeDirName('decks/my new deck')).toBe('decks/my-new-deck');
  });

  it('is idempotent', () => {
    const cases = [
      'future of open slide and how can i help',
      "my deck's notes",
      'decks/my new deck',
      '!!!hi!!!',
      '!!!',
      '.',
      '..',
    ];
    for (const input of cases) {
      const once = sanitizeDirName(input);
      const twice = sanitizeDirName(once);
      expect(twice).toBe(once);
    }
  });

  it('preserves a trailing path separator', () => {
    expect(sanitizeDirName('foo bar/')).toBe('foo-bar/');
  });

  it('collapses hyphens on both sides of a path separator', () => {
    expect(sanitizeDirName('a-/-b')).toBe('a/b');
    expect(sanitizeDirName('decks---/---my deck')).toBe('decks/my-deck');
  });

  it('preserves non-ASCII letters and digits', () => {
    expect(sanitizeDirName('投影片')).toBe('投影片');
    expect(sanitizeDirName('スライド')).toBe('スライド');
    expect(sanitizeDirName('café')).toBe('café');
    expect(sanitizeDirName('我的 投影片')).toBe('我的-投影片');
  });

  it('preserves Windows backslash separators', () => {
    expect(sanitizeDirName('slides\\q2')).toBe('slides\\q2');
    expect(sanitizeDirName('decks\\my new deck')).toBe('decks\\my-new-deck');
    expect(sanitizeDirName('a-\\-b')).toBe('a\\b');
  });

  it('falls back when sanitization would produce a root-like path', () => {
    expect(sanitizeDirName('!!!/!!!')).toBe('my-slides');
    expect(sanitizeDirName('!!!\\!!!')).toBe('my-slides');
    expect(sanitizeDirName('//')).toBe('my-slides');
  });
});

describe('installReactSkills', () => {
  let root: string;

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function write(rel: string, content: string) {
    const file = join(root, rel);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, content);
  }

  const read = (rel: string) => readFile(join(root, rel), 'utf8');

  it('copies skills from the installed React runtime and links them for Claude', async () => {
    root = await mkdtemp(join(tmpdir(), 'open-slide-init-'));
    await write('.agents/skills/create-slide/SKILL.md', 'stale');
    await write('.agents/skills/user-skill/SKILL.md', 'mine');
    await write('node_modules/@open-slide/react/skills/create-slide/SKILL.md', 'fresh');
    await write('node_modules/@open-slide/react/skills/new-skill/SKILL.md', 'new');

    expect(await installReactSkills(root)).toBe(true);

    expect(await read('.agents/skills/create-slide/SKILL.md')).toBe('fresh');
    expect(await read('.agents/skills/new-skill/SKILL.md')).toBe('new');
    expect(await read('.agents/skills/user-skill/SKILL.md')).toBe('mine');
    expect(await read('.claude/skills/new-skill/SKILL.md')).toBe('new');
    if (process.platform !== 'win32') {
      expect((await lstat(join(root, '.claude/skills/new-skill'))).isSymbolicLink()).toBe(true);
    }
  });

  it('finds React runtime hoisted to a parent node_modules', async () => {
    root = await mkdtemp(join(tmpdir(), 'open-slide-init-'));
    await write('node_modules/@open-slide/react/skills/create-slide/SKILL.md', 'hoisted');
    await mkdir(join(root, 'decks', 'talk'), { recursive: true });

    expect(await installReactSkills(join(root, 'decks', 'talk'))).toBe(true);
    expect(await read('decks/talk/.agents/skills/create-slide/SKILL.md')).toBe('hoisted');
  });

  it('reports false when React runtime is not installed', async () => {
    root = await mkdtemp(join(tmpdir(), 'open-slide-init-'));

    expect(await installReactSkills(root)).toBe(false);
    expect(existsSync(join(root, '.agents'))).toBe(false);
  });
});
