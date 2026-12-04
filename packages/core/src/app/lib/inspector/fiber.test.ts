import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { findSlideSource, instanceTrail } from './fiber.ts';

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

describe('instanceTrail', () => {
  type TrailFiber = {
    return: TrailFiber | null;
    child?: TrailFiber | null;
    sibling?: TrailFiber | null;
    alternate?: TrailFiber | null;
    index?: number;
    type?: unknown;
    stateNode?: unknown;
    memoizedProps?: Record<string, unknown>;
  };

  const node = (type: unknown, props: Record<string, unknown>, index = 0): TrailFiber => ({
    return: null,
    type,
    index,
    memoizedProps: props,
  });

  function link(parent: TrailFiber, ...children: TrailFiber[]) {
    parent.child = children[0] ?? null;
    children.forEach((child, i) => {
      child.return = parent;
      child.sibling = children[i + 1] ?? null;
    });
  }

  const Card = () => null;

  it('lists host elements and component call sites from the element outwards', () => {
    const section = node('section', { 'data-slide-loc': '10:2' });
    const first = node(Card, { 'data-slide-site': '11:4' }, 0);
    const second = node(Card, { 'data-slide-site': '12:4' }, 1);
    const article = node('article', { 'data-slide-loc': '2:2' });
    const heading = node('h3', { 'data-slide-loc': '3:4' });
    link(section, first, second);
    link(second, article);
    link(article, heading);

    expect(instanceTrail(makeEl({ fiber: heading }) as unknown as Element)).toEqual([
      { line: 3, column: 4, index: 0 },
      { line: 2, column: 2, index: 0 },
      { line: 12, column: 4, index: 1 },
      { line: 10, column: 2, index: 0 },
    ]);
  });

  it('counts a memo wrapper and its component as one call site', () => {
    const section = node('section', { 'data-slide-loc': '10:2' });
    const filler = node('p', { 'data-slide-loc': '11:4' }, 0);
    const wrapper = node({ $$typeof: 'memo' }, { 'data-slide-site': '12:4' }, 1);
    const inner = node(Card, { 'data-slide-site': '12:4' }, 0);
    const heading = node('h3', { 'data-slide-loc': '3:4' });
    link(section, filler, wrapper);
    link(wrapper, inner);
    link(inner, heading);

    expect(instanceTrail(makeEl({ fiber: heading }) as unknown as Element)).toEqual([
      { line: 3, column: 4, index: 0 },
      { line: 12, column: 4, index: 1 },
      { line: 10, column: 2, index: 0 },
    ]);
  });

  it('reads the committed fiber when a return pointer leads to its stale twin', () => {
    const root: TrailFiber = { return: null, type: null };
    root.stateNode = { current: root };
    const moved = node(Card, { 'data-slide-site': '20:4' }, 2);
    const stale = node(Card, { 'data-slide-site': '12:4' }, 0);
    moved.alternate = stale;
    stale.alternate = moved;
    const heading = node('h3', { 'data-slide-loc': '3:4' });
    link(root, moved);
    link(moved, heading);
    stale.return = root;
    heading.return = stale;

    expect(instanceTrail(makeEl({ fiber: heading }) as unknown as Element)).toEqual([
      { line: 3, column: 4, index: 0 },
      { line: 20, column: 4, index: 2 },
    ]);
  });

  it('is empty for an element React does not own', () => {
    expect(instanceTrail(makeEl() as unknown as Element)).toEqual([]);
  });
});
