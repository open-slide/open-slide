import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hasModifier, isBackwardKey, isForwardKey, isTypingTarget } from '@/lib/keys';
import { useClickPageNavigation } from '@/lib/use-click-page-navigation';
import { useWheelPageNavigation } from '@/lib/use-wheel-page-navigation';
import { cn } from '@/lib/utils';
import type { DesignSystem } from '../lib/design';
import type { Page } from '../lib/sdk';
import {
  adjacentPresentedIndex,
  firstPresentedIndex,
  lastPresentedIndex,
  skippedPages,
} from '../lib/skip';
import type { EntryDirection, StepAggregate, StepController } from '../lib/step-context';
import type { SlideTransition } from '../lib/transition';
import { useIsMobile } from '../lib/use-is-mobile';
import { usePrefersReducedMotion } from '../lib/use-prefers-reduced-motion';
import { OverviewGrid } from './overview-grid';
import { PresentBlackoutOverlay } from './present/blackout-overlay';
import { PresentControlBar } from './present/control-bar';
import {
  afterPaint,
  CURTAIN_FADE_MS,
  PresentCurtain,
  whenFullscreenSettled,
} from './present/curtain';
import { PresentHelpOverlay } from './present/help-overlay';
import { PresentJumpInput } from './present/jump-input';
import { PresentLaserPointer } from './present/laser-pointer';
import { PresentLastSlideHint } from './present/last-slide-hint';
import { createPageTimes, foldPageTime } from './present/page-timer';
import { PresentProgressBar } from './present/progress-bar';
import { useIdle } from './present/use-idle';
import { usePointerNearBottom } from './present/use-pointer-near-bottom';
import {
  type PresenterCommand,
  type PresenterState,
  usePresenterChannel,
} from './present/use-presenter-channel';
import { useTouchSwipe } from './present/use-touch-swipe';
import { SlideCanvas } from './slide-canvas';
import { SlideTransitionLayer } from './slide-transition-layer';

const IDLE_HIDE_MS = 2000;
const BAR_HOTZONE_PX = 160;
const MOBILE_CHROME_HIDE_MS = 2200;

type Props = {
  pages: Page[];
  design?: DesignSystem;
  transition?: SlideTransition;
  index: number;
  onIndexChange: (index: number) => void;
  onExit: () => void;
  allowExit?: boolean;
  controls?: boolean;
  slideId?: string;
  onSwitchSlide?: (slideId: string) => void;
  /**
   * When true, the Player enters the browser Fullscreen API on mount.
   * When false, it renders as a window-sized overlay (viewport-filling)
   * without entering fullscreen. Defaults to true for back-compat.
   */
  fullscreen?: boolean;
  /** Fade in from black on mount and fade to black before calling `onExit`. */
  curtain?: boolean;
};

export function Player({
  pages,
  design,
  transition,
  index,
  onIndexChange,
  onExit,
  allowExit = true,
  controls = false,
  slideId,
  onSwitchSlide,
  fullscreen = true,
  curtain = false,
}: Props) {
  const isMobile = useIsMobile();
  const prefersReducedMotion = usePrefersReducedMotion();
  const fade = curtain && !prefersReducedMotion;
  const [curtainOpaque, setCurtainOpaque] = useState(fade);
  const exitingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Mirrored as state so descendants portaling *into* the player subtree
  // (tooltips, popovers — the body is outside the fullscreen tree) re-render
  // once the node mounts.
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setRootEl(el);
  }, []);

  const [overviewOpen, setOverviewOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [blackout, setBlackout] = useState<'black' | 'white' | null>(null);
  const [laser, setLaser] = useState(false);
  const [keyboardDriven, setKeyboardDriven] = useState(false);
  const [mobileChromeVisible, setMobileChromeVisible] = useState(false);
  const [mobileChromeDeadline, setMobileChromeDeadline] = useState(0);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  // Per-page dwell time for the presenter's slide budget. Banked when a page
  // is left so returning to it resumes rather than restarts; reset on a deck
  // switch since the Player stays mounted across decks. Folded during render
  // so the state broadcast for the new index never carries the old split.
  const [pageTimes, setPageTimes] = useState(() => createPageTimes(startedAt));
  const [timedPage, setTimedPage] = useState({ slideId, index });
  if (controls && (timedPage.slideId !== slideId || timedPage.index !== index)) {
    const now = Date.now();
    setTimedPage({ slideId, index });
    setPageTimes(
      timedPage.slideId !== slideId
        ? createPageTimes(now)
        : foldPageTime(pageTimes, timedPage.index, now),
    );
  }
  const [windowed, setWindowed] = useState(!fullscreen);
  // Mirror windowed into a ref so the fullscreenchange listener can read the
  // latest value without re-binding — exits from window mode must not call
  // onExit, but exits initiated by the browser (Esc in fullscreen) must.
  const windowedRef = useRef(windowed);
  windowedRef.current = windowed;

  const skipped = useMemo(() => skippedPages(pages), [pages]);
  const prevIndex = adjacentPresentedIndex(skipped, index, -1);
  const nextIndex = adjacentPresentedIndex(skipped, index, 1);
  const canPrev = prevIndex !== null;
  const canNext = nextIndex !== null;

  // Stepping past either end nudges the slide like a rubber band so the
  // press visibly registered; past the last slide a hint says how to leave.
  const nudgeRef = useRef<HTMLDivElement | null>(null);
  const [lastSlideHintAt, setLastSlideHintAt] = useState(0);
  const bumpEdge = useCallback(
    (direction: 'start' | 'end') => {
      if (!controls) return;
      if (direction === 'end') setLastSlideHintAt(Date.now());
      if (prefersReducedMotion) return;
      const offset = direction === 'end' ? -14 : 14;
      nudgeRef.current?.animate(
        [
          { transform: 'translateX(0)' },
          { transform: `translateX(${offset}px)`, offset: 0.3 },
          { transform: 'translateX(0)' },
        ],
        { duration: 360, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      );
    },
    [controls, prefersReducedMotion],
  );

  const stepControllerRef = useRef<StepController | null>(null);
  const [entryDirection, setEntryDirection] = useState<EntryDirection>('jump');
  const [stepAggregate, setStepAggregate] = useState<StepAggregate>({
    revealed: 0,
    stepCount: 0,
  });
  const handleAggregateChange = useCallback((a: StepAggregate) => {
    setStepAggregate((cur) =>
      cur.revealed === a.revealed && cur.stepCount === a.stepCount ? cur : a,
    );
  }, []);

  // Every navigation funnels through here so entryDirection is settled
  // synchronously, before the incoming page's <Steps> reads it on mount.
  // Stepping over skipped pages still counts as a step, not a jump.
  const handleIndexChange = useCallback(
    (next: number, direction?: EntryDirection) => {
      const delta = next - index;
      setEntryDirection(
        direction ?? (delta === 1 ? 'forward' : delta === -1 ? 'backward' : 'jump'),
      );
      onIndexChange(next);
    },
    [index, onIndexChange],
  );

  const exitTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    },
    [],
  );
  const requestExit = useCallback(() => {
    if (!fade) {
      onExit();
      return;
    }
    if (exitingRef.current) return;
    exitingRef.current = true;
    setCurtainOpaque(true);
    exitTimerRef.current = window.setTimeout(onExit, CURTAIN_FADE_MS);
  }, [fade, onExit]);

  const goPrev = useCallback(() => {
    if (stepControllerRef.current?.retreat()) return;
    if (prevIndex !== null) handleIndexChange(prevIndex, 'backward');
    else bumpEdge('start');
  }, [prevIndex, handleIndexChange, bumpEdge]);
  const goNext = useCallback(() => {
    if (stepControllerRef.current?.advance()) return;
    if (nextIndex !== null) handleIndexChange(nextIndex, 'forward');
    else bumpEdge('end');
  }, [nextIndex, handleIndexChange, bumpEdge]);

  const overlayActive = controls && (overviewOpen || helpOpen);
  const overlayActiveRef = useRef(overlayActive);
  const showMobileChrome = useCallback(() => {
    if (!controls || !isMobile) return;
    setMobileChromeVisible(true);
    setMobileChromeDeadline(Date.now() + MOBILE_CHROME_HIDE_MS);
  }, [controls, isMobile]);
  const handleMobileViewportClick = useCallback(
    ({ y }: { x: number; y: number }) => {
      if (!controls || !isMobile || y < 0.5) return;
      showMobileChrome();
    },
    [controls, isMobile, showMobileChrome],
  );

  useEffect(() => {
    if (!controls || !isMobile) {
      setMobileChromeVisible(false);
      setMobileChromeDeadline(0);
      return;
    }
    setMobileChromeVisible(true);
    setMobileChromeDeadline(Date.now() + MOBILE_CHROME_HIDE_MS);
  }, [controls, isMobile]);

  useEffect(() => {
    const wasOverlayActive = overlayActiveRef.current;
    overlayActiveRef.current = overlayActive;
    if (wasOverlayActive && !overlayActive) showMobileChrome();
  }, [overlayActive, showMobileChrome]);

  useEffect(() => {
    if (
      !controls ||
      !isMobile ||
      overlayActive ||
      !mobileChromeVisible ||
      mobileChromeDeadline === 0
    ) {
      return;
    }
    const id = window.setTimeout(
      () => {
        setMobileChromeVisible(false);
      },
      Math.max(0, mobileChromeDeadline - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [controls, isMobile, mobileChromeDeadline, mobileChromeVisible, overlayActive]);

  useClickPageNavigation({
    ref: rootRef,
    enabled: !overlayActive,
    canPrev: canPrev || controls,
    canNext: canNext || controls,
    onPrev: goPrev,
    onNext: goNext,
    onViewportClick: controls && isMobile ? handleMobileViewportClick : undefined,
  });

  useWheelPageNavigation({
    ref: rootRef,
    enabled: !overlayActive,
    canPrev,
    canNext,
    onPrev: goPrev,
    onNext: goNext,
  });

  useTouchSwipe({
    ref: rootRef,
    enabled: controls && !overlayActive,
    onPrev: goPrev,
    onNext: goNext,
  });

  useEffect(() => {
    if (windowed) return;
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement !== el) {
      el.requestFullscreen?.().catch(() => {});
    }
    return () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [windowed]);

  useEffect(() => {
    if (!allowExit) return;
    const onFsChange = () => {
      if (!document.fullscreenElement && !windowedRef.current) requestExit();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [requestExit, allowExit]);

  // Wait out the browser's own fullscreen animation before revealing the
  // first slide, otherwise the fade plays while the screen is still resizing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount
  useEffect(() => {
    if (!fade) return;
    let cancelPaint = () => {};
    const reveal = () => {
      cancelPaint = afterPaint(() => {
        if (!exitingRef.current) setCurtainOpaque(false);
      });
    };
    if (!fullscreen || document.fullscreenElement) {
      reveal();
      return () => cancelPaint();
    }
    const cancelWait = whenFullscreenSettled(reveal);
    return () => {
      cancelWait();
      cancelPaint();
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    setWindowed((w) => !w);
  }, []);

  // Player is the source of truth: it re-publishes state on every change
  // and answers `request-state` pings so newly opened presenter windows
  // hydrate immediately.
  const presenterState = useMemo<PresenterState>(
    () => ({
      index,
      pageCount: pages.length,
      blackout,
      startedAt,
      stepIndex: stepAggregate.revealed,
      stepCount: stepAggregate.stepCount,
      pageTimes,
    }),
    [index, pages.length, blackout, startedAt, stepAggregate, pageTimes],
  );
  const presenterStateRef = useRef(presenterState);
  presenterStateRef.current = presenterState;

  const handlePresenterCommand = useCallback(
    (msg: PresenterCommand, send: (m: PresenterCommand) => void) => {
      if (msg.type === 'next') goNext();
      else if (msg.type === 'prev') goPrev();
      else if (msg.type === 'goto') {
        handleIndexChange(Math.max(0, Math.min(pages.length - 1, msg.index)));
      } else if (msg.type === 'toggle-blackout') {
        setBlackout((cur) => (cur === msg.mode ? null : msg.mode));
      } else if (msg.type === 'reset-timer') {
        const now = Date.now();
        setStartedAt(now);
        setPageTimes(createPageTimes(now));
      } else if (msg.type === 'request-state') {
        send({ type: 'state', state: presenterStateRef.current });
      } else if (msg.type === 'switch-slide') {
        if (msg.slideId !== slideId) onSwitchSlide?.(msg.slideId);
      }
    },
    [goNext, goPrev, handleIndexChange, pages.length, slideId, onSwitchSlide],
  );

  const channel = usePresenterChannel(slideId ?? '__none__', (msg) => {
    if (!controls) return;
    handlePresenterCommand(msg, (m) => channel.send(m));
  });

  useEffect(() => {
    if (!controls || !channel.available) return;
    channel.send({ type: 'state', state: presenterState });
  }, [controls, channel, presenterState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      // While an overlay is open, only Esc and the toggle that owns it
      // should reach the Player. Overview installs its own capture-phase
      // listener and stops propagation, so it won't double-fire here.
      if (overlayActive) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (overviewOpen) setOverviewOpen(false);
          if (helpOpen) setHelpOpen(false);
        } else if (helpOpen && (e.key === '?' || e.key === 'h' || e.key === 'H')) {
          e.preventDefault();
          setHelpOpen(false);
        }
        return;
      }

      // Esc → close blackout if any, otherwise exit fullscreen.
      if (e.key === 'Escape') {
        if (controls && blackout) {
          e.preventDefault();
          setBlackout(null);
          return;
        }
        if (allowExit) requestExit();
        return;
      }

      const isNext = isForwardKey(e);
      const isPrev = isBackwardKey(e);

      if (isNext || isPrev) {
        if (controls && blackout) setBlackout(null);
      }

      if (isNext) {
        e.preventDefault();
        setKeyboardDriven(true);
        goNext();
        return;
      }
      if (isPrev) {
        e.preventDefault();
        setKeyboardDriven(true);
        goPrev();
        return;
      }
      if (e.key === 'Home') {
        setKeyboardDriven(true);
        handleIndexChange(firstPresentedIndex(skipped));
        return;
      }
      if (e.key === 'End') {
        setKeyboardDriven(true);
        handleIndexChange(lastPresentedIndex(skipped));
        return;
      }

      if (!controls) return;
      // Single-letter shortcuts only fire when no modifier is held — keeps
      // browser shortcuts (Cmd/Ctrl-something) from being hijacked.
      if (hasModifier(e)) return;

      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setBlackout((c) => (c === 'black' ? null : 'black'));
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setBlackout((c) => (c === 'white' ? null : 'white'));
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setOverviewOpen((v) => !v);
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLaser((v) => !v);
      } else if (e.key === 'h' || e.key === 'H' || e.key === '?') {
        e.preventDefault();
        setHelpOpen((v) => !v);
      } else if ((e.key === 'p' || e.key === 'P') && slideId) {
        e.preventDefault();
        openPresenterWindow(slideId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    controls,
    overlayActive,
    overviewOpen,
    helpOpen,
    blackout,
    allowExit,
    requestExit,
    goNext,
    goPrev,
    handleIndexChange,
    skipped,
    slideId,
  ]);

  // The control bar + progress strip only surface when the pointer is in
  // the bottom hot zone. Keyboard nav (arrows / space / PgDn) never reveals
  // them — intentional so the deck stays clean during a talk.
  const pointerNearBottom = usePointerNearBottom(
    BAR_HOTZONE_PX,
    controls && !overlayActive && !isMobile,
  );
  const chromeVisible = overlayActive || (isMobile ? mobileChromeVisible : pointerNearBottom);
  const idle = useIdle(IDLE_HIDE_MS, controls && !overlayActive);

  useEffect(() => {
    if (!keyboardDriven) return;
    const clear = () => setKeyboardDriven(false);
    window.addEventListener('mousemove', clear, { passive: true });
    return () => window.removeEventListener('mousemove', clear);
  }, [keyboardDriven]);

  const hideCursor =
    controls &&
    !isMobile &&
    (laser || keyboardDriven || (idle && !overlayActive && !pointerNearBottom));

  return (
    <div
      ref={setRoot}
      className={cn(
        'fixed inset-0 flex items-center justify-center overflow-hidden bg-black',
        controls && 'select-none',
        controls && (hideCursor ? 'cursor-none' : 'cursor-default'),
      )}
    >
      <div ref={nudgeRef} className="h-full w-full">
        <SlideCanvas flat design={design}>
          {/* Keyed per deck so a presenter-driven deck switch cuts instead of
            animating a transition between two unrelated decks. */}
          <SlideTransitionLayer
            key={slideId}
            pages={pages}
            index={index}
            total={pages.length}
            moduleTransition={transition}
            disabled={prefersReducedMotion}
            stepControllerRef={stepControllerRef}
            entryDirection={entryDirection}
            onStepAggregateChange={handleAggregateChange}
          />
        </SlideCanvas>
      </div>

      {controls && (
        <div data-osd-chrome style={{ display: 'contents' }}>
          <PresentProgressBar index={index} total={pages.length} visible={chromeVisible} />
          <PresentBlackoutOverlay mode={blackout} />
          <PresentLastSlideHint shownAt={lastSlideHintAt} />
          <PresentJumpInput pageCount={pages.length} onJump={handleIndexChange} />
          <PresentLaserPointer enabled={laser} />
          <PresentControlBar
            tooltipContainer={rootEl}
            index={index}
            total={pages.length}
            visible={chromeVisible}
            startedAt={startedAt}
            blackout={blackout}
            laser={laser}
            allowExit={allowExit}
            windowed={windowed}
            onPrev={goPrev}
            onNext={goNext}
            onMobileInteraction={showMobileChrome}
            onOverview={() => setOverviewOpen(true)}
            onBlackout={(mode) => setBlackout((c) => (c === mode ? null : mode))}
            onLaser={() => setLaser((v) => !v)}
            onPresenter={() => slideId && openPresenterWindow(slideId)}
            onToggleFullscreen={toggleFullscreen}
            onHelp={() => setHelpOpen(true)}
            onExit={requestExit}
          />
          <OverviewGrid
            pages={pages}
            design={design}
            open={overviewOpen}
            current={index}
            onClose={() => setOverviewOpen(false)}
            onSelect={handleIndexChange}
            variant="present"
            moduleTransition={transition}
            tooltipContainer={rootEl}
          />
          <PresentHelpOverlay open={helpOpen} onOpenChange={setHelpOpen} container={rootEl} />
        </div>
      )}

      {fade && <PresentCurtain opaque={curtainOpaque} className="absolute z-[100]" />}
    </div>
  );
}

export function openPresenterWindow(slideId: string) {
  if (typeof window === 'undefined') return;
  const url = `${import.meta.env.BASE_URL}s/${encodeURIComponent(slideId)}/presenter`;
  window.open(url, `open-slide-presenter-${slideId}`, 'popup,width=1280,height=800');
}
