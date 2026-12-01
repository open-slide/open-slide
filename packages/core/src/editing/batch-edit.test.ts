import { describe, expect, it } from 'vitest';
import { applyEditBatch, type BatchEdit } from './batch-edit.ts';
import type { EditOp } from './edit-ops.ts';
import { sourceRevision } from './source-revision.ts';

function edit(source: string, marker: string, ops: EditOp[]): BatchEdit {
  const offset = source.indexOf(marker);
  if (offset < 0) throw new Error(`Missing target: ${marker}`);
  const before = source.slice(0, offset);
  return {
    line: before.split('\n').length,
    column: offset - before.lastIndexOf('\n') - 1,
    ops,
  };
}

const style = (key: string, value: string): EditOp => ({ kind: 'set-style', key, value });

describe('applyEditBatch', () => {
  it('removes an element after edits to it and its children land', () => {
    const source = '<section><div><h1>Title</h1></div><p>Body</p></section>';
    const result = applyEditBatch(source, [
      edit(source, '<h1', [style('color', 'red')]),
      edit(source, '<p', [style('fontSize', '20px')]),
      edit(source, '<div', [{ kind: 'remove-element' }]),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(result.source).toBe("<section><p style={{ fontSize: '20px' }}>Body</p></section>");
  });

  it('keeps dependent formatting and typing on text that now matches a sibling', () => {
    const source = '<section><h1>Title</h1><p>Body</p></section>';
    const result = applyEditBatch(source, [
      edit(source, '<h1', [{ kind: 'set-text', value: 'Body', prevText: 'Title' }]),
      {
        ...edit(source, '<h1', [
          {
            kind: 'set-text-range-style',
            start: 0,
            end: 4,
            key: 'fontWeight',
            value: '700',
            prevText: 'Body',
          },
        ]),
        dependsOn: 0,
      },
      {
        ...edit(source, '<h1', [{ kind: 'set-text', value: 'Final', prevText: 'Body' }]),
        dependsOn: 1,
      },
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(result.source).toBe(
      "<section><h1><span style={{ fontWeight: '700' }}>Final</span></h1><p>Body</p></section>",
    );
  });

  it('keeps whole-element styling on a target after its text matches a sibling', () => {
    const source = '<section><h1>Title</h1><p>Body</p></section>';
    const result = applyEditBatch(source, [
      edit(source, '<h1', [{ kind: 'set-text', value: 'Body', prevText: 'Title' }]),
      edit(source, '<h1', [{ kind: 'set-style', key: 'color', value: 'red', prevText: 'Body' }]),
      edit(source, '<p', [style('fontSize', '20px')]),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(result.source).toBe(
      "<section><h1 style={{ color: 'red' }}>Body</h1><p style={{ fontSize: '20px' }}>Body</p></section>",
    );
  });

  it('preserves independent reused-component edits alongside a dependent text sequence', () => {
    const source = `function Heading({ title }) { return <h2>{title}</h2>; }
export default () => <section><Heading title="First" /><Heading title="Second" /><p>Body</p></section>;`;
    const result = applyEditBatch(source, [
      edit(source, '<h2', [{ kind: 'set-text', value: 'Body', prevText: 'First' }]),
      edit(source, '<h2', [{ kind: 'set-text', value: 'Second updated', prevText: 'Second' }]),
      {
        ...edit(source, '<h2', [{ kind: 'set-text', value: 'Final', prevText: 'Body' }]),
        dependsOn: 0,
      },
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(result.source).toContain('<Heading title="Final" />');
    expect(result.source).toContain('<Heading title="Second updated" />');
    expect(result.source).toContain('<p>Body</p>');
  });

  it('resolves independent text fallbacks separately at the same stale location', () => {
    const source = '<section><h1>Title</h1><p>Body</p></section>';
    const result = applyEditBatch(source, [
      edit(source, '<section', [
        { kind: 'set-style', key: 'color', value: 'red', prevText: 'Title' },
      ]),
      edit(source, '<section', [
        { kind: 'set-style', key: 'fontSize', value: '20px', prevText: 'Body' },
      ]),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toBe(
      "<section><h1 style={{ color: 'red' }}>Title</h1><p style={{ fontSize: '20px' }}>Body</p></section>",
    );
  });

  it('preserves sibling targets when earlier multiline styles collapse', () => {
    const source = `export default () => (
  <section>
    <h1 style={{
      color: 'red',
      fontSize: 40,
    }}>Title</h1>
    <h2 style={{
      color: 'blue',
      fontSize: 20,
    }}>Subtitle</h2>
  </section>
);`;
    const result = applyEditBatch(source, [
      edit(source, '<h1', [style('translate', '20px 10px')]),
      edit(source, '<h2', [style('translate', '40px 30px')]),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toContain(
      "<h1 style={{ color: 'red', fontSize: 40, translate: '20px 10px' }}>",
    );
    expect(result.source).toContain(
      "<h2 style={{ color: 'blue', fontSize: 20, translate: '40px 30px' }}>",
    );
  });

  it('rebases same-line columns and preserves the request order at the same target', () => {
    const source = '<section><h1>Before</h1><h2>After</h2></section>';
    const result = applyEditBatch(source, [
      edit(source, '<h1', [{ kind: 'set-text', value: 'After' }]),
      edit(source, '<h2', [style('translate', '80px 0px')]),
      edit(source, '<h1', [{ ...style('color', 'red'), prevText: 'Before' } as EditOp]),
      edit(source, '<h1', [style('color', 'green'), style('width', '200px')]),
    ]);
    expect(result.results).toEqual(Array.from({ length: 4 }, () => ({ ok: true })));
    expect(result.source).toContain("<h1 style={{ color: 'green', width: '200px' }}>After</h1>");
    expect(result.source).toContain("<h2 style={{ translate: '80px 0px' }}>After</h2>");
  });

  it('tracks nested elements through both ancestor and descendant edits', () => {
    const source = `export default () => (
  <section style={{
    padding: 20,
    background: 'white',
  }}>
    <h1>Title <em>before</em></h1>
    <p>Body</p>
  </section>
);`;
    const result = applyEditBatch(source, [
      edit(source, '<section', [style('translate', '20px 30px')]),
      edit(source, '<em', [{ kind: 'set-text', value: 'a much longer title' }]),
      edit(source, '<h1', [style('fontSize', '48px')]),
      edit(source, '<p', [style('color', 'blue')]),
      edit(source, '<section', [style('background', 'black')]),
    ]);
    expect(result.results.every((item) => item.ok)).toBe(true);
    expect(result.source).toContain(
      "<section style={{ padding: 20, background: 'black', translate: '20px 30px' }}>",
    );
    expect(result.source).toContain(
      "<h1 style={{ fontSize: '48px' }}>Title <em>a much longer title</em></h1>",
    );
    expect(result.source).toContain("<p style={{ color: 'blue' }}>Body</p>");
  });

  it('rebases preceding and following targets across asset imports and combined operations', () => {
    const source = `import React from 'react';
export default () => (
  <section>
    <h1 style={{
      color: 'red',
    }}>Title</h1>
    <img alt="first" />
    <img alt="second" />
    <p>Body</p>
  </section>
);`;
    const result = applyEditBatch(source, [
      edit(source, '<img alt="first"', [
        { kind: 'set-attr-asset', attr: 'src', assetPath: './assets/photo.png' },
        style('width', '180px'),
      ]),
      edit(source, '<h1', [style('translate', '30px 40px')]),
      edit(source, '<img alt="second"', [
        { kind: 'set-attr-asset', attr: 'src', assetPath: '@assets/photo.png' },
      ]),
      edit(source, '<p', [{ kind: 'set-text', value: 'Updated' }]),
      edit(source, '<img alt="first"', [style('height', '120px')]),
    ]);
    expect(result.results.every((item) => item.ok)).toBe(true);
    expect(result.source).toContain("import photo from './assets/photo.png';");
    expect(result.source).toContain("import photo2 from '@assets/photo.png';");
    expect(result.source).toContain(
      "<img src={photo} alt=\"first\" style={{ width: '180px', height: '120px' }} />",
    );
    expect(result.source).toContain('<img src={photo2} alt="second" />');
    expect(result.source).toContain(
      "<h1 style={{ color: 'red', translate: '30px 40px' }}>Title</h1>",
    );
    expect(result.source).toContain('<p>Updated</p>');
  });

  it('keeps a replaced target at offset zero while rejecting descendants it removed', () => {
    const source = '<ImagePlaceholder width={200}><span>Hint</span></ImagePlaceholder>';
    const result = applyEditBatch(source, [
      edit(source, '<ImagePlaceholder', [
        { kind: 'replace-placeholder-with-image', assetPath: './assets/cover.png' },
      ]),
      edit(source, '<span', [style('color', 'red')]),
      edit(source, '<ImagePlaceholder', [style('translate', '20px 30px')]),
    ]);
    expect(result.results).toEqual([
      { ok: true },
      { ok: false, error: 'target was removed by an earlier edit' },
      { ok: true },
    ]);
    expect(result.source).toContain("import cover from './assets/cover.png';");
    expect(result.source).toContain('<img src={cover}');
    expect(result.source).toContain("translate: '20px 30px'");
    expect(result.source).not.toContain('color:');
  });

  it('returns failures in input order without shifting targets or applying partial edits', () => {
    const source = '<section><h1>Title</h1><p>Body</p></section>';
    const result = applyEditBatch(source, [
      { line: 0, ops: [style('color', 'red')] },
      edit(source, '<p', [style('color', 'blue')]),
      edit(source, '<h1', [
        style('color', 'red'),
        { kind: 'set-attr-asset', attr: 'src', assetPath: '/invalid.png' },
      ]),
      { line: 99, column: 0, ops: [style('width', '10px')] },
      edit(source, '<h1', [style('height', '80px')]),
    ]);
    expect(result.results).toEqual([
      { ok: false, error: 'invalid edit' },
      { ok: true },
      { ok: false, error: 'asset path must start with ./assets/ or @assets/' },
      { ok: false, error: 'no JSX element at location' },
      { ok: true },
    ]);
    expect(result.source).toContain("<h1 style={{ height: '80px' }}>Title</h1>");
    expect(result.source).toContain("<p style={{ color: 'blue' }}>Body</p>");
    expect(result.source).not.toContain("color: 'red'");
  });

  it('stops a failed text sequence while saving its successful prefix and independent edits', () => {
    const source = '<section><h1>Title</h1><p>Body</p></section>';
    const result = applyEditBatch(source, [
      edit(source, '<p', [{ kind: 'set-text', value: 'Body first', prevText: 'Body' }]),
      {
        ...edit(source, '<p', [
          {
            kind: 'set-text-range-style',
            start: -1,
            end: 4,
            key: 'fontWeight',
            value: '700',
            prevText: 'Body first',
          },
        ]),
        dependsOn: 0,
      },
      {
        ...edit(source, '<p', [{ kind: 'set-text', value: 'Body final', prevText: 'Body first' }]),
        dependsOn: 1,
      },
      edit(source, '<h1', [style('color', 'blue')]),
      {
        ...edit(source, '<p', [{ kind: 'set-text', value: 'Body last', prevText: 'Body final' }]),
        dependsOn: 2,
      },
    ]);
    expect(result.results).toEqual([
      { ok: true },
      { ok: false, error: 'invalid text range' },
      { ok: false, error: 'an earlier edit for this text failed' },
      { ok: true },
      { ok: false, error: 'an earlier edit for this text failed' },
    ]);
    expect(result.source).toContain('<p>Body first</p>');
    expect(result.source).toContain("<h1 style={{ color: 'blue' }}>Title</h1>");
    expect(result.source).not.toContain('fontWeight');
  });

  it('rejects dependencies that do not refer to an earlier edit', () => {
    const source = '<p>Body</p>';
    const result = applyEditBatch(source, [
      { ...edit(source, '<p', [style('color', 'red')]), dependsOn: 0 },
      { ...edit(source, '<p', [style('color', 'red')]), dependsOn: -1 },
      { ...edit(source, '<p', [style('color', 'red')]), dependsOn: 1.5 },
      { ...edit(source, '<p', [style('color', 'red')]), dependsOn: 4 },
      { ...edit(source, '<p', []), dependsOn: 0 },
      edit(source, '<p', [style('color', 'blue')]),
    ]);
    expect(result.results).toEqual([
      { ok: false, error: 'invalid edit' },
      { ok: false, error: 'invalid edit' },
      { ok: false, error: 'invalid edit' },
      { ok: false, error: 'invalid edit' },
      { ok: false, error: 'an earlier edit for this text failed' },
      { ok: true },
    ]);
    expect(result.source).toBe("<p style={{ color: 'blue' }}>Body</p>");
  });

  it('keeps each copy of a reused component on its own call site across a batch', () => {
    const source = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <section><Card title="Same" /><Card title="Same" /></section>];',
    ].join('\n');
    const first = source.indexOf('<Card');
    const column = (offset: number) => offset - source.lastIndexOf('\n', offset) - 1;
    const rename = (call: number, value: string): BatchEdit => ({
      ...edit(source, '<h3', [{ kind: 'set-text', value, prevText: 'Same' }]),
      instance: { calls: [`2:${column(call)}`], ordinal: 0 },
    });
    const result = applyEditBatch(source, [
      rename(first, 'A much longer title'),
      rename(source.indexOf('<Card', first + 1), 'Second'),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toContain('<Card title="A much longer title" /><Card title="Second" />');
  });

  it('does not reuse a text target found for another instance', () => {
    const source = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <section><p>Old</p><Card title="Same" /></section>];',
    ].join('\n');
    const call = source.indexOf('<Card');
    const column = call - source.lastIndexOf('\n', call) - 1;
    const stale = { line: 2, column: 0 };
    const result = applyEditBatch(source, [
      { ...stale, ops: [{ kind: 'set-text', value: 'Same', prevText: 'Old' }] },
      {
        ...stale,
        ops: [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }],
        instance: { calls: [`2:${column}`], ordinal: 0 },
      },
    ]);
    expect(result.source).toContain('<p>Same</p>');
  });

  it('keeps a call site passed in a later attribute when a style moves past it', () => {
    const source = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'const Frame = ({ footer }) => <div>{footer}</div>;',
      'export default [() => <Frame style={{ color: \'red\' }} footer={<Card title="Same" />} />];',
    ].join('\n');
    const call = source.indexOf('<Card');
    const column = call - source.lastIndexOf('\n', call) - 1;
    const result = applyEditBatch(source, [
      edit(source, '<Frame style', [style('color', 'blue')]),
      {
        ...edit(source, '<h3', [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }]),
        instance: { calls: [`3:${column}`], ordinal: 0 },
      },
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toContain(
      '<Frame footer={<Card title="Changed" />} style={{ color: \'blue\' }} />',
    );
  });

  it('fails a text edit whose call site an earlier edit removed', () => {
    const source = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <section><Card title="Same" /><Card title="Same" /></section>];',
    ].join('\n');
    const call = source.indexOf('<Card');
    const column = call - source.lastIndexOf('\n', call) - 1;
    const result = applyEditBatch(source, [
      { line: 2, column, ops: [{ kind: 'remove-element' }] },
      {
        ...edit(source, '<h3', [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }]),
        instance: { calls: [`2:${column}`], ordinal: 0 },
      },
    ]);
    expect(result.results).toEqual([
      { ok: true },
      { ok: false, error: 'target was removed by an earlier edit' },
    ]);
    expect(result.source).toContain('<section><Card title="Same" /></section>');
  });
  it('refuses a stale instance text edit before falling back to matching text', () => {
    const source = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <section><p>Same</p><Card title="Other" /></section>];',
    ].join('\n');
    const call = source.indexOf('<Card');
    const column = call - source.lastIndexOf('\n', call) - 1;
    const result = applyEditBatch(source, [
      {
        ...edit(source, '<h3', [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }]),
        instance: { calls: [`2:${column}`], ordinal: 0, stale: true },
      },
    ]);
    expect(result.results).toEqual([
      { ok: false, error: 'the slide changed since this text was selected; select it again' },
    ]);
    expect(result.source).toBe(source);
  });

  it('checks each hint against the source the batch started from', () => {
    const rows = (...ids: string[]) =>
      [
        `const rows = [${ids.map((id) => `{ id: '${id}', title: 'Same' }`).join(', ')}];`,
        'const Card = ({ title }) => <h3>{title}</h3>;',
        "export default [() => <section style={{ color: 'red' }}>{rows.map((row) => <Card key={row.id} {...row} />)}</section>];",
      ].join('\n');
    const rendered = rows('A', 'B', 'C');
    const call = rendered.indexOf('<Card');
    const column = call - rendered.lastIndexOf('\n', call) - 1;
    const batch = (source: string): BatchEdit[] => [
      edit(source, '<section', [style('color', 'blue')]),
      {
        ...edit(source, '<h3', [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }]),
        instance: { calls: [`3:${column}`], ordinal: 1, revision: sourceRevision(rendered) },
      },
    ];
    const current = applyEditBatch(rendered, batch(rendered));
    expect(current.results).toEqual([{ ok: true }, { ok: true }]);
    expect(current.source).toContain("{ id: 'B', title: 'Changed' }");

    // Saved before the client heard that row A was deleted.
    const saved = rows('B', 'C');
    const raced = applyEditBatch(saved, batch(saved));
    expect(raced.results[1]).toEqual({
      ok: false,
      error: 'the slide changed since this text was selected; select it again',
    });
    expect(raced.source).not.toContain('Changed');
  });
});
