import { describe, expect, it } from 'vitest';
import { parseSource } from './babel-walk.ts';
import { applyEditBatch } from './batch-edit.ts';
import { addPageInSource, duplicatePageInSource } from './page-ops.ts';

const DECK = `import type { Page } from '@open-slide/core';
import hero from './assets/hero.png';

const fill = { width: '100%', height: '100%' } as const;

const Cover: Page = () => (
  <div style={fill}>
    <h1 style={{ fontSize: 96 }}>Title</h1>
    <p>Body</p>
  </div>
);
Cover.transition = { duration: 300 };

const Body: Page = () => {
  const label = 'local';
  return (
    <section style={{ padding: 80 }}>
      <span>{label}</span>
      {[1, 2].map((n) => (
        <li key={n}>{n}</li>
      ))}
    </section>
  );
};

export const notes: (string | undefined)[] = ['cover', 'body'];

export default [Cover, Body] satisfies Page[];
`;

function at(source: string, needle: string): { line: number; column: number } {
  const offset = source.indexOf(needle);
  const before = source.slice(0, offset);
  return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') - 1 };
}

function textAt(source: string, location: { line: number; column: number }): string {
  return source.split('\n')[location.line - 1].slice(location.column);
}

describe('duplicate-element', () => {
  it('clones an element as the next sibling and reports where it landed', () => {
    const { source, results, structureBase } = applyEditBatch(DECK, [
      { ...at(DECK, '<h1'), ops: [{ kind: 'duplicate-element' }] },
    ]);
    expect(results[0].ok).toBe(true);
    expect(source.match(/<h1 style=\{\{ fontSize: 96 \}\}>Title<\/h1>/g)).toHaveLength(2);
    expect(parseSource(source)).not.toBeNull();
    expect(structureBase).toBe(DECK);
    const created = results[0].created;
    expect(created).toEqual({ line: 9, column: 4 });
    expect(textAt(source, created as { line: number; column: number })).toMatch(/^<h1/);
  });

  it('applies style overrides to the copy only', () => {
    const { source, results } = applyEditBatch(DECK, [
      {
        ...at(DECK, '<h1'),
        ops: [{ kind: 'duplicate-element', style: { translate: '20px 20px' } }],
      },
    ]);
    expect(results[0].ok).toBe(true);
    expect(source).toContain(`<h1 style={{ fontSize: 96 }}>Title</h1>
    <h1 style={{ fontSize: 96, translate: '20px 20px' }}>Title</h1>`);
  });

  it('lands after pending edits to the same element and undoes to them', () => {
    const { source, results, structureBase } = applyEditBatch(DECK, [
      { ...at(DECK, '<h1'), ops: [{ kind: 'set-style', key: 'color', value: '#ff0000' }] },
      { ...at(DECK, '<p>'), ops: [{ kind: 'duplicate-element' }] },
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(source.match(/<p>Body<\/p>/g)).toHaveLength(2);
    expect(structureBase).toContain("color: '#ff0000'");
    expect(structureBase?.match(/<p>Body<\/p>/g)).toHaveLength(1);
    expect(textAt(source, results[1].created as { line: number; column: number })).toMatch(/^<p>/);
  });

  it('refuses a repeated element and a component root', () => {
    const mapped = applyEditBatch(DECK, [
      { ...at(DECK, '<li'), ops: [{ kind: 'duplicate-element' }] },
    ]);
    expect(mapped.results[0].ok).toBe(false);
    expect(mapped.source).toBe(DECK);
    const root = applyEditBatch(DECK, [
      { ...at(DECK, '<div style={fill}>'), ops: [{ kind: 'duplicate-element' }] },
    ]);
    expect(root.results[0].ok).toBe(false);
  });

  it('keeps two copies made in one batch apart', () => {
    const { source, results } = applyEditBatch(DECK, [
      { ...at(DECK, '<h1'), ops: [{ kind: 'duplicate-element' }] },
      { ...at(DECK, '<p>'), ops: [{ kind: 'duplicate-element' }] },
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    const [first, second] = results.map(
      (result) => result.created as { line: number; column: number },
    );
    expect(textAt(source, first)).toMatch(/^<h1/);
    expect(textAt(source, second)).toMatch(/^<p>/);
  });
});

describe('insert-element', () => {
  it('appends to the page root and reindents the snippet', () => {
    const jsx = `<div style={{ position: 'absolute', left: 100 }}>
  <b>New</b>
</div>`;
    const { source, results } = applyEditBatch(DECK, [
      { page: 0, ops: [{ kind: 'insert-element', jsx }] },
    ]);
    expect(results[0].ok).toBe(true);
    expect(source).toContain(`    <p>Body</p>
    <div style={{ position: 'absolute', left: 100 }}>
      <b>New</b>
    </div>
  </div>`);
    expect(textAt(source, results[0].created as { line: number; column: number })).toMatch(
      /^<div style=\{\{ position/,
    );
  });

  it('opens a self-closing root', () => {
    const blank = `const Blank = () => <div style={{ width: '100%' }} />;

export default [Blank];
`;
    const { source, results } = applyEditBatch(blank, [
      { page: 0, ops: [{ kind: 'insert-element', jsx: '<p>Hi</p>' }] },
    ]);
    expect(results[0].ok).toBe(true);
    expect(source).toContain(`const Blank = () => <div style={{ width: '100%' }}>
  <p>Hi</p>
</div>;`);
    expect(textAt(source, results[0].created as { line: number; column: number })).toBe(
      '<p>Hi</p>',
    );
  });

  it('imports an asset and binds it into the snippet', () => {
    const { source, results } = applyEditBatch(DECK, [
      {
        page: 1,
        ops: [
          {
            kind: 'insert-element',
            jsx: '<img src={__asset} alt="" />',
            assetPath: './assets/chart.png',
          },
        ],
      },
    ]);
    expect(results[0].ok).toBe(true);
    expect(source).toContain("import chart from './assets/chart.png';");
    expect(source).toContain('<img src={chart} alt="" />');
    expect(textAt(source, results[0].created as { line: number; column: number })).toMatch(/^<img/);
  });

  it('reuses an existing asset import', () => {
    const { source } = applyEditBatch(DECK, [
      {
        page: 0,
        ops: [
          { kind: 'insert-element', jsx: '<img src={__asset} />', assetPath: './assets/hero.png' },
        ],
      },
    ]);
    expect(source.match(/import hero/g)).toHaveLength(1);
    expect(source).toContain('<img src={hero} />');
  });

  it('accepts module-level names and refuses page-local ones', () => {
    const ok = applyEditBatch(DECK, [
      {
        page: 1,
        ops: [{ kind: 'insert-element', jsx: '<div style={fill}><img src={hero} /></div>' }],
      },
    ]);
    expect(ok.results[0].ok).toBe(true);
    const local = applyEditBatch(DECK, [
      { page: 0, ops: [{ kind: 'insert-element', jsx: '<span>{label}</span>' }] },
    ]);
    expect(local.results[0]).toMatchObject({ ok: false });
    expect(local.results[0].error).toContain('label');
    expect(local.source).toBe(DECK);
  });

  it('refuses anything but one JSX element', () => {
    for (const jsx of ['alert(1)', '<a/><b/>', '<a/>; alert(1)', '']) {
      const { results, source } = applyEditBatch(DECK, [
        { page: 0, ops: [{ kind: 'insert-element', jsx }] },
      ]);
      expect(results[0].ok).toBe(false);
      expect(source).toBe(DECK);
    }
  });
});

describe('copy-element', () => {
  it('returns the element source with pending edits applied and writes nothing new', () => {
    const { source, results, structureBase } = applyEditBatch(DECK, [
      { ...at(DECK, '<h1'), ops: [{ kind: 'set-style', key: 'color', value: '#ff0000' }] },
      { ...at(DECK, '<div style={fill}>'), ops: [{ kind: 'copy-element' }] },
    ]);
    expect(results[1].jsx).toBe(`<div style={fill}>
  <h1 style={{ fontSize: 96, color: '#ff0000' }}>Title</h1>
  <p>Body</p>
</div>`);
    expect(structureBase).toBeUndefined();
    expect(source).toContain("color: '#ff0000'");
  });
});

describe('addPageInSource', () => {
  it('adds an empty page that reuses the wrapper of the page before it', () => {
    const next = addPageInSource(DECK, 0) as string;
    expect(next).toContain(`Cover.transition = { duration: 300 };

const Page3: Page = () => <div style={fill} />;`);
    expect(next).toContain('export default [Cover, Page3, Body] satisfies Page[];');
    expect(next).toContain(`'cover',\n  undefined,\n  'body',`);
    expect(parseSource(next)).not.toBeNull();
  });

  it('falls back to a plain page when the wrapper needs page-local values', () => {
    const local = `const A = () => {
  const bg = '#000';
  return <div style={{ background: bg }}>x</div>;
};

export default [A];
`;
    const next = addPageInSource(local, 0) as string;
    expect(next).toContain("const Page2 = () => <div style={{ width: '100%'");
    expect(next).toContain('export default [A, Page2];');
  });

  it('rejects an out-of-range index', () => {
    expect(addPageInSource(DECK, 2)).toBeNull();
  });
});

describe('duplicatePageInSource', () => {
  it('copies the component so the two pages edit independently', () => {
    const next = duplicatePageInSource(DECK, 0) as string;
    expect(next).toContain('const CoverCopy: Page = () => (');
    expect(next).toContain('CoverCopy.transition = { duration: 300 };');
    expect(next).toContain('export default [Cover, CoverCopy, Body] satisfies Page[];');
    expect(next).toContain(`'cover',\n  'cover',\n  'body',`);
    expect(parseSource(next)).not.toBeNull();
    const again = duplicatePageInSource(next, 0) as string;
    expect(again).toContain('const CoverCopy2: Page = () => (');
  });

  it('repeats the entry when the page is not a plain component', () => {
    const inline = `export default [() => <div>a</div>];\n`;
    expect(duplicatePageInSource(inline, 0)).toBe(
      'export default [() => <div>a</div>, () => <div>a</div>];\n',
    );
  });
});
