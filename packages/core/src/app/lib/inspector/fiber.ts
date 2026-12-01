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
  type?: unknown;
  stateNode?: unknown;
  _debugSource?: { fileName?: string; lineNumber?: number; columnNumber?: number };
  memoizedProps?: {
    __source?: { fileName?: string; lineNumber?: number; columnNumber?: number };
    'data-slide-call'?: unknown;
  };
  _debugOwner?: { type?: unknown } | null;
};

// Which rendering of shared JSX an element is: the component call sites
// around it (innermost first), its position among the elements those same
// calls rendered from one source location, and the source revision rendered.
export type InstanceRef = { calls: string[]; ordinal: number; stale?: boolean; revision?: string };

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

function callChain(el: Element): string[] {
  const calls: string[] = [];
  for (let fiber = getFiber(el); fiber; fiber = fiber.return) {
    // A host element only carries the prop when a component spread it there.
    if (typeof fiber.type === 'string') continue;
    const call = fiber.memoizedProps?.['data-slide-call'];
    if (typeof call === 'string' && calls.at(-1) !== call) calls.push(call);
  }
  return calls;
}

export function findInstanceRef(el: HTMLElement): InstanceRef {
  const calls = callChain(el);
  const loc = el.dataset.slideLoc;
  const scope = el.closest('[data-osd-current-page]') ?? el.closest('[data-inspector-root]');
  let ordinal = 0;
  if (loc && scope) {
    const chain = calls.join(' ');
    for (const peer of scope.querySelectorAll(`[data-slide-loc="${loc}"]`)) {
      if (peer === el) break;
      if (callChain(peer).join(' ') === chain) ordinal += 1;
    }
  }
  const revision = el.closest<HTMLElement>('[data-slide-rev]')?.dataset.slideRev;
  return revision ? { calls, ordinal, revision } : { calls, ordinal };
}

// The component whose render produced this element's JSX — dev builds only.
export function jsxOwnerType(el: Element): unknown {
  return getFiber(el)?._debugOwner?.type;
}
