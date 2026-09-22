import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { SelectedTarget } from '@/components/inspector/inspector-provider';
import { isTypingTarget } from '@/lib/keys';
import { useLocale } from '@/lib/use-locale';
import { type Alignment, alignRects, distributeRects, unionRects } from './geometry';
import type { EditOp } from './use-editor';
import {
  type Canvas,
  type ClearLayoutScope,
  canTransform,
  captureTransform,
  clearLayoutOps,
  editableTargets,
  independentTargets,
  LAYER_INSET_KEYS,
  LAYER_INSET_VALUE,
  LAYER_POSITION_STYLE,
  moveOps,
  previewOps,
  ROTATE_STYLE_KEY,
  readCanvas,
  readFrame,
  readInlineLayout,
  restoreTransform,
  SIZE_BOUNDS_STYLES,
  sizeOps,
  styleOp,
  Z_INDEX_KEY,
} from './visual-dom';

export type VisualEdit = SelectedTarget & { ops: EditOp[] };
export type FramePatch = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
};
export type ArrangeDirection = 'front' | 'back' | 'forward' | 'backward';

function isFlexOrGridItem(node: HTMLElement): boolean {
  const display = node.parentElement ? getComputedStyle(node.parentElement).display : '';
  return display.includes('flex') || display.includes('grid');
}

function stackLevel(node: HTMLElement): number {
  const style = getComputedStyle(node);
  return style.position !== 'static' || isFlexOrGridItem(node)
    ? Number.parseInt(style.zIndex, 10) || 0
    : 0;
}

function layerOps(node: HTMLElement, level: number): EditOp[] {
  if (stackLevel(node) === level) return [];
  const position = getComputedStyle(node).position;
  return [
    ...(position === 'static' && !isFlexOrGridItem(node)
      ? [
          ...Object.entries(LAYER_POSITION_STYLE).map(([key, value]) => styleOp(key, value)),
          ...LAYER_INSET_KEYS.map((key) => styleOp(key, LAYER_INSET_VALUE)),
        ]
      : []),
    styleOp(Z_INDEX_KEY, String(level)),
  ];
}

function anchorsPositionedDescendants(node: HTMLElement): boolean {
  return Array.from(node.querySelectorAll<HTMLElement>('*')).some(
    (child) => child.offsetParent === node && getComputedStyle(child).position === 'absolute',
  );
}

const LAYER_LAYOUT_KEYS = new Set<string>([
  ...Object.keys(LAYER_POSITION_STYLE),
  ...LAYER_INSET_KEYS,
]);

export function planClearLayout(
  selection: SelectedTarget[],
  scope: ClearLayoutScope,
): { edits: VisualEdit[]; keptPosition: boolean } {
  let keptPosition = false;
  const edits = independentTargets(selection).flatMap((target) => {
    let ops = clearLayoutOps(readInlineLayout(target.anchor), scope);
    if (
      ops.some((op) => op.kind === 'set-style' && op.key in LAYER_POSITION_STYLE) &&
      anchorsPositionedDescendants(target.anchor)
    ) {
      keptPosition = true;
      ops = ops.filter((op) => op.kind !== 'set-style' || !LAYER_LAYOUT_KEYS.has(op.key));
    }
    return ops.length ? [{ ...target, ops }] : [];
  });
  return { edits, keptPosition };
}

function preserveLayerLayout(
  edits: VisualEdit[],
  sourceTargets: Map<HTMLElement, SelectedTarget>,
  canvas: Canvas,
): VisualEdit[] | null {
  const descendants = new Set<HTMLElement>();
  for (const edit of edits) {
    if (!edit.ops.some((op) => op.kind === 'set-style' && op.key in LAYER_POSITION_STYLE)) continue;
    for (const node of edit.anchor.querySelectorAll<HTMLElement>('*')) {
      if (getComputedStyle(node).position !== 'absolute') continue;
      if (node.offsetParent && edit.anchor.contains(node.offsetParent)) continue;
      if (!sourceTargets.has(node)) return null;
      descendants.add(node);
    }
  }
  if (!descendants.size) return edits;
  const snapshots = [...descendants].map((node) =>
    captureTransform(sourceTargets.get(node) as SelectedTarget, canvas),
  );
  const originals = edits.map((edit) => captureTransform(edit, canvas));
  try {
    for (const edit of edits) previewOps(edit.anchor, edit.ops);
    const compensated = snapshots.flatMap((original) => {
      const current = captureTransform(original.target, canvas);
      const dx = original.frame.x - current.frame.x;
      const dy = original.frame.y - current.frame.y;
      const resized =
        Math.abs(original.frame.width - current.frame.width) > 0.01 ||
        Math.abs(original.frame.height - current.frame.height) > 0.01;
      if (!resized && Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return [];
      const dimensions = resized
        ? [
            ...Object.entries(SIZE_BOUNDS_STYLES).map(([key, value]) => styleOp(key, value)),
            styleOp('width', `${original.width}px`),
            styleOp('height', `${original.height}px`),
          ]
        : [];
      previewOps(original.target.anchor, dimensions);
      const positioned = resized ? captureTransform(original.target, canvas) : current;
      const ops = [
        ...dimensions,
        ...moveOps(
          positioned,
          {
            x: original.frame.x - positioned.frame.x,
            y: original.frame.y - positioned.frame.y,
          },
          canvas,
        ),
      ];
      previewOps(original.target.anchor, ops);
      return [{ ...original.target, ops }];
    });
    return [...edits, ...compensated];
  } finally {
    for (const snapshot of [...snapshots, ...originals]) restoreTransform(snapshot);
  }
}

type Options = {
  active: boolean;
  inlineEditing: boolean;
  committing: boolean;
  slideId: string;
  selection: SelectedTarget[];
  setSelection: (targets: SelectedTarget[]) => void;
  bufferBatch: (edits: VisualEdit[], coalesceKey?: string) => void;
  removeElements: (targets: SelectedTarget[]) => void;
};

export function useVisualEditor({
  active,
  inlineEditing,
  committing,
  slideId,
  selection,
  setSelection,
  bufferBatch,
  removeElements,
}: Options) {
  const [snapping, setSnapping] = useState(true);
  const t = useLocale();
  const move = useCallback(
    (deltas: { x: number; y: number }[], coalesceKey?: string) => {
      const canvas = readCanvas();
      if (!canvas || committing || selection.some((target) => !canTransform(target, canvas)))
        return;
      const targets = independentTargets(selection);
      if (
        targets.some(
          (_, index) =>
            !deltas[index] ||
            !Number.isFinite(deltas[index].x) ||
            !Number.isFinite(deltas[index].y),
        )
      )
        return;
      const edits = targets.flatMap((target, index) => {
        const delta = deltas[index];
        if (!delta.x && !delta.y) return [];
        return [{ ...target, ops: moveOps(captureTransform(target, canvas), delta, canvas) }];
      });
      bufferBatch(edits, coalesceKey);
    },
    [selection, committing, bufferBatch],
  );

  const align = useCallback(
    (alignment: Alignment, toSlide: boolean) => {
      const canvas = readCanvas();
      if (!canvas) return;
      const rects = independentTargets(selection).map((target) => readFrame(target.anchor, canvas));
      move(
        alignRects(
          rects,
          alignment,
          toSlide || rects.length === 1
            ? { x: 0, y: 0, width: canvas.width, height: canvas.height }
            : undefined,
        ),
      );
    },
    [selection, move],
  );

  const distribute = useCallback(
    (axis: 'x' | 'y') => {
      const canvas = readCanvas();
      if (!canvas) return;
      move(
        distributeRects(
          independentTargets(selection).map((target) => readFrame(target.anchor, canvas)),
          axis,
        ),
      );
    },
    [selection, move],
  );

  const setFrame = useCallback(
    (patch: FramePatch, coalesceKey?: string) => {
      if (
        !Object.keys(patch).length ||
        Object.values(patch).some((value) => !Number.isFinite(value)) ||
        committing
      )
        return;
      const canvas = readCanvas();
      const targets = independentTargets(selection);
      if (!canvas || !targets.length || selection.some((target) => !canTransform(target, canvas)))
        return;
      const snapshots = targets.map((target) => captureTransform(target, canvas));
      const bounds = unionRects(snapshots.map((snapshot) => snapshot.frame));
      if (!bounds) return;
      if (snapshots.length > 1) {
        if (patch.width !== undefined || patch.height !== undefined || patch.rotation !== undefined)
          return;
        move(
          targets.map(() => ({
            x: (patch.x ?? bounds.x) - bounds.x,
            y: (patch.y ?? bounds.y) - bounds.y,
          })),
          coalesceKey,
        );
      } else {
        const snapshot = snapshots[0];
        const ops =
          patch.width !== undefined || patch.height !== undefined
            ? sizeOps(
                snapshot,
                {
                  ...snapshot.frame,
                  x: patch.x ?? snapshot.frame.x,
                  y: patch.y ?? snapshot.frame.y,
                  width: Math.max(8, patch.width ?? snapshot.frame.width),
                  height: Math.max(8, patch.height ?? snapshot.frame.height),
                },
                canvas,
              )
            : patch.x !== undefined || patch.y !== undefined
              ? moveOps(
                  snapshot,
                  { x: (patch.x ?? bounds.x) - bounds.x, y: (patch.y ?? bounds.y) - bounds.y },
                  canvas,
                )
              : [];
        if (patch.rotation !== undefined)
          ops.push(styleOp(ROTATE_STYLE_KEY, `${patch.rotation}deg`));
        restoreTransform(snapshot);
        bufferBatch([{ ...snapshot.target, ops }], coalesceKey);
      }
    },
    [selection, move, bufferBatch, committing],
  );

  const arrange = useCallback(
    (direction: ArrangeDirection) => {
      if (committing) return;
      const canvas = readCanvas();
      if (!canvas || selection.some((target) => !canTransform(target, canvas))) return;
      const targets = independentTargets(selection);
      const sourceTargets = new Map(
        editableTargets(canvas, slideId)
          .filter((target) => canTransform(target, canvas))
          .map((target) => [target.anchor, target]),
      );
      const selected = new Set(targets.map((target) => target.anchor));
      const parents = new Set(targets.map((target) => target.anchor.parentElement));
      const edits: VisualEdit[] = [];
      for (const parent of parents) {
        if (!parent) continue;
        const siblings = Array.from(parent.children).filter(
          (node): node is HTMLElement => node instanceof HTMLElement,
        );
        const ordered = siblings
          .map((node, index) => ({ node, index, level: stackLevel(node) }))
          .sort((a, b) => a.level - b.level || a.index - b.index);
        if (siblings.every((node) => sourceTargets.has(node))) {
          const next = ordered.map(({ node }) => node);
          if (direction === 'front' || direction === 'back') {
            next.sort(
              (a, b) =>
                (Number(selected.has(a)) - Number(selected.has(b))) *
                (direction === 'front' ? 1 : -1),
            );
          } else if (direction === 'forward') {
            for (let index = next.length - 2; index >= 0; index--) {
              if (selected.has(next[index]) && !selected.has(next[index + 1]))
                [next[index], next[index + 1]] = [next[index + 1], next[index]];
            }
          } else {
            for (let index = 1; index < next.length; index++) {
              if (selected.has(next[index]) && !selected.has(next[index - 1]))
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
            }
          }
          if (next.every((node, index) => node === ordered[index].node)) continue;
          const base = Math.min(0, ...ordered.map(({ level }) => level));
          for (const [index, node] of next.entries()) {
            const target = sourceTargets.get(node);
            if (target) edits.push({ ...target, ops: layerOps(node, base + index) });
          }
        } else {
          for (const [index, { node, level }] of ordered.entries()) {
            const target = sourceTargets.get(node);
            if (!selected.has(node) || !target) continue;
            const nextLevel =
              direction === 'front'
                ? ordered[ordered.length - 1].level + 1
                : direction === 'back'
                  ? ordered[0].level - 1
                  : direction === 'forward'
                    ? (ordered[index + 1]?.level ?? level) + 1
                    : (ordered[index - 1]?.level ?? level) - 1;
            edits.push({ ...target, ops: layerOps(node, nextLevel) });
          }
        }
      }
      const preserved = preserveLayerLayout(
        edits.filter((edit) => edit.ops.length > 0),
        sourceTargets,
        canvas,
      );
      if (preserved) bufferBatch(preserved);
      else toast.error(t.inspector.layerLayoutHint);
    },
    [selection, committing, bufferBatch, slideId, t.inspector.layerLayoutHint],
  );

  const clearLayout = useCallback(
    (scope: ClearLayoutScope) => {
      if (committing) return;
      const canvas = readCanvas();
      if (!canvas || selection.some((target) => !canTransform(target, canvas))) return;
      const { edits, keptPosition } = planClearLayout(selection, scope);
      if (keptPosition) toast.info(t.inspector.clearLayoutKeptPosition);
      bufferBatch(edits);
    },
    [selection, committing, bufferBatch, t.inspector.clearLayoutKeptPosition],
  );

  const selectParent = useCallback(() => {
    const canvas = readCanvas();
    const anchor = selection.at(-1)?.anchor.parentElement;
    if (!canvas || !anchor) return;
    const targets = editableTargets(canvas, slideId);
    for (
      let node: HTMLElement | null = anchor;
      node && node !== canvas.root;
      node = node.parentElement
    ) {
      const target = targets.find((target) => target.anchor === node);
      if (target) {
        setSelection([target]);
        return;
      }
    }
  }, [selection, slideId, setSelection]);

  const selectAll = useCallback(() => {
    const canvas = readCanvas();
    if (!canvas) return;
    const targets = editableTargets(canvas, slideId).filter((target) =>
      canTransform(target, canvas),
    );
    // Full-slide wrappers are layout scaffolding; select the first independent objects inside them.
    const objects = targets.filter((target) => {
      const frame = readFrame(target.anchor, canvas);
      return frame.width < canvas.width - 1 || frame.height < canvas.height - 1;
    });
    setSelection(independentTargets(objects));
  }, [slideId, setSelection]);

  // Tab walks the page's objects in source order, wrapping at either end.
  const cycleSelection = useCallback(
    (step: 1 | -1): boolean => {
      const canvas = readCanvas();
      if (!canvas) return false;
      const objects = editableTargets(canvas, slideId).filter((target) => {
        if (!canTransform(target, canvas)) return false;
        const frame = readFrame(target.anchor, canvas);
        return frame.width < canvas.width - 1 || frame.height < canvas.height - 1;
      });
      if (!objects.length) return false;
      const current = objects.findIndex((target) => target.anchor === selection.at(-1)?.anchor);
      const next =
        current === -1
          ? step === 1
            ? 0
            : objects.length - 1
          : (current + step + objects.length) % objects.length;
      setSelection([objects[next]]);
      return true;
    },
    [selection, slideId, setSelection],
  );

  useEffect(() => {
    if (!active || inlineEditing || committing) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        isTypingTarget(event.target) ||
        document.querySelector('[data-visual-gesture]')
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest('[role="dialog"], [role="menu"], [role="listbox"]') ||
          target.closest('[data-inspector-ui]'))
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        event.stopImmediatePropagation();
        selectAll();
        return;
      }
      const bracket =
        event.code === 'BracketRight' ? 'up' : event.code === 'BracketLeft' ? 'down' : null;
      if (selection.length && bracket && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        arrange(
          bracket === 'up'
            ? event.altKey
              ? 'front'
              : 'forward'
            : event.altKey
              ? 'back'
              : 'backward',
        );
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Tab') {
        const onCanvas =
          target === document.body ||
          (target instanceof Element && !!target.closest('[data-inspector-root]'));
        if (!onCanvas || !cycleSelection(event.shiftKey ? -1 : 1)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!selection.length) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopImmediatePropagation();
        removeElements(selection);
        return;
      }
      const vectors: Record<string, { x: number; y: number }> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      };
      const vector = vectors[event.key];
      if (!vector) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const step = event.shiftKey ? 10 : 1;
      move(
        selection.map(() => ({ x: vector.x * step, y: vector.y * step })),
        `nudge:${selection.map((target) => `${target.line}:${target.column}`).join(',')}`,
      );
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    active,
    inlineEditing,
    committing,
    selection,
    move,
    arrange,
    selectAll,
    cycleSelection,
    removeElements,
  ]);

  return useMemo(
    () => ({
      snapping,
      setSnapping,
      align,
      distribute,
      setFrame,
      arrange,
      clearLayout,
      selectParent,
      selectAll,
    }),
    [snapping, align, distribute, setFrame, arrange, clearLayout, selectParent, selectAll],
  );
}
