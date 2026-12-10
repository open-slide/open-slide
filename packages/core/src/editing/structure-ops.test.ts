import { describe, expect, it } from 'vitest';
import { parseSource } from './babel-walk.ts';
import { applyEditBatch } from './batch-edit.ts';
import { addPageInSource, duplicatePageInSource, setPageSkipInSource } from './page-ops.ts';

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

  it('clones a copied snapshot instead of the current source', () => {
    const { source, results } = applyEditBatch(DECK, [
      { ...at(DECK, '<p>Body'), ops: [{ kind: 'set-text', value: 'Edited' }] },
      {
        ...at(DECK, '<p>Body'),
        ops: [{ kind: 'duplicate-element', jsx: '<p>Body</p>', style: { color: 'red' } }],
      },
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(source).toContain(`    <p>Edited</p>
    <p style={{ color: 'red' }}>Body</p>`);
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

  it('resolves each name in its own scope', () => {
    const shadowed = applyEditBatch(DECK, [
      {
        page: 0,
        ops: [
          {
            kind: 'insert-element',
            jsx: '<div>{label}{[1].map((label) => <b>{label}</b>)}</div>',
          },
        ],
      },
    ]);
    expect(shadowed.results[0]).toMatchObject({ ok: false });
    expect(shadowed.results[0].error).toContain('label');
    const bound = applyEditBatch(DECK, [
      {
        page: 0,
        ops: [{ kind: 'insert-element', jsx: '<ul>{[1].map((n) => <li key={n}>{n}</li>)}</ul>' }],
      },
    ]);
    expect(bound.results[0].ok).toBe(true);
  });

  it('refuses a void element as the container', () => {
    const image = `const Shot = () => <img src="/cover.png" />;

export default [Shot];
`;
    const { results, source } = applyEditBatch(image, [
      { page: 0, ops: [{ kind: 'insert-element', jsx: '<p>Hi</p>' }] },
    ]);
    expect(results[0].ok).toBe(false);
    expect(source).toBe(image);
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

  it('declares the new page above a default export that precedes static assignments', () => {
    const late = `const A = () => <div />;
export default [A];
A.transition = { duration: 300 };
`;
    const next = addPageInSource(late, 0) as string;
    expect(next.indexOf('const Page2')).toBeLessThan(next.indexOf('export default'));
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

  it('keeps copied static assignments below a default export they followed', () => {
    const late = `const A = () => <div />;
export default [A];
A.transition = { duration: 300 };
`;
    const next = duplicatePageInSource(late, 0) as string;
    const exportAt = next.indexOf('export default');
    expect(next.indexOf('const ACopy')).toBeLessThan(exportAt);
    expect(next.indexOf('ACopy.transition = { duration: 300 };')).toBeGreaterThan(exportAt);
    expect(next).toContain('export default [A, ACopy];');
  });

  it('keeps a copy of a section opener inside that section', () => {
    const deck = `const A = () => <div />;\nA.section = 'Intro';\nA.skip = true;\nexport default [A];\n`;
    const next = duplicatePageInSource(deck, 0) as string;
    expect(next).toContain('ACopy.skip = true;');
    expect(next).not.toContain('ACopy.section');
    expect(next).toContain("A.section = 'Intro';");
  });

  it('repeats the entry when the page is not a plain component', () => {
    const inline = `export default [() => <div>a</div>];\n`;
    expect(duplicatePageInSource(inline, 0)).toBe(
      'export default [() => <div>a</div>, () => <div>a</div>];\n',
    );
  });
});

describe('setPageSkipInSource', () => {
  it('adds the flag under the page and its other static assignments', () => {
    const next = setPageSkipInSource(DECK, 0, true) as string;
    expect(next).toContain('Cover.transition = { duration: 300 };\nCover.skip = true;\n');
    expect(parseSource(next)).not.toBeNull();
  });

  it('adds the flag right under a page without static assignments', () => {
    const deck = `const A = () => <div />;\n\nconst B = () => <div />;\n\nexport default [A, B];\n`;
    expect(setPageSkipInSource(deck, 1, true)).toBe(
      `const A = () => <div />;\n\nconst B = () => <div />;\nB.skip = true;\n\nexport default [A, B];\n`,
    );
  });

  it('removes every skip assignment of the page and nothing else', () => {
    const deck = `const A = () => <div />;\nA.skip = true;\nA.transition = { duration: 300 };\n\nexport default [A];\nA.skip = true;\n`;
    expect(setPageSkipInSource(deck, 0, false)).toBe(
      `const A = () => <div />;\nA.transition = { duration: 300 };\n\nexport default [A];\n`,
    );
  });

  it('rewrites an existing assignment in place', () => {
    const deck = `const A = () => <div />;\nA.skip = false;\nexport default [A];\n`;
    expect(setPageSkipInSource(deck, 0, true)).toBe(
      `const A = () => <div />;\nA.skip = true;\nexport default [A];\n`,
    );
  });

  it('leaves the source alone when there is nothing to clear', () => {
    const deck = `const A = () => <div />;\nexport default [A];\n`;
    expect(setPageSkipInSource(deck, 0, false)).toBe(deck);
  });

  it('adds the flag under a page built by a helper', () => {
    const deck = `const A = frame('a');\nconst B = frame('b');\n\nexport default [A, B];\n`;
    expect(setPageSkipInSource(deck, 0, true)).toBe(
      `const A = frame('a');\nA.skip = true;\nconst B = frame('b');\n\nexport default [A, B];\n`,
    );
  });

  it('flags an imported page above the default export', () => {
    const deck = `import { Intro } from './intro';\n\nexport default [Intro];\n`;
    expect(setPageSkipInSource(deck, 0, true)).toBe(
      `import { Intro } from './intro';\n\nIntro.skip = true;\n\nexport default [Intro];\n`,
    );
  });

  it('round-trips back to the original source', () => {
    const imported = `import { Intro } from './intro';\n\nexport default [Intro];\n`;
    for (const deck of [DECK, imported]) {
      const skipped = setPageSkipInSource(deck, 0, true) as string;
      expect(setPageSkipInSource(skipped, 0, false)).toBe(deck);
    }
  });

  it('refuses pages it cannot address by name', () => {
    expect(setPageSkipInSource(`export default [() => <div />];\n`, 0, true)).toBeNull();
    const twice = `const A = () => <div />;\nexport default [A, A];\n`;
    expect(setPageSkipInSource(twice, 1, true)).toBeNull();
    const spread = `const A = () => <div />;\nconst more = [A];\nexport default [...more, A];\n`;
    expect(setPageSkipInSource(spread, 1, true)).toBeNull();
    expect(setPageSkipInSource(DECK, 5, true)).toBeNull();
  });
});
