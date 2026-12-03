import { Coffee } from 'lucide-react';
import { Container } from './frame';

export function Support() {
  return (
    <section id="support">
      <Container className="pb-20 sm:pb-24">
        <div
          data-reveal
          className="flex flex-col items-start gap-6 rounded-[20px] border border-[color:var(--color-rule-soft)] bg-[color:var(--color-panel)] p-6 sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:px-8 sm:py-7"
        >
          <div className="flex items-start gap-5 sm:items-center">
            <span
              aria-hidden
              className="tile flex size-12 shrink-0 items-center justify-center rounded-[14px] text-[color:var(--color-accent-soft)]"
            >
              <Coffee className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex flex-col gap-1">
              <h2 className="display text-[22px] leading-[1.15] text-[color:var(--color-text)] sm:text-[24px]">
                Keep open-slide free and independent.
              </h2>
              <p className="max-w-[58ch] text-pretty text-[14.5px] leading-[1.55] text-[color:var(--color-muted)]">
                If open-slide has been useful to you, consider buying a coffee. It helps keep new
                features and fixes coming.
              </p>
            </div>
          </div>

          <a
            href="https://buymeacoffee.com/1weiho"
            target="_blank"
            rel="noopener noreferrer"
            className="pressable inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-[color:var(--color-rule)] bg-[color:var(--color-panel)] px-[18px] text-[14px] font-medium text-[color:var(--color-text)] hover:border-[color:var(--color-dim)]"
          >
            Buy me a coffee
            <span aria-hidden className="text-[color:var(--color-muted)]">
              ↗
            </span>
          </a>
        </div>
      </Container>
    </section>
  );
}
