import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useHistory } from '@/components/history-provider';
import type {
  CreatedOptions,
  SelectedTarget,
  StructureRequest,
} from '@/components/inspector/inspector-provider';
import { type AssetEntry, uploadWithAutoRename } from '@/lib/assets';
import { isTypingTarget } from '@/lib/keys';
import { useLocale } from '@/lib/use-locale';
import { imageJsx, loadImageSize, type ShapeKind, shapeJsx, textJsx } from './element-templates';
import { findSlideSource } from './fiber';
import type { Point, Rect } from './geometry';
import { isInspectableEventTarget } from './pick-target';
import type { BatchResponse, EditOp, SourceLocation, StructureEdit } from './use-editor';
import type { VisualEdit } from './use-visual-editor';
import { captureTransform, independentTargets, moveOps, readCanvas, readFrame } from './visual-dom';

const CLIPBOARD_TYPE = 'application/x-open-slide-elements';
const PASTE_OFFSET = 20;
const PASTED_TEXT_LIMIT = 4000;

type Clipboard = {
  id: string;
  slideId: string;
  pageIndex: number;
  items: Promise<string[]>;
  origins: HTMLElement[];
  pastes: number;
};

// Shared by every deck open in this tab, so elements can move between decks.
let clipboard: Clipboard | null = null;
let clipboardSeq = 0;

type Options = {
  active: boolean;
  inlineEditing: boolean;
  committing: boolean;
  slideId: string;
  pageIndex: number;
  selection: SelectedTarget[];
  setSelection: (targets: SelectedTarget[]) => void;
  removeElements: (targets: SelectedTarget[]) => void;
  bufferBatch: (edits: VisualEdit[], coalesceKey?: string) => void;
  runStructure: (request: StructureRequest) => Promise<BatchResponse | null>;
  runRestore: (token: string, direction: 'undo' | 'redo') => Promise<void>;
  selectCreated: (locs: SourceLocation[], seen: unknown, options?: CreatedOptions) => void;
  revisionRef: RefObject<unknown>;
};

function translateOf(ops: EditOp[]): Record<string, string> | undefined {
  const style: Record<string, string> = {};
  for (const op of ops) {
    if (op.kind === 'set-style' && op.value !== null) style[op.key] = op.value;
  }
  return Object.keys(style).length ? style : undefined;
}

function isFloating(anchor: HTMLElement): boolean {
  const position = getComputedStyle(anchor).position;
  return position === 'absolute' || position === 'fixed';
}

function inDocumentOrder(targets: SelectedTarget[]): SelectedTarget[] {
  return [...targets].sort((a, b) =>
    a.anchor.compareDocumentPosition(b.anchor) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

export function useStructureEditor({
  active,
  inlineEditing,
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
}: Options) {
  const t = useLocale();
  const history = useHistory();
  const busyRef = useRef(false);
  const cascadeRef = useRef({ pageIndex, count: 0 });
  const [hasClipboard, setHasClipboard] = useState(clipboard !== null);

  const restore = useCallback(
    (token: string, direction: 'undo' | 'redo') =>
      runRestore(token, direction).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error));
        throw error;
      }),
    [runRestore],
  );

  const run = useCallback(
    async (edits: StructureEdit[], options: CreatedOptions = {}): Promise<boolean> => {
      if (!edits.length || busyRef.current) return false;
      busyRef.current = true;
      const seen = revisionRef.current;
      const created = { ...options, pageIndex };
      try {
        const response = await runStructure({ edits });
        if (!response || response.aborted) return false;
        const locs = response.results.flatMap((result) => (result.created ? [result.created] : []));
        selectCreated(locs, seen, created);
        const token = response.undoToken;
        if (token) {
          history.record({
            pageIndex,
            undo: () => {
              setSelection([]);
              return restore(token, 'undo');
            },
            redo: () => {
              const before = revisionRef.current;
              return restore(token, 'redo').then(() => selectCreated(locs, before, { pageIndex }));
            },
          });
        }
        return true;
      } catch {
        return false;
      } finally {
        busyRef.current = false;
      }
    },
    [runStructure, selectCreated, history, pageIndex, setSelection, restore, revisionRef],
  );

  const resolve = useCallback(
    (target: SelectedTarget): SelectedTarget =>
      findSlideSource(target.anchor, slideId, { hostOnly: true }) ?? target,
    [slideId],
  );

  // A location rendered more than once belongs to a reused component or a
  // list; copying its JSX would add an element to every instance.
  const duplicable = useCallback(
    (targets: SelectedTarget[]): SelectedTarget[] | null => {
      const canvas = readCanvas();
      const chosen = inDocumentOrder(independentTargets(targets))
        .filter((target) => target.anchor.isConnected)
        .map(resolve);
      if (!canvas || !chosen.length) return null;
      const shared = chosen.some(
        (target) =>
          canvas.root.querySelectorAll(`[data-slide-loc="${target.line}:${target.column}"]`)
            .length !== 1,
      );
      if (shared) {
        toast.error(t.inspector.sharedLayoutHint);
        return null;
      }
      return chosen;
    },
    [resolve, t.inspector.sharedLayoutHint],
  );

  // Copies land beside their originals. A free-floating copy is shifted by
  // `delta`; one that the page's layout positions takes the next slot in that
  // layout, unless `exact` asks for it to be moved to the shifted spot too.
  // `snapshots` clones copied JSX in place of an original's current source.
  const duplicate = useCallback(
    async (
      targets: SelectedTarget[] = selection,
      {
        delta,
        exact = false,
        snapshots,
      }: { delta?: Point; exact?: boolean; snapshots?: Map<HTMLElement, string> } = {},
    ) => {
      const canvas = readCanvas();
      const chosen = duplicable(targets);
      if (!canvas || !chosen) return;
      const shift = delta ?? { x: PASTE_OFFSET, y: PASTE_OFFSET };
      const frames: Array<Rect | null> = [];
      const edits = chosen.map((target): StructureEdit => {
        const floating = isFloating(target.anchor);
        const frame = readFrame(target.anchor, canvas);
        frames.push(floating || exact ? frame : null);
        const style = floating
          ? translateOf(moveOps(captureTransform(target, canvas), shift, canvas))
          : undefined;
        const jsx = snapshots?.get(target.anchor);
        return {
          line: target.line,
          column: target.column,
          ops: [
            {
              kind: 'duplicate-element',
              ...(style ? { style } : {}),
              ...(jsx === undefined ? {} : { jsx }),
            },
          ],
        };
      });
      await run(edits, {
        onReady: (created) => {
          const next = readCanvas();
          if (!next || created.length !== frames.length) return;
          const moves = created.flatMap((target, index) => {
            const frame = frames[index];
            if (!frame) return [];
            const current = readFrame(target.anchor, next);
            const offset = {
              x: frame.x + shift.x - current.x,
              y: frame.y + shift.y - current.y,
            };
            if (Math.abs(offset.x) < 0.5 && Math.abs(offset.y) < 0.5) return [];
            return [{ ...target, ops: moveOps(captureTransform(target, next), offset, next) }];
          });
          bufferBatch(moves);
        },
      });
    },
    [selection, duplicable, run, bufferBatch],
  );

  const capture = useCallback(
    (targets: SelectedTarget[]): Clipboard | null => {
      const chosen = duplicable(targets);
      if (!chosen) return null;
      const id = `clip-${++clipboardSeq}-${Date.now()}`;
      const items = runStructure({
        dryRun: true,
        edits: chosen.map((target) => ({
          line: target.line,
          column: target.column,
          ops: [{ kind: 'copy-element' }],
        })),
      }).then((response) => {
        const results = response?.results ?? [];
        const failed = results.find((result) => !result.ok);
        if (failed || results.length !== chosen.length) {
          throw new Error(failed?.error ?? t.inspector.copyFailed);
        }
        return results.map((result) => result.jsx ?? '');
      });
      const clip = {
        id,
        slideId,
        pageIndex,
        items,
        origins: chosen.map((target) => target.anchor),
        pastes: 0,
      };
      clipboard = clip;
      setHasClipboard(true);
      items.catch((error: unknown) => {
        if (clipboard?.id === id) clipboard = null;
        toast.error(error instanceof Error ? error.message : String(error));
      });
      return clip;
    },
    [duplicable, runStructure, slideId, pageIndex, t.inspector.copyFailed],
  );

  const copy = useCallback(
    (targets: SelectedTarget[] = selection): string | null => capture(targets)?.id ?? null,
    [selection, capture],
  );

  const cut = useCallback(
    (targets: SelectedTarget[] = selection): string | null => {
      const clip = capture(targets);
      if (!clip) return null;
      clip.items.then(
        () => removeElements(targets),
        () => {},
      );
      return clip.id;
    },
    [selection, capture, removeElements],
  );

  const paste = useCallback(async () => {
    const clip = clipboard;
    if (!clip) return;
    const items = await clip.items.catch(() => null);
    if (!items) return;
    const origins = clip.origins.flatMap((anchor) => {
      const hit = anchor.isConnected ? findSlideSource(anchor, slideId, { hostOnly: true }) : null;
      return hit && hit.anchor === anchor && !anchor.hasAttribute('data-osd-removed') ? [hit] : [];
    });
    if (
      clip.slideId === slideId &&
      clip.pageIndex === pageIndex &&
      origins.length === clip.origins.length
    ) {
      clip.pastes += 1;
      const offset = PASTE_OFFSET * clip.pastes;
      const snapshots = new Map(clip.origins.map((anchor, index) => [anchor, items[index]]));
      await duplicate(origins, { delta: { x: offset, y: offset }, snapshots });
      return;
    }
    await run(items.map((jsx) => ({ page: pageIndex, ops: [{ kind: 'insert-element', jsx }] })));
  }, [slideId, pageIndex, duplicate, run]);

  const nextCascade = useCallback(() => {
    if (cascadeRef.current.pageIndex !== pageIndex) cascadeRef.current = { pageIndex, count: 0 };
    return cascadeRef.current.count++;
  }, [pageIndex]);

  const insertText = useCallback(
    async (text?: string) => {
      const canvas = readCanvas();
      if (!canvas) return;
      const jsx = textJsx(canvas, text ?? t.inspector.newTextPlaceholder, nextCascade());
      await run([{ page: pageIndex, ops: [{ kind: 'insert-element', jsx }] }], { edit: !text });
    },
    [run, pageIndex, nextCascade, t.inspector.newTextPlaceholder],
  );

  const insertShape = useCallback(
    async (kind: ShapeKind) => {
      const canvas = readCanvas();
      if (!canvas) return;
      const jsx = shapeJsx(canvas, kind, nextCascade());
      await run([{ page: pageIndex, ops: [{ kind: 'insert-element', jsx }] }]);
    },
    [run, pageIndex, nextCascade],
  );

  const insertImage = useCallback(
    async (asset: Pick<AssetEntry, 'name' | 'url'>, scope: 'slide' | 'global') => {
      const canvas = readCanvas();
      if (!canvas) return;
      const size = await loadImageSize(asset.url);
      const assetPath = scope === 'global' ? `@assets/${asset.name}` : `./assets/${asset.name}`;
      const jsx = imageJsx(canvas, size, nextCascade());
      await run([{ page: pageIndex, ops: [{ kind: 'insert-element', jsx, assetPath }] }]);
    },
    [run, pageIndex, nextCascade],
  );

  const insertImageFiles = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        const uploaded = await uploadWithAutoRename(slideId, file).catch(() => null);
        if (!uploaded?.ok || !uploaded.entry) {
          toast.error(t.inspector.imageUploadFailed);
          return;
        }
        await insertImage(uploaded.entry, 'slide');
      }
    },
    [slideId, insertImage, t.inspector.imageUploadFailed],
  );

  useEffect(() => {
    if (!active || inlineEditing || committing) return;
    const owned = (event: Event): boolean => {
      const target = event.target;
      if (isTypingTarget(target) || document.querySelector('[data-visual-gesture]')) return false;
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="menu"], [role="listbox"]')
      )
        return false;
      // Text the user selected in the surrounding chrome is theirs to copy.
      return window.getSelection()?.isCollapsed !== false;
    };
    const onCopy = (event: ClipboardEvent) => {
      if (!owned(event) || !selection.length) return;
      const id = event.type === 'cut' ? cut() : copy();
      if (!id) return;
      event.preventDefault();
      event.clipboardData?.setData(CLIPBOARD_TYPE, id);
      event.clipboardData?.setData(
        'text/plain',
        selection.map((target) => target.anchor.innerText.trim()).join('\n'),
      );
    };
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!owned(event) || !data) return;
      const id = data.getData(CLIPBOARD_TYPE);
      const images = Array.from(data.files).filter((file) => file.type.startsWith('image/'));
      const text = data.getData('text/plain').trim();
      if (id && clipboard?.id === id) void paste();
      else if (images.length) void insertImageFiles(images);
      else if (text) void insertText(text.slice(0, PASTED_TEXT_LIMIT));
      else return;
      event.preventDefault();
    };
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key.toLowerCase() !== 'd' ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        !owned(event) ||
        (event.target instanceof Element && event.target.closest('[data-inspector-ui]'))
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (selection.length) void duplicate();
    };
    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files') || !isInspectableEventTarget(event.target))
        return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent) => {
      if (!isInspectableEventTarget(event.target)) return;
      const images = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      );
      if (!images.length) return;
      event.preventDefault();
      void insertImageFiles(images);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCopy);
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCopy);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [
    active,
    inlineEditing,
    committing,
    selection,
    copy,
    cut,
    paste,
    duplicate,
    insertImageFiles,
    insertText,
  ]);

  return useMemo(
    () => ({
      hasClipboard,
      duplicate,
      copy,
      cut,
      paste,
      insertText,
      insertShape,
      insertImage,
      insertImageFiles,
    }),
    [
      hasClipboard,
      duplicate,
      copy,
      cut,
      paste,
      insertText,
      insertShape,
      insertImage,
      insertImageFiles,
    ],
  );
}
