import { describe, expect, it } from 'vitest';
import type { PageSection } from '../lib/sections.ts';
import { buildRailLayout, rowOfPage, rowRangeAt, visiblePages } from './thumbnail-rail-rows.ts';

const sections: PageSection[] = [
  { title: 'A', start: 1, end: 3 },
  { title: 'B', start: 3, end: 5 },
];

function layout(collapsed: number[] = [], count = 5, list: PageSection[] = sections) {
  return buildRailLayout({
    pageCount: count,
    sections: list,
    collapsed: new Set(collapsed),
    rowHeight: 100,
    headerHeight: 30,
  });
}

describe('buildRailLayout', () => {
  it('stacks pages at fixed steps when the deck has no sections', () => {
    const plain = layout([], 3, []);
    expect(plain.rows.map((r) => r.top)).toEqual([0, 100, 200]);
    expect(plain.height).toBe(300);
    expect(plain.pageRow).toEqual([0, 1, 2]);
  });

  it('puts a header above the first page of each section', () => {
    const l = layout();
    expect(l.rows.map((r) => (r.kind === 'page' ? r.index : `§${r.section}`))).toEqual([
      0,
      '§0',
      1,
      2,
      '§1',
      3,
      4,
    ]);
    expect(l.rows.map((r) => r.top)).toEqual([0, 100, 130, 230, 330, 360, 460]);
    expect(l.height).toBe(560);
    expect(l.sectionRow).toEqual([1, 4]);
  });

  it('hides the pages of a collapsed section but keeps its header', () => {
    const l = layout([0]);
    expect(l.pageRow).toEqual([0, -1, -1, 3, 4]);
    expect(l.height).toBe(100 + 30 + 30 + 200);
    expect(visiblePages(l)).toEqual([0, 3, 4]);
  });

  it('stands in a collapsed page with its section header', () => {
    const l = layout([1]);
    expect(rowOfPage(l, 1, 4)).toBe(l.sectionRow[1]);
    expect(rowOfPage(l, 0, 2)).toBe(l.pageRow[2]);
  });
});

describe('rowRangeAt', () => {
  it('matches the fixed-step range for a plain deck', () => {
    const plain = layout([], 20, []);
    expect(rowRangeAt(plain, 250, 300, 2)).toEqual({ start: 0, end: 8 });
    expect(rowRangeAt(plain, 1000, 300, 2)).toEqual({ start: 8, end: 16 });
  });

  it('finds rows of mixed heights', () => {
    const l = layout();
    expect(rowRangeAt(l, 140, 50, 0)).toEqual({ start: 2, end: 3 });
  });

  it('clamps to the list', () => {
    expect(rowRangeAt(layout([], 0, []), 0, 300, 2)).toEqual({ start: 0, end: 0 });
    expect(rowRangeAt(layout(), 10_000, 300, 1)).toEqual({ start: 5, end: 7 });
  });
});
