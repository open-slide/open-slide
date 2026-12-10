import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Grid2x2,
  ListOrdered,
  type LucideIcon,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOptionalInspector } from '@/components/inspector/inspector-provider';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { haptic } from '@/lib/desktop';
import { format, plural, useLocale } from '@/lib/use-locale';
import { cn, pad2 } from '@/lib/utils';
import type { DesignSystem } from '../lib/design';
import { SlidePageProvider } from '../lib/page-context';
import type { Page } from '../lib/sdk';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../lib/sdk';
import { type PageSection, pageSections, sectionIndexOf, sectionKeys } from '../lib/sections';
import type { SlideTransition } from '../lib/transition';
import { prefersReducedMotion } from '../lib/use-prefers-reduced-motion';
import { SkippedVeil } from './skipped-veil';
import { SlideCanvas } from './slide-canvas';
import { SafePage } from './slide-error';
import {
  buildRailLayout,
  type RailLayout,
  type RowRange,
  rowOfPage,
  rowRangeAt,
  visiblePages,
} from './thumbnail-rail-rows';
import {
  getCenteredThumbnailScrollTop,
  getThumbnailOffscreenDirection,
  type ThumbnailOffscreenDirection,
} from './thumbnail-rail-scroll';

type Orientation = 'vertical' | 'horizontal';

export type ThumbnailActions = {
  // Adds an empty page after the page at `index`.
  onAdd: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  onSetSkip: (indices: number[], skip: boolean) => void;
};

type Props = {
  pages: Page[];
  design?: DesignSystem;
  current: number;
  onSelect: (index: number) => void;
  onReorder?: (from: number, to: number) => void;
  actions?: ThumbnailActions;
  orientation?: Orientation;
  /** Vertical-only: total rail width in px. Thumbnails scale to fit. */
  width?: number;
  /** Deck-level transition default; used to flag pages that inherit a transition. */
  moduleTransition?: SlideTransition;
  /** When provided, the vertical rail header renders a button that opens the overview grid. */
  onOverview?: () => void;
  /** Keys the collapsed sections remembered for this deck. */
  slideId?: string;
};

// Pending comments on one page, shown on the rail only while the comment tool
// is active. It is the rail's only reader of the inspector, whose context
// changes on every selection and buffered edit, so it stays a leaf of its own.
function PageCommentBadge({ index, className }: { index: number; className?: string }) {
  const inspector = useOptionalInspector();
  const t = useLocale();
  if (!inspector?.commentMode) return null;
  let count = 0;
  for (const comment of inspector.comments) {
    if (comment.page === index) count += 1;
  }
  if (count === 0) return null;
  return (
    <span
      role="img"
      aria-label={format(plural(count, t.inspector.commentsCount), { count })}
      data-page-comments={count}
      className={cn(
        'flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 font-mono text-[9.5px] font-semibold leading-none text-brand-foreground tabular-nums',
        className,
      )}
    >
      {count}
    </span>
  );
}

const DEFAULT_VERTICAL_THUMB_WIDTH = 184;
const VERTICAL_RAIL_CHROME = 80;
const MIN_VERTICAL_THUMB_WIDTH = 120;
const HORIZONTAL_THUMB_HEIGHT = 64;
const HORIZONTAL_THUMB_GAP = 8;
const HORIZONTAL_RAIL_PADDING_X = 12;
const HORIZONTAL_RAIL_PADDING_Y = 10;
const HORIZONTAL_LABEL_HEIGHT = 12;
const HORIZONTAL_LABEL_GAP = 6;
const VERTICAL_THUMB_PADDING_Y = 12;
const VERTICAL_THUMB_GAP = 8;
const SECTION_HEADER_HEIGHT = 32;
const VIRTUAL_OVERSCAN = 2;
const COLLAPSED_STORAGE_PREFIX = 'open-slide:collapsed-sections:';

function readCollapsedSections(slideId: string | undefined): ReadonlySet<string> {
  if (!slideId || typeof window === 'undefined') return new Set();
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(COLLAPSED_STORAGE_PREFIX + slideId) ?? '[]',
    );
    return new Set(Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

// Which sections of a deck are collapsed, by section key, remembered per deck.
function useCollapsedSections(slideId: string | undefined) {
  const [state, setState] = useState(() => ({
    slideId,
    keys: readCollapsedSections(slideId),
    touched: false,
  }));
  if (state.slideId !== slideId) {
    setState({ slideId, keys: readCollapsedSections(slideId), touched: false });
  }
  useEffect(() => {
    if (!state.touched || !state.slideId) return;
    try {
      const key = COLLAPSED_STORAGE_PREFIX + state.slideId;
      if (state.keys.size === 0) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify([...state.keys]));
    } catch {}
  }, [state]);
  const setCollapsed = useCallback((keys: readonly string[], collapsed: boolean) => {
    setState((prev) => {
      if (keys.every((key) => prev.keys.has(key) === collapsed)) return prev;
      const next = new Set(prev.keys);
      for (const key of keys) {
        if (collapsed) next.add(key);
        else next.delete(key);
      }
      return { slideId: prev.slideId, keys: next, touched: true };
    });
  }, []);
  return [
    state.slideId === slideId ? state.keys : readCollapsedSections(slideId),
    setCollapsed,
  ] as const;
}

export const ThumbnailRail = memo(function ThumbnailRail({
  pages,
  design,
  current,
  onSelect: onSelectProp,
  onReorder,
  actions: actionsProp,
  orientation = 'vertical',
  width,
  moduleTransition,
  onOverview,
  slideId,
}: Props) {
  // The route rebuilds these handlers on every page turn; thumbnails get
  // identities that never change so a turn re-renders only the two that swap
  // the active state.
  const handlersRef = useRef({ onSelect: onSelectProp, actions: actionsProp });
  handlersRef.current = { onSelect: onSelectProp, actions: actionsProp };
  const onSelect = useCallback((index: number) => handlersRef.current.onSelect(index), []);
  const hasActions = actionsProp !== undefined;
  const actions = useMemo<ThumbnailActions | undefined>(
    () =>
      hasActions
        ? {
            onAdd: (index) => handlersRef.current.actions?.onAdd(index),
            onDuplicate: (index) => handlersRef.current.actions?.onDuplicate(index),
            onDelete: (index) => handlersRef.current.actions?.onDelete(index),
            onSetSkip: (indices, skip) => handlersRef.current.actions?.onSetSkip(indices, skip),
          }
        : undefined,
    [hasActions],
  );
  const sortable = onReorder !== undefined;

  const activeRef = useRef<HTMLButtonElement | null>(null);
  const virtualListRef = useRef<HTMLDivElement | null>(null);
  const verticalViewportRef = useRef<HTMLElement | null>(null);
  const focusCurrentAfterScrollRef = useRef(false);
  const focusAfterArrowRef = useRef(false);
  const [currentPosition, setCurrentPosition] = useState<ThumbnailOffscreenDirection>(null);
  const t = useLocale();

  const setVerticalScrollElements = useCallback(
    (viewport: HTMLElement | null, root: HTMLDivElement | null) => {
      verticalViewportRef.current = viewport;
      virtualListRef.current = root;
    },
    [],
  );

  const cancelPendingFocus = useCallback(() => {
    focusCurrentAfterScrollRef.current = false;
  }, []);

  const thumbWidth =
    width != null
      ? Math.max(MIN_VERTICAL_THUMB_WIDTH, width - VERTICAL_RAIL_CHROME)
      : DEFAULT_VERTICAL_THUMB_WIDTH;
  const scale = thumbWidth / CANVAS_WIDTH;
  const height = CANVAS_HEIGHT * scale;
  const rowHeight = height + VERTICAL_THUMB_PADDING_Y + VERTICAL_THUMB_GAP;

  const sections = useMemo(() => pageSections(pages), [pages]);
  const keys = useMemo(() => sectionKeys(sections), [sections]);
  const [collapsedKeys, setCollapsed] = useCollapsedSections(slideId);
  const collapsed = useMemo(() => {
    const indices = new Set<number>();
    keys.forEach((key, s) => {
      if (collapsedKeys.has(key)) indices.add(s);
    });
    return indices;
  }, [keys, collapsedKeys]);
  const layout = useMemo(
    () =>
      buildRailLayout({
        pageCount: pages.length,
        sections,
        collapsed,
        rowHeight,
        headerHeight: SECTION_HEADER_HEIGHT,
      }),
    [pages.length, sections, collapsed, rowHeight],
  );
  const visibleOrder = useMemo(() => visiblePages(layout), [layout]);
  const clampedCurrent = Math.min(Math.max(current, 0), pages.length - 1);
  const currentSection = sectionIndexOf(sections, clampedCurrent);
  const currentRow = rowOfPage(layout, currentSection, clampedCurrent);

  // Landing on a page inside a collapsed section opens it; collapsing the
  // section you're on leaves it closed until you move.
  const lastCurrentRef = useRef(current);
  useEffect(() => {
    if (lastCurrentRef.current === current) return;
    lastCurrentRef.current = current;
    const s = sectionIndexOf(sections, current);
    if (s >= 0) setCollapsed([keys[s]], false);
  }, [current, sections, keys, setCollapsed]);

  const toggleSection = useCallback(
    (s: number) => setCollapsed([keys[s]], !collapsed.has(s)),
    [keys, collapsed, setCollapsed],
  );
  const setAllCollapsed = useCallback(
    (value: boolean) => setCollapsed(keys, value),
    [keys, setCollapsed],
  );

  const scrollToCurrent = useCallback(
    (focusCurrent: boolean) => {
      const viewport = verticalViewportRef.current;
      const root = virtualListRef.current;
      const row = layout.rows[currentRow];
      if (!viewport || !root || !row) return;

      focusCurrentAfterScrollRef.current = focusCurrent;
      const topInset = root.offsetTop;
      const itemTop = topInset + row.top;
      viewport.scrollTo({
        top: getCenteredThumbnailScrollTop({
          itemTop,
          itemHeight: row.height,
          viewportHeight: viewport.clientHeight,
          topInset,
        }),
        behavior: scrollBehavior(),
      });
    },
    [currentRow, layout],
  );

  useEffect(() => {
    if (currentPosition !== null || !focusCurrentAfterScrollRef.current) return;
    let frame = 0;
    let attempts = 0;
    const focusCurrent = () => {
      if (!focusCurrentAfterScrollRef.current) return;
      const active = activeRef.current;
      if (active) {
        active.focus({ preventScroll: true });
        focusCurrentAfterScrollRef.current = false;
        return;
      }
      attempts += 1;
      if (attempts < 4) {
        frame = requestAnimationFrame(focusCurrent);
      } else {
        focusCurrentAfterScrollRef.current = false;
      }
    };
    frame = requestAnimationFrame(focusCurrent);
    return () => cancelAnimationFrame(frame);
  }, [currentPosition]);

  useLayoutEffect(() => {
    if (!focusAfterArrowRef.current || !activeRef.current) return;
    activeRef.current.focus({ preventScroll: true });
    focusAfterArrowRef.current = false;
  });

  const onThumbnailArrowKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
      const direction =
        event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? 1
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
            ? -1
            : 0;
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      // The vertical rail walks the pages it shows, stepping past collapsed sections.
      const at = orientation === 'vertical' ? visibleOrder.indexOf(index) : -1;
      const next =
        at < 0
          ? Math.min(Math.max(index + direction, 0), pages.length - 1)
          : visibleOrder[Math.min(Math.max(at + direction, 0), visibleOrder.length - 1)];
      if (next === index) return;
      focusAfterArrowRef.current = true;
      onSelect(next);
    },
    [onSelect, orientation, pages.length, visibleOrder],
  );

  const renderThumb = useCallback(
    (PageComp: Page, i: number, active: boolean) => (
      <VerticalThumb
        index={i}
        pages={pages}
        active={active}
        page={PageComp}
        design={design}
        scale={scale}
        thumbWidth={thumbWidth}
        height={height}
        moduleTransition={moduleTransition}
        sortable={sortable}
        actions={actions}
        activeRef={activeRef}
        onSelect={onSelect}
        onArrowKeyDown={onThumbnailArrowKeyDown}
      />
    ),
    [
      actions,
      design,
      height,
      moduleTransition,
      onSelect,
      onThumbnailArrowKeyDown,
      pages,
      scale,
      sortable,
      thumbWidth,
    ],
  );

  const renderSection = useCallback(
    (s: number) => {
      const section = sections[s];
      const isCollapsed = collapsed.has(s);
      return (
        <SectionHeader
          index={s}
          section={section}
          collapsed={isCollapsed}
          holdsCurrent={isCollapsed && s === currentSection}
          allSkipped={pages.slice(section.start, section.end).every((page) => page?.skip === true)}
          actions={actions}
          onToggle={toggleSection}
          onSetAllCollapsed={setAllCollapsed}
        />
      );
    },
    [sections, collapsed, currentSection, pages, actions, toggleSection, setAllCollapsed],
  );

  if (orientation === 'horizontal') {
    const scale = HORIZONTAL_THUMB_HEIGHT / CANVAS_HEIGHT;
    const horizontalWidth = CANVAS_WIDTH * scale;
    return (
      <div className="bg-sidebar">
        <div className="overflow-x-auto overflow-y-hidden">
          <HorizontalVirtualThumbList
            pages={pages}
            design={design}
            current={current}
            actions={actions}
            activeRef={activeRef}
            onSelect={onSelect}
            onArrowKeyDown={onThumbnailArrowKeyDown}
            scale={scale}
            thumbWidth={horizontalWidth}
          />
        </div>
      </div>
    );
  }

  const header = (
    <div className="shrink-0 px-4 pt-3 pb-3">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">{t.thumbnailRail.pages}</span>
        <div className="flex items-center gap-1.5">
          <span className="folio">{pad2(pages.length)}</span>
          {actions && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => actions.onAdd(current)}
                    aria-label={t.thumbnailRail.addPage}
                    className={cn(
                      'flex size-5 items-center justify-center rounded-[3px] text-muted-foreground/70 outline-none',
                      'motion-safe:transition-colors hover:bg-muted hover:text-foreground',
                      'focus-visible:ring-1 focus-visible:ring-brand',
                    )}
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                  </button>
                }
              />
              <TooltipContent side="bottom" sideOffset={6}>
                {t.thumbnailRail.addPage}
              </TooltipContent>
            </Tooltip>
          )}
          {onOverview && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={onOverview}
                    aria-label={t.thumbnailRail.overviewAria}
                    className={cn(
                      'flex size-5 items-center justify-center rounded-[3px] text-muted-foreground/70 outline-none',
                      'motion-safe:transition-colors hover:bg-muted hover:text-foreground',
                      'focus-visible:ring-1 focus-visible:ring-brand',
                    )}
                  >
                    <Grid2x2 className="size-3.5" strokeWidth={1.75} />
                  </button>
                }
              />
              <TooltipContent side="bottom" sideOffset={6}>
                {t.thumbnailRail.overviewAria}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );

  const list = (
    <aside className="px-3 pb-3">
      <VirtualThumbList
        pages={pages}
        layout={layout}
        current={current}
        currentRow={currentRow}
        scrollKey={`${current}:${rowHeight}:${pages.length}`}
        activeRef={activeRef}
        onScrollElementsChange={setVerticalScrollElements}
        onScrollInteraction={cancelPendingFocus}
        onCurrentPositionChange={setCurrentPosition}
        renderThumb={renderThumb}
        renderSection={renderSection}
      />
    </aside>
  );

  const scrollAreaContents = onReorder ? (
    <SortableRail visible={visibleOrder} onReorder={onReorder} onSelect={onSelect}>
      {list}
    </SortableRail>
  ) : (
    list
  );

  return (
    <TooltipProvider delay={200}>
      <div className="flex h-full flex-col bg-sidebar">
        {header}
        <div className="relative min-h-0 flex-1">
          <ScrollArea className="h-full [&_[data-slot=scroll-area-scrollbar]]:z-20">
            {scrollAreaContents}
          </ScrollArea>
          {currentPosition && (
            <CurrentThumbnailButton
              direction={currentPosition}
              label={format(
                currentPosition === 'above'
                  ? t.thumbnailRail.scrollUpToCurrentPage
                  : t.thumbnailRail.scrollDownToCurrentPage,
                { n: current + 1 },
              )}
              onActivate={scrollToCurrent}
            />
          )}
        </div>
      </div>
    </TooltipProvider>
  );
});

function CurrentThumbnailButton({
  direction,
  label,
  onActivate,
}: {
  direction: Exclude<ThumbnailOffscreenDirection, null>;
  label: string;
  onActivate: (focusCurrent: boolean) => void;
}) {
  const Icon = direction === 'above' ? ChevronUp : ChevronDown;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={label}
            onClick={(event) => onActivate(event.detail === 0)}
            onKeyDown={(event) => {
              if (event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              if (event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              onActivate(true);
            }}
            onKeyUp={(event) => {
              if (event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              onActivate(true);
            }}
            className={cn(
              'pointer-events-auto absolute left-1/2 z-30 -translate-x-1/2 bg-material shadow-floating backdrop-blur-xl backdrop-saturate-150',
              'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-150',
              direction === 'above' ? 'top-3' : 'bottom-3',
            )}
          >
            <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
          </Button>
        }
      />
      <TooltipContent side={direction === 'above' ? 'bottom' : 'top'} sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function thumbButtonClass(active: boolean): string {
  return cn(
    'group/thumb flex w-full items-start gap-2.5 rounded-[6px] p-1.5 text-left outline-none motion-safe:transition-[background-color,scale] motion-safe:duration-100',
    'hover:bg-muted/60 active:scale-[0.985]',
    'focus-visible:ring-1 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar',
    active && 'bg-muted',
  );
}

function HorizontalVirtualThumbList({
  pages,
  design,
  current,
  actions,
  activeRef,
  onSelect,
  onArrowKeyDown,
  scale,
  thumbWidth,
}: {
  pages: Page[];
  design?: DesignSystem;
  current: number;
  actions?: ThumbnailActions;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelect: (index: number) => void;
  onArrowKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => void;
  scale: number;
  thumbWidth: number;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLElement | null>(null);
  const itemWidth = thumbWidth + HORIZONTAL_THUMB_GAP;
  const listHeight =
    HORIZONTAL_RAIL_PADDING_Y * 2 +
    HORIZONTAL_LABEL_HEIGHT +
    HORIZONTAL_LABEL_GAP +
    HORIZONTAL_THUMB_HEIGHT;
  const [range, setRange] = useState(() => getInitialVisibleRange(current, pages.length));

  const updateRange = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scrollLeft = Math.max(0, viewport.scrollLeft - HORIZONTAL_RAIL_PADDING_X);
    const next = getVisibleRange(scrollLeft, pages.length, viewport.clientWidth, itemWidth);
    setRange((prev) => (sameRange(prev, next) ? prev : next));
  }, [itemWidth, pages.length]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const viewport = root?.parentElement;
    if (!viewport) return;
    viewportRef.current = viewport;

    let frame = 0;
    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateRange);
    };
    const resizeObserver = new ResizeObserver(scheduleUpdate);

    viewport.addEventListener('scroll', scheduleUpdate, { passive: true });
    resizeObserver.observe(viewport);
    scheduleUpdate();

    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('scroll', scheduleUpdate);
      resizeObserver.disconnect();
      if (viewportRef.current === viewport) viewportRef.current = null;
    };
  }, [updateRange]);

  useLayoutEffect(() => {
    if (pages.length <= 0) return;
    const viewport = viewportRef.current ?? rootRef.current?.parentElement;
    if (!viewport) return;
    viewportRef.current = viewport;

    const clampedCurrent = Math.min(Math.max(current, 0), pages.length - 1);
    const left = HORIZONTAL_RAIL_PADDING_X + clampedCurrent * itemWidth;
    const right = left + thumbWidth;
    const viewportLeft = viewport.scrollLeft;
    const viewportRight = viewportLeft + viewport.clientWidth;

    if (left < viewportLeft) {
      viewport.scrollLeft = left;
    } else if (right > viewportRight) {
      viewport.scrollLeft = right - viewport.clientWidth;
    }

    const scrollLeft = Math.max(0, viewport.scrollLeft - HORIZONTAL_RAIL_PADDING_X);
    const next = getVisibleRange(scrollLeft, pages.length, viewport.clientWidth, itemWidth);
    setRange((prev) => (sameRange(prev, next) ? prev : next));
  }, [current, itemWidth, pages.length, thumbWidth]);

  const visibleRange = clampVisibleRange(range, current, pages.length);
  const visible = [];
  for (let i = visibleRange.start; i < visibleRange.end; i++) {
    visible.push(
      <div
        key={i}
        className="absolute top-2.5"
        style={{ left: HORIZONTAL_RAIL_PADDING_X + i * itemWidth, width: thumbWidth }}
      >
        <HorizontalThumb
          index={i}
          pages={pages}
          active={i === current}
          page={pages[i]}
          design={design}
          scale={scale}
          thumbWidth={thumbWidth}
          actions={actions}
          activeRef={activeRef}
          onSelect={onSelect}
          onArrowKeyDown={onArrowKeyDown}
        />
      </div>,
    );
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      style={{
        width: HORIZONTAL_RAIL_PADDING_X * 2 + pages.length * itemWidth - HORIZONTAL_THUMB_GAP,
        height: listHeight,
      }}
    >
      {visible}
    </div>
  );
}

const HorizontalThumb = memo(function HorizontalThumb({
  index,
  pages,
  active,
  page,
  design,
  scale,
  thumbWidth,
  actions,
  activeRef,
  onSelect,
  onArrowKeyDown,
}: {
  index: number;
  pages: Page[];
  active: boolean;
  page: Page;
  design?: DesignSystem;
  scale: number;
  thumbWidth: number;
  actions?: ThumbnailActions;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelect: (index: number) => void;
  onArrowKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => void;
}) {
  const t = useLocale();
  const skipped = page.skip === true;
  const button = (
    <button
      type="button"
      ref={active ? activeRef : undefined}
      onClick={() => onSelect(index)}
      onKeyDown={(event) => onArrowKeyDown(event, index)}
      aria-label={`${format(t.thumbnailRail.goToPageAria, { n: index + 1 })}${skipped ? ` · ${t.thumbnailRail.skippedIndicator}` : ''}`}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group/thumb relative flex shrink-0 flex-col items-center gap-1.5 rounded-[6px] text-left outline-none motion-safe:transition-[scale] motion-safe:duration-100 active:scale-[0.985]',
        'focus-visible:ring-1 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar',
      )}
    >
      <span
        className={cn(
          'font-mono text-[9.5px] font-medium tracking-[0.06em] tabular-nums uppercase',
          active ? 'text-brand' : skipped ? 'text-muted-foreground/40' : 'text-foreground/85',
        )}
      >
        {pad2(index + 1)}
      </span>
      <div
        className={cn(
          'relative shrink-0 overflow-hidden rounded-[4px] border bg-card motion-safe:transition-[border-color,box-shadow]',
          skipped && 'border-dashed',
          active
            ? 'border-brand shadow-[0_0_0_1px_var(--brand)]'
            : 'border-hairline group-hover/thumb:border-foreground/25',
        )}
        style={{ width: thumbWidth, height: HORIZONTAL_THUMB_HEIGHT }}
      >
        <div className={cn('h-full w-full', skipped && 'opacity-40 grayscale')}>
          <SlideCanvas scale={scale} center={false} flat freezeMotion design={design}>
            <SlidePageProvider index={index} total={pages.length} pages={pages}>
              <SafePage page={page} />
            </SlidePageProvider>
          </SlideCanvas>
        </div>
        {skipped && <SkippedVeil compact />}
      </div>
      <PageCommentBadge index={index} className="absolute -top-0.5 -right-1" />
    </button>
  );

  if (!actions) return button;
  return (
    <ThumbContextMenu
      index={index}
      actions={actions}
      pageCount={pages.length}
      skipped={skipped}
      ariaLabel={format(t.thumbnailRail.pageActionsAria, { n: index + 1 })}
    >
      {button}
    </ThumbContextMenu>
  );
});

function VirtualThumbList({
  pages,
  layout,
  current,
  currentRow,
  scrollKey,
  activeRef,
  onScrollElementsChange,
  onScrollInteraction,
  onCurrentPositionChange,
  renderThumb,
  renderSection,
}: {
  pages: Page[];
  layout: RailLayout;
  current: number;
  // Row standing for the current page: its own, or its collapsed section's header.
  currentRow: number;
  // Changes when the current page should be scrolled into view; collapsing a
  // section elsewhere in the rail must not pull the scroll back to it.
  scrollKey: string;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onScrollElementsChange: (viewport: HTMLElement | null, root: HTMLDivElement | null) => void;
  onScrollInteraction: () => void;
  onCurrentPositionChange: (position: ThumbnailOffscreenDirection) => void;
  renderThumb: (page: Page, index: number, active: boolean) => React.ReactNode;
  renderSection: (section: number) => React.ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLElement | null>(null);
  const rowCount = layout.rows.length;
  const [range, setRange] = useState<RowRange>(() => getInitialVisibleRange(currentRow, rowCount));

  const updateRange = useCallback(() => {
    const viewport = viewportRef.current;
    const root = rootRef.current;
    if (!viewport || !root) return;
    const scrollTop = Math.max(0, viewport.scrollTop - root.offsetTop);
    const next = rowRangeAt(layout, scrollTop, viewport.clientHeight, VIRTUAL_OVERSCAN);
    setRange((prev) => (sameRange(prev, next) ? prev : next));

    const row = layout.rows[currentRow];
    if (!row) {
      onCurrentPositionChange(null);
      return;
    }

    const itemTop = root.offsetTop + row.top;
    onCurrentPositionChange(
      getThumbnailOffscreenDirection({
        itemTop,
        itemBottom: itemTop + row.height,
        visibleTop: viewport.scrollTop + root.offsetTop,
        visibleBottom: viewport.scrollTop + viewport.clientHeight,
      }),
    );
  }, [currentRow, layout, onCurrentPositionChange]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const viewport = root.closest('[data-slot="scroll-area-viewport"]') as HTMLElement | null;
    if (!viewport) return;
    const scrollArea = viewport.parentElement;
    viewportRef.current = viewport;
    onScrollElementsChange(viewport, root);

    let frame = 0;
    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateRange);
    };
    const resizeObserver = new ResizeObserver(scheduleUpdate);

    viewport.addEventListener('scroll', scheduleUpdate, { passive: true });
    scrollArea?.addEventListener('wheel', onScrollInteraction, { passive: true });
    scrollArea?.addEventListener('touchstart', onScrollInteraction, { passive: true });
    scrollArea?.addEventListener('pointerdown', onScrollInteraction, { passive: true });
    resizeObserver.observe(viewport);
    scheduleUpdate();

    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('scroll', scheduleUpdate);
      scrollArea?.removeEventListener('wheel', onScrollInteraction);
      scrollArea?.removeEventListener('touchstart', onScrollInteraction);
      scrollArea?.removeEventListener('pointerdown', onScrollInteraction);
      resizeObserver.disconnect();
      if (viewportRef.current === viewport) viewportRef.current = null;
      onScrollElementsChange(null, null);
    };
  }, [onScrollElementsChange, onScrollInteraction, updateRange]);

  const scrolledForRef = useRef<string | null>(null);
  useEffect(() => {
    if (scrolledForRef.current === scrollKey) return;
    const viewport = viewportRef.current;
    const root = rootRef.current;
    const row = layout.rows[currentRow];
    if (!viewport || !root || !row) return;
    scrolledForRef.current = scrollKey;

    const top = root.offsetTop + row.top;
    const bottom = top + row.height;
    const viewportTop = viewport.scrollTop + root.offsetTop;
    const viewportBottom = viewport.scrollTop + viewport.clientHeight;

    if (top < viewportTop) {
      viewport.scrollTo({ top: top - root.offsetTop, behavior: scrollBehavior() });
    } else if (bottom > viewportBottom) {
      viewport.scrollTo({ top: bottom - viewport.clientHeight, behavior: scrollBehavior() });
    } else {
      activeRef.current?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: scrollBehavior(),
      });
    }
  }, [activeRef, currentRow, layout, scrollKey]);

  const visibleRange = clampVisibleRange(range, currentRow, rowCount);
  const visible = [];
  for (let r = visibleRange.start; r < visibleRange.end; r++) {
    const row = layout.rows[r];
    visible.push(
      <div
        key={row.kind === 'page' ? `p${row.index}` : `s${row.section}`}
        className="absolute right-0 left-0"
        style={{ top: row.top, height: row.height }}
      >
        {row.kind === 'page'
          ? renderThumb(pages[row.index], row.index, row.index === current)
          : renderSection(row.section)}
      </div>,
    );
  }

  return (
    <div ref={rootRef} className="relative" style={{ height: layout.height }}>
      {visible}
    </div>
  );
}

type VisibleRange = { start: number; end: number };

// Scrolling reports a range every frame; most frames stay inside the same one.
function sameRange(a: VisibleRange, b: VisibleRange): boolean {
  return a.start === b.start && a.end === b.end;
}

function clampVisibleRange(range: VisibleRange, current: number, count: number): VisibleRange {
  if (count <= 0) return { start: 0, end: 0 };
  if (range.start >= 0 && range.start < count && range.start < range.end) {
    return { start: range.start, end: Math.min(range.end, count) };
  }
  const clampedCurrent = Math.min(Math.max(current, 0), count - 1);
  return getInitialVisibleRange(clampedCurrent, count);
}

function getVisibleRange(
  scrollTop: number,
  count: number,
  viewportHeight: number,
  rowHeight: number,
): VisibleRange {
  if (count <= 0) return { start: 0, end: 0 };
  const visibleRows = Math.max(1, Math.ceil(viewportHeight / rowHeight));
  const firstVisible = Math.min(count - 1, Math.max(0, Math.floor(scrollTop / rowHeight)));
  const start = Math.max(0, firstVisible - VIRTUAL_OVERSCAN);
  const end = Math.min(count, firstVisible + visibleRows + VIRTUAL_OVERSCAN + 1);
  return { start, end };
}

function getInitialVisibleRange(current: number, count: number): VisibleRange {
  if (count <= 0) return { start: 0, end: 0 };
  const start = Math.max(0, current - VIRTUAL_OVERSCAN);
  const end = Math.min(count, current + VIRTUAL_OVERSCAN + 1);
  return { start, end };
}

function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

const VerticalThumb = memo(function VerticalThumb({
  index,
  pages,
  active,
  page,
  design,
  scale,
  thumbWidth,
  height,
  moduleTransition,
  sortable,
  actions,
  activeRef,
  onSelect,
  onArrowKeyDown,
}: {
  index: number;
  pages: Page[];
  active: boolean;
  page: Page;
  design?: DesignSystem;
  scale: number;
  thumbWidth: number;
  height: number;
  moduleTransition?: SlideTransition;
  sortable: boolean;
  actions?: ThumbnailActions;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelect: (index: number) => void;
  onArrowKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => void;
}) {
  const t = useLocale();
  const ariaLabel = format(t.thumbnailRail.goToPageAria, { n: index + 1 });
  const select = () => onSelect(index);
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => onArrowKeyDown(event, index);
  const inner = (
    <ThumbContents
      index={index}
      pages={pages}
      active={active}
      page={page}
      design={design}
      scale={scale}
      thumbWidth={thumbWidth}
      height={height}
      moduleTransition={moduleTransition}
    />
  );

  const node = sortable ? (
    <SortableThumb
      index={index}
      active={active}
      activeRef={active ? activeRef : undefined}
      onSelect={select}
      onArrowKeyDown={onKeyDown}
      ariaLabel={ariaLabel}
    >
      {inner}
    </SortableThumb>
  ) : (
    <button
      type="button"
      ref={active ? activeRef : undefined}
      onClick={select}
      onKeyDown={onKeyDown}
      aria-label={ariaLabel}
      aria-current={active ? 'page' : undefined}
      className={thumbButtonClass(active)}
    >
      {inner}
    </button>
  );

  if (!actions) return node;
  return (
    <ThumbContextMenu
      index={index}
      actions={actions}
      pageCount={pages.length}
      skipped={page.skip === true}
      ariaLabel={format(t.thumbnailRail.pageActionsAria, { n: index + 1 })}
    >
      {node}
    </ThumbContextMenu>
  );
});

function ThumbContents({
  index,
  pages,
  active,
  page: PageComp,
  design,
  scale,
  thumbWidth,
  height,
  moduleTransition,
}: {
  index: number;
  pages: Page[];
  active: boolean;
  page: Page;
  design?: DesignSystem;
  scale: number;
  thumbWidth: number;
  height: number;
  moduleTransition?: SlideTransition;
}) {
  const t = useLocale();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [hasSteps, setHasSteps] = useState(false);

  // Steps live in JSX and can't be introspected statically — detect them from
  // the already-rendered thumbnail DOM, where each Step emits `data-osd-step`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-detect when the page at this slot changes (reorder/edit reuses the index)
  useEffect(() => {
    setHasSteps(boxRef.current?.querySelector('[data-osd-step]') != null);
  }, [PageComp]);

  const hasTransition = Boolean(PageComp.transition ?? moduleTransition);
  const skipped = PageComp.skip === true;

  return (
    <>
      <div className="mt-1.5 flex w-7 shrink-0 flex-col items-end gap-1">
        <span
          className={cn(
            'font-mono text-[10px] font-medium tracking-[0.06em] tabular-nums uppercase',
            active ? 'text-brand' : skipped ? 'text-muted-foreground/40' : 'text-foreground/85',
          )}
        >
          {pad2(index + 1)}
        </span>
        <PageCommentBadge index={index} />
        {(skipped || hasTransition || hasSteps) && (
          <div className="flex flex-col items-end gap-0.5">
            {skipped && <ThumbIndicator icon={EyeOff} label={t.thumbnailRail.skippedIndicator} />}
            {hasTransition && (
              <ThumbIndicator icon={Sparkles} label={t.thumbnailRail.transitionIndicator} />
            )}
            {hasSteps && (
              <ThumbIndicator icon={ListOrdered} label={t.thumbnailRail.stepsIndicator} />
            )}
          </div>
        )}
      </div>
      <div
        ref={boxRef}
        className={cn(
          'relative shrink-0 overflow-hidden rounded-[4px] border bg-card motion-safe:transition-[border-color,box-shadow]',
          skipped && 'border-dashed',
          active
            ? 'border-brand shadow-[0_0_0_1px_var(--brand)]'
            : 'border-hairline group-hover/thumb:border-foreground/25',
        )}
        style={{ width: thumbWidth, height }}
      >
        <div className={cn('h-full w-full', skipped && 'opacity-40 grayscale')}>
          <SlideCanvas scale={scale} center={false} flat freezeMotion design={design}>
            <SlidePageProvider index={index} total={pages.length} pages={pages}>
              <SafePage page={PageComp} />
            </SlidePageProvider>
          </SlideCanvas>
        </div>
        {skipped && <SkippedVeil />}
      </div>
    </>
  );
}

function SectionHeader({
  index,
  section,
  collapsed,
  holdsCurrent,
  allSkipped,
  actions,
  onToggle,
  onSetAllCollapsed,
}: {
  index: number;
  section: PageSection;
  collapsed: boolean;
  // Collapsed over the current page, so the header marks where you are.
  holdsCurrent: boolean;
  allSkipped: boolean;
  actions?: ThumbnailActions;
  onToggle: (section: number) => void;
  onSetAllCollapsed: (collapsed: boolean) => void;
}) {
  const t = useLocale();
  const title = section.title || t.thumbnailRail.untitledSection;
  const pagesInSection = Array.from(
    { length: section.end - section.start },
    (_, i) => section.start + i,
  );
  const button = (
    <button
      type="button"
      onClick={() => onToggle(index)}
      aria-expanded={!collapsed}
      aria-label={format(
        collapsed ? t.thumbnailRail.expandSection : t.thumbnailRail.collapseSection,
        { title },
      )}
      className={cn(
        'flex h-7 w-full items-center gap-1.5 rounded-[6px] px-1.5 text-left outline-none',
        'motion-safe:transition-colors hover:bg-muted/60',
        'focus-visible:ring-1 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar',
        holdsCurrent && 'bg-muted',
      )}
    >
      <ChevronRight
        aria-hidden
        className={cn(
          'size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150',
          !collapsed && 'rotate-90',
        )}
        strokeWidth={2}
      />
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-[12px] font-medium',
          holdsCurrent
            ? 'text-brand'
            : allSkipped
              ? 'text-muted-foreground/60 line-through'
              : 'text-foreground/90',
        )}
      >
        {title}
      </span>
      {allSkipped && (
        <EyeOff
          role="img"
          aria-label={t.thumbnailRail.skippedIndicator}
          className="size-3 shrink-0 text-muted-foreground/70"
          strokeWidth={2}
        />
      )}
      <span className="folio shrink-0">{pad2(pagesInSection.length)}</span>
    </button>
  );
  return (
    <div className="flex h-full items-end pb-1">
      <ContextMenu>
        <ContextMenuTrigger render={button} />
        <ContextMenuContent className="min-w-[200px]">
          <ContextMenuItem onClick={() => onSetAllCollapsed(true)}>
            <ChevronsDownUp />
            {t.thumbnailRail.collapseAllSections}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onSetAllCollapsed(false)}>
            <ChevronsUpDown />
            {t.thumbnailRail.expandAllSections}
          </ContextMenuItem>
          {actions && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => actions.onSetSkip(pagesInSection, !allSkipped)}>
                {allSkipped ? <Eye /> : <EyeOff />}
                {allSkipped ? t.thumbnailRail.unskipSection : t.thumbnailRail.skipSection}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

function ThumbIndicator({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className={cn(
              'flex size-3.5 items-center justify-center text-muted-foreground/55',
              'motion-safe:transition-colors group-hover/thumb:text-muted-foreground/80',
            )}
          >
            <Icon className="size-3" strokeWidth={2} />
          </span>
        }
      />
      <TooltipContent side="right" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function ThumbContextMenu({
  index,
  actions,
  pageCount,
  skipped,
  ariaLabel,
  children,
}: {
  index: number;
  actions: ThumbnailActions;
  pageCount: number;
  skipped: boolean;
  ariaLabel: string;
  children: React.ReactNode;
}) {
  const t = useLocale();
  const canDelete = pageCount > 1;
  return (
    <ContextMenu>
      <ContextMenuTrigger aria-label={ariaLabel} render={children as React.ReactElement} />
      <ContextMenuContent className="min-w-[180px]">
        <ContextMenuItem onClick={() => actions.onAdd(index)}>
          <Plus />
          {t.thumbnailRail.addPage}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => actions.onDuplicate(index)}>
          <Copy />
          {t.thumbnailRail.duplicatePage}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => actions.onSetSkip([index], !skipped)}>
          {skipped ? <Eye /> : <EyeOff />}
          {skipped ? t.thumbnailRail.unskipPage : t.thumbnailRail.skipPage}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          disabled={!canDelete}
          onClick={() => {
            if (canDelete) actions.onDelete(index);
          }}
        >
          <Trash2 />
          {t.thumbnailRail.deletePage}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function SortableRail({
  visible,
  onReorder,
  onSelect,
  children,
}: {
  // Pages shown in the rail; collapsed sections are left out.
  visible: number[];
  onReorder: (from: number, to: number) => void;
  onSelect: (index: number) => void;
  children: React.ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const items = useMemo(() => visible.map((i) => i + 1), [visible]);

  const overId = useRef<UniqueIdentifier | null>(null);

  const handleDragStart = (event: DragStartEvent) => {
    overId.current = event.active.id;
    const i = (event.active.id as number) - 1;
    if (i >= 0) onSelect(i);
  };

  const handleDragOver = ({ over }: DragOverEvent) => {
    if (!over || over.id === overId.current) return;
    overId.current = over.id;
    haptic('levelChange');
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = (active.id as number) - 1;
    const to = (over.id as number) - 1;
    if (from < 0 || to < 0 || from === to) return;
    onReorder(from, to);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={items} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

function SortableThumb({
  index,
  active,
  activeRef,
  onSelect,
  onArrowKeyDown,
  ariaLabel,
  children,
  ...rest
}: {
  index: number;
  active: boolean;
  activeRef: React.MutableRefObject<HTMLButtonElement | null> | undefined;
  onSelect: () => void;
  onArrowKeyDown: React.KeyboardEventHandler<HTMLButtonElement>;
  ariaLabel: string;
  children: React.ReactNode;
} & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'aria-label' | 'aria-current' | 'type' | 'style' | 'className' | 'ref' | 'children'
>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: index + 1,
    transition: { duration: 180, easing: 'var(--ease-swift)' },
  });

  const setRef = (node: HTMLButtonElement | null) => {
    setNodeRef(node);
    if (activeRef) activeRef.current = node;
  };

  const yOnlyTransform = transform ? { ...transform, x: 0 } : transform;

  return (
    <button
      {...rest}
      ref={setRef}
      type="button"
      onClick={onSelect}
      onKeyDownCapture={isDragging ? undefined : onArrowKeyDown}
      aria-label={ariaLabel}
      aria-current={active ? 'page' : undefined}
      style={{
        transform: CSS.Transform.toString(yOnlyTransform),
        transition,
        touchAction: 'none',
      }}
      className={cn(
        thumbButtonClass(active),
        isDragging && 'z-10 cursor-grabbing opacity-60 shadow-edge ring-1 ring-brand',
      )}
      {...attributes}
      {...listeners}
    >
      {children}
    </button>
  );
}
