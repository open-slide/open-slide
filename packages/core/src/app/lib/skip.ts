import type { Page } from './sdk';

// A deck where every page is skipped would have nothing to present, so it is
// played as if none were.
export function skippedPages(pages: readonly Page[]): boolean[] {
  const skipped = pages.map((page) => page?.skip === true);
  return skipped.length > 0 && skipped.every(Boolean) ? skipped.map(() => false) : skipped;
}

export function adjacentPresentedIndex(
  skipped: readonly boolean[],
  from: number,
  direction: 1 | -1,
): number | null {
  for (let i = from + direction; i >= 0 && i < skipped.length; i += direction) {
    if (!skipped[i]) return i;
  }
  return null;
}

export function firstPresentedIndex(skipped: readonly boolean[]): number {
  return adjacentPresentedIndex(skipped, -1, 1) ?? 0;
}

export function lastPresentedIndex(skipped: readonly boolean[]): number {
  return adjacentPresentedIndex(skipped, skipped.length, -1) ?? Math.max(0, skipped.length - 1);
}

export type PresentedPageNumber = { current: number; total: number };

// Numbers count presented pages only. A skipped page shows the number of the
// presented page before it, so jumping to one mid-talk doesn't announce the
// number of the page that comes next.
export function presentedPageNumbers(skipped: readonly boolean[]): PresentedPageNumber[] {
  let total = 0;
  for (const s of skipped) if (!s) total += 1;
  let shown = 0;
  return skipped.map((s) => {
    if (!s) shown += 1;
    return { current: Math.max(1, shown), total };
  });
}
