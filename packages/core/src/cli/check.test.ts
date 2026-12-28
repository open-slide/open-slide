import { describe, expect, it } from 'vitest';
import { checkSlideDir, checkSlideSource } from './check.ts';

const messages = (source: string, themes?: string[]) =>
  checkSlideSource('slides/demo/index.tsx', source, themes).map((p) => p.message);

const deck = (extra = '') => `import type { Page, SlideMeta } from '@open-slide/core';
import { useState } from 'react';
import logo from './assets/logo.svg';
import shared from '@assets/shared.png';
const Cover: Page = () => <div style={{ width: '100%', fontSize: 120 }}>Hi</div>;
const End: Page = () => <div>Bye</div>;
export const meta: SlideMeta = { title: 'Demo', createdAt: '2026-01-31T09:00:00.000Z' };
${extra}
export default [Cover, End] satisfies Page[];
`;

describe('checkSlideSource', () => {
  it('accepts a well-formed deck', () => {
    expect(messages(deck())).toEqual([]);
    expect(messages(deck(`export const notes = ['Open warmly.', undefined];`))).toEqual([]);
    expect(messages(deck(`export const durations = [30] as const;`))).toEqual([]);
  });

  it('follows a default export that names an array', () => {
    const source = deck().replace(
      'export default [Cover, End] satisfies Page[];',
      'const pages: Page[] = [Cover, End];\nexport default pages;',
    );
    expect(messages(source)).toEqual([]);
  });

  it('reports a missing, non-array or empty default export', () => {
    expect(messages(`export const meta = { title: 'x' };`)[0]).toContain('no default export');
    expect(messages(`export default function Deck() { return null; }`)[0]).toContain(
      'array literal',
    );
    expect(messages(`export default [];`)[0]).toContain('empty array');
  });

  it('reports packages a slide may not import', () => {
    const found = messages(`import { motion } from 'framer-motion';\n${deck()}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('"framer-motion"');
  });

  it('reports notes and durations that run past the last page', () => {
    expect(messages(deck(`export const notes = ['a', 'b', 'c'];`))[0]).toContain(
      '3 entries but the deck has 2 pages',
    );
    expect(messages(deck(`export const durations = { cover: 30 };`))[0]).toContain('array literal');
  });

  it('reports meta the loader cannot read', () => {
    const withMeta = (meta: string) =>
      deck().replace(/export const meta.*\n/, `export const meta: SlideMeta = ${meta};\n`);
    expect(messages(withMeta(`{ title: ' ' }`))[0]).toContain('`meta.title` is empty');
    expect(messages(withMeta(`{ title: 'x', createdAt: 'yesterday' }`))[0]).toContain('ISO date');
    expect(messages(withMeta(`{ title: 'x', theme: 'aero' }`), ['aero'])).toEqual([]);
    expect(messages(withMeta(`{ title: 'x', theme: 'neon' }`), ['aero'])[0]).toContain(
      'themes/ has: aero',
    );
  });

  it('reports viewport and rem units but not px or unitless numbers', () => {
    const page = (style: string) =>
      `const A = () => <div style={{ ${style} }} />;\nexport default [A];`;
    expect(messages(page(`fontSize: '4rem'`))[0]).toContain('`rem`');
    expect(messages(page(`height: '100vh'`))[0]).toContain('`vh`');
    expect(messages(page(`width: 1920, padding: '120px 96px', lineHeight: 1.1`))).toEqual([]);
    expect(messages(page(`fontFamily: 'var(--osd-font-display)'`))).toEqual([]);
  });

  it('reports a Step that Steps cannot see', () => {
    const page = (body: string) =>
      `import { Step, Steps } from '@open-slide/core';\nconst A = () => <div>${body}</div>;\nexport default [A];`;
    expect(messages(page('<Steps><Step>a</Step><p>b</p><Step>c</Step></Steps>'))).toEqual([]);
    expect(messages(page('<Steps>{items.map((i) => <Step key={i}>{i}</Step>)}</Steps>'))).toEqual(
      [],
    );
    expect(messages(page('<Steps><ul><Step>a</Step></ul></Steps>'))[0]).toContain(
      'not a direct child of `<Steps>`',
    );
    expect(messages(page('<Steps><><Step>a</Step></></Steps>'))).toHaveLength(1);
    expect(messages(page('<Step>a</Step>'))).toHaveLength(1);
  });

  it('reports a file that does not parse', () => {
    expect(messages(`export default [`)[0]).toMatch(/does not parse|no default export/);
  });
});

describe('checkSlideDir', () => {
  it('accepts an entry with assets beside it', () => {
    expect(checkSlideDir('q2-launch', ['index.tsx', 'assets'])).toEqual([]);
  });

  it('reports a bad id, a missing entry and a script delivered as a file', () => {
    expect(checkSlideDir('q2 launch', ['index.tsx'])[0].message).toContain('valid slide id');
    expect(checkSlideDir('deck', ['slides.tsx'])[0].message).toContain('no index.tsx');
    expect(checkSlideDir('deck', ['index.tsx', 'script.md'])[0].message).toContain(
      'export const notes',
    );
  });
});
