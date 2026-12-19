'use client';

import { GeistPixelSquare } from 'geist/font/pixel';
import posthog from 'posthog-js';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { demoSlides } from './demo-slide';
import { InlineSlidePlayer } from './inline-slide-player';

const navButtonClass =
  'pressable inline-flex size-8 items-center justify-center rounded-full bg-[color:var(--color-panel)] text-[color:var(--color-text-soft)] shadow-[var(--shadow-edge),0_1px_2px_rgb(23_20_18/0.05)] hover:text-[color:var(--color-text)]';

const CROSSFADE_MS = 700;

const pad2 = (n: number) => String(n).padStart(2, '0');

export function LiveDemo() {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [touched, setTouched] = useState(false);
  const [autoplay, setAutoplay] = useState(true);
  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [pending, setPending] = useState<{ index: number; dir: 1 | -1 } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const count = demoSlides.length;
  const slide = demoSlides[index];
  const target = pending?.index ?? index;
  const playing = autoplay && !paused && inView && !hovered && !focused;

  // A request that lands mid-crossfade waits for it to finish, so no layer snaps.
  if (pending && leaving === null) {
    setLeaving(index);
    setIndex(pending.index);
    setDirection(pending.dir);
    setPending(null);
  }

  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(() => setLeaving(null), CROSSFADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio >= 0.6),
      { threshold: 0.6 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const show = (next: number, dir: 1 | -1) => {
    if (next === target) return;
    setPending(next === index ? null : { index: next, dir });
    setTouched(true);
  };

  const navigate = (step: 1 | -1, via: 'button' | 'key') => {
    const next = (target + step + count) % count;
    setAutoplay(false);
    show(next, step);
    posthog.capture('demo_slide_navigated', {
      direction: step === 1 ? 'next' : 'prev',
      slide_index: next,
      via,
    });
  };

  const jump = (next: number, via: 'mark' | 'key') => {
    if (next === target) return;
    setAutoplay(false);
    show(next, next > target ? 1 : -1);
    posthog.capture('demo_slide_navigated', {
      direction: next > target ? 'next' : 'prev',
      slide_index: next,
      via,
    });
  };

  const togglePaused = () => {
    if (paused) setAutoplay(true);
    setPaused(!paused);
    posthog.capture('demo_playback_toggled', { paused: !paused, slide_index: index });
  };

  return (
    <section id="demo" aria-labelledby="demo-heading" className="overflow-x-clip">
      <div className="mx-auto w-full max-w-[1320px] px-3 pt-12 pb-10 sm:px-8 sm:pt-16 sm:pb-14">
        <h2 id="demo-heading" className="sr-only">
          Live demo
        </h2>
        <div
          ref={stageRef}
          data-reveal
          className={`rise-frame stage ${GeistPixelSquare.variable} px-2.5 pt-2.5 sm:px-12 sm:pt-12 lg:px-[68px] lg:pt-[60px]`}
          style={{ animationDelay: '560ms' }}
          onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
        >
          <div className="relative">
            <div aria-hidden className="dim-line dim-line-x inset-x-0 -top-[34px]">
              <i />
              <span>1920</span>
              <i />
            </div>
            <div aria-hidden className="dim-line dim-line-y inset-y-0 -left-[38px]">
              <i />
              <span>1080</span>
              <i />
            </div>
            <div
              className="stage-slide relative overflow-hidden rounded-[10px] sm:rounded-[14px]"
              style={{ aspectRatio: '16 / 9' }}
            >
              <InlineSlidePlayer
                index={index}
                leaving={leaving}
                direction={direction}
                paused={paused}
                onNavigate={(step) => navigate(step, 'key')}
                onIndexChange={(next) => jump(next, 'key')}
              />
            </div>
          </div>

          <div
            className="rise relative flex h-14 items-center justify-between gap-3 px-1.5 text-[13px] font-medium text-[color:var(--color-muted)] sm:h-[68px] sm:px-0"
            style={{ animationDelay: '760ms' }}
          >
            <span className="sr-only" aria-live="polite">
              Slide {index + 1} of {count}: {slide.label}
            </span>
            <span
              aria-hidden
              className="nums hidden min-w-0 items-center font-[family-name:var(--font-mono)] text-[10.5px] uppercase tracking-[0.14em] sm:flex"
            >
              <span className="inline-flex overflow-hidden text-[color:var(--color-text)]">
                <span
                  key={index}
                  className={touched ? 'swap-in' : undefined}
                  style={{ '--swap-y': `${direction * 70}%` } as CSSProperties}
                >
                  {pad2(index + 1)}
                </span>
              </span>
              <span className="mx-1.5 text-[color:var(--color-dim)]">/</span>
              {pad2(count)}
              <span className="mx-2.5 text-[color:var(--color-dim)]">·</span>
              <span key={slide.id} className={`truncate ${touched ? 'swap-in' : ''}`}>
                {slide.label}
              </span>
            </span>

            <a
              href="https://demo.open-slide.dev/"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => posthog.capture('view_more_demos_clicked')}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap transition-colors hover:text-[color:var(--color-text)] max-[429px]:hidden sm:hidden"
            >
              More demos
              <span aria-hidden>↗</span>
            </a>

            <div className="stage-marks sm:absolute sm:left-1/2 sm:-translate-x-1/2">
              {demoSlides.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  aria-label={`Slide ${i + 1}: ${s.label}`}
                  aria-current={i === index ? 'true' : undefined}
                  onClick={() => jump(i, 'mark')}
                  className="stage-mark"
                >
                  <span>
                    {i === index ? (
                      <i
                        key={autoplay ? 'auto' : 'held'}
                        data-auto={autoplay}
                        style={{ animationPlayState: playing ? 'running' : 'paused' }}
                        onAnimationEnd={() => show((target + 1) % count, 1)}
                      />
                    ) : null}
                  </span>
                </button>
              ))}
            </div>

            <span className="flex items-center gap-2">
              <a
                href="https://demo.open-slide.dev/"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => posthog.capture('view_more_demos_clicked')}
                className="group mr-2.5 hidden items-center gap-1.5 transition-colors hover:text-[color:var(--color-text)] sm:inline-flex"
              >
                View more demos
                <span
                  aria-hidden
                  className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                >
                  ↗
                </span>
              </a>
              <button
                type="button"
                onClick={togglePaused}
                aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
                className={navButtonClass}
              >
                {paused ? <PlayGlyph /> : <PauseGlyph />}
              </button>
              <button
                type="button"
                onClick={() => navigate(-1, 'button')}
                aria-label="Previous slide"
                className={navButtonClass}
              >
                <ArrowGlyph direction="left" />
              </button>
              <button
                type="button"
                onClick={() => navigate(1, 'button')}
                aria-label="Next slide"
                className={navButtonClass}
              >
                <ArrowGlyph direction="right" />
              </button>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function PauseGlyph() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6.5" y="5" width="3.5" height="14" rx="1" />
      <rect x="14" y="5" width="3.5" height="14" rx="1" />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.4-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6Z" />
    </svg>
  );
}

function ArrowGlyph({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={direction === 'left' ? 'rotate-180' : undefined}
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}
