import { useEffect, useRef, useState } from 'react';

export type MarqueeRect = { left: number; top: number; width: number; height: number };

type Options = {
  surface: HTMLElement | null;
  enabled: boolean;
  itemSelector: string;
  getItemId: (el: Element) => string | undefined;
  getSelection: () => ReadonlySet<string>;
  onSelect: (ids: Set<string>) => void;
  onClear: () => void;
};

const DRAG_THRESHOLD = 4;
const EDGE_ZONE = 48;
const MAX_SCROLL_STEP = 18;
const IGNORE_SELECTOR =
  'a, button, input, textarea, select, label, summary, [role="menu"], [role="dialog"], [role="listbox"], [contenteditable="true"]';

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function intersects(a: DOMRect, b: MarqueeRect): boolean {
  return (
    a.left < b.left + b.width && a.right > b.left && a.top < b.top + b.height && a.bottom > b.top
  );
}

export function useMarqueeSelect(options: Options): MarqueeRect | null {
  const [rect, setRect] = useState<MarqueeRect | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const { surface, enabled } = options;

  useEffect(() => {
    if (!surface || !enabled) return;
    let cancelActive: (() => void) | null = null;

    const onMouseDown = (down: MouseEvent) => {
      if (down.button !== 0) return;
      const target = down.target;
      if (!(target instanceof Element)) return;
      const { itemSelector } = optionsRef.current;
      if (target.closest(`${itemSelector}, ${IGNORE_SELECTOR}`)) return;
      // Clicks on the scrollbar land on the surface itself, past its client box.
      const surfaceBox = surface.getBoundingClientRect();
      if (down.clientX >= surfaceBox.left + surface.clientWidth) return;

      down.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

      const additive = down.shiftKey || down.metaKey || down.ctrlKey;
      const base = additive ? new Set(optionsRef.current.getSelection()) : new Set<string>();
      const startX = down.clientX - surfaceBox.left + surface.scrollLeft;
      const startY = down.clientY - surfaceBox.top + surface.scrollTop;
      let pointerX = down.clientX;
      let pointerY = down.clientY;
      let started = false;
      let frame = 0;

      // Every selection this gesture emits contains `base`, so a base id missing from the
      // current selection was removed elsewhere (a finished bulk action, search) and must stay out.
      const pruneBase = () => {
        const current = optionsRef.current.getSelection();
        for (const id of base) if (!current.has(id)) base.delete(id);
      };

      const update = () => {
        const box = surface.getBoundingClientRect();
        const curX = pointerX - box.left + surface.scrollLeft;
        const curY = pointerY - box.top + surface.scrollTop;
        if (!started && Math.hypot(curX - startX, curY - startY) < DRAG_THRESHOLD) return;
        started = true;
        const selection: MarqueeRect = {
          left: Math.min(startX, curX) - surface.scrollLeft + box.left,
          top: Math.min(startY, curY) - surface.scrollTop + box.top,
          width: Math.abs(curX - startX),
          height: Math.abs(curY - startY),
        };
        const left = Math.max(selection.left, box.left);
        const top = Math.max(selection.top, box.top);
        const right = Math.min(selection.left + selection.width, box.left + surface.clientWidth);
        const bottom = Math.min(selection.top + selection.height, box.bottom);
        setRect({
          left,
          top,
          width: Math.max(0, right - left),
          height: Math.max(0, bottom - top),
        });

        const { getItemId, getSelection, onSelect } = optionsRef.current;
        pruneBase();
        const next = new Set(base);
        for (const el of surface.querySelectorAll(itemSelector)) {
          const id = getItemId(el);
          if (id && intersects(el.getBoundingClientRect(), selection)) next.add(id);
        }
        if (!sameSet(next, getSelection())) onSelect(next);
      };

      const autoScroll = () => {
        const box = surface.getBoundingClientRect();
        let step = 0;
        if (pointerY < box.top + EDGE_ZONE) {
          step = -Math.min(MAX_SCROLL_STEP, (box.top + EDGE_ZONE - pointerY) / 3);
        } else if (pointerY > box.bottom - EDGE_ZONE) {
          step = Math.min(MAX_SCROLL_STEP, (pointerY - (box.bottom - EDGE_ZONE)) / 3);
        }
        if (started && step !== 0) surface.scrollTop += step;
        frame = requestAnimationFrame(autoScroll);
      };

      const onMove = (e: MouseEvent) => {
        pointerX = e.clientX;
        pointerY = e.clientY;
        update();
      };
      const onUp = () => {
        if (!started && !additive) optionsRef.current.onClear();
        teardown();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        pruneBase();
        optionsRef.current.onSelect(base);
        teardown();
      };
      const teardown = () => {
        cancelActive = null;
        cancelAnimationFrame(frame);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKey, true);
        surface.removeEventListener('scroll', update);
        document.body.style.removeProperty('user-select');
        setRect(null);
      };

      cancelActive = teardown;
      document.body.style.userSelect = 'none';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKey, true);
      surface.addEventListener('scroll', update, { passive: true });
      frame = requestAnimationFrame(autoScroll);
    };

    surface.addEventListener('mousedown', onMouseDown);
    return () => {
      surface.removeEventListener('mousedown', onMouseDown);
      cancelActive?.();
    };
  }, [surface, enabled]);

  return rect;
}
