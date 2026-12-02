import type { CSSProperties } from 'react';

export const font = {
  sans: 'var(--font-geist-sans), "Geist", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  mono: 'var(--font-geist-mono), "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace',
  serif: 'var(--font-geist-serif), ui-serif, Georgia, serif',
  pixel: 'var(--font-geist-pixel-square), var(--font-geist-mono), ui-monospace, monospace',
};

export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

// Every animated element's base style is its resting state; keyframes only
// describe where it comes from. The outgoing slide sets data-still and
// renders settled, as does prefers-reduced-motion. Pausing freezes only the
// endless loops (.ds-loop) so entrances still land and Play resumes in place.
export const baseCss = `
  .ds { animation-timing-function: ${EASE}; animation-fill-mode: both; }
  [data-still] .ds { animation: none !important; }
  [data-paused] .ds-loop { animation-play-state: paused; }
  @media (prefers-reduced-motion: reduce) { .ds { animation: none !important; } }
  @keyframes ds-rise { from { opacity: 0; transform: translateY(28px); } }
  @keyframes ds-fade { from { opacity: 0; } }
  @keyframes ds-line { from { transform: scaleX(0); } }
  .ds-rise { animation-name: ds-rise; animation-duration: 1s; }
  .ds-fade { animation-name: ds-fade; animation-duration: 1s; }
  .ds-line { transform-origin: left; animation-name: ds-line; animation-duration: 1.1s; }
`;

export const canvas: CSSProperties = {
  position: 'relative',
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  fontFamily: font.sans,
  fontFeatureSettings: 'normal',
  letterSpacing: '-0.01em',
  WebkitFontSmoothing: 'antialiased',
};

export const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });
