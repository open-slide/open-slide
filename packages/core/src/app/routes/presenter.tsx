import {
  AArrowDown,
  AArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Sun,
} from 'lucide-react';
import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cachedNotes, useNotes } from '@/lib/inspector/use-notes';
import { hasModifier, isBackwardKey, isForwardKey, isTypingTarget } from '@/lib/keys';
import { useDocumentTitle } from '@/lib/use-document-title';
import { format, useLocale } from '@/lib/use-locale';
import { useNow } from '@/lib/use-now';
import { cn, formatClock, pad2 } from '@/lib/utils';
import { NoteMarkdown } from '../components/note-markdown';
import { noteStatusLabel } from '../components/notes-drawer';
import {
  createPageTimes,
  type PageTimes,
  pageBudget,
  pageElapsedMs,
  scheduleDeltaMs,
} from '../components/present/page-timer';
import {
  type PresenterState,
  usePresenterChannel,
} from '../components/present/use-presenter-channel';
import { PreviewStepHost } from '../components/preview-step-host';
import { SlideCanvas } from '../components/slide-canvas';
import { SafePage, SlideErrorScreen } from '../components/slide-error';
import { isDeckWarmed, markDeckWarmed, SlidePreloadLayer } from '../components/slide-preload-layer';
import { SlidePageProvider } from '../lib/page-context';
import { CANVAS_HEIGHT, CANVAS_WIDTH, type SlideModule } from '../lib/sdk';
import { loadSlide, slideIds } from '../lib/slides';
import { useSlideModule } from '../lib/use-slide-module';

export function Presenter() {
  const { slideId = '' } = useParams();
  const { slide, error } = useSlideModule(slideId);
  useDocumentTitle(slide?.meta?.title);

  // Presenter view is a passive mirror of the projection window. It only
  // tracks the index it last heard about; navigation buttons send commands
  // back to the projection so both windows stay in lock-step.
  const [state, setState] = useState<PresenterState | null>(null);
  // Local timer fallback — counts up from when the presenter window opened
  // until the projection window publishes its actual `startedAt`.
  const [localStart, setLocalStart] = useState(() => Date.now());
  const [localPageTimes, setLocalPageTimes] = useState(() => createPageTimes(localStart));
  // After a resume or reset the presenter keeps its own start instead of
  // following the projection's `startedAt`. Pausing stores the elapsed
  // duration, so a late projection handshake can't move the frozen value.
  const [ownStart, setOwnStart] = useState<number | null>(null);
  const [pausedElapsed, setPausedElapsed] = useState<number | null>(null);
  const [hasProjection, setHasProjection] = useState(false);
  const requestedRef = useRef(false);
  const t = useLocale();
  const [, setWarmedTick] = useState(0);
  const handleAssetsWarmed = useCallback(() => {
    markDeckWarmed(slideId);
    setWarmedTick((n) => n + 1);
  }, [slideId]);

  const channel = usePresenterChannel(slideId, (msg) => {
    if (msg.type === 'state') {
      setState(msg.state);
      setHasProjection(true);
    }
  });

  // A deck switch reuses this route instance, so the handshake state from
  // the previous deck must be dropped before rejoining on the new channel.
  // Render-phase reset so the new deck never renders with the old state.
  // Until the projection answers, the fallbacks mirror what it does on a
  // switch: the talk clock keeps running and the page timers start over.
  const prevSlideIdRef = useRef(slideId);
  if (prevSlideIdRef.current !== slideId) {
    prevSlideIdRef.current = slideId;
    if (state) setLocalStart(state.startedAt);
    setLocalPageTimes(createPageTimes(Date.now()));
    setState(null);
    setHasProjection(false);
    requestedRef.current = false;
  }

  // Hydrate from the projection window once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: slideId re-fires the handshake on a deck switch even when the channel memo keeps its identity (available toggling false→true in one commit nets to no change)
  useEffect(() => {
    if (!channel.available || requestedRef.current) return;
    requestedRef.current = true;
    channel.send({ type: 'request-state' });
  }, [channel, slideId]);

  const navigate = useNavigate();
  const send = channel.send;
  const switchDeck = useCallback(
    (id: string) => {
      if (id === slideId) return;
      send({ type: 'switch-slide', slideId: id });
      navigate(`/s/${encodeURIComponent(id)}/presenter`, { replace: true });
    },
    [slideId, send, navigate],
  );
  const goPrev = useCallback(() => send({ type: 'prev' }), [send]);
  const goNext = useCallback(() => send({ type: 'next' }), [send]);
  const goTo = useCallback((i: number) => send({ type: 'goto', index: i }), [send]);
  const toggleBlack = useCallback(() => send({ type: 'toggle-blackout', mode: 'black' }), [send]);
  const toggleWhite = useCallback(() => send({ type: 'toggle-blackout', mode: 'white' }), [send]);

  // Local-window key bindings mirror the projection's main shortcuts so the
  // presenter can drive without the mouse.
  useEffect(() => {
    // Space advances even while a clicked button keeps focus, but activates a
    // control the presenter tabbed to. `:focus-visible` can't tell these
    // apart: Chrome turns it on for a clicked button at the next keydown.
    let tabbedToControl = false;
    const onPointerDown = () => {
      tabbedToControl = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        tabbedToControl = true;
        return;
      }
      // The deck-switcher menu owns its own arrow-key navigation.
      if (e.defaultPrevented) return;
      if (isTypingTarget(e.target)) return;
      if (hasModifier(e)) return;
      if (e.key === ' ' && tabbedToControl && e.target instanceof HTMLButtonElement) return;
      if (isForwardKey(e)) {
        e.preventDefault();
        goNext();
      } else if (isBackwardKey(e)) {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        toggleBlack();
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        toggleWhite();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [goNext, goPrev, toggleBlack, toggleWhite]);

  if (error && !slide) {
    return (
      <div className="dark grid h-dvh place-items-center overflow-auto bg-canvas p-8 text-foreground">
        <SlideErrorScreen info={error} slideId={slideId} className="w-full max-w-2xl" />
      </div>
    );
  }

  if (!slide) {
    return (
      <div className="dark grid h-dvh place-items-center bg-canvas text-muted-foreground">
        <div className="flex flex-col items-center gap-4">
          <div className="relative h-px w-56 overflow-hidden bg-border">
            <span
              aria-hidden
              className="line-loader-bar absolute inset-y-[-0.5px] left-0 w-1/4 bg-foreground"
            />
          </div>
          <div className="text-[11.5px]">{format(t.presenter.loadingSlide, { slideId })}</div>
        </div>
      </div>
    );
  }

  const pages = slide.default;
  const total = pages.length;
  const index = Math.max(0, Math.min(total - 1, state?.index ?? 0));
  const note = slide.notes?.[index];
  const blackout = state?.blackout ?? null;
  const startedAt = ownStart ?? state?.startedAt ?? localStart;
  const pageTimes = state?.pageTimes ?? localPageTimes;
  const togglePause = () => {
    const now = Date.now();
    if (pausedElapsed === null) {
      setPausedElapsed(now - startedAt);
    } else {
      setOwnStart(now - pausedElapsed);
      setPausedElapsed(null);
    }
  };
  // Also re-requests state so Reset doubles as a way to rejoin a projection
  // whose initial reply this window missed.
  const resetTimer = () => {
    const now = Date.now();
    setOwnStart(now);
    setPausedElapsed((p) => (p === null ? null : 0));
    setLocalStart(now);
    setLocalPageTimes(createPageTimes(now));
    send({ type: 'reset-timer' });
    send({ type: 'request-state' });
  };
  const stepIndex = Math.max(0, state?.stepIndex ?? 0);
  const stepCount = Math.max(0, state?.stepCount ?? 0);

  const stepsRemaining = stepIndex < stepCount;
  const hasNextSlide = index < total - 1;
  const hasNext = stepsRemaining || hasNextSlide;
  const nextPageIndex = stepsRemaining ? index : Math.min(total - 1, index + 1);
  const nextRevealed = stepsRemaining ? stepIndex + 1 : 0;

  const CurrentPage = pages[index];
  const NextPage = hasNext ? pages[nextPageIndex] : null;

  // Hold the loader while a hidden layer warms the whole deck's images and
  // fonts, so the previews first paint with every asset already in cache.
  if (!isDeckWarmed(slideId)) {
    return (
      <div className="dark grid h-dvh place-items-center bg-canvas text-muted-foreground">
        <div className="flex flex-col items-center gap-4">
          <div className="relative h-px w-56 overflow-hidden bg-border">
            <span
              aria-hidden
              className="line-loader-bar absolute inset-y-[-0.5px] left-0 w-1/4 bg-foreground"
            />
          </div>
          <div className="text-[11.5px]">{t.presenter.loadingAssets}</div>
        </div>
        <SlidePreloadLayer
          pages={pages}
          index={index}
          design={slide.design}
          includeCurrent
          onDone={handleAssetsWarmed}
        />
      </div>
    );
  }

  return (
    <div className="dark flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-foreground">
      <PresenterTopBar
        slideId={slideId}
        slideTitle={slide.meta?.title ?? slideId}
        connected={hasProjection}
        onSwitchDeck={switchDeck}
        scheduleDelta={
          slide.durations && (
            <ScheduleDelta pageTimes={pageTimes} durations={slide.durations} index={index} />
          )
        }
      />

      <main
        className="presenter-main min-h-0 flex-1 overflow-y-auto px-4 pb-4 lg:overflow-hidden lg:px-5 lg:pb-5"
        style={{ '--slide-ar': CANVAS_WIDTH / CANVAS_HEIGHT } as CSSProperties}
      >
        <div className="presenter-columns flex min-h-full flex-col gap-4 lg:grid lg:h-full lg:grid-rows-[minmax(0,1fr)] lg:gap-5">
          <div className="flex min-h-0 flex-col gap-4">
            <NowShowing
              pageTimes={pageTimes}
              index={index}
              budget={pageBudget(slide.durations, index)}
              showBudget={slide.durations !== undefined}
            >
              <SlideCanvas flat design={slide.design}>
                <SlidePageProvider index={index} total={total}>
                  <PreviewStepHost revealed={stepIndex}>
                    <SafePage page={CurrentPage} />
                  </PreviewStepHost>
                </SlidePageProvider>
              </SlideCanvas>
              {blackout && (
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-0 grid place-items-center text-[11px] tracking-[0.08em] uppercase',
                    'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150',
                    blackout === 'black' ? 'bg-black text-white/35' : 'bg-white text-black/35',
                  )}
                >
                  {blackout === 'black' ? t.presenter.blackScreen : t.presenter.whiteScreen}
                </div>
              )}
            </NowShowing>

            <div className="presenter-row grid shrink-0 gap-4 sm:grid-cols-[minmax(0,1fr)_30%]">
              <PresenterConsole
                index={index}
                total={total}
                stepIndex={stepIndex}
                stepCount={stepCount}
                canPrev={index > 0 || stepIndex > 0}
                canNext={hasNext}
                blackout={blackout}
                startedAt={startedAt}
                pausedElapsed={pausedElapsed}
                onPrev={goPrev}
                onNext={goNext}
                onJump={goTo}
                onBlackout={toggleBlack}
                onWhiteout={toggleWhite}
                onTogglePause={togglePause}
                onResetTimer={resetTimer}
              />

              <div className="presenter-next hidden min-w-0 flex-col justify-end gap-1.5 sm:flex">
                <div className="flex h-4 items-center justify-between gap-2">
                  <span className="eyebrow truncate">
                    {hasNext ? t.presenter.upNext : t.presenter.lastSlide}
                  </span>
                  {hasNext && <span className="folio">{pad2(nextPageIndex + 1)}</span>}
                </div>
                <div
                  className={cn(
                    'relative w-full overflow-hidden rounded-[6px] ring-1',
                    NextPage ? 'bg-black ring-white/10' : 'bg-white/[0.03] ring-white/[0.06]',
                  )}
                  style={{ aspectRatio: `${CANVAS_WIDTH}/${CANVAS_HEIGHT}` }}
                >
                  {NextPage ? (
                    <SlideCanvas flat freezeMotion design={slide.design}>
                      <SlidePageProvider index={nextPageIndex} total={total}>
                        <PreviewStepHost revealed={nextRevealed}>
                          <SafePage page={NextPage} />
                        </PreviewStepHost>
                      </SlidePageProvider>
                    </SlideCanvas>
                  ) : (
                    <div className="grid h-full place-items-center text-[11.5px] text-muted-foreground">
                      {t.presenter.endOfDeck}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <SpeakerNotes slideId={slideId} index={index} note={note} />
        </div>
      </main>
    </div>
  );
}

// The canvas arrives as `children` so the once-a-second tick re-renders only
// this frame's chrome, not the slide preview inside it.
function NowShowing({
  pageTimes,
  index,
  budget,
  showBudget,
  children,
}: {
  pageTimes: PageTimes;
  index: number;
  budget: number | undefined;
  showBudget: boolean;
  children: ReactNode;
}) {
  const t = useLocale();
  const now = useNow(showBudget);
  const elapsed = Math.floor(pageElapsedMs(pageTimes, index, now) / 1000);
  const over = budget !== undefined && elapsed > budget;
  const pct = budget ? Math.min(1, elapsed / budget) : 0;
  return (
    <>
      <section
        aria-label={t.presenter.nowShowing}
        className={cn(
          'relative w-full shrink-0 overflow-hidden rounded-[8px] bg-black shadow-[0_20px_50px_-24px_oklch(0_0_0/0.9)]',
          over ? 'ring-2 ring-destructive' : 'ring-1 ring-white/10',
        )}
        style={{ aspectRatio: `${CANVAS_WIDTH}/${CANVAS_HEIGHT}` }}
      >
        {children}
      </section>
      {showBudget && (
        <div className="flex h-5 shrink-0 items-center gap-3">
          <span className="eyebrow">{t.presenter.slideTime}</span>
          {budget !== undefined && (
            <div
              role="progressbar"
              aria-label={t.presenter.slideTime}
              aria-valuemin={0}
              aria-valuemax={budget}
              aria-valuenow={Math.min(budget, elapsed)}
              className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/10"
            >
              <div
                key={index}
                className={cn(
                  'h-full w-full origin-left motion-safe:transition-transform motion-safe:duration-1000 motion-safe:ease-linear',
                  over ? 'bg-destructive' : 'bg-foreground/60',
                )}
                style={{ transform: `scaleX(${pct})` }}
              />
            </div>
          )}
          <span
            className={cn(
              'ml-auto font-mono text-[12px] tabular-nums',
              over ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {formatClock(elapsed)}
            {budget !== undefined && ` / ${formatClock(budget)}`}
          </span>
          {over && budget !== undefined && (
            <span
              title={format(t.presenter.overBudget, { time: formatClock(elapsed - budget) })}
              className="rounded-[3px] border border-destructive/40 bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-destructive"
            >
              +{formatClock(elapsed - budget)}
            </span>
          )}
        </div>
      )}
    </>
  );
}

function ScheduleDelta({
  pageTimes,
  durations,
  index,
}: {
  pageTimes: PageTimes;
  durations: (number | undefined)[];
  index: number;
}) {
  const t = useLocale();
  const now = useNow();
  // Truncate like the page timer's whole seconds so an overrun reads the same
  // here as in the slide's `+mm:ss` badge.
  const delta = Math.trunc(scheduleDeltaMs(pageTimes, durations, index, now) / 1000);
  const time = formatClock(Math.abs(delta));
  const label =
    delta > 0
      ? format(t.presenter.ahead, { time })
      : delta < 0
        ? format(t.presenter.behind, { time })
        : t.presenter.onSchedule;
  return (
    <span
      className={cn(
        'rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] tabular-nums',
        delta < 0 && 'border-destructive/40 bg-destructive/15 text-destructive',
        delta > 0 && 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200/90',
        delta === 0 && 'border-border bg-card text-muted-foreground',
      )}
    >
      {label}
    </span>
  );
}

function PresenterTopBar({
  slideId,
  slideTitle,
  connected,
  onSwitchDeck,
  scheduleDelta,
}: {
  slideId: string;
  slideTitle: string;
  connected: boolean;
  onSwitchDeck: (slideId: string) => void;
  scheduleDelta?: ReactNode;
}) {
  const t = useLocale();
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-4 px-4 lg:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="eyebrow shrink-0">{t.presenter.eyebrow}</span>
        <span aria-hidden className="h-3 w-px shrink-0 bg-white/12" />
        {slideIds.length > 1 ? (
          <DeckSwitcher slideId={slideId} slideTitle={slideTitle} onSwitchDeck={onSwitchDeck} />
        ) : (
          <span className="truncate font-heading text-[13.5px] font-medium tracking-tight">
            {slideTitle}
          </span>
        )}
        {!connected && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-300/10 py-0.5 pr-2 pl-1.5 text-[11px] font-medium text-amber-200/90 ring-1 ring-amber-300/20 ring-inset">
            <span aria-hidden className="size-1.5 rounded-full bg-amber-300" />
            {t.presenter.notLinked}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {scheduleDelta}
        <Clock />
      </div>
    </header>
  );
}

// Listing decks means importing every deck's chunk for its meta and pages.
// That warms the module cache for switches; assets only load on render, so
// this stays cheap.
function useDeckModules(): Record<string, SlideModule> {
  const [modules, setModules] = useState<Record<string, SlideModule>>({});
  useEffect(() => {
    let cancelled = false;
    for (const id of slideIds) {
      loadSlide(id)
        .then((mod) => {
          if (cancelled) return;
          setModules((cur) => (cur[id] === mod ? cur : { ...cur, [id]: mod }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, []);
  return modules;
}

function DeckSwitcher({
  slideId,
  slideTitle,
  onSwitchDeck,
}: {
  slideId: string;
  slideTitle: string;
  onSwitchDeck: (slideId: string) => void;
}) {
  const t = useLocale();
  const modules = useDeckModules();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const trimmed = query.trim().toLowerCase();
  const filtered = slideIds.filter((id) => {
    if (!trimmed) return true;
    const title = modules[id]?.meta?.title;
    return id.toLowerCase().includes(trimmed) || title?.toLowerCase().includes(trimmed);
  });
  const active = Math.min(activeIndex, Math.max(0, filtered.length - 1));

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setQuery('');
      setActiveIndex(0);
    }
  };

  const select = (id: string) => {
    setOpen(false);
    onSwitchDeck(id);
  };

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(Math.min(filtered.length - 1, active + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(Math.max(0, active - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const id = filtered[active];
      if (id) select(id);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        aria-label={t.presenter.switchDeck}
        title={t.presenter.switchDeck}
        className="-mx-1.5 flex min-w-0 items-center gap-1 rounded-[6px] px-1.5 py-1 outline-none transition-colors duration-100 hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-ring/30 aria-expanded:bg-white/[0.06]"
      >
        <span className="truncate font-heading text-[13.5px] font-medium tracking-tight">
          {slideTitle}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        className="dark top-[16%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogTitle className="sr-only">{t.presenter.switchDeck}</DialogTitle>
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onSearchKeyDown}
          placeholder={t.presenter.searchDecks}
          className="w-full border-b border-hairline bg-transparent px-4 py-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-muted-foreground">
              {t.presenter.noDecksFound}
            </div>
          ) : (
            filtered.map((id, i) => {
              const mod = modules[id];
              const FirstPage = mod?.default[0];
              return (
                <button
                  type="button"
                  key={id}
                  data-index={i}
                  onClick={() => select(id)}
                  onMouseMove={() => setActiveIndex(i)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-[6px] p-2 text-left outline-none transition-[background-color,scale] duration-100 active:scale-[0.99] focus-visible:ring-1 focus-visible:ring-ring/40',
                    i === active && 'bg-muted',
                  )}
                >
                  <div
                    className="w-24 shrink-0 overflow-hidden rounded-[4px] bg-black ring-1 ring-border"
                    style={{ aspectRatio: `${CANVAS_WIDTH}/${CANVAS_HEIGHT}` }}
                  >
                    {FirstPage && (
                      <SlideCanvas flat freezeMotion design={mod.design}>
                        <SlidePageProvider index={0} total={mod.default.length}>
                          <PreviewStepHost revealed={0}>
                            <SafePage page={FirstPage} />
                          </PreviewStepHost>
                        </SlidePageProvider>
                      </SlideCanvas>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-foreground">
                      {mod?.meta?.title ?? id}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {id}
                      {mod && ` · ${pad2(mod.default.length)}`}
                    </div>
                  </div>
                  {id === slideId && <Check className="size-3.5 shrink-0 text-muted-foreground" />}
                </button>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const READOUT =
  'nums flex h-[1em] items-center font-heading text-[clamp(26px,8cqw,44px)] leading-none font-medium tracking-[-0.03em]';

function PresenterConsole({
  index,
  total,
  stepIndex,
  stepCount,
  canPrev,
  canNext,
  blackout,
  startedAt,
  pausedElapsed,
  onPrev,
  onNext,
  onJump,
  onBlackout,
  onWhiteout,
  onTogglePause,
  onResetTimer,
}: {
  index: number;
  total: number;
  stepIndex: number;
  stepCount: number;
  canPrev: boolean;
  canNext: boolean;
  blackout: 'black' | 'white' | null;
  startedAt: number;
  pausedElapsed: number | null;
  onPrev: () => void;
  onNext: () => void;
  onJump: (index: number) => void;
  onBlackout: () => void;
  onWhiteout: () => void;
  onTogglePause: () => void;
  onResetTimer: () => void;
}) {
  const t = useLocale();
  const paused = pausedElapsed !== null;
  return (
    <div className="@container flex min-w-0 flex-col justify-between gap-3 rounded-[10px] bg-background p-3.5 shadow-edge ring-1 ring-foreground/[0.06]">
      <div className="flex items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="eyebrow">{t.presenter.elapsed}</span>
          <div className={cn(READOUT, 'gap-2')}>
            <ElapsedClock startedAt={startedAt} pausedElapsed={pausedElapsed} />
            <div className="flex items-center gap-0.5">
              <ConsoleButton
                label={paused ? t.presenter.resume : t.presenter.pause}
                variant="ghost"
                size="icon-sm"
                aria-pressed={paused}
                onClick={onTogglePause}
                className={cn(paused && 'bg-brand-soft text-brand hover:bg-brand-soft')}
              >
                {paused ? (
                  <Play className="size-3.5 fill-current" />
                ) : (
                  <Pause className="size-3.5" />
                )}
              </ConsoleButton>
              <ConsoleButton
                label={t.presenter.resetTimer}
                variant="ghost"
                size="icon-sm"
                onClick={onResetTimer}
              >
                <RotateCcw className="size-3.5" />
              </ConsoleButton>
            </div>
          </div>
        </div>
        <SlideCounter total={total} current={index} onJump={onJump} />
      </div>

      <div className="flex flex-col gap-3">
        <DeckProgress
          total={total}
          index={index}
          stepIndex={stepIndex}
          stepCount={stepCount}
          onJump={onJump}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ConsoleButton
              label={t.present.prevSlideAria}
              variant="outline"
              onClick={onPrev}
              disabled={!canPrev}
              className="px-2.5"
            >
              <ChevronLeft className="size-4" />
              <span className="hidden pr-1 @xs:inline">{t.presenter.prev}</span>
            </ConsoleButton>
            <ConsoleButton
              label={t.present.nextSlideAria}
              variant="default"
              onClick={onNext}
              disabled={!canNext}
              className="pr-2.5 pl-3.5"
            >
              {t.presenter.next}
              <ChevronRight className="size-4" />
            </ConsoleButton>
          </div>
          <div className="flex items-center gap-1.5">
            <ConsoleButton
              label={t.present.blackoutAria}
              variant={blackout === 'black' ? 'brand' : 'outline'}
              onClick={onBlackout}
              aria-pressed={blackout === 'black'}
              className="px-2.5"
            >
              <Square className="size-3.5 fill-current" />
              <span className="hidden @[26rem]:inline">{t.presenter.black}</span>
            </ConsoleButton>
            <ConsoleButton
              label={t.present.whiteoutAria}
              variant={blackout === 'white' ? 'brand' : 'outline'}
              onClick={onWhiteout}
              aria-pressed={blackout === 'white'}
              className="px-2.5"
            >
              <Sun className="size-3.5" />
              <span className="hidden @[26rem]:inline">{t.presenter.white}</span>
            </ConsoleButton>
          </div>
        </div>
      </div>
    </div>
  );
}

function ConsoleButton({
  label,
  variant,
  size,
  className,
  children,
  ...props
}: {
  label: string;
  variant: NonNullable<Parameters<typeof buttonVariants>[0]>['variant'];
  size?: NonNullable<Parameters<typeof buttonVariants>[0]>['size'];
} & ComponentProps<'button'>) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(buttonVariants({ variant, size }), className)}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="dark">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function SlideCounter({
  total,
  current,
  onJump,
}: {
  total: number;
  current: number;
  onJump: (index: number) => void;
}) {
  const t = useLocale();
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const digits = Math.max(2, String(total).length);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number.parseInt(value, 10);
        if (Number.isFinite(n) && n >= 1 && n <= total) {
          onJump(n - 1);
          inputRef.current?.blur();
        }
      }}
      className="flex shrink-0 flex-col items-end gap-1"
    >
      <span className="eyebrow">{t.presenter.nowShowing}</span>
      <div className={READOUT}>
        <input
          ref={inputRef}
          inputMode="numeric"
          autoComplete="off"
          aria-label={t.presenter.jump}
          title={t.presenter.jump}
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, digits))}
          onBlur={() => setValue('')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
          placeholder={pad2(current + 1)}
          className="box-content h-[1em] rounded-[6px] bg-transparent px-1.5 py-1 text-right caret-brand outline-none transition-colors duration-100 placeholder:text-foreground hover:bg-foreground/[0.06] focus:bg-foreground/[0.08] focus:placeholder:text-foreground/25"
          style={{ width: `${digits}ch` }}
        />
        <span className="pr-[0.2em] text-foreground/25">/</span>
        <span className="text-muted-foreground">{pad2(total)}</span>
      </div>
    </form>
  );
}

function DeckProgress({
  total,
  index,
  stepIndex,
  stepCount,
  onJump,
}: {
  total: number;
  index: number;
  stepIndex: number;
  stepCount: number;
  onJump: (index: number) => void;
}) {
  const t = useLocale();
  const stepFraction = stepCount > 0 ? Math.min(1, (stepIndex + 1) / (stepCount + 1)) : 1;
  return (
    <div className={cn('flex h-3 items-stretch', total > 48 ? 'gap-px' : 'gap-[3px]')}>
      {Array.from({ length: total }, (_, i) => {
        const label = format(t.present.overviewGoToAria, { n: i + 1 });
        return (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: pages list is render-stable
            key={i}
            type="button"
            aria-label={label}
            aria-current={i === index ? 'step' : undefined}
            title={label}
            onClick={() => onJump(i)}
            className="group/seg relative min-w-0 flex-1 outline-none"
          >
            <span
              className={cn(
                'absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full transition-[scale,background-color] duration-150 ease-out',
                'group-hover/seg:scale-y-[1.8] group-focus-visible/seg:scale-y-[1.8] group-focus-visible/seg:bg-foreground',
                i < index && 'bg-foreground/50 group-hover/seg:bg-foreground/80',
                i === index && 'bg-brand/30',
                i > index && 'bg-foreground/12 group-hover/seg:bg-foreground/35',
              )}
            >
              {i === index && (
                <span
                  className="absolute inset-0 origin-left bg-brand transition-transform duration-200 ease-swift"
                  style={{ transform: `scaleX(${stepFraction})` }}
                />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const NOTES_FONT_SIZES = [11, 12, 13.5, 15, 17, 20, 24, 28];
const NOTES_FONT_SIZE_DEFAULT_INDEX = 3;
const NOTES_FONT_SIZE_STORAGE_KEY = 'open-slide:presenter-notes-font-size';

function SpeakerNotes({
  slideId,
  index,
  note,
}: {
  slideId: string;
  index: number;
  note: string | undefined;
}) {
  const t = useLocale();
  const [editing, setEditing] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const shown = cachedNotes(slideId, index) ?? note;
  const [sizeIndex, setSizeIndex] = useState(() => {
    if (typeof window === 'undefined') return NOTES_FONT_SIZE_DEFAULT_INDEX;
    const stored = Number(window.localStorage.getItem(NOTES_FONT_SIZE_STORAGE_KEY));
    return NOTES_FONT_SIZES.includes(stored)
      ? NOTES_FONT_SIZES.indexOf(stored)
      : NOTES_FONT_SIZE_DEFAULT_INDEX;
  });

  useEffect(() => {
    window.localStorage.setItem(NOTES_FONT_SIZE_STORAGE_KEY, String(NOTES_FONT_SIZES[sizeIndex]));
  }, [sizeIndex]);

  return (
    <section className="flex min-h-48 min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] bg-background shadow-edge ring-1 ring-foreground/[0.06] lg:min-h-0">
      <div className="flex h-11 shrink-0 items-center justify-between pr-2 pl-4">
        <span className="eyebrow">{t.presenter.speakerNotes}</span>
        <div className="flex items-center gap-0.5">
          <ConsoleButton
            label={t.presenter.notesTextSmaller}
            variant="ghost"
            size="icon-sm"
            onClick={() => setSizeIndex((i) => Math.max(0, i - 1))}
            disabled={sizeIndex === 0}
          >
            <AArrowDown className="size-4" />
          </ConsoleButton>
          <ConsoleButton
            label={t.presenter.notesTextLarger}
            variant="ghost"
            size="icon-sm"
            onClick={() => setSizeIndex((i) => Math.min(NOTES_FONT_SIZES.length - 1, i + 1))}
            disabled={sizeIndex === NOTES_FONT_SIZES.length - 1}
          >
            <AArrowUp className="size-4" />
          </ConsoleButton>
          {import.meta.env.DEV && (
            <ConsoleButton
              label={editing ? t.presenter.doneEditingNotes : t.presenter.editNotes}
              variant="ghost"
              size="icon-sm"
              aria-pressed={editing}
              onClick={() => setEditing((e) => !e)}
              className={cn(editing && 'bg-brand-soft text-brand hover:bg-brand-soft')}
            >
              {editing ? <Check className="size-4" /> : <Pencil className="size-3.5" />}
            </ConsoleButton>
          )}
        </div>
      </div>
      {editing ? (
        <NotesEditor
          slideId={slideId}
          index={index}
          initial={note}
          fontSize={NOTES_FONT_SIZES[sizeIndex]}
          onDone={() => setEditing(false)}
          onClosed={refresh}
        />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: pointer-only shortcut; the pencil button is the keyboard path
        <div
          key={index}
          className="scroll-fade min-h-0 flex-1 overflow-y-auto px-4 pb-4 leading-[1.65] text-foreground/90"
          style={{ fontSize: NOTES_FONT_SIZES[sizeIndex] }}
          onDoubleClick={import.meta.env.DEV ? () => setEditing(true) : undefined}
        >
          {shown?.trim() ? (
            <NoteMarkdown text={shown} />
          ) : (
            <span className="text-muted-foreground">
              {t.presenter.noNotesPrefix}
              <code className="rounded-[3px] bg-muted px-1 py-0.5 font-mono text-[0.9em]">
                export const notes = […]
              </code>
              {t.presenter.noNotesSuffix}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

// Saves as you type, like the editor's notes drawer. Leaving edit mode
// unmounts this, and useNotes hands any unsaved text to a retried write.
function NotesEditor({
  slideId,
  index,
  initial,
  fontSize,
  onDone,
  onClosed,
}: {
  slideId: string;
  index: number;
  initial: string | undefined;
  fontSize: number;
  onDone: () => void;
  onClosed: () => void;
}) {
  const t = useLocale();
  const { value, setValue, status, flush } = useNotes(slideId, index, initial);
  // Declared after useNotes so its cleanup has already handed unsaved text to
  // cachedNotes when the read view re-renders.
  useEffect(() => onClosed, [onClosed]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-4 pb-3">
      <textarea
        // biome-ignore lint/a11y/noAutofocus: entering edit mode is an explicit request to type
        autoFocus
        aria-label={t.presenter.speakerNotes}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void flush()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onDone();
        }}
        placeholder={t.notesDrawer.placeholder}
        spellCheck
        className="min-h-0 flex-1 resize-none rounded-[6px] bg-card px-3 py-2 leading-[1.65] text-card-foreground outline-none ring-1 ring-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/30"
        style={{ fontSize }}
      />
      <span
        aria-live="polite"
        className={cn(
          'h-4 truncate text-[11px]',
          status.kind === 'error' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {noteStatusLabel(t, status)}
      </span>
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  const t = useLocale();
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time
      title={t.presenter.currentTime}
      className="nums shrink-0 text-[12.5px] font-medium text-muted-foreground"
    >
      {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
    </time>
  );
}

function ElapsedClock({
  startedAt,
  pausedElapsed,
}: {
  startedAt: number;
  pausedElapsed: number | null;
}) {
  const [, setTick] = useState(0);
  const t = useLocale();
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const elapsedMs = pausedElapsed ?? Date.now() - startedAt;
  const elapsed = Math.max(0, Math.floor(elapsedMs / 1000));
  const h = Math.floor(elapsed / 3600);
  const m = Math.floor((elapsed % 3600) / 60);
  const s = elapsed % 60;
  const text = h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  return (
    <time
      title={t.presenter.elapsed}
      className={cn(
        'transition-colors duration-200',
        pausedElapsed !== null ? 'animate-pulse text-muted-foreground' : 'text-foreground',
      )}
    >
      {text}
    </time>
  );
}
