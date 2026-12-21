import { type Page, pageNotes, type SlideModule } from './sdk';

type EditorDeck = Pick<SlideModule, 'default' | 'notes'> & {
  slideId: string;
  sharedPages: Set<Page>;
};

export const NEW_PAGE = -1;
const PendingPage: Page = () => null;

function sharedPagesIn(pages: Page[], candidates?: Set<Page>) {
  const seen = new Set<Page>();
  const sharedPages = new Set<Page>();
  for (const page of pages) {
    if (candidates && !candidates.has(page)) continue;
    if (seen.has(page)) sharedPages.add(page);
    seen.add(page);
  }
  return sharedPages;
}

export function editorDeck(slideId: string, slide: SlideModule | null): EditorDeck {
  const pages = slide?.default ?? [];
  return { slideId, default: pages, notes: slide?.notes, sharedPages: sharedPagesIn(pages) };
}

export function applyPageOrder(deck: EditorDeck, order: number[]): EditorDeck {
  const { notes } = deck;
  const pages = order.map((i) => deck.default[i] ?? PendingPage);
  return {
    slideId: deck.slideId,
    default: pages,
    // A temporary duplicate reuses the original component but cannot introduce sharing.
    sharedPages: sharedPagesIn(pages, deck.sharedPages),
    notes: notes && order.map((i) => notes[i]),
  };
}

export function drawerNotes(deck: EditorDeck, index: number) {
  const page = deck.default[index];
  return {
    initial: pageNotes(deck, index),
    notesOwner: typeof page?.notes === 'string' ? page : undefined,
    shared: deck.sharedPages.has(page),
  };
}
