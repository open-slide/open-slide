import { type Page, pageNotes, type SlideModule } from './sdk';

type EditorDeck = Pick<SlideModule, 'default' | 'notes'> & {
  slideId: string;
  sharedPages: Set<Page>;
};

export const NEW_PAGE = -1;
const PendingPage: Page = () => null;

export function editorDeck(slideId: string, slide: SlideModule | null): EditorDeck {
  const pages = slide?.default ?? [];
  const seen = new Set<Page>();
  const sharedPages = new Set<Page>();
  for (const page of pages) {
    if (seen.has(page)) sharedPages.add(page);
    seen.add(page);
  }
  return { slideId, default: pages, notes: slide?.notes, sharedPages };
}

export function applyPageOrder(deck: EditorDeck, order: number[]): EditorDeck {
  const { notes } = deck;
  return {
    // An optimistic duplicate reuses the original component until its own declaration loads.
    ...deck,
    default: order.map((i) => deck.default[i] ?? PendingPage),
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
