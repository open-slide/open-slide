import Link from 'next/link';
import { Fragment } from 'react';
import { Container, SlideMark, SlideStop } from './frame';
import { HeroActions } from './hero-actions';
import { LiveDemo } from './live-demo';

const headline = [
  ['The', 'slide', 'framework'],
  ['built', 'for', 'agents'],
];
const WORD_START_MS = 80;
const WORD_STAGGER_MS = 45;
const wordCount = headline.flat().length;

export function Hero() {
  return (
    <section className="relative">
      <Container className="pt-14 sm:pt-20 lg:pt-24">
        <div className="mx-auto flex max-w-[960px] flex-col items-center text-center">
          <Link
            href="/docs/core-feature/agent"
            className="group rise pressable inline-flex h-8 items-center gap-2.5 rounded-full bg-[color:var(--color-panel)] pl-3 pr-3 text-[13px] font-medium text-[color:var(--color-text-soft)] shadow-[var(--shadow-edge),0_1px_2px_rgb(23_20_18/0.04)] hover:text-[color:var(--color-text)]"
          >
            <SlideMark className="w-[13px]" />
            Introducing the agent panel
            <span
              aria-hidden
              className="text-[color:var(--color-muted)] transition-transform duration-200 group-hover:translate-x-0.5"
            >
              →
            </span>
          </Link>

          <h1 className="display mt-8 text-[46px] leading-[1] text-[color:var(--color-text)] sm:mt-9 sm:text-[76px] sm:leading-[0.98] lg:text-[100px]">
            {headline.map((line, li) => (
              <span key={line.join(' ')} className="block">
                {line.map((word, wi) => {
                  const order = headline.slice(0, li).flat().length + wi;
                  return (
                    <Fragment key={word}>
                      {wi > 0 ? ' ' : null}
                      <span
                        className="rise rise-word"
                        style={{ animationDelay: `${WORD_START_MS + order * WORD_STAGGER_MS}ms` }}
                      >
                        {word}
                        {order === wordCount - 1 ? <SlideStop /> : null}
                      </span>
                    </Fragment>
                  );
                })}
              </span>
            ))}
          </h1>

          <p
            className="rise mt-7 max-w-[580px] text-balance text-[17px] leading-[1.55] text-[color:var(--color-text-soft)] sm:mt-8 sm:text-[19px]"
            style={{ animationDelay: '380ms' }}
          >
            Every page is arbitrary React code on a 1920×1080 canvas. No layout to fight. Design
            anything you can imagine.
          </p>

          <div className="rise mt-9 sm:mt-10" style={{ animationDelay: '460ms' }}>
            <HeroActions />
          </div>
        </div>
      </Container>

      <LiveDemo />
    </section>
  );
}
