import {
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { SlidePageProvider } from '../lib/page-context';
import type { Page } from '../lib/sdk';
import {
  type EntryDirection,
  type StepAggregate,
  type StepController,
  StepHost,
} from '../lib/step-context';
import {
  holdOpacity,
  type MorphTransition,
  resolveTransition,
  type SlideTransition,
  type TransitionPhase,
} from '../lib/transition';
import { SafePage } from './slide-error';

type Props = {
  pages: Page[];
  index: number;
  total: number;
  moduleTransition?: SlideTransition;
  disabled?: boolean;
  stepControllerRef?: MutableRefObject<StepController | null>;
  entryDirection?: EntryDirection;
  onStepAggregateChange?: (aggregate: StepAggregate) => void;
};

type Direction = 'forward' | 'backward';

const DEFAULT_EASING = 'cubic-bezier(.4, 0, .2, 1)';
const MORPH_ELEMENT_SELECTOR = '[data-osd-morph]';
const TEXT_FILL_COLOR_PROPERTY = '-webkit-text-fill-color';
const MORPH_VISUAL_PROPERTIES = [
  'opacity',
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'text-decoration-color',
  TEXT_FILL_COLOR_PROPERTY,
  '-webkit-text-stroke-color',
  'fill',
  'stroke',
] as const;
const BORDER_COLOR_PROPERTIES = [
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
] as const;
const BORDER_SIDE_PROPERTIES = [
  {
    width: 'borderTopWidth',
    style: 'borderTopStyle',
    color: 'borderTopColor',
    cssWidth: 'border-top-width',
    cssStyle: 'border-top-style',
    cssColor: 'border-top-color',
  },
  {
    width: 'borderRightWidth',
    style: 'borderRightStyle',
    color: 'borderRightColor',
    cssWidth: 'border-right-width',
    cssStyle: 'border-right-style',
    cssColor: 'border-right-color',
  },
  {
    width: 'borderBottomWidth',
    style: 'borderBottomStyle',
    color: 'borderBottomColor',
    cssWidth: 'border-bottom-width',
    cssStyle: 'border-bottom-style',
    cssColor: 'border-bottom-color',
  },
  {
    width: 'borderLeftWidth',
    style: 'borderLeftStyle',
    color: 'borderLeftColor',
    cssWidth: 'border-left-width',
    cssStyle: 'border-left-style',
    cssColor: 'border-left-color',
  },
] as const;
const INHERITED_VISUAL_PROPERTIES = new Set<string>([
  'color',
  'text-decoration-color',
  TEXT_FILL_COLOR_PROPERTY,
  '-webkit-text-stroke-color',
  'fill',
  'stroke',
]);

function runPhase(
  el: HTMLElement,
  phase: TransitionPhase | undefined,
  fallbackDuration: number,
  fallbackEasing: string,
): Animation | null {
  if (!phase) return null;
  return el.animate(phase.keyframes, {
    duration: phase.duration ?? fallbackDuration,
    easing: phase.easing ?? fallbackEasing,
    delay: phase.delay ?? 0,
    fill: 'both',
  });
}

type ResolvedMorphTransition = Required<MorphTransition>;

function resolveMorphTransition(
  morph: SlideTransition['morph'],
  fallbackDuration: number,
  fallbackEasing: string,
): ResolvedMorphTransition | null {
  if (!morph) return null;
  if (morph === true) {
    return { duration: fallbackDuration, easing: fallbackEasing, delay: 0 };
  }
  return {
    duration: morph.duration ?? fallbackDuration,
    easing: morph.easing ?? fallbackEasing,
    delay: morph.delay ?? 0,
  };
}

type LocalRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

function measureUntransformedClientRect(el: HTMLElement): DOMRect {
  const styles = getComputedStyle(el);
  if (!localTransform(styles)) return el.getBoundingClientRect();

  const value = el.style.getPropertyValue('transform');
  const priority = el.style.getPropertyPriority('transform');
  el.style.setProperty('transform', 'none', 'important');
  try {
    return el.getBoundingClientRect();
  } finally {
    if (value) el.style.setProperty('transform', value, priority);
    else el.style.removeProperty('transform');
  }
}

function measureLocalRect(el: HTMLElement, wrapper: HTMLElement, wrapperRect: DOMRect): LocalRect {
  const rect = measureUntransformedClientRect(el);
  const scaleX = wrapperRect.width / (wrapper.offsetWidth || wrapperRect.width || 1) || 1;
  const scaleY = wrapperRect.height / (wrapper.offsetHeight || wrapperRect.height || 1) || 1;
  return lineBoxRect(el, {
    left: (rect.left - wrapperRect.left) / scaleX,
    top: (rect.top - wrapperRect.top) / scaleY,
    width: rect.width / scaleX,
    height: rect.height / scaleY,
  });
}

const ATOMIC_INLINE_ELEMENTS = new Set([
  'img',
  'svg',
  'video',
  'canvas',
  'iframe',
  'embed',
  'object',
  'input',
  'button',
  'select',
  'textarea',
]);

// An inline's rect hugs its glyphs, but its absolutely positioned clone is blockified and lays
// the text out in a line-height box. Measure single-line inlines as that box so glyphs don't shift.
function lineBoxRect(el: HTMLElement, rect: LocalRect): LocalRect {
  const styles = getComputedStyle(el);
  const lineHeight = parsePx(styles.lineHeight);
  if (
    styles.display !== 'inline' ||
    styles.writingMode !== 'horizontal-tb' ||
    ATOMIC_INLINE_ELEMENTS.has(el.localName) ||
    lineHeight === null ||
    el.getClientRects().length > 1
  ) {
    return rect;
  }
  const insetY = ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width']
    .map((prop) => parsePx(styles.getPropertyValue(prop)) ?? 0)
    .reduce((sum, n) => sum + n, 0);
  const leading = lineHeight - (rect.height - insetY);
  return { ...rect, top: rect.top - leading / 2, height: rect.height + leading };
}

function hasUsableRect(rect: LocalRect): boolean {
  return rect.width > 0 && rect.height > 0;
}

function collectMorphElements(root: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  for (const el of root.querySelectorAll<HTMLElement>(MORPH_ELEMENT_SELECTOR)) {
    const id = el.dataset.osdMorph;
    if (id && !elements.has(id)) elements.set(id, el);
  }
  return elements;
}

function shouldSkipCopiedStyle(
  source: HTMLElement,
  styles: CSSStyleDeclaration,
  prop: string,
  preserveInheritedVisualStyle: boolean,
): boolean {
  if (prop === TEXT_FILL_COLOR_PROPERTY && styles.getPropertyValue(prop) === styles.color) {
    return true;
  }

  if (!preserveInheritedVisualStyle || !INHERITED_VISUAL_PROPERTIES.has(prop)) return false;

  const parent = source.parentElement;
  if (!parent) return false;

  const parentStyles = getComputedStyle(parent);
  return styles.getPropertyValue(prop) === parentStyles.getPropertyValue(prop);
}

function copyComputedStyles(
  source: HTMLElement,
  target: HTMLElement,
  preserveInheritedVisualStyle = false,
): void {
  const styles = getComputedStyle(source);
  for (let i = 0; i < styles.length; i++) {
    const prop = styles[i];
    if (shouldSkipCopiedStyle(source, styles, prop, preserveInheritedVisualStyle)) continue;
    target.style.setProperty(prop, styles.getPropertyValue(prop), styles.getPropertyPriority(prop));
  }

  const sourceChildren = source.querySelectorAll<HTMLElement>('*');
  const targetChildren = target.querySelectorAll<HTMLElement>('*');
  for (let i = 0; i < sourceChildren.length; i++) {
    const child = targetChildren[i];
    if (!child) continue;
    copyComputedStyles(sourceChildren[i], child, true);
  }
}

function cloneMorphElement(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  copyComputedStyles(source, clone);
  clone.removeAttribute('data-osd-morph');
  return clone;
}

function parsePx(value: string): number | null {
  const match = value.trim().match(/^(-?\d*\.?\d+)px$/);
  if (!match) return null;
  const n = Number.parseFloat(match[1]);
  return Number.isFinite(n) ? n : null;
}

function scaleRadius(value: string, scaleX: number, scaleY: number): string {
  const parts = value.trim().split(/\s+/);
  const x = parsePx(parts[0] ?? '');
  const y = parsePx(parts[1] ?? parts[0] ?? '');
  if (x === null || y === null) return value;
  const nextX = x / scaleX;
  const nextY = y / scaleY;
  return Math.abs(nextX - nextY) < 0.001 ? `${nextX}px` : `${nextX}px ${nextY}px`;
}

function radiusKeyframe(styles: CSSStyleDeclaration, scaleX = 1, scaleY = 1): Keyframe {
  return {
    borderTopLeftRadius: scaleRadius(styles.borderTopLeftRadius, scaleX, scaleY),
    borderTopRightRadius: scaleRadius(styles.borderTopRightRadius, scaleX, scaleY),
    borderBottomRightRadius: scaleRadius(styles.borderBottomRightRadius, scaleX, scaleY),
    borderBottomLeftRadius: scaleRadius(styles.borderBottomLeftRadius, scaleX, scaleY),
  };
}

function localTransform(styles: CSSStyleDeclaration): string {
  return styles.transform && styles.transform !== 'none' ? styles.transform : '';
}

function morphTransform(rect: LocalRect, scaleX: number, scaleY: number, local: string): string {
  return [`translate(${rect.left}px, ${rect.top}px)`, `scale(${scaleX}, ${scaleY})`, local]
    .filter(Boolean)
    .join(' ');
}

function morphTranslateTransform(rect: LocalRect, local: string): string {
  return [`translate(${rect.left}px, ${rect.top}px)`, local].filter(Boolean).join(' ');
}

// element.animate() silently drops kebab-case keys; keyframe properties must
// use their IDL camelCase names.
function keyframeProperty(css: string): string {
  return css.replace(/^-/, '').replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function visualStyleKeyframe(
  styles: CSSStyleDeclaration,
  opacity?: string,
  options: { includeBorderColors?: boolean } = {},
): Keyframe {
  const frame: Record<string, string> = {};
  for (const prop of MORPH_VISUAL_PROPERTIES) {
    if (
      options.includeBorderColors === false &&
      (BORDER_COLOR_PROPERTIES as readonly string[]).includes(prop)
    ) {
      continue;
    }
    const value = styles.getPropertyValue(prop);
    if (prop === TEXT_FILL_COLOR_PROPERTY && value === styles.color) continue;
    if (value) frame[keyframeProperty(prop)] = value;
  }
  if (opacity !== undefined) frame.opacity = opacity;
  return frame;
}

function hideBorderColors(el: HTMLElement): void {
  for (const { color } of BORDER_SIDE_PROPERTIES) {
    el.style[color] = 'transparent';
  }
}

function isVisibleBorderSide(
  styles: CSSStyleDeclaration,
  side: (typeof BORDER_SIDE_PROPERTIES)[number],
): boolean {
  const width = parsePx(styles.getPropertyValue(side.cssWidth)) ?? 0;
  const borderStyle = styles.getPropertyValue(side.cssStyle);
  return width > 0 && borderStyle !== 'none' && borderStyle !== 'hidden';
}

function hasVisibleBorder(styles: CSSStyleDeclaration): boolean {
  return BORDER_SIDE_PROPERTIES.some((side) => isVisibleBorderSide(styles, side));
}

function borderFrameKeyframe(
  rect: LocalRect,
  styles: CSSStyleDeclaration,
  opacity: string,
): Keyframe {
  const frame: Keyframe = {
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    opacity,
    transform: morphTranslateTransform(rect, localTransform(styles)),
    ...radiusKeyframe(styles),
  };

  for (const side of BORDER_SIDE_PROPERTIES) {
    frame[side.width] = styles.getPropertyValue(side.cssWidth);
    frame[side.color] = styles.getPropertyValue(side.cssColor);
  }

  return frame;
}

function appendBorderFrame(
  wrapper: HTMLElement,
  overlay: HTMLElement,
  sourceStyles: CSSStyleDeclaration,
  targetStyles: CSSStyleDeclaration,
  rect: LocalRect,
): HTMLElement {
  if (!overlay.parentElement) wrapper.appendChild(overlay);

  const frame = document.createElement('div');
  Object.assign(frame.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    transformOrigin: 'top left',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    background: 'transparent',
  });

  for (const side of BORDER_SIDE_PROPERTIES) {
    const styles = isVisibleBorderSide(sourceStyles, side) ? sourceStyles : targetStyles;
    frame.style[side.style] = styles.getPropertyValue(side.cssStyle);
    frame.style[side.width] = sourceStyles.getPropertyValue(side.cssWidth);
    frame.style[side.color] = sourceStyles.getPropertyValue(side.cssColor);
  }

  overlay.appendChild(frame);
  return frame;
}

function hasVisualStyleChange(from: CSSStyleDeclaration, to: CSSStyleDeclaration): boolean {
  for (const prop of MORPH_VISUAL_PROPERTIES) {
    if (from.getPropertyValue(prop) !== to.getPropertyValue(prop)) return true;
  }
  return false;
}

function effectiveOpacity(el: HTMLElement, boundary: HTMLElement): string {
  let opacity = 1;
  let node: HTMLElement | null = el;
  while (node && node !== boundary) {
    const value = Number.parseFloat(getComputedStyle(node).opacity);
    if (Number.isFinite(value)) opacity *= value;
    node = node.parentElement;
  }
  return String(opacity);
}

function hideOriginal(el: HTMLElement): () => void {
  const value = el.style.getPropertyValue('visibility');
  const priority = el.style.getPropertyPriority('visibility');
  el.style.setProperty('visibility', 'hidden', 'important');
  return () => {
    if (value) el.style.setProperty('visibility', value, priority);
    else el.style.removeProperty('visibility');
  };
}

function appendPositionedClone(
  wrapper: HTMLElement,
  overlay: HTMLElement,
  source: HTMLElement,
  rect: LocalRect,
): HTMLElement {
  if (!overlay.parentElement) wrapper.appendChild(overlay);

  const clone = cloneMorphElement(source);
  Object.assign(clone.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    transformOrigin: 'top left',
    pointerEvents: 'none',
    boxSizing: 'border-box',
  });
  overlay.appendChild(clone);
  return clone;
}

function morphAnimationOptions(phase: ResolvedMorphTransition): KeyframeAnimationOptions {
  return {
    duration: phase.duration,
    easing: phase.easing,
    delay: phase.delay,
    fill: 'both',
  };
}

function runDescendantVisualStyleTransitions(
  clone: HTMLElement,
  source: HTMLElement,
  target: HTMLElement,
  phase: ResolvedMorphTransition,
): Animation[] {
  const animations: Animation[] = [];
  const cloneChildren = clone.querySelectorAll<HTMLElement>('*');
  const sourceChildren = source.querySelectorAll<HTMLElement>('*');
  const targetChildren = target.querySelectorAll<HTMLElement>('*');

  for (let i = 0; i < sourceChildren.length; i++) {
    const cloneChild = cloneChildren[i];
    const targetChild = targetChildren[i];
    if (!cloneChild || !targetChild) continue;

    const sourceStyles = getComputedStyle(sourceChildren[i]);
    const targetStyles = getComputedStyle(targetChild);
    if (!hasVisualStyleChange(sourceStyles, targetStyles)) continue;

    animations.push(
      cloneChild.animate(
        [visualStyleKeyframe(sourceStyles), visualStyleKeyframe(targetStyles)],
        morphAnimationOptions(phase),
      ),
    );
  }

  return animations;
}

function runStationaryMorphAnimation(
  clone: HTMLElement,
  rect: LocalRect,
  styles: CSSStyleDeclaration,
  fromOpacity: string,
  toOpacity: string,
  phase: ResolvedMorphTransition,
): Animation {
  const transform = morphTransform(rect, 1, 1, localTransform(styles));
  return clone.animate(
    [
      {
        ...visualStyleKeyframe(styles, fromOpacity),
        ...radiusKeyframe(styles),
        transform,
      },
      {
        ...visualStyleKeyframe(styles, toOpacity),
        ...radiusKeyframe(styles),
        transform,
      },
    ],
    morphAnimationOptions(phase),
  );
}

function runMorphTransition(
  wrapper: HTMLElement,
  outgoingLayer: HTMLElement,
  incomingLayer: HTMLElement,
  phase: ResolvedMorphTransition,
): { animations: Animation[]; cleanup: () => void } {
  const wrapperRect = wrapper.getBoundingClientRect();
  if (wrapperRect.width === 0 || wrapperRect.height === 0) {
    return { animations: [], cleanup: () => {} };
  }

  const incoming = collectMorphElements(incomingLayer);
  const overlay = document.createElement('div');
  overlay.setAttribute('data-osd-morph-layer', '');
  Object.assign(overlay.style, {
    position: 'absolute',
    inset: '0',
    zIndex: '2147483647',
    pointerEvents: 'none',
  });

  const animations: Animation[] = [];
  const restore: Array<() => void> = [];
  const outgoing = collectMorphElements(outgoingLayer);

  // An element with no counterpart (or no usable rect on one side) can't
  // travel, so it fades in place instead of morphing.
  const fadeOutSource = (source: HTMLElement, from: LocalRect) => {
    const clone = appendPositionedClone(wrapper, overlay, source, from);
    restore.push(hideOriginal(source));
    animations.push(
      runStationaryMorphAnimation(
        clone,
        from,
        getComputedStyle(source),
        effectiveOpacity(source, outgoingLayer),
        '0',
        phase,
      ),
    );
  };

  const fadeInTarget = (target: HTMLElement, to: LocalRect) => {
    const clone = appendPositionedClone(wrapper, overlay, target, to);
    restore.push(hideOriginal(target));
    animations.push(
      runStationaryMorphAnimation(
        clone,
        to,
        getComputedStyle(target),
        '0',
        effectiveOpacity(target, incomingLayer),
        phase,
      ),
    );
  };

  for (const [id, source] of outgoing) {
    const target = incoming.get(id);
    const from = measureLocalRect(source, wrapper, wrapperRect);
    if (!hasUsableRect(from)) {
      if (target) {
        const to = measureLocalRect(target, wrapper, wrapperRect);
        if (hasUsableRect(to)) {
          fadeInTarget(target, to);
        }
      }
      continue;
    }

    if (!target) {
      fadeOutSource(source, from);
      continue;
    }

    const to = measureLocalRect(target, wrapper, wrapperRect);
    if (!hasUsableRect(to)) {
      fadeOutSource(source, from);
      continue;
    }

    const clone = appendPositionedClone(wrapper, overlay, source, from);
    restore.push(hideOriginal(source), hideOriginal(target));

    const sourceStyles = getComputedStyle(source);
    const targetStyles = getComputedStyle(target);
    const fromOpacity = effectiveOpacity(source, outgoingLayer);
    const toOpacity = effectiveOpacity(target, incomingLayer);
    const needsBorderFrame = hasVisibleBorder(sourceStyles) || hasVisibleBorder(targetStyles);
    const scaleX = to.width / from.width;
    const scaleY = to.height / from.height;
    const fromTransform = morphTransform(from, 1, 1, localTransform(sourceStyles));
    const toTransform = morphTransform(to, scaleX, scaleY, localTransform(targetStyles));

    if (needsBorderFrame) {
      hideBorderColors(clone);
      const borderFrame = appendBorderFrame(wrapper, overlay, sourceStyles, targetStyles, from);
      animations.push(
        borderFrame.animate(
          [
            borderFrameKeyframe(from, sourceStyles, fromOpacity),
            borderFrameKeyframe(to, targetStyles, toOpacity),
          ],
          morphAnimationOptions(phase),
        ),
      );
    }

    animations.push(
      clone.animate(
        [
          {
            ...visualStyleKeyframe(sourceStyles, fromOpacity, {
              includeBorderColors: !needsBorderFrame,
            }),
            ...radiusKeyframe(sourceStyles),
            transform: fromTransform,
          },
          {
            ...visualStyleKeyframe(targetStyles, toOpacity, {
              includeBorderColors: !needsBorderFrame,
            }),
            ...radiusKeyframe(targetStyles, scaleX, scaleY),
            transform: toTransform,
          },
        ],
        morphAnimationOptions(phase),
      ),
      ...runDescendantVisualStyleTransitions(clone, source, target, phase),
    );
  }

  for (const [id, target] of incoming) {
    if (outgoing.has(id)) continue;

    const to = measureLocalRect(target, wrapper, wrapperRect);
    if (!hasUsableRect(to)) continue;

    fadeInTarget(target, to);
  }

  if (animations.length === 0) overlay.remove();

  let cleaned = false;
  return {
    animations,
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      for (const fn of restore) fn();
      overlay.remove();
    },
  };
}

type Layers = {
  current: number;
  // Identifies the mounted instance of the current page. It moves to
  // `outgoingKey` when the page leaves, so the instance the audience was
  // looking at animates out as-is instead of mounting a second time.
  currentKey: number;
  outgoing: number | null;
  outgoingKey: number | null;
  direction: Direction;
};

export const SlideTransitionLayer = memo(function SlideTransitionLayer({
  pages,
  index,
  total,
  moduleTransition,
  disabled,
  stepControllerRef,
  entryDirection = 'jump',
  onStepAggregateChange,
}: Props) {
  const [layers, setLayers] = useState<Layers>({
    current: index,
    currentKey: 0,
    outgoing: null,
    outgoingKey: null,
    direction: 'forward',
  });
  const { current, currentKey, outgoing, outgoingKey, direction } = layers;
  const endTransition = useCallback(() => {
    setLayers((state) =>
      state.outgoing === null ? state : { ...state, outgoing: null, outgoingKey: null },
    );
  }, []);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const outgoingLayerRef = useRef<HTMLDivElement | null>(null);
  const incomingLayerRef = useRef<HTMLDivElement | null>(null);
  const animsRef = useRef<Animation[]>([]);
  const cleanupRef = useRef<(() => void) | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (index === currentRef.current) return;

    const prev = currentRef.current;
    const next = index;

    // Interrupt: cancel in-flight animations. The previously-incoming page
    // (currentRef) becomes the new outgoing and keeps its mounted instance.
    for (const a of animsRef.current) {
      try {
        a.cancel();
      } catch {}
    }
    animsRef.current = [];
    cleanupRef.current?.();
    cleanupRef.current = null;

    const animated = !disabled && Boolean(resolveTransition(pages, next, moduleTransition));
    setLayers((state) => ({
      current: next,
      currentKey: state.currentKey + 1,
      outgoing: animated ? prev : null,
      outgoingKey: animated ? state.currentKey : null,
      direction: animated ? (next > prev ? 'forward' : 'backward') : state.direction,
    }));
  }, [index, pages, moduleTransition, disabled]);

  useLayoutEffect(() => {
    if (outgoing === null) return;

    const transition = resolveTransition(pages, current, moduleTransition);
    const wrapper = wrapperRef.current;
    const out = outgoingLayerRef.current;
    const inc = incomingLayerRef.current;
    if (!transition || !wrapper || !out || !inc) {
      endTransition();
      return;
    }

    // The layer was the incoming one last time and still holds that enter
    // animation's fill; it must leave from its resting state.
    for (const animation of out.getAnimations()) animation.cancel();

    wrapper.dataset.osdDir = direction;
    wrapper.style.setProperty('--osd-dir', direction === 'forward' ? '1' : '-1');

    const easing = transition.easing ?? DEFAULT_EASING;
    const duration = transition.duration;

    // Morph elements must be measured before the enter/exit phases start:
    // phase keyframes apply immediately (fill: both), so a transform in the
    // enter's first keyframe would offset every measured target rect and land
    // the clones off their true rest positions.
    const morphPhase = resolveMorphTransition(transition.morph, duration, easing);
    const morphRun = morphPhase ? runMorphTransition(wrapper, out, inc, morphPhase) : null;

    // The wrapper paints --osd-bg under both layers, so an exit that fades
    // out exposes it before the enter has covered it; pages whose own
    // background differs from --osd-bg visibly dip through the wrapper colour.
    // The outgoing page therefore stays opaque unless the deck opts in.
    const exitPhase = transition.throughBackground ? transition.exit : holdOpacity(transition.exit);

    const anims: Animation[] = [];
    const exitAnim = runPhase(out, exitPhase, duration, easing);
    const enterAnim = runPhase(inc, transition.enter, duration, easing);
    if (exitAnim) anims.push(exitAnim);
    if (enterAnim) anims.push(enterAnim);

    const cleanups: Array<() => void> = [];
    if (morphRun) {
      anims.push(...morphRun.animations);
      cleanups.push(morphRun.cleanup);
      if (!exitAnim && morphRun.animations.length > 0) cleanups.push(hideOriginal(out));
    }
    animsRef.current = anims;

    if (anims.length === 0) {
      for (const fn of cleanups) fn();
      endTransition();
      return;
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (const fn of cleanups) fn();
      if (cleanupRef.current === cleanup) cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;

    let cancelled = false;
    Promise.all(anims.map((a) => a.finished))
      .then(() => {
        if (cancelled) return;
        cleanup();
        animsRef.current = [];
        endTransition();
      })
      .catch(() => {
        // AbortError fires when we cancel mid-flight on an interrupt.
      });

    return () => {
      cancelled = true;
    };
  }, [outgoing, current, direction, pages, moduleTransition, endTransition]);

  useEffect(() => {
    return () => {
      for (const a of animsRef.current) {
        try {
          a.cancel();
        } catch {}
      }
      animsRef.current = [];
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const CurrentPage = pages[current];
  const OutgoingPage = outgoing !== null ? pages[outgoing] : null;

  // The outgoing layer keeps its mounted instance, <Steps> state included. Its
  // entry direction only matters to a <Steps> that mounts while leaving, which
  // then mirrors the navigation: forward → fully revealed, backward → none.
  const outgoingEntryDirection: EntryDirection =
    entryDirection === 'backward' ? 'forward' : 'backward';

  const noopControllerRef = useRef<StepController | null>(null);
  const activeControllerRef = stepControllerRef ?? noopControllerRef;

  return (
    <div
      ref={wrapperRef}
      className="relative h-full w-full overflow-hidden"
      style={{ background: 'var(--osd-bg)' }}
    >
      {OutgoingPage && outgoing !== null ? (
        <div key={outgoingKey} ref={outgoingLayerRef} className="absolute inset-0">
          <SlidePageProvider index={outgoing} total={total} pages={pages}>
            <StepHost
              isActivePage={false}
              entryDirection={outgoingEntryDirection}
              controllerRef={activeControllerRef}
            >
              <SafePage page={OutgoingPage} />
            </StepHost>
          </SlidePageProvider>
        </div>
      ) : null}
      {CurrentPage ? (
        <div
          key={currentKey}
          ref={incomingLayerRef}
          data-osd-current-page={current}
          className="absolute inset-0"
        >
          <SlidePageProvider index={current} total={total} pages={pages}>
            <StepHost
              isActivePage
              entryDirection={entryDirection}
              controllerRef={activeControllerRef}
              onAggregateChange={onStepAggregateChange}
            >
              <SafePage page={CurrentPage} />
            </StepHost>
          </SlidePageProvider>
        </div>
      ) : null}
    </div>
  );
});
