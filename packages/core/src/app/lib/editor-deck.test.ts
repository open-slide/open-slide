import { describe, expect, it } from 'vitest';
import { applyPageOrder, drawerNotes, editorDeck, NEW_PAGE } from './editor-deck';

describe('notes before the edited slide module reloads', () => {
  it('moves the initial text and save flag together when an anonymous page moves first', () => {
    const WithNotes = () => null;
    WithNotes.notes = 'speaker notes';
    const before = editorDeck('deck', { default: [WithNotes, () => null] });
    const moved = applyPageOrder(before, [1, 0]);

    expect(drawerNotes(moved, 0)).toEqual({ initial: undefined, hasOwnNotes: false });
    expect(drawerNotes(moved, 1)).toEqual({ initial: 'speaker notes', hasOwnNotes: true });
    expect(drawerNotes(before, 0)).toEqual({ initial: 'speaker notes', hasOwnNotes: true });
  });

  it('keeps legacy slots aligned across repeated pages and consecutive edits', () => {
    const Repeated = () => null;
    const WithNotes = () => null;
    WithNotes.notes = '';
    const before = editorDeck('deck', {
      default: [Repeated, WithNotes, Repeated],
      notes: ['intro', 'stale', 'outro'],
    });
    const moved = applyPageOrder(before, [2, 0, 1]);
    const edited = applyPageOrder(moved, [0, NEW_PAGE, 0, 2]);

    expect(drawerNotes(moved, 1)).toEqual({ initial: 'intro', hasOwnNotes: false });
    expect(drawerNotes(edited, 0)).toEqual({ initial: 'outro', hasOwnNotes: false });
    expect(drawerNotes(edited, 1)).toEqual({ initial: undefined, hasOwnNotes: false });
    expect(drawerNotes(edited, 2)).toEqual({ initial: 'outro', hasOwnNotes: false });
    expect(drawerNotes(edited, 3)).toEqual({ initial: '', hasOwnNotes: true });
  });
});
