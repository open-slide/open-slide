import { describe, expect, it } from 'vitest';
import { applyPageOrder, drawerNotes, editorDeck, NEW_PAGE } from './editor-deck';

describe('notes before the edited slide module reloads', () => {
  it('moves the initial text and save flag together when an anonymous page moves first', () => {
    const WithNotes = () => null;
    WithNotes.notes = 'speaker notes';
    const before = editorDeck('deck', { default: [WithNotes, () => null] });
    const moved = applyPageOrder(before, [1, 0]);

    expect(drawerNotes(moved, 0)).toEqual({
      initial: undefined,
      notesOwner: undefined,
      shared: false,
    });
    expect(drawerNotes(moved, 1)).toEqual({
      initial: 'speaker notes',
      notesOwner: WithNotes,
      shared: false,
    });
    expect(drawerNotes(before, 0)).toEqual(drawerNotes(moved, 1));
  });

  it('does not treat a temporary duplicate as a shared component', () => {
    const Original = () => null;
    Original.notes = 'own';
    const before = editorDeck('deck', { default: [Original] });
    const duplicated = applyPageOrder(before, [0, 0]);
    expect(drawerNotes(duplicated, 1).shared).toBe(false);
  });

  it('separates copies from the original occurrences through reorder and deletion', () => {
    const A = () => null;
    A.notes = 'original';
    const before = editorDeck('deck', { default: [A, A, () => null] });
    const copied = applyPageOrder(before, [0, 0, 1, 2]);
    expect(copied.shared).toEqual([true, false, true, false]);
    const reordered = applyPageOrder(copied, [1, 2, 0, 3]);
    expect(reordered.shared).toEqual([false, true, true, false]);
    const removed = applyPageOrder(reordered, [2, 0, 3]);
    expect(drawerNotes(removed, 0).shared).toBe(false);
    expect(drawerNotes(removed, 1).shared).toBe(false);
    expect(before.shared).toEqual([true, true, false]);
  });

  it('drops sharing after deletion without changing the rollback deck or temporary copies', () => {
    const A = () => null;
    const B = () => null;
    A.notes = 'one';
    const before = editorDeck('deck', { default: [A, A, B] });
    const copied = applyPageOrder(before, [0, 1, 2, 2]);
    const removed = applyPageOrder(copied, [1, 2, 3]);
    expect(drawerNotes(removed, 0)).toEqual({ initial: 'one', notesOwner: A, shared: false });
    expect(drawerNotes(removed, 1).shared).toBe(false);
    expect(drawerNotes(copied, 1).shared).toBe(true);
    expect(drawerNotes(before, 0).shared).toBe(true);
  });

  it('keeps sharing while two original occurrences remain', () => {
    const A = () => null;
    const before = editorDeck('deck', { default: [A, A, A] });
    const removed = applyPageOrder(before, [2, 0]);
    expect(drawerNotes(removed, 0).shared).toBe(true);
  });

  it('detects shared components even when different expressions produce them', () => {
    const Shared = () => null;
    Shared.notes = 'shared';
    const tail = [Shared];
    const deck = editorDeck('deck', { default: [Shared, ...tail] });
    for (const index of [0, 1]) {
      expect(drawerNotes(deck, index)).toEqual({
        initial: 'shared',
        notesOwner: Shared,
        shared: true,
      });
    }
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

    expect(drawerNotes(moved, 1).initial).toBe('intro');
    expect(drawerNotes(edited, 0)).toEqual({
      initial: 'outro',
      notesOwner: undefined,
      shared: false,
    });
    expect(drawerNotes(edited, 1).initial).toBeUndefined();
    expect(drawerNotes(edited, 2)).toEqual(drawerNotes(edited, 0));
    expect(drawerNotes(edited, 3)).toEqual({ initial: '', notesOwner: WithNotes, shared: false });
  });
});
