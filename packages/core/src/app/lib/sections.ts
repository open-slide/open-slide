import type { Page } from './sdk';

export type PageSection = {
  title: string;
  // First page of the section, and the page after its last.
  start: number;
  end: number;
};

// A section starts at each page that carries a `section` title and runs until
// the next one. Pages before the first title belong to no section.
export function pageSections(pages: readonly Page[]): PageSection[] {
  const sections: PageSection[] = [];
  for (let i = 0; i < pages.length; i++) {
    const title = pages[i]?.section;
    if (typeof title !== 'string') continue;
    const previous = sections.at(-1);
    if (previous) previous.end = i;
    sections.push({ title: title.trim(), start: i, end: pages.length });
  }
  return sections;
}

export function sectionIndexOf(sections: readonly PageSection[], page: number): number {
  for (let s = sections.length - 1; s >= 0; s--) {
    if (page >= sections[s].start) return page < sections[s].end ? s : -1;
  }
  return -1;
}

// Identifies a section across edits by its title and how many sections before
// it share that title, so collapsing survives pages being added above it.
export function sectionKeys(sections: readonly PageSection[]): string[] {
  const seen = new Map<string, number>();
  return sections.map(({ title }) => {
    const n = seen.get(title) ?? 0;
    seen.set(title, n + 1);
    return `${n}:${title}`;
  });
}
