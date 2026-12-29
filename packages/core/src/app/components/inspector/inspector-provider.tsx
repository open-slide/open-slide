import { Eye, MessageSquare, PanelRight, Pencil } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { useHistory } from '@/components/history-provider';
import { IconSwitcherIndicator } from '@/components/icon-switcher-indicator';
import { IconTooltip } from '@/components/icon-tooltip';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TooltipTrigger } from '@/components/ui/tooltip';
import { findSlideSource } from '@/lib/inspector/fiber';
import {
  recordBucketMove,
  relocationDecision,
  resolveBucketKey,
} from '@/lib/inspector/pending-bucket-keys';
import { formatSlideLoc, parseSlideLoc, slideLocSelector } from '@/lib/inspector/slide-loc';
import {
  appendTextEdit,
  type TextEditOp,
  type TextEditStep,
} from '@/lib/inspector/text-edit-timeline';
import { type AddCommentInput, type SlideComment, useComments } from '@/lib/inspector/use-comments';
import {
  type BatchResponse,
  type Edit,
  type EditOp,
  type SourceLocation,
  type StructureEdit,
  useEditor,
} from '@/lib/inspector/use-editor';
import { useStructureEditor } from '@/lib/inspector/use-structure-editor';
import { useVisualEditor, type VisualEdit } from '@/lib/inspector/use-visual-editor';
import { independentTargets } from '@/lib/inspector/visual-dom';
import { isShortcutControlTarget, isTypingTarget } from '@/lib/keys';
import { textDiff } from '@/lib/text-diff';
import { createSaveQueue, createWriteLedger, trackWrite, useUnsavedSource } from '@/lib/unsaved';
import { format, plural, useLocale } from '@/lib/use-locale';
import { round2 } from '@/lib/utils';
import { AssetPickerDialog } from './asset-picker-dialog';
import { ImageCropDialog, type ImageCropRect } from './image-crop-dialog';

export type SelectedTarget = {
  file?: string | null;
  line: number;
  column: number;
  anchor: HTMLElement;
  canvasPath?: number[];
};

function locKey(line: number, column: number, file?: string | null): string {
  return formatSlideLoc({ file: file ?? null, line, column });
}

const INSTANCE_ID_ATTR = 'data-slide-instance-id';
const REMOVED_ATTR = 'data-osd-removed';

function elementPath(root: Element, el: Element): number[] | null {
  const path: number[] = [];
  for (let node = el; node !== root; ) {
    const parent = node.parentElement;
    if (!parent) return null;
    path.unshift(Array.from(parent.children).indexOf(node));
    node = parent;
  }
  return path;
}

function elementAtPath(root: Element | null, path: number[]): HTMLElement | null {
  let node = root;
  for (const index of path) node = node?.children[index] ?? null;
  return node instanceof HTMLElement ? node : null;
}

function rememberTarget(target: SelectedTarget): SelectedTarget {
  const root = target.anchor.closest('[data-osd-canvas]');
  const path = root && elementPath(root, target.anchor);
  return path ? { ...target, canvasPath: path } : target;
}

function findRememberedTarget(root: HTMLElement, path?: number[]): HTMLElement | null {
  if (!path) return null;
  return elementAtPath(root.querySelector('[data-osd-canvas]'), path);
}

// Enough to find an edited element again after its page remounts. The path is
// relative to the page layer, since an outgoing page shifts canvas-level paths.
type RevealTarget = {
  file?: string | null;
  line: number;
  column: number;
  anchor: HTMLElement;
  tagName: string;
  pagePath: number[] | null;
  instanceId: string | null;
};

// Only the incoming layer carries it: a page that is animating out is about
// to unmount, so anything found there goes stale.
const PAGE_LAYER_ATTR = 'data-osd-current-page';

function captureRevealTarget(target: SelectedTarget): RevealTarget {
  const layer = target.anchor.closest(`[${PAGE_LAYER_ATTR}]`);
  return {
    file: target.file,
    line: target.line,
    column: target.column,
    anchor: target.anchor,
    tagName: target.anchor.tagName,
    pagePath: layer && elementPath(layer, target.anchor),
    instanceId: target.anchor.getAttribute(INSTANCE_ID_ATTR),
  };
}

function locateRevealTarget(layer: Element, target: RevealTarget): HTMLElement | null {
  if (target.anchor.isConnected && layer.contains(target.anchor)) return target.anchor;
  if (target.instanceId) {
    const stamped = layer.querySelector<HTMLElement>(
      `[${INSTANCE_ID_ATTR}="${target.instanceId}"]`,
    );
    if (stamped) return stamped;
  }
  const byPath = target.pagePath && elementAtPath(layer, target.pagePath);
  if (byPath?.tagName === target.tagName) return byPath;
  return layer.querySelector<HTMLElement>(
    slideLocSelector({ file: target.file ?? null, line: target.line, column: target.column }),
  );
}

function sameAnchors(a: SelectedTarget[], b: SelectedTarget[]): boolean {
  return a.length === b.length && a.every((target, index) => target.anchor === b[index].anchor);
}

export type InlineEditTarget = SelectedTarget & {
  point?: { x: number; y: number };
  // Double-click entry selects the word under the caret; a single-click
  // switch from another editing session just places the caret.
  selectWord?: boolean;
  // A freshly inserted text box opens with its placeholder selected.
  selectAll?: boolean;
  // Distinguishes sessions on the same source loc (reused components render
  // several DOM instances of one loc), so each switch remounts the editor.
  session?: number;
};

export type InlineTextSelection = { start: number; end: number };
type InlineStyleHandler = (ops: EditOp[]) => boolean;

// Shared across providers so a save retried after its provider unmounted skips
// properties that a newer provider has saved since.
const editLedger = createWriteLedger();

type AssetAttrOp = { assetPath: string; previewUrl: string };
type Sequenced<T> = T & { seq: number };
type StyleOp = { value: string | null; prevText?: string };

type Bucket = {
  id: string;
  file: string | null;
  line: number;
  column: number;
  styleOps: Map<string, Sequenced<StyleOp>>;
  // Text edits are scoped per DOM instance: a reused component renders
  // the same JSX `<h2>{title}</h2>` at multiple call sites with the same
  // `data-slide-loc`, but each call site's prop literal is independent.
  // Style/attr ops stay shared because they edit the JSX definition.
  textEdits: Map<string, TextEditStep[]>;
  textTargets: Map<string, SelectedTarget & { pageIndex: number }>;
  attrOps: Map<string, Sequenced<AssetAttrOp>>;
  // Pre-edit snapshot of the DOM, captured the first time we touch
  // each style key / text / attribute. Used by `cancelEdits` to revert.
  origStyle: Map<string, string>;
  origTexts: Map<string /* instanceId */, { value: string }>;
  origHtmls: Map<string /* instanceId */, TextDomSnapshot>;
  origAttrs: Map<string, string | null>;
  removed: boolean;
};

let bucketSeq = 0;

function createBucket(line: number, column: number, file: string | null = null): Bucket {
  return {
    id: `bucket-${++bucketSeq}`,
    file,
    line,
    column,
    styleOps: new Map(),
    textEdits: new Map(),
    textTargets: new Map(),
    attrOps: new Map(),
    origStyle: new Map(),
    origTexts: new Map(),
    origHtmls: new Map(),
    origAttrs: new Map(),
    removed: false,
  };
}

function findBucketById(
  buckets: Map<string, Bucket>,
  id: string | undefined,
): { key: string; bucket: Bucket } | null {
  if (!id) return null;
  for (const [key, bucket] of buckets) {
    if (bucket.id === id) return { key, bucket };
  }
  return null;
}

function bucketIsEmpty(bucket: Bucket): boolean {
  return (
    bucket.styleOps.size === 0 &&
    bucket.textEdits.size === 0 &&
    bucket.attrOps.size === 0 &&
    !bucket.removed
  );
}

function hasBufferedOps(buckets: Map<string, Bucket>): boolean {
  for (const b of buckets.values()) {
    if (!bucketIsEmpty(b)) return true;
  }
  return false;
}

export type DomTextPart = {
  node: Text | HTMLBRElement;
  current: string;
  preserveWhitespace?: boolean;
};
type WhiteSpaceResolver = (element: HTMLElement) => string;
type TextDomSnapshot = { html: string; whiteSpaces: string[] };

const computedWhiteSpace: WhiteSpaceResolver = (element) => getComputedStyle(element).whiteSpace;

function preservesWhitespace(whiteSpace: string): boolean {
  return whiteSpace === 'pre' || whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces';
}

export function readEditableText(el: HTMLElement): string {
  const parts: DomTextPart[] = [];
  collectDomTextParts(el, parts);
  return parts.map((part) => part.current).join('');
}

export function collectDomTextParts(
  node: Node,
  out: DomTextPart[],
  whiteSpace: WhiteSpaceResolver = computedWhiteSpace,
): void {
  const parts: DomTextPart[] = [];
  collectDomTextPartsRaw(node, parts, whiteSpace);
  out.push(...normalizeDomTextParts(parts));
}

function collectDomTextPartsRaw(
  node: Node,
  out: DomTextPart[],
  whiteSpace: WhiteSpaceResolver,
): void {
  for (const child of Array.from(node.childNodes)) {
    if (child instanceof Text) {
      const preserveWhitespace = preservesWhitespace(
        child.parentElement ? whiteSpace(child.parentElement) : '',
      );
      const current = preserveWhitespace ? child.data : child.data.replace(/\s+/g, ' ');
      if (current) out.push({ node: child, current, preserveWhitespace });
    } else if (child instanceof HTMLBRElement) {
      out.push({ node: child, current: '\n' });
    } else if (child instanceof HTMLElement) {
      collectDomTextPartsRaw(child, out, whiteSpace);
    }
  }
}

function normalizeDomTextParts(parts: DomTextPart[]): DomTextPart[] {
  return parts.flatMap((part, index) => {
    if (part.preserveWhitespace || part.current === '\n') return [part];
    let current = part.current;
    if (parts[index - 1]?.current === '\n') current = current.replace(/^\s+/, '');
    if (parts[index + 1]?.current === '\n') current = current.replace(/\s+$/, '');
    return current ? [{ ...part, current }] : [];
  });
}

function textFragment(value: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = value.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) fragment.append(document.createTextNode(lines[i]));
    if (i < lines.length - 1) fragment.append(document.createElement('br'));
  }
  return fragment;
}

function replaceDomTextPart(part: DomTextPart, value: string) {
  if (part.node instanceof Text && !value.includes('\n')) {
    part.node.data = value;
    return;
  }
  const fragment = textFragment(value);
  part.node.replaceWith(fragment);
}

function setEditableText(
  el: HTMLElement,
  value: string,
  whiteSpace: WhiteSpaceResolver = computedWhiteSpace,
) {
  const parts: DomTextPart[] = [];
  collectDomTextParts(el, parts, whiteSpace);
  const current = parts.map((part) => part.current).join('');
  if (current === value) return;
  if (parts.length === 0) {
    el.replaceChildren(textFragment(value));
    return;
  }

  const diff = textDiff(current, value);
  let offset = 0;
  let inserted = false;
  for (const part of parts) {
    const partStart = offset;
    const partEnd = partStart + part.current.length;
    offset = partEnd;

    const overlaps = diff.start < partEnd && diff.end > partStart;
    const insertsHere =
      diff.start === diff.end && !inserted && diff.start >= partStart && diff.start <= partEnd;
    if (!overlaps && !insertsHere) continue;

    if (part.node instanceof Text) {
      const localStart = Math.max(diff.start, partStart) - partStart;
      const localEnd = overlaps ? Math.min(diff.end, partEnd) - partStart : localStart;
      replaceDomTextPart(
        part,
        `${part.current.slice(0, localStart)}${inserted ? '' : diff.value}${part.current.slice(localEnd)}`,
      );
    } else if (overlaps) {
      replaceDomTextPart(part, inserted ? '' : diff.value);
    } else {
      const fragment = textFragment(diff.value);
      if (diff.start === partStart) part.node.before(fragment);
      else part.node.after(fragment);
    }

    inserted = true;
  }

  if (!inserted && diff.start === diff.end && diff.start === offset) {
    el.append(textFragment(diff.value));
  }
}

function applyDomTextRangeStyle(
  el: HTMLElement,
  op: Extract<TextEditOp, { kind: 'set-text-range-style' }>,
  whiteSpace: WhiteSpaceResolver,
) {
  const value = op.value ?? resetValueForRangeStyle(op.key);
  if (value === null) return;
  const parts: DomTextPart[] = [];
  collectDomTextParts(el, parts, whiteSpace);
  let offset = 0;
  for (const part of parts) {
    const partStart = offset;
    const partEnd = partStart + part.current.length;
    offset = partEnd;
    if (!(part.node instanceof Text)) continue;
    const selectedStart = Math.max(op.start, partStart);
    const selectedEnd = Math.min(op.end, partEnd);
    if (selectedStart >= selectedEnd) continue;

    const localStart = selectedStart - partStart;
    const localEnd = selectedEnd - partStart;
    const before = part.current.slice(0, localStart);
    const selected = part.current.slice(localStart, localEnd);
    const after = part.current.slice(localEnd);
    const span = document.createElement('span');
    (span.style as unknown as Record<string, string>)[op.key] = value;
    span.textContent = selected;
    part.node.replaceWith(document.createTextNode(before), span, document.createTextNode(after));
  }
}

function resetValueForRangeStyle(key: string): string | null {
  if (key === 'fontWeight') return '400';
  if (key === 'fontStyle') return 'normal';
  return null;
}

function textSnapshotElements(el: HTMLElement): HTMLElement[] {
  return [
    el,
    ...Array.from(el.querySelectorAll('*')).filter((node) => node instanceof HTMLElement),
  ];
}

function captureTextDom(
  el: HTMLElement,
  whiteSpace: WhiteSpaceResolver = computedWhiteSpace,
): TextDomSnapshot {
  return {
    html: htmlWithoutRemovalMarkers(el),
    whiteSpaces: textSnapshotElements(el).map(whiteSpace),
  };
}

// Removal markers are pending preview state; a snapshot that kept them would
// re-hide a child on cancel, undo, or replay after its removal was dropped.
function htmlWithoutRemovalMarkers(el: HTMLElement): string {
  if (!el.querySelector(`[${REMOVED_ATTR}]`)) return el.innerHTML;
  const clone = el.cloneNode(true) as HTMLElement;
  for (const marked of clone.querySelectorAll(`[${REMOVED_ATTR}]`)) {
    marked.removeAttribute(REMOVED_ATTR);
  }
  return clone.innerHTML;
}

function textEditHtml(snapshot: TextDomSnapshot, steps: TextEditStep[]): TextDomSnapshot {
  const preview = document.createElement('span');
  preview.innerHTML = snapshot.html;
  const contexts = new Map(
    textSnapshotElements(preview).map((element, index) => [element, snapshot.whiteSpaces[index]]),
  );
  const whiteSpace: WhiteSpaceResolver = (element) => {
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      const value = contexts.get(node);
      if (value !== undefined) return value;
    }
    return 'normal';
  };
  for (const { op } of steps) {
    if (op.kind === 'set-text') setEditableText(preview, op.value, whiteSpace);
    else applyDomTextRangeStyle(preview, op, whiteSpace);
  }
  return captureTextDom(preview, whiteSpace);
}

function replayDomTextEdits(el: HTMLElement, snapshot: TextDomSnapshot, steps: TextEditStep[]) {
  const next = textEditHtml(snapshot, steps).html;
  if (el.innerHTML !== next) el.innerHTML = next;
}

export type InspectorMode = 'preview' | 'edit' | 'comment';

export type StructureRequest = { edits: StructureEdit[]; dryRun?: boolean };
export type CreatedOptions = {
  // The page the elements were created on; defaults to the visible one.
  pageIndex?: number;
  edit?: boolean;
  onReady?: (targets: SelectedTarget[]) => void;
};

type InspectorCtx = {
  slideId: string;
  pageIndex: number;
  mode: InspectorMode;
  setMode: (mode: InspectorMode) => void;
  // True while the visual editor owns the canvas (`mode === 'edit'`).
  active: boolean;
  commentMode: boolean;
  exitCommentMode: () => void;
  toggle: () => void;
  panelOpen: boolean;
  panelHidden: boolean;
  togglePanel: () => void;
  cancel: () => void;
  comments: SlideComment[];
  error: string | null;
  add: (input: AddCommentInput) => Promise<void>;
  update: (id: string, text: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  selection: SelectedTarget[];
  setSelection: (targets: SelectedTarget[]) => void;
  bufferBatch: (edits: VisualEdit[], coalesceKey?: string) => void;
  visual: ReturnType<typeof useVisualEditor>;
  structure: ReturnType<typeof useStructureEditor>;
  removeElements: (targets: SelectedTarget[]) => void;
  selected: SelectedTarget | null;
  setSelected: (s: SelectedTarget | null) => void;
  inlineEdit: InlineEditTarget | null;
  inlineSelection: InlineTextSelection | null;
  setInlineSelection: (selection: InlineTextSelection | null) => void;
  registerInlineStyle: (handler: InlineStyleHandler) => () => void;
  applyInlineStyle: InlineStyleHandler;
  startInlineEdit: (target: InlineEditTarget) => void;
  stopInlineEdit: () => void;
  // Bumped on every buffered-op mutation (including undo/redo restores) so
  // panels can re-read DOM snapshots without polling.
  opsVersion: number;
  applyEdit: (line: number, column: number, ops: EditOp[], file?: string | null) => Promise<void>;
  // Mutate the DOM optimistically, snapshot the pre-edit values, and
  // remember the ops. `commitEdits` (manual Save or auto-flush on
  // close) is what actually writes to disk; `cancelEdits` reverts.
  bufferOps: (
    line: number,
    column: number,
    anchor: HTMLElement,
    ops: EditOp[],
    file?: string | null,
  ) => void;
  pendingCount: number;
  commitEdits: () => Promise<void>;
  cancelEdits: () => void;
  committing: boolean;
  openCrop: (anchor: HTMLImageElement) => void;
  openReplace: (anchor: HTMLElement) => void;
};

const Ctx = createContext<InspectorCtx | null>(null);

export function useInspector(): InspectorCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useInspector must be used inside <InspectorProvider>');
  return v;
}

export function useOptionalInspector(): InspectorCtx | null {
  return useContext(Ctx);
}

export function InspectorProvider({
  slideId,
  pageIndex,
  panelHidden = false,
  onPanelOpen,
  revision,
  children,
}: {
  slideId: string;
  pageIndex: number;
  // Changes whenever the slide module reloads, which is when a written edit
  // reaches the canvas.
  revision?: unknown;
  panelHidden?: boolean;
  onPanelOpen?: () => void;
  children: ReactNode;
}) {
  const [mode, setModeState] = useState<InspectorMode>(import.meta.env.DEV ? 'edit' : 'preview');
  const active = mode === 'edit';
  const commentMode = mode === 'comment';
  // Where Esc / toggling the comment tool off returns the user to.
  const modeBeforeCommentRef = useRef<Exclude<InspectorMode, 'comment'>>('preview');
  const [panelOpen, setPanelOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const [selection, setSelectionState] = useState<SelectedTarget[]>([]);
  const selected = selection.at(-1) ?? null;
  // Targets an undo/redo should select once their page is on screen.
  const pendingRevealRef = useRef<{ pageIndex: number; targets: RevealTarget[] } | null>(null);
  const setSelection = useCallback((targets: SelectedTarget[]) => {
    pendingRevealRef.current = null;
    setSelectionState(targets.map(rememberTarget));
  }, []);
  const setSelected = useCallback((target: SelectedTarget | null) => {
    pendingRevealRef.current = null;
    setSelectionState((previous) => {
      if (!target) return [];
      const primary = previous.at(-1);
      if (
        primary?.anchor === target.anchor &&
        primary.line === target.line &&
        primary.column === target.column
      )
        return previous;
      if (
        primary?.anchor === target.anchor ||
        (primary?.line === target.line && primary.column === target.column)
      ) {
        return [...previous.slice(0, -1), rememberTarget(target)];
      }
      return [rememberTarget(target)];
    });
  }, []);
  const [inlineEdit, setInlineEdit] = useState<InlineEditTarget | null>(null);
  const [inlineSelection, setInlineSelection] = useState<InlineTextSelection | null>(null);
  const inlineStyleRef = useRef<InlineStyleHandler | null>(null);
  const registerInlineStyle = useCallback((handler: InlineStyleHandler) => {
    inlineStyleRef.current = handler;
    return () => {
      if (inlineStyleRef.current === handler) inlineStyleRef.current = null;
    };
  }, []);
  const applyInlineStyle = useCallback(
    (ops: EditOp[]) => inlineStyleRef.current?.(ops) ?? false,
    [],
  );
  const [opsVersion, setOpsVersion] = useState(0);
  const { comments, error, add, update, remove } = useComments(slideId);
  const { applyEdit, applyBatch, restoreStructure } = useEditor(slideId);
  const history = useHistory();

  const pendingRef = useRef<Map<string, Bucket>>(new Map());
  const bucketAliasesRef = useRef<Map<string, string>>(new Map());
  const inlineBaselinesRef = useRef(
    new WeakMap<HTMLElement, { text: string; html: TextDomSnapshot }>(),
  );
  const instanceCounterRef = useRef(0);
  const [commitQueue] = useState(createSaveQueue);
  const commitFailureRef = useRef<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [cropTarget, setCropTarget] = useState<{
    file?: string | null;
    line: number;
    column: number;
    anchor: HTMLImageElement;
    src: string;
    targetWidth: number;
    targetHeight: number;
    initialFit: 'cover' | 'contain';
    initialPosition: { x: number; y: number };
    initialRect: ImageCropRect | null;
  } | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<{
    file?: string | null;
    line: number;
    column: number;
    anchor: HTMLElement;
  } | null>(null);
  const t = useLocale();

  const ensureInstanceId = useCallback((el: HTMLElement): string => {
    const existing = el.getAttribute(INSTANCE_ID_ATTR);
    if (existing) return existing;
    const next = `inst-${++instanceCounterRef.current}`;
    el.setAttribute(INSTANCE_ID_ATTR, next);
    return next;
  }, []);

  const refreshCount = useCallback(() => {
    let n = 0;
    for (const b of pendingRef.current.values()) {
      if (!bucketIsEmpty(b)) n++;
    }
    setPendingCount(n);
    setOpsVersion((v) => v + 1);
  }, []);

  // Find the live anchor for a buffered loc. Used by history undo/redo
  // since the original `anchor` reference may have unmounted. With an
  // instance id, prefer the matching DOM node so per-instance text edits
  // round-trip onto the right element.
  const findAnchor = useCallback(
    (line: number, column: number, instanceId?: string, file?: string | null) => {
      const root = document.querySelector<HTMLElement>('[data-inspector-root]');
      if (!root) return null;
      if (instanceId) {
        const byInstance = root.querySelector<HTMLElement>(`[${INSTANCE_ID_ATTR}="${instanceId}"]`);
        if (byInstance) return byInstance;
      }
      return root.querySelector<HTMLElement>(
        slideLocSelector({ file: file ?? null, line, column }),
      );
    },
    [],
  );

  const pageIndexRef = useRef(pageIndex);
  pageIndexRef.current = pageIndex;
  const findTextAnchor = useCallback(
    (instanceId: string, target?: SelectedTarget & { pageIndex: number }) => {
      const root = document.querySelector<HTMLElement>('[data-inspector-root]');
      if (!root) return null;
      const stamped = root.querySelector<HTMLElement>(`[${INSTANCE_ID_ATTR}="${instanceId}"]`);
      if (stamped) return stamped;
      // Off-page instances must not fall back to the loc: a reused component on
      // the visible page shares it, and replaying this instance's HTML there
      // would clobber that page's text. Their page's remount replays the buffer.
      if (!target || target.pageIndex !== pageIndexRef.current) return null;
      const anchor =
        findRememberedTarget(root, target.canvasPath) ??
        root.querySelector<HTMLElement>(
          slideLocSelector({
            file: target.file ?? null,
            line: target.line,
            column: target.column,
          }),
        );
      if (!anchor || anchor.tagName !== target.anchor.tagName) return null;
      anchor.setAttribute(INSTANCE_ID_ATTR, instanceId);
      return anchor;
    },
    [],
  );

  const flushReveal = useCallback((): boolean => {
    const pending = pendingRevealRef.current;
    if (!pending) return true;
    const layer = document.querySelector(
      `[data-inspector-root] [${PAGE_LAYER_ATTR}="${pending.pageIndex}"]`,
    );
    if (!layer) return false;
    const resolved: SelectedTarget[] = [];
    for (const target of pending.targets) {
      const anchor = locateRevealTarget(layer, target);
      const hit = anchor && findSlideSource(anchor, slideId, { hostOnly: true });
      if (hit && hit.anchor === anchor && !resolved.some((t) => t.anchor === anchor)) {
        resolved.push(hit);
      }
    }
    if (resolved.length === 0) return false;
    pendingRevealRef.current = null;
    setSelectionState((previous) =>
      sameAnchors(previous, resolved) ? previous : resolved.map(rememberTarget),
    );
    return true;
  }, [slideId]);

  // Undo/redo selects what it changed. Off-page targets wait for the page
  // effect below, since the page mounts a render after `pageIndex` changes.
  const revealTargets = useCallback(
    (targets: RevealTarget[], targetPage: number) => {
      pendingRevealRef.current = { pageIndex: targetPage, targets };
      if (targetPage === pageIndexRef.current && !flushReveal()) pendingRevealRef.current = null;
    },
    [flushReveal],
  );

  // Mutate bucket + DOM without recording history. Shared by `bufferOps`
  // (the public, history-recording entry point) and by `redo` closures.
  const applyOpsRaw = useCallback(
    (
      line: number,
      column: number,
      anchor: HTMLElement | null,
      ops: EditOp[],
      file?: string | null,
      followAlias = false,
      bucketId?: string,
    ) => {
      const found = findBucketById(pendingRef.current, bucketId);
      const requested = locKey(line, column, file);
      const key =
        found?.key ??
        resolveBucketKey(
          bucketAliasesRef.current,
          requested,
          followAlias,
          pendingRef.current.has(requested),
        );
      let bucket = found?.bucket ?? pendingRef.current.get(key);
      if (!bucket) {
        bucket = createBucket(line, column, file ?? null);
        pendingRef.current.set(followAlias ? requested : key, bucket);
      }
      const style = (anchor?.style ?? {}) as unknown as Record<string, string>;
      // Every key is read before any is written: clearing a shorthand such as
      // `background` also clears the longhands a later op in the batch sets.
      for (const op of ops) {
        if (op.kind === 'set-style' && anchor && !bucket.origStyle.has(op.key)) {
          bucket.origStyle.set(op.key, style[op.key] ?? '');
        }
      }
      for (const op of ops) {
        const seq = editLedger.next();
        if (op.kind === 'set-style') {
          bucket.styleOps.set(op.key, { value: op.value, prevText: op.prevText, seq });
          if (anchor?.isConnected) style[op.key] = op.value ?? '';
        } else if (op.kind === 'set-text-range-style' || op.kind === 'set-text') {
          if (!anchor) continue;
          const instanceId = ensureInstanceId(anchor);
          bucket.textTargets.set(instanceId, {
            ...rememberTarget({ file, line, column, anchor }),
            pageIndex,
          });
          const prevText = op.prevText ?? readEditableText(anchor);
          if (!bucket.origTexts.has(instanceId)) {
            bucket.origTexts.set(instanceId, { value: prevText });
          }
          if (!bucket.origHtmls.has(instanceId)) {
            const baseline = inlineBaselinesRef.current.get(anchor);
            bucket.origHtmls.set(
              instanceId,
              baseline?.text === prevText
                ? baseline.html
                : textEditHtml(captureTextDom(anchor), [
                    { seq, op: { kind: 'set-text', value: prevText } },
                  ]),
            );
          }
          const steps = appendTextEdit(
            bucket.textEdits.get(instanceId) ?? [],
            { ...op, prevText },
            seq,
          );
          bucket.textEdits.set(instanceId, steps);
          if (anchor.isConnected) {
            if (op.kind === 'set-text') setEditableText(anchor, op.value);
            else
              replayDomTextEdits(
                anchor,
                bucket.origHtmls.get(instanceId) ?? captureTextDom(anchor),
                steps,
              );
          }
        } else if (op.kind === 'set-attr-asset') {
          if (anchor && !bucket.origAttrs.has(op.attr)) {
            bucket.origAttrs.set(
              op.attr,
              anchor.hasAttribute(op.attr) ? anchor.getAttribute(op.attr) : null,
            );
          }
          bucket.attrOps.set(op.attr, {
            assetPath: op.assetPath,
            previewUrl: op.previewUrl,
            seq,
          });
          if (anchor?.isConnected) anchor.setAttribute(op.attr, op.previewUrl);
        }
      }
      refreshCount();
    },
    [refreshCount, ensureInstanceId, pageIndex],
  );

  // Pre-edit snapshot for history: capture the *currently effective* value of
  // each touched field so undo can restore exactly the prior state, including
  // the case where the bucket already had a buffered edit before this op.
  type StyleSnap = {
    kind: 'style';
    key: string;
  } & ({ value: Sequenced<StyleOp>; existed: true } | { value: string | null; existed: false });
  type TextSnap = {
    kind: 'text';
    instanceId: string;
    target?: SelectedTarget & { pageIndex: number };
    steps: TextEditStep[];
    html?: TextDomSnapshot;
    text?: string;
  };
  type AttrSnap = {
    kind: 'attr';
    attr: string;
    value: Sequenced<AssetAttrOp> | string | null;
    source: 'op' | 'orig' | 'dom-missing' | 'dom-present';
  };
  type Snap = StyleSnap | TextSnap | AttrSnap;

  const snapshotForOps = useCallback(
    (
      line: number,
      column: number,
      anchor: HTMLElement,
      ops: EditOp[],
      file?: string | null,
    ): Snap[] => {
      const key = resolveBucketKey(bucketAliasesRef.current, locKey(line, column, file), false);
      const bucket = pendingRef.current.get(key);
      const style = anchor.style as unknown as Record<string, string>;
      const snaps: Snap[] = [];
      for (const op of ops) {
        if (op.kind === 'set-style') {
          const existing = bucket?.styleOps.get(op.key);
          if (existing) {
            snaps.push({
              kind: 'style',
              key: op.key,
              value: { ...existing },
              existed: true,
            });
          } else {
            snaps.push({
              kind: 'style',
              key: op.key,
              value: style[op.key] ?? '',
              existed: false,
            });
          }
        } else if (op.kind === 'set-text-range-style' || op.kind === 'set-text') {
          const instanceId = ensureInstanceId(anchor);
          snaps.push({
            kind: 'text',
            instanceId,
            target: bucket?.textTargets.get(instanceId),
            steps: bucket?.textEdits.get(instanceId) ?? [],
            html: bucket?.origHtmls.get(instanceId),
            text: bucket?.origTexts.get(instanceId)?.value,
          });
        } else if (op.kind === 'set-attr-asset') {
          const prev = bucket?.attrOps.get(op.attr);
          if (prev) {
            snaps.push({ kind: 'attr', attr: op.attr, value: prev, source: 'op' });
          } else if (bucket?.origAttrs.has(op.attr)) {
            snaps.push({
              kind: 'attr',
              attr: op.attr,
              value: bucket.origAttrs.get(op.attr) ?? null,
              source: 'orig',
            });
          } else if (anchor.hasAttribute(op.attr)) {
            snaps.push({
              kind: 'attr',
              attr: op.attr,
              value: anchor.getAttribute(op.attr),
              source: 'dom-present',
            });
          } else {
            snaps.push({ kind: 'attr', attr: op.attr, value: null, source: 'dom-missing' });
          }
        }
      }
      return snaps;
    },
    [ensureInstanceId],
  );

  // Restore the snapshotted values to bucket + DOM. Mirrors the bucket-empty
  // logic of `cancelEdits` so an undo back to the absolute baseline cleans up.
  const restoreSnapshot = useCallback(
    (
      line: number,
      column: number,
      snaps: Snap[],
      recreate = false,
      file?: string | null,
      bucketId?: string,
    ) => {
      const found = findBucketById(pendingRef.current, bucketId);
      const requested = locKey(line, column, file);
      const key =
        found?.key ??
        resolveBucketKey(
          bucketAliasesRef.current,
          requested,
          true,
          pendingRef.current.has(requested),
        );
      let bucket = found?.bucket ?? pendingRef.current.get(key);
      if (!bucket && recreate) {
        bucket = createBucket(line, column, file ?? null);
        pendingRef.current.set(requested, bucket);
      }
      if (!bucket) return;
      // Style/attr snaps share the loc-level anchor (first match);
      // text snaps look up their per-instance node below. The file keeps a
      // sibling edit's undo off the entry-file element at the same coordinates.
      const sharedAnchor = findAnchor(bucket.line, bucket.column, undefined, bucket.file);
      const sharedStyle = (sharedAnchor?.style ?? {}) as unknown as Record<string, string>;
      for (const snap of snaps) {
        if (snap.kind === 'style') {
          if (snap.existed) {
            const prev = snap.value;
            const v = prev.value ?? '';
            // Undo restores the edit's original position in the text timeline.
            bucket.styleOps.set(snap.key, { ...prev });
            if (sharedAnchor?.isConnected) sharedStyle[snap.key] = v;
          } else {
            bucket.styleOps.delete(snap.key);
            const orig = bucket.origStyle.get(snap.key);
            if (sharedAnchor?.isConnected) sharedStyle[snap.key] = orig ?? '';
          }
        } else if (snap.kind === 'text') {
          if (snap.target) bucket.textTargets.set(snap.instanceId, snap.target);
          const textAnchor = findTextAnchor(
            snap.instanceId,
            bucket.textTargets.get(snap.instanceId),
          );
          if (snap.html !== undefined) bucket.origHtmls.set(snap.instanceId, snap.html);
          if (snap.text !== undefined) bucket.origTexts.set(snap.instanceId, { value: snap.text });
          if (snap.steps.length) bucket.textEdits.set(snap.instanceId, snap.steps);
          else bucket.textEdits.delete(snap.instanceId);
          const html = bucket.origHtmls.get(snap.instanceId);
          if (textAnchor?.isConnected && html !== undefined) {
            replayDomTextEdits(textAnchor, html, snap.steps);
          }
        } else if (snap.kind === 'attr') {
          if (snap.source === 'op') {
            const op = snap.value as Sequenced<AssetAttrOp>;
            bucket.attrOps.set(snap.attr, { ...op, seq: editLedger.next() });
            if (sharedAnchor?.isConnected) sharedAnchor.setAttribute(snap.attr, op.previewUrl);
          } else {
            bucket.attrOps.delete(snap.attr);
            const orig = bucket.origAttrs.get(snap.attr);
            if (sharedAnchor?.isConnected) {
              if (orig === null || orig === undefined) sharedAnchor.removeAttribute(snap.attr);
              else sharedAnchor.setAttribute(snap.attr, orig);
            }
          }
        }
      }
      if (bucketIsEmpty(bucket)) pendingRef.current.delete(key);
      refreshCount();
    },
    [findAnchor, findTextAnchor, refreshCount],
  );

  const bufferOps = useCallback(
    (line: number, column: number, anchor: HTMLElement, ops: EditOp[], file?: string | null) => {
      const found = findSlideSource(anchor, slideId, { hostOnly: true });
      const target = found ?? { file: file ?? null, line, column, anchor };
      const instanceId = ops.some(
        (op) => op.kind === 'set-text' || op.kind === 'set-text-range-style',
      )
        ? ensureInstanceId(target.anchor)
        : undefined;
      const snaps = snapshotForOps(target.line, target.column, target.anchor, ops, target.file);
      applyOpsRaw(target.line, target.column, target.anchor, ops, target.file);
      const bucketId = pendingRef.current.get(locKey(target.line, target.column, target.file))?.id;
      const textAfter = snapshotForOps(
        target.line,
        target.column,
        target.anchor,
        ops,
        target.file,
      ).filter((snap) => snap.kind === 'text');
      const sharedOps = ops.filter(
        (op) => op.kind !== 'set-text' && op.kind !== 'set-text-range-style',
      );
      const first = ops[0];
      const opKey = first
        ? first.kind === 'set-style'
          ? first.key
          : first.kind === 'set-attr-asset'
            ? first.attr
            : 'text'
        : 'noop';
      const coalesceKey = `inspector:${locKey(target.line, target.column, target.file)}:${first?.kind ?? 'noop'}:${opKey}`;
      const reveal = [captureRevealTarget(target)];
      history.record({
        coalesceKey,
        pageIndex,
        undo: () => {
          restoreSnapshot(target.line, target.column, snaps, false, target.file, bucketId);
          revealTargets(reveal, pageIndex);
        },
        redo: () => {
          const found = findBucketById(pendingRef.current, bucketId);
          const redoFile = found?.bucket.file ?? target.file;
          const redoLine = found?.bucket.line ?? target.line;
          const redoColumn = found?.bucket.column ?? target.column;
          if (sharedOps.length) {
            applyOpsRaw(
              redoLine,
              redoColumn,
              findAnchor(redoLine, redoColumn, instanceId, redoFile),
              sharedOps,
              redoFile,
              true,
              bucketId,
            );
          }
          if (textAfter.length)
            restoreSnapshot(redoLine, redoColumn, textAfter, true, redoFile, bucketId);
          revealTargets(reveal, pageIndex);
        },
      });
    },
    [
      applyOpsRaw,
      snapshotForOps,
      restoreSnapshot,
      findAnchor,
      history,
      ensureInstanceId,
      slideId,
      pageIndex,
      revealTargets,
    ],
  );

  const bufferBatch = useCallback(
    (input: VisualEdit[], coalesceKey?: string) => {
      if (input.length === 0 || committing) return;
      const edits = input.map((edit) => ({
        ...edit,
        ...findSlideSource(edit.anchor, slideId, { hostOnly: true }),
      }));
      const snapshots = edits.map((edit) =>
        snapshotForOps(edit.line, edit.column, edit.anchor, edit.ops, edit.file),
      );
      for (const edit of edits)
        applyOpsRaw(edit.line, edit.column, edit.anchor, edit.ops, edit.file);
      const bucketIds = edits.map(
        (edit) => pendingRef.current.get(locKey(edit.line, edit.column, edit.file))?.id,
      );
      const reveal = edits.map(captureRevealTarget);
      history.record({
        coalesceKey,
        pageIndex,
        undo: () => {
          for (let index = edits.length - 1; index >= 0; index--) {
            const edit = edits[index];
            restoreSnapshot(
              edit.line,
              edit.column,
              snapshots[index],
              false,
              edit.file,
              bucketIds[index],
            );
          }
          revealTargets(reveal, pageIndex);
        },
        redo: () => {
          for (let index = 0; index < edits.length; index++) {
            const edit = edits[index];
            const found = findBucketById(pendingRef.current, bucketIds[index]);
            const redoFile = found?.bucket.file ?? edit.file;
            const redoLine = found?.bucket.line ?? edit.line;
            const redoColumn = found?.bucket.column ?? edit.column;
            applyOpsRaw(
              redoLine,
              redoColumn,
              findAnchor(redoLine, redoColumn, undefined, redoFile),
              edit.ops,
              redoFile,
              true,
              bucketIds[index],
            );
          }
          revealTargets(reveal, pageIndex);
        },
      });
    },
    [
      applyOpsRaw,
      snapshotForOps,
      restoreSnapshot,
      findAnchor,
      history,
      committing,
      slideId,
      pageIndex,
      revealTargets,
    ],
  );

  // Every DOM instance of the loc hides: removal edits the shared JSX, so
  // `.map()` items and reused components all disappear on save.
  const setRemovedRaw = useCallback(
    (line: number, column: number, removed: boolean, file?: string | null, followAlias = false) => {
      const requested = locKey(line, column, file);
      const key = resolveBucketKey(
        bucketAliasesRef.current,
        requested,
        followAlias,
        pendingRef.current.has(requested),
      );
      let bucket = pendingRef.current.get(key);
      if (!bucket) {
        if (!removed) return;
        bucket = createBucket(line, column, file ?? null);
        pendingRef.current.set(requested, bucket);
      }
      bucket.removed = removed;
      const root = document.querySelector<HTMLElement>('[data-inspector-root]');
      for (const el of root?.querySelectorAll(`[data-slide-loc="${key}"]`) ?? []) {
        el.toggleAttribute(REMOVED_ATTR, removed);
      }
      if (bucketIsEmpty(bucket)) pendingRef.current.delete(key);
      refreshCount();
    },
    [refreshCount],
  );

  const removeElements = useCallback(
    (targets: SelectedTarget[]) => {
      if (committing) return;
      const unique = new Map<string, SelectedTarget>();
      for (const target of independentTargets(targets)) {
        const hit = findSlideSource(target.anchor, slideId, { hostOnly: true }) ?? target;
        const key = locKey(hit.line, hit.column, hit.file);
        if (!pendingRef.current.get(key)?.removed) unique.set(key, hit);
      }
      const removed = [...unique.values()];
      if (!removed.length) return;
      const reveal = removed.map(captureRevealTarget);
      const apply = (value: boolean, followAlias = false) => {
        for (const target of removed)
          setRemovedRaw(target.line, target.column, value, target.file, followAlias);
      };
      apply(true);
      setSelection([]);
      history.record({
        pageIndex,
        undo: () => {
          apply(false, true);
          revealTargets(reveal, pageIndex);
        },
        redo: () => {
          apply(true, true);
          setSelection([]);
        },
      });
    },
    [committing, slideId, setRemovedRaw, setSelection, history, pageIndex, revealTargets],
  );

  const visual = useVisualEditor({
    active,
    inlineEditing: !!inlineEdit,
    committing,
    slideId,
    selection,
    setSelection,
    bufferBatch,
    removeElements,
  });

  const writeEdits = useCallback(
    async (structure?: StructureRequest): Promise<BatchResponse | null> => {
      const buckets = pendingRef.current;
      commitFailureRef.current = null;
      if (buckets.size === 0 && !structure) return null;
      const dryRun = structure?.dryRun ?? false;
      type PendingItem = {
        bucket: Bucket;
        seq: number;
        instanceId?: string;
        property?: string;
        edit: Edit;
        onSuccess: (bucket: Bucket) => void;
      };
      const pending: PendingItem[] = [];
      for (const bucket of buckets.values()) {
        const { file, line, column, styleOps, textEdits, attrOps } = bucket;
        const located = file ? { file } : {};
        // A dry run reads elements back, including ones a cut is about to remove.
        if (bucket.removed && !dryRun) {
          pending.push({
            bucket,
            // Removals go last so edits inside the removed element don't fail
            // with "target was removed by an earlier edit".
            seq: Number.MAX_SAFE_INTEGER,
            edit: { ...located, line, column, ops: [{ kind: 'remove-element' }] },
            onSuccess: (b) => {
              b.removed = false;
            },
          });
        }
        for (const [k, op] of styleOps) {
          pending.push({
            bucket,
            seq: op.seq,
            property: `${slideId}\n${locKey(line, column, file)}\nstyle:${k}`,
            edit: {
              ...located,
              line,
              column,
              ops: [{ kind: 'set-style', key: k, value: op.value, prevText: op.prevText }],
            },
            // An edit made while this save was in flight replaces the op under
            // the same key; it stays pending, now on top of the saved value.
            onSuccess: (b) => {
              if (b.styleOps.get(k)?.seq !== op.seq) {
                b.origStyle.set(k, op.value ?? '');
                return;
              }
              b.styleOps.delete(k);
              b.origStyle.delete(k);
            },
          });
        }
        for (const [attr, op] of attrOps) {
          pending.push({
            bucket,
            seq: op.seq,
            property: `${slideId}\n${locKey(line, column, file)}\nattr:${attr}`,
            edit: {
              ...located,
              line,
              column,
              ops: [
                {
                  kind: 'set-attr-asset',
                  attr,
                  assetPath: op.assetPath,
                  previewUrl: op.previewUrl,
                },
              ],
            },
            onSuccess: (b) => {
              if (b.attrOps.get(attr)?.seq !== op.seq) {
                b.origAttrs.set(attr, op.previewUrl);
                return;
              }
              b.attrOps.delete(attr);
              b.origAttrs.delete(attr);
            },
          });
        }
        for (const [instanceId, steps] of textEdits) {
          const target = bucket.textTargets.get(instanceId);
          const editFile = target ? target.file : file;
          for (const step of steps) {
            pending.push({
              bucket,
              seq: step.seq,
              instanceId,
              edit: {
                ...(editFile ? { file: editFile } : {}),
                line: target?.line ?? line,
                column: target?.column ?? column,
                ops: [step.op],
              },
              onSuccess: (b) => {
                const html = b.origHtmls.get(instanceId);
                if (html !== undefined) b.origHtmls.set(instanceId, textEditHtml(html, [step]));
                if (step.op.kind === 'set-text')
                  b.origTexts.set(instanceId, { value: step.op.value });
                const remaining = (b.textEdits.get(instanceId) ?? []).filter(
                  (item) => item.seq !== step.seq,
                );
                if (remaining.length) b.textEdits.set(instanceId, remaining);
                else b.textEdits.delete(instanceId);
              },
            });
          }
        }
      }
      const settle = (item: PendingItem) => {
        item.onSuccess(item.bucket);
        if (item.property) editLedger.record(item.property, item.seq);
        if (!bucketIsEmpty(item.bucket)) return;
        for (const [key, pendingBucket] of pendingRef.current) {
          if (pendingBucket === item.bucket) pendingRef.current.delete(key);
        }
      };
      const writes = pending.filter((item) => {
        if (!item.property || !editLedger.superseded(item.property, item.seq)) return true;
        settle(item);
        return false;
      });
      writes.sort((a, b) => a.seq - b.seq);
      const lastTextEdit = new Map<string, number>();
      for (const [index, item] of writes.entries()) {
        if (!item.instanceId) continue;
        item.edit.dependsOn = lastTextEdit.get(item.instanceId);
        lastTextEdit.set(item.instanceId, index);
      }
      if (writes.length === 0 && buckets.size > 0 && !dryRun) {
        pendingRef.current = new Map();
        bucketAliasesRef.current = new Map();
        setPendingCount(0);
        history.clear();
      }
      const extra = structure?.edits ?? [];
      if (writes.length + extra.length === 0) return null;
      let wrote = !dryRun;
      if (!dryRun) setCommitting(true);
      try {
        const response = await applyBatch(
          [...writes.map((p) => p.edit), ...extra],
          structure ? { dryRun, atomic: !dryRun } : undefined,
        );
        const results = response.results.slice(0, writes.length);
        const structureResults = { ...response, results: response.results.slice(writes.length) };
        if (dryRun) return structureResults;
        if (response.aborted) {
          wrote = false;
          const failed = response.results.find((result) => !result.ok);
          toast.error(`${t.inspector.saveFailed} ${failed?.error ?? ''}`.trim());
          return structureResults;
        }
        const failures: string[] = [];
        for (let i = 0; i < results.length; i++) {
          const item = writes[i];
          const r = results[i];
          if (r.ok) {
            settle(item);
          } else {
            failures.push(`line ${item.edit.line}: ${r.error ?? 'edit failed'}`);
          }
        }
        refreshCount();
        if (failures.length > 0) {
          commitFailureRef.current = `${t.inspector.saveFailed} ${failures.join('; ')}`;
          toast.error(commitFailureRef.current);
        }
        return structureResults;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        commitFailureRef.current = `${t.inspector.saveFailed} ${msg}`;
        toast.error(commitFailureRef.current);
        throw err;
      } finally {
        if (!dryRun) setCommitting(false);
        if (wrote) history.clear();
      }
    },
    [applyBatch, history, refreshCount, slideId, t],
  );

  // Two commits in flight would send the same buffered ops twice.
  const commitEdits = useCallback(async () => {
    await commitQueue.run(() => writeEdits());
  }, [commitQueue, writeEdits]);

  const runStructure = useCallback(
    (request: StructureRequest) => commitQueue.run(() => writeEdits(request)),
    [commitQueue, writeEdits],
  );

  // Swaps the whole file, so it waits its turn behind any save and holds the
  // editor still until it lands.
  const runRestore = useCallback(
    (token: string, direction: 'undo' | 'redo') =>
      commitQueue.run(async () => {
        if (hasBufferedOps(pendingRef.current)) throw new Error(t.inspector.restoreBlocked);
        setCommitting(true);
        try {
          await restoreStructure(token, direction);
        } finally {
          setCommitting(false);
        }
      }),
    [commitQueue, restoreStructure, t],
  );

  const revisionRef = useRef(revision);
  const createdRef = useRef<{
    locs: SourceLocation[];
    pageIndex: number;
    seen: unknown;
    options: CreatedOptions;
  } | null>(null);
  const startInlineEditRef = useRef<(target: InlineEditTarget) => void>(() => {});

  const flushCreated = useCallback(() => {
    const pending = createdRef.current;
    if (!pending) return;
    createdRef.current = null;
    let attempts = 0;
    const resolve = () => {
      if (pending.pageIndex !== pageIndexRef.current) return;
      const layer = document.querySelector(
        `[data-inspector-root] [${PAGE_LAYER_ATTR}="${pending.pageIndex}"]`,
      );
      const targets = pending.locs.flatMap((loc) => {
        const el = layer?.querySelector<HTMLElement>(
          `[data-slide-loc="${loc.line}:${loc.column}"]`,
        );
        const hit = el && findSlideSource(el, slideId, { hostOnly: true });
        return hit && hit.anchor === el ? [hit] : [];
      });
      if (targets.length < pending.locs.length && ++attempts < 30) {
        requestAnimationFrame(resolve);
        return;
      }
      if (!targets.length) return;
      setSelection(targets);
      if (pending.options.edit && targets.length === 1) {
        startInlineEditRef.current({ ...targets[0], selectAll: true });
      }
      pending.options.onReady?.(targets);
    };
    resolve();
  }, [slideId, setSelection]);

  // Elements a write just created are selected once the reloaded module has
  // rendered them; until then their locations still name older elements.
  const selectCreated = useCallback(
    (locs: SourceLocation[], seen: unknown, options: CreatedOptions = {}) => {
      createdRef.current = {
        locs,
        pageIndex: options.pageIndex ?? pageIndexRef.current,
        seen,
        options,
      };
      if (revisionRef.current !== seen) flushCreated();
    },
    [flushCreated],
  );

  useEffect(() => {
    revisionRef.current = revision;
    if (createdRef.current && createdRef.current.seen !== revision) flushCreated();
  }, [revision, flushCreated]);

  const structure = useStructureEditor({
    active,
    inlineEditing: !!inlineEdit,
    committing,
    slideId,
    pageIndex,
    selection,
    setSelection,
    removeElements,
    bufferBatch,
    runStructure,
    runRestore,
    selectCreated,
    revisionRef,
  });

  const cancelEdits = useCallback(() => {
    if (pendingRef.current.size === 0) {
      history.clear();
      return;
    }
    const root = document.querySelector<HTMLElement>('[data-inspector-root]');
    for (const b of pendingRef.current.values()) {
      const sharedEl = root?.querySelector<HTMLElement>(
        slideLocSelector({ file: b.file, line: b.line, column: b.column }),
      );
      if (sharedEl) {
        const style = sharedEl.style as unknown as Record<string, string>;
        for (const [k, v] of b.origStyle) style[k] = v;
        for (const [attr, value] of b.origAttrs) {
          if (value === null) sharedEl.removeAttribute(attr);
          else sharedEl.setAttribute(attr, value);
        }
      }
      // Each text edit has its own anchor — locate by instance id.
      for (const [instanceId, html] of b.origHtmls) {
        const textEl =
          root?.querySelector<HTMLElement>(`[${INSTANCE_ID_ATTR}="${instanceId}"]`) ?? null;
        if (textEl?.isConnected) textEl.innerHTML = html.html;
      }
      for (const [instanceId, orig] of b.origTexts) {
        const textEl =
          root?.querySelector<HTMLElement>(`[${INSTANCE_ID_ATTR}="${instanceId}"]`) ?? null;
        if (textEl?.isConnected) setEditableText(textEl, orig.value);
      }
    }
    for (const el of root?.querySelectorAll(`[${REMOVED_ATTR}]`) ?? []) {
      el.removeAttribute(REMOVED_ATTR);
    }
    pendingRef.current = new Map();
    bucketAliasesRef.current = new Map();
    setPendingCount(0);
    setOpsVersion((version) => version + 1);
    history.clear();
  }, [history]);

  // Rejects while any edit is still buffered, even when only some of them failed.
  const saveEdits = async () => {
    await commitEdits().catch(() => {});
    if (hasBufferedOps(pendingRef.current)) {
      throw new Error(commitFailureRef.current ?? t.inspector.saveFailed);
    }
  };

  // Auto-flush on inspector close and on route unmount so toggling
  // off or navigating away doesn't drop buffered edits. Failures are
  // surfaced via toast inside `commitEdits`; the catch here only
  // swallows the rethrown rejection.
  const commitRef = useRef(commitEdits);
  commitRef.current = commitEdits;
  const saveRef = useRef(saveEdits);
  saveRef.current = saveEdits;
  useEffect(() => {
    if (!active) commitRef.current().catch(() => {});
  }, [active]);
  // Nothing else reports the edits once this unmounts.
  useEffect(() => {
    return () => trackWrite(pendingRef, () => saveRef.current());
  }, []);

  useUnsavedSource({
    kind: 'draft',
    dirty: () => commitQueue.busy() || hasBufferedOps(pendingRef.current),
    save: saveEdits,
    discard: cancelEdits,
  });

  // Re-apply buffered ops onto any `[data-slide-loc]` element that gets
  // (re)mounted in the slide canvas. Without this, navigating to a
  // different page and back drops the optimistic styles, since the
  // page's DOM nodes are torn down on unmount even though the buffer
  // (keyed by source line:col) survives.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-inspector-root]');
    if (!root) return;

    const applyBuffered = (el: HTMLElement) => {
      const loc = el.dataset.slideLoc;
      if (!loc) return;
      const bucket = pendingRef.current.get(loc);
      if (!bucket) return;
      const style = el.style as unknown as Record<string, string>;
      for (const [key, op] of bucket.styleOps) {
        const v = op.value ?? '';
        if (style[key] !== v) style[key] = v;
      }
      for (const [attr, op] of bucket.attrOps) {
        if (el.getAttribute(attr) !== op.previewUrl) el.setAttribute(attr, op.previewUrl);
      }
      if (bucket.removed && !el.hasAttribute(REMOVED_ATTR)) el.setAttribute(REMOVED_ATTR, '');
    };

    let observer: MutationObserver | null = null;
    const replayAll = () => {
      if (pendingRef.current.size === 0) return;
      observer?.disconnect();
      const relocations: { key: string; nextKey: string; bucket: Bucket }[] = [];
      for (const [key, bucket] of pendingRef.current) {
        for (const [instanceId, target] of bucket.textTargets) {
          if (target.pageIndex !== pageIndex) continue;
          const stamped = root.querySelector<HTMLElement>(`[${INSTANCE_ID_ATTR}="${instanceId}"]`);
          const anchor = stamped ?? findRememberedTarget(root, target.canvasPath);
          if (!anchor || anchor.tagName !== target.anchor.tagName) continue;
          const steps = bucket.textEdits.get(instanceId) ?? [];
          const html = bucket.origHtmls.get(instanceId);
          if (!html) continue;
          if (!stamped) {
            const text = readEditableText(anchor);
            const matchesBaseline = bucket.origTexts.get(instanceId)?.value === text;
            if (
              !matchesBaseline &&
              !steps.some((step) => step.op.kind === 'set-text' && step.op.value === text)
            )
              continue;
          }
          const hit = findSlideSource(anchor, slideId, { hostOnly: true });
          if (!hit || hit.anchor !== anchor) continue;
          const nextFile = hit.file ?? null;
          const destKey = locKey(hit.line, hit.column, nextFile);
          const occupied = destKey !== key && pendingRef.current.has(destKey);
          if (relocationDecision(key, destKey, occupied) === 'stay') {
            if (!anchor.isContentEditable) replayDomTextEdits(anchor, html, steps);
            continue;
          }
          anchor.setAttribute(INSTANCE_ID_ATTR, instanceId);
          bucket.textTargets.set(instanceId, { ...rememberTarget(hit), pageIndex });
          bucket.line = hit.line;
          bucket.column = hit.column;
          bucket.file = nextFile;
          // Native editing can mutate child nodes before its input event updates the buffer.
          if (!anchor.isContentEditable) replayDomTextEdits(anchor, html, steps);
        }
        const nextKey = locKey(bucket.line, bucket.column, bucket.file);
        if (nextKey !== key) relocations.push({ key, nextKey, bucket });
      }
      let moved = true;
      while (moved) {
        moved = false;
        for (let index = relocations.length - 1; index >= 0; index--) {
          const { key, nextKey, bucket } = relocations[index];
          if (pendingRef.current.has(nextKey)) {
            const held = parseSlideLoc(key);
            if (held) {
              bucket.line = held.line;
              bucket.column = held.column;
              bucket.file = held.file;
            }
            continue;
          }
          pendingRef.current.delete(key);
          pendingRef.current.set(nextKey, bucket);
          recordBucketMove(bucketAliasesRef.current, key, nextKey);
          relocations.splice(index, 1);
          moved = true;
        }
      }
      root.querySelectorAll<HTMLElement>('[data-slide-loc]').forEach(applyBuffered);
      observer?.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-slide-loc'],
      });
    };

    replayAll();
    observer = new MutationObserver(replayAll);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-slide-loc'],
    });
    return () => observer?.disconnect();
  }, [pageIndex, slideId]);

  useEffect(() => {
    setSelectionState([]);
    const pending = pendingRevealRef.current;
    if (!pending) return;
    if (pending.pageIndex !== pageIndex) {
      pendingRevealRef.current = null;
      return;
    }
    if (flushReveal()) return;
    const root = document.querySelector<HTMLElement>('[data-inspector-root]');
    if (!root) return;
    const observer = new MutationObserver(() => {
      if (flushReveal()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pageIndex, flushReveal]);

  useEffect(() => {
    if (!selection.length) return;
    const root = document.querySelector<HTMLElement>('[data-inspector-root]');
    if (!root) return;
    const revalidate = () => {
      let changed = false;
      const next = selection.map((target) => {
        const anchor = target.anchor.isConnected
          ? target.anchor
          : (findRememberedTarget(root, target.canvasPath) ??
            root.querySelector<HTMLElement>(
              slideLocSelector({
                file: target.file ?? null,
                line: target.line,
                column: target.column,
              }),
            ));
        if (!anchor) return target;
        const hit = findSlideSource(anchor, slideId, { hostOnly: true });
        if (
          !hit ||
          (hit.anchor === target.anchor &&
            hit.line === target.line &&
            hit.column === target.column &&
            (hit.file ?? null) === (target.file ?? null))
        )
          return target;
        changed = true;
        return rememberTarget(hit);
      });
      if (changed) setSelection(next);
    };
    revalidate();
    const observer = new MutationObserver(revalidate);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-slide-loc'],
    });
    return () => observer.disconnect();
  }, [selection, setSelection, slideId]);

  const setMode = useCallback(
    (next: InspectorMode) => {
      if (next === mode) return;
      if (next === 'comment' && mode !== 'comment') modeBeforeCommentRef.current = mode;
      if (mode === 'edit') {
        setSelected(null);
        setInlineEdit(null);
      }
      setModeState(next);
    },
    [mode, setSelected],
  );

  const toggle = useCallback(() => {
    setMode(active ? 'preview' : 'edit');
  }, [active, setMode]);

  const exitCommentMode = useCallback(() => {
    if (commentMode) setMode(modeBeforeCommentRef.current);
  }, [commentMode, setMode]);

  const togglePanel = useCallback(() => {
    setPanelOpen(!active || panelHidden || !panelOpen);
    setMode('edit');
    onPanelOpen?.();
  }, [active, panelHidden, panelOpen, onPanelOpen, setMode]);

  const cancel = useCallback(() => {
    setSelected(null);
  }, [setSelected]);

  const inlineEditSessionRef = useRef(0);
  const startInlineEdit = useCallback(
    (target: InlineEditTarget) => {
      inlineBaselinesRef.current.set(target.anchor, {
        text: readEditableText(target.anchor),
        html: captureTextDom(target.anchor),
      });
      setInlineSelection(null);
      setSelection([
        { file: target.file, line: target.line, column: target.column, anchor: target.anchor },
      ]);
      setInlineEdit({ ...target, session: ++inlineEditSessionRef.current });
    },
    [setSelection],
  );

  startInlineEditRef.current = startInlineEdit;

  const stopInlineEdit = useCallback(() => {
    setInlineEdit(null);
    setInlineSelection(null);
  }, []);

  // Deselecting, selecting another element, or an HMR anchor swap all end
  // the inline session — the contenteditable node is gone or no longer the
  // selection's anchor.
  useEffect(() => {
    if (inlineEdit && selected?.anchor !== inlineEdit.anchor) stopInlineEdit();
  }, [selected, inlineEdit, stopInlineEdit]);

  const openReplace = useCallback((anchor: HTMLElement) => {
    const loc = anchor.dataset.slideLoc;
    if (!loc) return;
    const parsed = parseSlideLoc(loc);
    if (!parsed) return;
    setReplaceTarget({ ...parsed, anchor });
  }, []);

  useEffect(() => {
    if (import.meta.env.PROD) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        isShortcutControlTarget(e.target) ||
        isTypingTarget(e.target) ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        togglePanel();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        if (commentMode) exitCommentMode();
        else setMode('comment');
      } else if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        setMode('preview');
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setMode('edit');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePanel, commentMode, exitCommentMode, setMode]);

  const openCrop = useCallback((anchor: HTMLImageElement) => {
    const loc = anchor.dataset.slideLoc;
    if (!loc) return;
    const parsed = parseSlideLoc(loc);
    if (!parsed) return;
    const cs = window.getComputedStyle(anchor);
    setCropTarget({
      ...parsed,
      anchor,
      src: anchor.currentSrc || anchor.src,
      targetWidth: anchor.offsetWidth || anchor.getBoundingClientRect().width,
      targetHeight: anchor.offsetHeight || anchor.getBoundingClientRect().height,
      initialFit: cs.objectFit === 'contain' ? 'contain' : 'cover',
      initialPosition: parseObjectPosition(cs.objectPosition),
      initialRect: parseObjectViewBox(cs.getPropertyValue('object-view-box')),
    });
  }, []);

  const value = useMemo<InspectorCtx>(
    () => ({
      slideId,
      pageIndex,
      mode,
      setMode,
      active,
      commentMode,
      exitCommentMode,
      toggle,
      panelOpen,
      panelHidden,
      togglePanel,
      cancel,
      comments,
      error,
      add,
      update,
      remove,
      selection,
      setSelection,
      bufferBatch,
      visual,
      structure,
      removeElements,
      selected,
      setSelected,
      inlineEdit,
      inlineSelection,
      setInlineSelection,
      registerInlineStyle,
      applyInlineStyle,
      startInlineEdit,
      stopInlineEdit,
      opsVersion,
      applyEdit,
      bufferOps,
      pendingCount,
      commitEdits,
      cancelEdits,
      committing,
      openCrop,
      openReplace,
    }),
    [
      slideId,
      pageIndex,
      mode,
      setMode,
      active,
      commentMode,
      exitCommentMode,
      toggle,
      panelOpen,
      panelHidden,
      togglePanel,
      cancel,
      comments,
      error,
      add,
      update,
      remove,
      selection,
      setSelection,
      setSelected,
      bufferBatch,
      visual,
      structure,
      removeElements,
      selected,
      inlineEdit,
      inlineSelection,
      registerInlineStyle,
      applyInlineStyle,
      startInlineEdit,
      stopInlineEdit,
      opsVersion,
      applyEdit,
      bufferOps,
      pendingCount,
      commitEdits,
      cancelEdits,
      committing,
      openCrop,
      openReplace,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {replaceTarget && (
        <AssetPickerDialog
          slideId={slideId}
          onClose={() => setReplaceTarget(null)}
          onPick={(asset, scope) => {
            const { file, line, column, anchor } = replaceTarget;
            const assetPath =
              scope === 'global' ? `@assets/${asset.name}` : `./assets/${asset.name}`;
            const ops: EditOp[] = [
              {
                kind: 'set-attr-asset',
                attr: 'src',
                assetPath,
                previewUrl: asset.url,
              },
            ];
            if (anchor.tagName === 'IMG' && anchor.isConnected) {
              const cs = window.getComputedStyle(anchor);
              if (cs.objectFit !== 'cover' && cs.objectFit !== 'contain') {
                ops.push({ kind: 'set-style', key: 'objectFit', value: 'cover' });
              }
              const op = cs.objectPosition.trim();
              if (!op || op === '0% 0%' || op === 'auto') {
                ops.push({ kind: 'set-style', key: 'objectPosition', value: '50% 50%' });
              }
            }
            bufferOps(line, column, anchor, ops, file);
            setReplaceTarget(null);
          }}
        />
      )}
      {cropTarget && (
        <ImageCropDialog
          src={cropTarget.src}
          targetWidth={cropTarget.targetWidth}
          targetHeight={cropTarget.targetHeight}
          initialFit={cropTarget.initialFit}
          initialPosition={cropTarget.initialPosition}
          initialRect={cropTarget.initialRect}
          onClose={() => setCropTarget(null)}
          onApply={(result) => {
            const { file, line, column, anchor } = cropTarget;
            if (anchor.isConnected) {
              const ops: EditOp[] = [
                { kind: 'set-style', key: 'objectFit', value: result.fit },
                { kind: 'set-style', key: 'objectPosition', value: '50% 50%' },
              ];
              if (result.fit === 'cover') {
                const { x, y, width, height } = result.rect;
                const top = round2(y);
                const left = round2(x);
                const right = round2(100 - x - width);
                const bottom = round2(100 - y - height);
                ops.push({
                  kind: 'set-style',
                  key: 'objectViewBox',
                  value: `inset(${top}% ${right}% ${bottom}% ${left}%)`,
                });
              } else {
                ops.push({ kind: 'set-style', key: 'objectViewBox', value: null });
              }
              bufferOps(line, column, anchor, ops, file);
            }
            setCropTarget(null);
          }}
        />
      )}
    </Ctx.Provider>
  );
}

function parseObjectViewBox(value: string): ImageCropRect | null {
  const v = value?.trim();
  if (!v || v === 'none') return null;
  const m = v.match(/^inset\(([^)]+)\)$/);
  if (!m?.[1]) return null;
  const nums = m[1]
    .trim()
    .split(/\s+/)
    .map((p) => {
      const n = p.match(/^(-?\d+(?:\.\d+)?)%$/);
      return n?.[1] ? Number(n[1]) : null;
    });
  if (nums.some((n) => n === null)) return null;
  let top: number, right: number, bottom: number, left: number;
  if (nums.length === 1) {
    top = right = bottom = left = nums[0] as number;
  } else if (nums.length === 2) {
    top = bottom = nums[0] as number;
    right = left = nums[1] as number;
  } else if (nums.length === 3) {
    top = nums[0] as number;
    right = left = nums[1] as number;
    bottom = nums[2] as number;
  } else if (nums.length === 4) {
    top = nums[0] as number;
    right = nums[1] as number;
    bottom = nums[2] as number;
    left = nums[3] as number;
  } else {
    return null;
  }
  const x = left;
  const y = top;
  const width = 100 - left - right;
  const height = 100 - top - bottom;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function parseObjectPosition(value: string): { x: number; y: number } {
  const parts = value.trim().split(/\s+/);
  const xRaw = parts[0] ?? '50%';
  const yRaw = parts[1] ?? xRaw;
  return { x: parsePercent(xRaw, 50), y: parsePercent(yRaw, 50) };
}

function parsePercent(s: string, fallback: number): number {
  if (s === 'center') return 50;
  if (s === 'left' || s === 'top') return 0;
  if (s === 'right' || s === 'bottom') return 100;
  const m = s.match(/(-?\d+(?:\.\d+)?)%/);
  if (m?.[1]) return Number(m[1]);
  return fallback;
}

export function InspectModeSwitcher() {
  const t = useLocale();
  const { mode, setMode, comments } = useInspector();
  if (import.meta.env.PROD) return null;
  const items: { value: InspectorMode; label: string; shortcut: string; icon: ReactNode }[] = [
    { value: 'preview', label: t.inspector.previewMode, shortcut: 'V', icon: <Eye /> },
    { value: 'edit', label: t.inspector.editMode, shortcut: 'E', icon: <Pencil /> },
    { value: 'comment', label: t.inspector.commentMode, shortcut: 'C', icon: <MessageSquare /> },
  ];
  const index = Math.max(
    0,
    items.findIndex((item) => item.value === mode),
  );
  const pending = comments.length;
  const accessibleName = (item: (typeof items)[number]) =>
    item.value === 'comment' && pending > 0
      ? `${item.label} · ${format(plural(pending, t.inspector.commentsCount), { count: pending })}`
      : item.label;
  return (
    <ToggleGroup
      size="sm"
      spacing={1}
      value={[mode]}
      onValueChange={(value) => {
        const next = value[0] as InspectorMode | undefined;
        if (next && next !== mode) setMode(next);
      }}
      aria-label={`${t.inspector.previewMode} / ${t.inspector.editMode} / ${t.inspector.commentMode}`}
      data-inspector-ui
      className="relative isolate h-8 gap-0 rounded-lg border border-border/70 bg-muted/70 p-0.5"
    >
      <IconSwitcherIndicator index={index} />
      {items.map((item) => (
        <IconTooltip key={item.value} label={item.label} shortcut={item.shortcut}>
          <TooltipTrigger
            render={
              <ToggleGroupItem
                value={item.value}
                aria-label={accessibleName(item)}
                data-inspector-mode={item.value}
                onClick={(event) => {
                  if (event.detail > 0) event.currentTarget.blur();
                }}
                className="relative z-10 h-full w-8 rounded-md px-0 text-muted-foreground hover:bg-transparent data-pressed:bg-transparent data-pressed:text-foreground data-pressed:shadow-none"
              />
            }
          >
            {item.icon}
            {item.value === 'comment' && pending > 0 && (
              <span
                aria-hidden
                className="pointer-events-none absolute -top-1.5 -right-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-brand px-1 font-mono text-[9px] font-semibold leading-none text-brand-foreground nums"
              >
                {pending > 99 ? '99+' : pending}
              </span>
            )}
          </TooltipTrigger>
        </IconTooltip>
      ))}
    </ToggleGroup>
  );
}

export function InspectPanelButton() {
  const t = useLocale();
  const { active, panelOpen, panelHidden, togglePanel } = useInspector();
  if (import.meta.env.PROD) return null;
  const pressed = active && panelOpen && !panelHidden;
  return (
    <Button
      size="sm"
      variant={pressed ? 'secondary' : 'ghost'}
      onClick={togglePanel}
      aria-pressed={pressed}
      title={t.inspector.format}
      aria-label={t.inspector.format}
      data-inspector-ui
    >
      <PanelRight className="size-3.5" />
      <span className="hidden lg:inline">{t.inspector.format}</span>
    </Button>
  );
}
