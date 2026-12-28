import { describe, expect, it } from 'vitest';
import type { Page } from './sdk.ts';
import {
  adjacentPresentedIndex,
  firstPresentedIndex,
  lastPresentedIndex,
  presentedPageNumbers,
  skippedPages,
} from './skip.ts';

function page(skip?: boolean): Page {
  const p: Page = () => null;
  if (skip !== undefined) p.skip = skip;
  return p;
}

describe('skippedPages', () => {
  it('reads the skip flag off each page', () => {
    expect(skippedPages([page(), page(true), page(false), page(true)])).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it('only trusts a literal true', () => {
    const p = page();
    (p as { skip?: unknown }).skip = 'yes';
    expect(skippedPages([p, page()])).toEqual([false, false]);
  });

  it('plays every page when every page is skipped', () => {
    expect(skippedPages([page(true), page(true)])).toEqual([false, false]);
    expect(skippedPages([])).toEqual([]);
  });
});

describe('adjacentPresentedIndex', () => {
  const skipped = [false, true, true, false, true];

  it('steps over skipped pages in either direction', () => {
    expect(adjacentPresentedIndex(skipped, 0, 1)).toBe(3);
    expect(adjacentPresentedIndex(skipped, 3, -1)).toBe(0);
  });

  it('returns null past the last presented page', () => {
    expect(adjacentPresentedIndex(skipped, 3, 1)).toBeNull();
    expect(adjacentPresentedIndex(skipped, 0, -1)).toBeNull();
  });

  it('leaves a skipped page the user jumped to', () => {
    expect(adjacentPresentedIndex(skipped, 2, 1)).toBe(3);
    expect(adjacentPresentedIndex(skipped, 2, -1)).toBe(0);
    expect(adjacentPresentedIndex(skipped, 4, 1)).toBeNull();
  });
});

describe('first / last presented page', () => {
  it('skips leading and trailing skipped pages', () => {
    expect(firstPresentedIndex([true, true, false, false, true])).toBe(2);
    expect(lastPresentedIndex([true, true, false, false, true])).toBe(3);
  });

  it('falls back to the deck ends', () => {
    expect(firstPresentedIndex([])).toBe(0);
    expect(lastPresentedIndex([])).toBe(0);
    expect(lastPresentedIndex([false, false])).toBe(1);
  });
});

describe('presentedPageNumbers', () => {
  it('matches page positions when nothing is skipped', () => {
    expect(presentedPageNumbers([false, false, false])).toEqual([
      { current: 1, total: 3 },
      { current: 2, total: 3 },
      { current: 3, total: 3 },
    ]);
  });

  it('counts presented pages only', () => {
    expect(presentedPageNumbers([false, true, false, true, false])).toEqual([
      { current: 1, total: 3 },
      { current: 1, total: 3 },
      { current: 2, total: 3 },
      { current: 2, total: 3 },
      { current: 3, total: 3 },
    ]);
  });

  it('numbers a leading skipped page 1', () => {
    expect(presentedPageNumbers([true, false])).toEqual([
      { current: 1, total: 1 },
      { current: 1, total: 1 },
    ]);
  });
});
