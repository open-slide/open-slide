import { describe, expect, it } from 'vitest';
import type { Page } from './sdk.ts';
import { pageSections, sectionIndexOf, sectionKeys } from './sections.ts';

function page(section?: string): Page {
  const p: Page = () => null;
  if (section !== undefined) p.section = section;
  return p;
}

describe('pageSections', () => {
  it('runs each section until the next title', () => {
    expect(pageSections([page(), page('Intro'), page(), page('Works'), page(), page()])).toEqual([
      { title: 'Intro', start: 1, end: 3 },
      { title: 'Works', start: 3, end: 6 },
    ]);
  });

  it('has no sections when no page carries a title', () => {
    expect(pageSections([page(), page()])).toEqual([]);
  });

  it('ignores titles that are not strings', () => {
    const odd = page();
    (odd as { section?: unknown }).section = 3;
    expect(pageSections([page('A'), odd])).toEqual([{ title: 'A', start: 0, end: 2 }]);
  });
});

describe('sectionIndexOf', () => {
  const sections = pageSections([page(), page('A'), page(), page('B'), page()]);

  it('finds the section holding a page', () => {
    expect(sectionIndexOf(sections, 1)).toBe(0);
    expect(sectionIndexOf(sections, 2)).toBe(0);
    expect(sectionIndexOf(sections, 4)).toBe(1);
  });

  it('returns -1 for pages before the first section', () => {
    expect(sectionIndexOf(sections, 0)).toBe(-1);
  });
});

describe('sectionKeys', () => {
  it('tells repeated titles apart by occurrence', () => {
    const sections = pageSections([page('Q&A'), page('Demo'), page('Q&A')]);
    expect(sectionKeys(sections)).toEqual(['0:Q&A', '0:Demo', '1:Q&A']);
  });
});
