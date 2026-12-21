import { type Page, pageNotes, type SlideModule } from './sdk';

type EditorDeck = Pick<SlideModule, 'default' | 'notes'> & { slideId: string };

export const NEW_PAGE = -1;
const PendingPage: Page = () => null;

export function editorDeck(slideId: string, slide: SlideModule | null): EditorDeck {
  return { slideId, default: slide?.default ?? [], notes: slide?.notes };
}

export function applyPageOrder(deck: EditorDeck, order: number[]): EditorDeck {
  const { notes } = deck;
  return {
    slideId: deck.slideId,
    default: order.map((i) => deck.default[i] ?? PendingPage),
    notes: notes && order.map((i) => notes[i]),
  };
}

export function drawerNotes(deck: EditorDeck, index: number) {
  return {
    initial: pageNotes(deck, index),
    hasOwnNotes: typeof deck.default[index]?.notes === 'string',
  };
}
