import { type Page, pageNotes, type SlideModule } from './sdk';

type EditorDeck = Pick<SlideModule, 'default' | 'notes'> & {
  slideId: string;
  shared: boolean[];
};

export const NEW_PAGE = -1;
const PendingPage: Page = () => null;

function sharedPagesIn(pages: (Page | undefined)[]) {
  const seen = new Set<Page>();
  const sharedPages = new Set<Page>();
  for (const page of pages) {
    if (!page) continue;
    if (seen.has(page)) sharedPages.add(page);
    seen.add(page);
  }
  return pages.map((page) => !!page && sharedPages.has(page));
}

export function editorDeck(slideId: string, slide: SlideModule | null): EditorDeck {
  const pages = slide?.default ?? [];
  return { slideId, default: pages, notes: slide?.notes, shared: sharedPagesIn(pages) };
}

export function applyPageOrder(deck: EditorDeck, order: number[]): EditorDeck {
  const { notes } = deck;
  const pages = order.map((i) => deck.default[i] ?? PendingPage);
  // A temporary copy renders the same component but has its own declaration on disk.
  const seen = new Set<number>();
  const originals = order.map((i) => {
    if (!deck.shared[i] || seen.has(i)) return undefined;
    seen.add(i);
    return deck.default[i];
  });
  return {
    slideId: deck.slideId,
    default: pages,
    shared: sharedPagesIn(originals),
    notes: notes && order.map((i) => notes[i]),
  };
}

export function drawerNotes(deck: EditorDeck, index: number) {
  const page = deck.default[index];
  return {
    initial: pageNotes(deck, index),
    notesOwner: typeof page?.notes === 'string' ? page : undefined,
    shared: deck.shared[index] ?? false,
  };
}
