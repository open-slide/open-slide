import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { findInstanceRef, findSlideSource } from './fiber.ts';

class FakeHTMLElement {
  dataset: Record<string, string> = {};
  private closestSelf: FakeHTMLElement | null = null;
  setClosestSelfForSlideLoc() {
    this.closestSelf = this;
  }
  closest(selector: string): FakeHTMLElement | null {
    if (selector === '[data-slide-loc]') return this.closestSelf;
    return null;
  }
}

type DebugSource = { fileName?: string; lineNumber?: number; columnNumber?: number };
type FakeFiber = {
  return: FakeFiber | null;
  stateNode?: unknown;
  _debugSource?: DebugSource;
};

function makeEl(opts: { slideLoc?: string; fiber?: FakeFiber } = {}): FakeHTMLElement {
  const el = new FakeHTMLElement();
  if (opts.slideLoc) {
    el.dataset.slideLoc = opts.slideLoc;
    el.setClosestSelfForSlideLoc();
  }
  if (opts.fiber) {
    (el as unknown as Record<string, FakeFiber>).__reactFiber$test = opts.fiber;
  }
  return el;
}

function makeFiber(opts: {
  fileName?: string;
  line?: number;
  column?: number;
  host?: boolean;
  parent?: FakeFiber | null;
}): FakeFiber {
  const source: DebugSource | undefined =
    opts.fileName !== undefined
      ? { fileName: opts.fileName, lineNumber: opts.line, columnNumber: opts.column }
      : undefined;
  return {
    return: opts.parent ?? null,
    stateNode: opts.host ? new FakeHTMLElement() : undefined,
    _debugSource: source,
  };
}

beforeAll(() => {
  vi.stubGlobal('HTMLElement', FakeHTMLElement);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('findSlideSource primary path', () => {
  it('reads line:column from data-slide-loc', () => {
    const el = makeEl({ slideLoc: '42:7' });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(42);
    expect(hit?.column).toBe(7);
    expect(hit?.anchor).toBe(el as unknown as HTMLElement);
  });
});

describe('findSlideSource fallback', () => {
  it('matches a POSIX fileName', () => {
    const fiber = makeFiber({
      fileName: '/repo/slides/cover/index.tsx',
      line: 10,
      column: 4,
      host: true,
    });
    const el = makeEl({ fiber });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(10);
    expect(hit?.column).toBe(4);
  });

  it('matches a Windows-backslash fileName', () => {
    const fiber = makeFiber({
      fileName: 'C:\\repo\\slides\\cover\\index.tsx',
      line: 11,
      column: 2,
      host: true,
    });
    const el = makeEl({ fiber });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(11);
    expect(hit?.column).toBe(2);
  });

  it('matches a fileName carrying an HMR ?t= query', () => {
    const fiber = makeFiber({
      fileName: '/repo/slides/cover/index.tsx?t=1700000000000',
      line: 12,
      column: 0,
      host: true,
    });
    const el = makeEl({ fiber });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(12);
  });

  it('matches a Windows fileName with an HMR query', () => {
    const fiber = makeFiber({
      fileName: 'C:\\repo\\slides\\cover\\index.tsx?t=1700000000000',
      line: 13,
      column: 1,
      host: true,
    });
    const el = makeEl({ fiber });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(13);
    expect(hit?.column).toBe(1);
  });

  it('returns null when the fiber fileName points at a different slideId', () => {
    const fiber = makeFiber({
      fileName: '/repo/slides/other/index.tsx',
      line: 10,
      column: 4,
      host: true,
    });
    const el = makeEl({ fiber });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).toBeNull();
  });

  it('walks up the fiber chain until it finds a matching source', () => {
    const parent = makeFiber({
      fileName: '/repo/slides/cover/index.tsx',
      line: 99,
      column: 3,
      host: true,
    });
    const leaf = makeFiber({ parent, host: true });
    const el = makeEl({ fiber: leaf });
    const hit = findSlideSource(el as unknown as HTMLElement, 'cover');
    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(99);
    expect(hit?.column).toBe(3);
  });
});

describe('findInstanceRef', () => {
  type Rendered = { el: FakeHTMLElement; peers: FakeHTMLElement[] };

  function render(loc: string, calls: string[], page: Rendered['peers']): FakeHTMLElement {
    let fiber: Record<string, unknown> | null = null;
    for (const call of [...calls].reverse()) {
      fiber = { type: () => null, memoizedProps: { 'data-slide-call': call }, return: fiber };
    }
    const el = new FakeHTMLElement();
    el.dataset.slideLoc = loc;
    (el as unknown as Record<string, unknown>).__reactFiber$test = {
      type: 'h3',
      // A component that spreads its props onto the element leaves the call here too.
      memoizedProps: { 'data-slide-call': 'spread' },
      return: fiber,
    };
    (el as unknown as { closest: (selector: string) => unknown }).closest = (selector) =>
      selector === '[data-osd-current-page]' ? { querySelectorAll: () => page } : null;
    page.push(el);
    return el;
  }

  it('lists the call sites around an element, innermost first', () => {
    const el = render('3:4', ['12:6', '30:2'], []);
    expect(findInstanceRef(el as unknown as HTMLElement).calls).toEqual(['12:6', '30:2']);
  });

  it('counts only the copies the same call sites rendered before it', () => {
    const page: FakeHTMLElement[] = [];
    render('3:4', ['9:4'], page);
    render('3:4', ['14:6'], page);
    const second = render('3:4', ['14:6'], page);
    expect(findInstanceRef(second as unknown as HTMLElement)).toEqual({
      calls: ['14:6'],
      ordinal: 1,
    });
  });

  it('names the source revision the element was rendered from', () => {
    const el = render('3:4', ['9:4'], []);
    const stamped = { dataset: { slideRev: 'abc123' } };
    const closest = (el as unknown as { closest: (selector: string) => unknown }).closest;
    (el as unknown as { closest: (selector: string) => unknown }).closest = (selector) =>
      selector === '[data-slide-rev]' ? stamped : closest(selector);
    expect(findInstanceRef(el as unknown as HTMLElement)).toEqual({
      calls: ['9:4'],
      ordinal: 0,
      revision: 'abc123',
    });
  });
});
