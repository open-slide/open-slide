import type { ReactNode } from 'react';

const SECTION_COUNT = 5;
const pad2 = (n: number) => String(n).padStart(2, '0');

export function Container({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`mx-auto w-full max-w-[1200px] px-6 sm:px-8 ${className}`}>{children}</div>
  );
}

export function SlideMark({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`slide-mark ${className}`} />;
}

// Ends a display line with the logo's slide where the full stop would be.
export function SlideStop() {
  return (
    <>
      <span aria-hidden className="slide-mark stop" />
      <span className="sr-only">.</span>
    </>
  );
}

// Each section carries the same running header a slide does.
export function SectionFolio({ index, label }: { index: number; label: string }) {
  return (
    <div className="folio">
      <span className="flex items-center gap-2.5">
        <SlideMark className="w-[13px]" />
        {label}
      </span>
      <span aria-hidden>
        <span className="text-[color:var(--color-text)]">{pad2(index)}</span>
        <span className="mx-1.5 text-[color:var(--color-dim)]">/</span>
        {pad2(SECTION_COUNT)}
      </span>
    </div>
  );
}

export function SectionHeading({
  index,
  label,
  title,
}: {
  index: number;
  label: string;
  title: ReactNode;
}) {
  return (
    <div data-reveal="stagger" className="mb-12 sm:mb-16">
      <SectionFolio index={index} label={label} />
      <h2 className="display mx-auto mt-12 max-w-[820px] text-balance text-center text-[36px] leading-[1.04] text-[color:var(--color-text)] sm:mt-16 sm:text-[48px] lg:text-[60px]">
        {title}
      </h2>
    </div>
  );
}
