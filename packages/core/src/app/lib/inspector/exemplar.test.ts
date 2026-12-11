import { describe, expect, it } from 'vitest';
import { exemplarText, pickExemplar } from './exemplar.ts';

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

describe('exemplarText', () => {
  it('joins the text of nested elements with single spaces', () => {
    expect(exemplarText(columns[2])).toBe('Three Third column');
  });

  it('collapses whitespace and skips empty text nodes', () => {
    expect(exemplarText(el(text('  a \n  b '), text('   '), el(text('c'))))).toBe('a b c');
  });

  it('caps the text at 200 characters', () => {
    expect(exemplarText(el(text('x'.repeat(500))))).toHaveLength(200);
  });
});

describe('pickExemplar', () => {
  it('picks the exemplar whose text matches the hint', () => {
    expect(pickExemplar(columns, 'Three Third column')).toBe(columns[2]);
  });

  it('falls back to the first exemplar without a hint', () => {
    expect(pickExemplar(columns, undefined)).toBe(columns[0]);
  });

  it('falls back to the first exemplar when the text has changed since', () => {
    expect(pickExemplar(columns, 'Three Old wording')).toBe(columns[0]);
  });

  it('returns null when nothing carries the loc', () => {
    expect(pickExemplar([], 'Three Third column')).toBeNull();
  });
});
