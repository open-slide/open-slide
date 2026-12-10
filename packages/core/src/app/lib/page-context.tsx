import { type Context, createContext, type PropsWithChildren, useContext, useMemo } from 'react';
import type { Page } from './sdk';
import { type PresentedPageNumber, presentedPageNumbers, skippedPages } from './skip';

type SlidePageContextValue = {
  index: number;
  total: number;
  number: PresentedPageNumber;
};

// Stored on globalThis so dev (src) and published (dist) copies of this module
// share one context instance — otherwise the provider writes to one context and
// the hook reads from another, and `useSlidePageNumber` always sees null.
const GLOBAL_KEY = '__open_slide_page_context__';
type GlobalWithCtx = typeof globalThis & {
  [GLOBAL_KEY]?: Context<SlidePageContextValue | null>;
};
const g = globalThis as GlobalWithCtx;
if (!g[GLOBAL_KEY]) {
  g[GLOBAL_KEY] = createContext<SlidePageContextValue | null>(null);
}
const SlidePageContext = g[GLOBAL_KEY];

const numberingCache = new WeakMap<readonly Page[], PresentedPageNumber[] | null>();

function presentedNumbering(pages: readonly Page[]): PresentedPageNumber[] | null {
  let numbering = numberingCache.get(pages);
  if (numbering === undefined) {
    const skipped = skippedPages(pages);
    numbering = skipped.some(Boolean) ? presentedPageNumbers(skipped) : null;
    numberingCache.set(pages, numbering);
  }
  return numbering;
}

// Pass the deck's `pages` wherever the deck plays in order (editor, present
// mode, presenter, embed) so page numbers count presented pages only. Exports
// omit it: they contain every page and number them all.
export function SlidePageProvider({
  index,
  total,
  pages,
  children,
}: PropsWithChildren<{ index: number; total: number; pages?: readonly Page[] }>) {
  const value = useMemo(
    () => ({
      index,
      total,
      number: (pages && presentedNumbering(pages)?.[index]) ?? { current: index + 1, total },
    }),
    [index, total, pages],
  );
  return <SlidePageContext.Provider value={value}>{children}</SlidePageContext.Provider>;
}

export function useSlidePageIndex(): number | undefined {
  return useContext(SlidePageContext)?.index;
}

export function useSlidePageNumber(): { current: number; total: number } {
  const ctx = useContext(SlidePageContext);
  if (!ctx) {
    throw new Error(
      'useSlidePageNumber must be called from a slide page rendered by @open-slide/core',
    );
  }
  return ctx.number;
}
