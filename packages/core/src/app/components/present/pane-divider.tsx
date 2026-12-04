import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { clampPane, PANE_MAX, PANE_MIN } from './pane-split';

type Measure = () => { size: number; total: number };

// A splitter that stores the pane's share of `total` instead of pixels, so a
// layout tuned on one screen still fits another. Double-click or Home hands
// the pane back to the automatic layout.
export function PaneDivider({
  orientation,
  label,
  value,
  measure,
  onChange,
  className,
}: {
  orientation: 'vertical' | 'horizontal';
  label: string;
  value: number | null;
  measure: Measure;
  onChange: (fraction: number | null) => void;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const [rendered, setRendered] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ start: number; size: number; total: number } | null>(null);
  const vertical = orientation === 'vertical';

  // CSS clamps the stored fraction, so report and step from the size on screen.
  const renderedFraction = () => {
    const { size, total } = measure();
    return total > 0 ? clampPane(size / total) : (value ?? 0.5);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure after each resize lands
  useEffect(() => {
    if (document.activeElement === ref.current) setRendered(renderedFraction());
  }, [value]);
  const pos = (e: React.PointerEvent) => (vertical ? e.clientX : e.clientY);

  useEffect(() => {
    if (!dragging) return;
    const prev = { cursor: document.body.style.cursor, select: document.body.style.userSelect };
    document.body.style.cursor = vertical ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = prev.cursor;
      document.body.style.userSelect = prev.select;
    };
  }, [dragging, vertical]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { start: pos(e), ...measure() };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.total <= 0) return;
    onChange((drag.size + pos(e) - drag.start) / drag.total);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const grow = vertical ? 'ArrowRight' : 'ArrowDown';
    const shrink = vertical ? 'ArrowLeft' : 'ArrowUp';
    if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      onChange(null);
      return;
    }
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    e.stopPropagation();
    const current = renderedFraction();
    const step = e.shiftKey ? 0.05 : 0.01;
    onChange(current + (e.key === grow ? step : -step));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: focusable resize handle (splitter pattern), not a static <hr>
    <div
      role="separator"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={label}
      ref={ref}
      aria-valuenow={Math.round((rendered ?? value ?? 0.5) * 100)}
      aria-valuemin={PANE_MIN * 100}
      aria-valuemax={PANE_MAX * 100}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onFocus={() => setRendered(renderedFraction())}
      onDoubleClick={() => onChange(null)}
      className={cn(
        'group/divider absolute z-20 touch-none rounded-full outline-none',
        vertical ? 'inset-y-0 w-5 cursor-col-resize' : 'inset-x-0 h-4 cursor-row-resize',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute rounded-full bg-brand opacity-0 transition-opacity duration-150',
          vertical
            ? 'inset-y-0 left-1/2 w-px -translate-x-1/2'
            : 'inset-x-0 top-1/2 h-px -translate-y-1/2',
          'group-hover/divider:opacity-100 group-focus-visible/divider:opacity-100',
          dragging && 'opacity-100',
        )}
      />
    </div>
  );
}
