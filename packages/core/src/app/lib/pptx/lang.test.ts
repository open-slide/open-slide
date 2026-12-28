import { describe, expect, it } from 'vitest';
import { langOf } from './measure';

type FakeEl = { lang: string | null; parent: FakeEl | null };

function el(lang: string | null, parent: FakeEl | null): FakeEl {
  return { lang, parent };
}

function asElement(e: FakeEl): Element {
  return {
    closest: () => {
      for (let cur: FakeEl | null = e; cur; cur = cur.parent) {
        if (cur.lang !== null) return asElement(cur);
      }
      return null;
    },
    contains: (other: Element) => {
      const target = (other as unknown as { fake: FakeEl }).fake;
      for (let cur: FakeEl | null = target; cur; cur = cur.parent) if (cur === e) return true;
      return false;
    },
    getAttribute: () => e.lang,
    fake: e,
  } as unknown as Element;
}

function textIn(parent: FakeEl): Text {
  return { parentElement: asElement(parent) } as unknown as Text;
}

describe('langOf', () => {
  const body = el('de-DE', null);
  const frame = el(null, body);

  it('uses the nearest lang inside the page', () => {
    const page = el('fr-FR', frame);
    expect(langOf(textIn(el(null, page)), asElement(frame))).toBe('fr-FR');
  });

  it('ignores a lang set outside the page', () => {
    expect(langOf(textIn(el(null, frame)), asElement(frame))).toBeNull();
  });
});
