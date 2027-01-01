import type { CSSProperties } from 'react';
import { baseCss, canvas, delay, font } from './shared';

const c = {
  paper: '#f6f1e7',
  ink: '#1b1613',
  soft: '#5a4f45',
  muted: '#746859',
  rule: '#d9cfbf',
  ember: '#fe5226',
  peach: '#ffb38c',
  maroon: '#8a2408',
  sand: '#e6d9c3',
};

type Shape =
  | 'q-tl'
  | 'q-tr'
  | 'q-bl'
  | 'q-br'
  | 'half-t'
  | 'half-b'
  | 'half-l'
  | 'half-r'
  | 'full'
  | 'dot';

const shapes: Record<Shape, CSSProperties> = {
  'q-tl': { width: '200%', height: '200%', left: '-100%', top: '-100%' },
  'q-tr': { width: '200%', height: '200%', left: 0, top: '-100%' },
  'q-bl': { width: '200%', height: '200%', left: '-100%', top: 0 },
  'q-br': { width: '200%', height: '200%', left: 0, top: 0 },
  'half-t': { width: '100%', height: '100%', left: 0, top: '-50%' },
  'half-b': { width: '100%', height: '100%', left: 0, top: '50%' },
  'half-l': { width: '100%', height: '100%', left: '-50%', top: 0 },
  'half-r': { width: '100%', height: '100%', left: '50%', top: 0 },
  full: { inset: '11%' },
  dot: { inset: '33%' },
};

const COLS = 4;
const TILE = 180;

const tiles: [bg: string, fg: string, shape: Shape][] = [
  [c.ember, c.peach, 'q-br'],
  [c.sand, c.ink, 'half-b'],
  [c.ink, c.ember, 'q-bl'],
  [c.peach, c.paper, 'dot'],

  [c.paper, c.ember, 'half-r'],
  [c.maroon, c.peach, 'q-tl'],
  [c.peach, c.maroon, 'q-tr'],
  [c.ember, c.ink, 'half-t'],

  [c.ink, c.sand, 'dot'],
  [c.ember, c.paper, 'q-tr'],
  [c.sand, c.ember, 'full'],
  [c.maroon, c.sand, 'q-bl'],

  [c.peach, c.ember, 'q-bl'],
  [c.paper, c.maroon, 'half-l'],
  [c.ember, c.peach, 'q-tl'],
  [c.ink, c.peach, 'half-b'],

  [c.maroon, c.ember, 'half-t'],
  [c.sand, c.ink, 'q-br'],
  [c.ink, c.paper, 'q-tr'],
  [c.ember, c.sand, 'dot'],

  [c.ember, c.ink, 'q-tl'],
  [c.peach, c.paper, 'full'],
  [c.paper, c.ember, 'q-bl'],
  [c.sand, c.maroon, 'half-r'],
];

const stats = [
  ['41', 'Projects shipped'],
  ['9', 'Cities'],
  ['128', 'Collaborators'],
];

const css = `
  ${baseCss}
  @keyframes ed-tile { from { opacity: 0; transform: scale(0.8); } }
  @keyframes ed-shape { from { transform: scale(0.4) rotate(-90deg); } }
  .ed-tile { animation-name: ed-tile; animation-duration: 0.9s; }
  .ed-shape { animation-name: ed-shape; animation-duration: 1.3s; }
`;

export function Editorial() {
  return (
    <div style={{ ...canvas, background: c.paper, color: c.ink }}>
      <style>{css}</style>

      <div
        style={{
          position: 'absolute',
          inset: '0 720px 0 0',
          padding: '86px 104px 92px 112px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          className="ds ds-fade"
          style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}
        >
          <span style={{ fontFamily: font.serif, fontSize: 36, letterSpacing: '-0.02em' }}>
            Kiln &amp; Co.
          </span>
          <span
            style={{
              fontFamily: font.mono,
              fontSize: 17,
              letterSpacing: '0.16em',
              textTransform: 'uppercase',
              color: c.muted,
            }}
          >
            Annual review — 2026
          </span>
        </div>
        <div
          className="ds ds-line"
          style={{ height: 2, marginTop: 26, background: c.ink, ...delay(120) }}
        />

        <h3
          style={{
            margin: '78px 0 0',
            fontFamily: font.serif,
            fontWeight: 400,
            fontSize: 140,
            lineHeight: 0.97,
            letterSpacing: '-0.04em',
          }}
        >
          {['A year of', 'slow, careful'].map((line, i) => (
            <span
              key={line}
              className="ds ds-rise"
              style={{ display: 'block', ...delay(220 + i * 90) }}
            >
              {line}
            </span>
          ))}
          <span className="ds ds-rise" style={{ display: 'block', ...delay(400) }}>
            work<span style={{ color: c.ember }}>.</span>
          </span>
        </h3>

        <p
          className="ds ds-rise"
          style={{
            margin: '48px 0 0',
            maxWidth: 900,
            fontSize: 29,
            lineHeight: 1.5,
            letterSpacing: '-0.012em',
            color: c.soft,
            ...delay(560),
          }}
        >
          Forty-one projects across nine cities, and one stubborn idea: make fewer things, and make
          them well.
        </p>

        <div style={{ marginTop: 'auto', display: 'flex', gap: 56 }}>
          {stats.map(([value, label], i) => (
            <div
              key={label}
              className="ds ds-rise"
              style={{
                flex: 1,
                paddingTop: 22,
                borderTop: `1px solid ${c.rule}`,
                ...delay(720 + i * 80),
              }}
            >
              <div
                style={{
                  fontFamily: font.serif,
                  fontSize: 76,
                  lineHeight: 1,
                  letterSpacing: '-0.035em',
                }}
              >
                {value}
              </div>
              <div
                style={{
                  marginTop: 14,
                  fontFamily: font.mono,
                  fontSize: 16,
                  letterSpacing: '0.14em',
                  textTransform: 'uppercase',
                  color: c.muted,
                }}
              >
                {label}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        style={{
          position: 'absolute',
          inset: '0 0 0 auto',
          width: COLS * TILE,
          display: 'grid',
          gridTemplateColumns: `repeat(${COLS}, ${TILE}px)`,
          gridAutoRows: TILE,
        }}
      >
        {tiles.map(([bg, fg, shape], i) => {
          const wait = 160 + ((i % COLS) + Math.floor(i / COLS)) * 70;
          return (
            <div
              key={i}
              className="ds ed-tile"
              style={{ position: 'relative', overflow: 'hidden', background: bg, ...delay(wait) }}
            >
              <div
                className="ds ed-shape"
                style={{
                  position: 'absolute',
                  borderRadius: '50%',
                  background: fg,
                  ...shapes[shape],
                  ...delay(wait),
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
