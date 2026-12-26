import type { PageSection } from '../lib/sections';

export type RailRow =
  | { kind: 'section'; section: number; top: number; height: number }
  | { kind: 'page'; index: number; top: number; height: number };

export type RailLayout = {
  rows: RailRow[];
  height: number;
  // Row of each page, or -1 while its section is collapsed.
  pageRow: number[];
  // Row of each section header.
  sectionRow: number[];
};

export function buildRailLayout({
  pageCount,
  sections,
  collapsed,
  rowHeight,
  headerHeight,
}: {
  pageCount: number;
  sections: readonly PageSection[];
  collapsed: ReadonlySet<number>;
  rowHeight: number;
  headerHeight: number;
}): RailLayout {
  const rows: RailRow[] = [];
  const pageRow: number[] = [];
  const sectionRow: number[] = [];
  let top = 0;
  let next = 0;
  for (let i = 0; i < pageCount; i++) {
    if (next < sections.length && sections[next].start === i) {
      sectionRow.push(rows.length);
      rows.push({ kind: 'section', section: next, top, height: headerHeight });
      top += headerHeight;
      next += 1;
    }
    // Sections run back to back, so a page after the first header is in the latest one.
    if (next > 0 && collapsed.has(next - 1)) {
      pageRow.push(-1);
      continue;
    }
    pageRow.push(rows.length);
    rows.push({ kind: 'page', index: i, top, height: rowHeight });
    top += rowHeight;
  }
  return { rows, height: top, pageRow, sectionRow };
}

// The row that stands for a page: its own, or its section's header when collapsed.
export function rowOfPage(layout: RailLayout, sectionOfPage: number, page: number): number {
  const row = layout.pageRow[page] ?? -1;
  if (row >= 0) return row;
  return layout.sectionRow[sectionOfPage] ?? -1;
}

export function visiblePages(layout: RailLayout): number[] {
  const pages: number[] = [];
  for (const row of layout.rows) if (row.kind === 'page') pages.push(row.index);
  return pages;
}

export type RowRange = { start: number; end: number };

// Rows overlapping [top, top + height), widened by `overscan` rows each side.
export function rowRangeAt(
  layout: RailLayout,
  top: number,
  height: number,
  overscan: number,
): RowRange {
  const { rows } = layout;
  if (rows.length === 0) return { start: 0, end: 0 };
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].top + rows[mid].height <= top) lo = mid + 1;
    else hi = mid;
  }
  let last = lo;
  const bottom = top + Math.max(1, height);
  while (last + 1 < rows.length && rows[last + 1].top <= bottom) last += 1;
  return {
    start: Math.max(0, lo - overscan),
    end: Math.min(rows.length, last + overscan + 1),
  };
}
