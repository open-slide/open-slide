import { describe, expect, it } from 'vitest';
import { elementText, pickByText } from './element-text.ts';

type FakeNode = { nodeType: number; nodeValue: string | null; childNodes: FakeNode[] };

const text = (value: string): FakeNode => ({ nodeType: 3, nodeValue: value, childNodes: [] });
const el = (...children: FakeNode[]): FakeNode => ({
  nodeType: 1,
  nodeValue: null,
  childNodes: children,
});

// Three columns rendered by one `.map`, as in
// `{COLUMNS.map((c) => <div><h3>{c.title}</h3><p>{c.body}</p></div>)}`.
const columns = [
  el(el(text('One')), el(text('First column'))),
  el(el(text('Two')), el(text('Second column'))),
  el(el(text('Three')), el(text('Third column'))),
];

describe('elementText', () => {
  it('joins the text of nested elements with single spaces', () => {
    expect(elementText(columns[2])).toBe('Three Third column');
  });

  it('collapses whitespace and skips empty text nodes', () => {
    expect(elementText(el(text('  a \n  b '), text('   '), el(text('c'))))).toBe('a b c');
  });

  it('caps the text at 200 characters', () => {
    expect(elementText(el(text('x'.repeat(500))))).toHaveLength(200);
  });
});

describe('pickByText', () => {
  it('picks the element whose text matches the hint', () => {
    expect(pickByText(columns, 'Three Third column')).toBe(columns[2]);
  });

  it('falls back to the first element without a hint', () => {
    expect(pickByText(columns, undefined)).toBe(columns[0]);
  });

  it('falls back to the first element when the text has changed since', () => {
    expect(pickByText(columns, 'Three Old wording')).toBe(columns[0]);
  });

  it('returns null when nothing carries the loc', () => {
    expect(pickByText([], 'Three Third column')).toBeNull();
  });
});
