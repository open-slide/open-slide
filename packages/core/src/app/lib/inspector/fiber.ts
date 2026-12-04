export type SlideSourceHit = {
  line: number;
  column: number;
  anchor: HTMLElement;
};

export type FindSlideSourceOptions = {
  // Visual editor uses this: skip component-invocation JSX (`<MyComp/>`)
  // since most components don't forward `style`. Comments leave it off
  // so any JSX can be annotated.
  hostOnly?: boolean;
};

type FiberLike = {
  return: FiberLike | null;
  child?: FiberLike | null;
  sibling?: FiberLike | null;
  alternate?: FiberLike | null;
  index?: number;
  type?: unknown;
  stateNode?: unknown;
  _debugSource?: { fileName?: string; lineNumber?: number; columnNumber?: number };
  memoizedProps?: {
    __source?: { fileName?: string; lineNumber?: number; columnNumber?: number };
    'data-slide-loc'?: unknown;
    'data-slide-site'?: unknown;
  } | null;
  _debugOwner?: { type?: unknown } | null;
};

function getFiber(el: Element): FiberLike | null {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  if (!key) return null;
  return (el as unknown as Record<string, FiberLike>)[key] ?? null;
}

function getSource(fiber: FiberLike) {
  return fiber._debugSource ?? fiber.memoizedProps?.__source;
}

// `_debugSource.fileName` may carry Vite's HMR query (`?t=…`) and, on
// Windows, backslash separators. Both break the naive `endsWith` match.
function normalizeDebugFileName(fileName: string): string {
  return fileName.split(/[?#]/)[0].replace(/\\/g, '/');
}

export function findSlideSource(
  el: HTMLElement,
  slideId: string,
  opts?: FindSlideSourceOptions,
): SlideSourceHit | null {
  // Primary path: the `data-slide-loc` attribute injected by the
  // loc-tags Vite plugin. Immune to HMR-stale fiber state.
  const tagged = el.closest<HTMLElement>('[data-slide-loc]');
  if (tagged) {
    const loc = tagged.dataset.slideLoc;
    if (loc) {
      const idx = loc.indexOf(':');
      if (idx > 0) {
        const line = Number(loc.slice(0, idx));
        const column = Number(loc.slice(idx + 1));
        if (Number.isFinite(line) && Number.isFinite(column)) {
          return { line, column, anchor: tagged };
        }
      }
    }
  }

  // Fallback for JSX rendered from imported component files (which the
  // loc-tags plugin doesn't transform).
  const needle = `/slides/${slideId}/index.tsx`;
  let fiber = getFiber(el);
  let anchor: HTMLElement = el;
  while (fiber) {
    const src = getSource(fiber);
    const isHost = fiber.stateNode instanceof HTMLElement;
    if (
      src?.fileName &&
      normalizeDebugFileName(src.fileName).endsWith(needle) &&
      src.lineNumber &&
      (!opts?.hostOnly || isHost)
    ) {
      return {
        line: src.lineNumber,
        column: src.columnNumber ?? 0,
        anchor: isHost ? (fiber.stateNode as HTMLElement) : anchor,
      };
    }
    if (isHost) {
      anchor = fiber.stateNode as HTMLElement;
    }
    fiber = fiber.return;
  }
  return null;
}

// The component whose render produced this element's JSX — dev builds only.
export function jsxOwnerType(el: Element): unknown {
  return getFiber(el)?._debugOwner?.type;
}

// One located ancestor of an element, innermost first: a host element by its
// `data-slide-loc` or a component call site by its `data-slide-site`, with its
// position among its siblings.
export type TrailStep = { line: number; column: number; index: number };

const MAX_TRAIL = 64;

function parseLoc(value: unknown): { line: number; column: number } | null {
  if (typeof value !== 'string') return null;
  const [line, column] = value.split(':').map(Number);
  return Number.isInteger(line) && Number.isInteger(column) ? { line, column } : null;
}

// A `return` pointer can lead to a fiber's stale alternate, whose props and
// index predate the last render, so each level is re-read from its committed
// parent.
function committedChain(fiber: FiberLike): FiberLike[] {
  const chain: FiberLike[] = [];
  for (let node: FiberLike | null = fiber; node; node = node.return) chain.push(node);
  const top = chain[chain.length - 1];
  const current = (top.stateNode as { current?: FiberLike } | null)?.current;
  if (!current || (current !== top && current !== top.alternate)) return chain;
  const committed: FiberLike[] = [current];
  for (let depth = chain.length - 2; depth >= 0; depth--) {
    const wanted = chain[depth];
    let match: FiberLike | null = null;
    for (let child = committed[0].child; child; child = child.sibling) {
      if (child === wanted || child === wanted.alternate) {
        match = child;
        break;
      }
    }
    if (!match) return chain;
    committed.unshift(match);
  }
  return committed;
}

export function instanceTrail(el: Element): TrailStep[] {
  const fiber = getFiber(el);
  if (!fiber) return [];
  const steps: TrailStep[] = [];
  let lastSite: string | null = null;
  for (const node of committedChain(fiber)) {
    const host = typeof node.type === 'string';
    const raw = node.memoizedProps?.[host ? 'data-slide-loc' : 'data-slide-site'];
    const loc = parseLoc(raw);
    if (!loc) continue;
    // `memo` yields two fibers for one call site; the outer one holds the index.
    if (!host && raw === lastSite) {
      steps[steps.length - 1].index = node.index ?? 0;
      continue;
    }
    lastSite = host ? null : (raw as string);
    steps.push({ ...loc, index: node.index ?? 0 });
    if (steps.length === MAX_TRAIL) break;
  }
  return steps;
}
