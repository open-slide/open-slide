'use client';

import posthog from 'posthog-js';
import { type CSSProperties, useState } from 'react';
import { InlineSlidePlayer, inlineSlideCount } from './inline-slide-player';

const navButtonClass =
  'pressable inline-flex size-8 items-center justify-center rounded-full bg-[color:var(--color-panel)] text-[color:var(--color-text-soft)] shadow-[var(--shadow-edge),0_1px_2px_rgb(23_20_18/0.05)] hover:text-[color:var(--color-text)] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-[color:var(--color-text-soft)]';

export function LiveDemo() {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const count = inlineSlideCount;
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  const atStart = index === 0;
  const atEnd = index === count - 1;

  const goTo = (next: number) => {
    if (next === index) return;
    setDirection(next > index ? 1 : -1);
    setIndex(next);
  };

  const handlePrev = () => {
    const next = clamp(index - 1);
    goTo(next);
    posthog.capture('demo_slide_navigated', {
      direction: 'prev',
      slide_index: next,
    });
  };

  const handleNext = () => {
    const next = clamp(index + 1);
    goTo(next);
    posthog.capture('demo_slide_navigated', {
      direction: 'next',
      slide_index: next,
    });
  };

  return (
    <section id="demo" aria-labelledby="demo-heading">
      <div className="mx-auto w-full max-w-[1320px] px-3 pt-12 pb-10 sm:px-8 sm:pt-16 sm:pb-14">
        <h2 id="demo-heading" className="sr-only">
          Live demo
        </h2>
        <div
          data-reveal
          className="rise-frame tile rounded-[22px] px-2.5 sm:rounded-[36px] pt-2.5 sm:px-12 sm:pt-12 lg:px-[68px] lg:pt-[60px]"
          style={{ animationDelay: '560ms' }}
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
              className="relative overflow-hidden rounded-[10px] bg-white shadow-[var(--shadow-slide)] sm:rounded-[14px]"
              style={{ aspectRatio: '16 / 9' }}
            >
              <InlineSlidePlayer index={index} onIndexChange={goTo} />
            </div>
          </div>

          <div
            className="rise flex h-14 items-center justify-between px-1.5 text-[13px] font-medium text-[color:var(--color-muted)] sm:h-[68px] sm:px-0"
            style={{ animationDelay: '760ms' }}
          >
            <a
              href="https://demo.open-slide.dev/"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => posthog.capture('view_more_demos_clicked')}
              className="group inline-flex items-center gap-1.5 transition-colors hover:text-[color:var(--color-text)]"
            >
              View more demos
              <span
                aria-hidden
                className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              >
                ↗
              </span>
            </a>
            <span className="flex items-center gap-2">
              <span className="sr-only" aria-live="polite">
                Slide {index + 1} of {count}
              </span>
              <span
                aria-hidden
                className="nums mr-1.5 font-[family-name:var(--font-mono)] text-[10.5px] tracking-[0.14em] text-[color:var(--color-muted)]"
              >
                <span className="inline-flex overflow-hidden align-bottom text-[color:var(--color-text)]">
                  <span
                    key={index}
                    className={index === 0 && direction === 1 ? undefined : 'swap-in'}
                    style={{ '--swap-y': `${direction * 70}%` } as CSSProperties}
                  >
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </span>
                <span className="mx-1.5 text-[color:var(--color-dim)]">/</span>
                {String(count).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={handlePrev}
                disabled={atStart}
                aria-label="Previous slide"
                className={navButtonClass}
              >
                <ArrowGlyph direction="left" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                disabled={atEnd}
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
