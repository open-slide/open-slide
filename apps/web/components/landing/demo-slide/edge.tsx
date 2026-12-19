import type { ReactNode } from 'react';
import { baseCss, canvas, delay, font } from './shared';

const c = {
  bg: '#060907',
  panel: '#0c110e',
  text: '#eafff3',
  soft: 'rgba(234, 255, 243, 0.66)',
  muted: 'rgba(234, 255, 243, 0.4)',
  rule: 'rgba(234, 255, 243, 0.1)',
  mint: '#3dffa2',
  lime: '#c8ff6b',
  violet: '#c4a7ff',
  sky: '#7cd4ff',
  amber: '#ffd479',
  comment: '#5f7a6b',
  plain: '#d3e4da',
};

const K = ({ children }: { children: ReactNode }) => (
  <span style={{ color: c.violet }}>{children}</span>
);
const F = ({ children }: { children: ReactNode }) => (
  <span style={{ color: c.mint }}>{children}</span>
);
const T = ({ children }: { children: ReactNode }) => (
  <span style={{ color: c.sky }}>{children}</span>
);
const N = ({ children }: { children: ReactNode }) => (
  <span style={{ color: c.amber }}>{children}</span>
);
const C = ({ children }: { children: ReactNode }) => (
  <span style={{ color: c.comment }}>{children}</span>
);

const code: { hot?: boolean; line: ReactNode }[] = [
  { line: <C>{'// Warm the pool before traffic arrives.'}</C> },
  {
    line: (
      <>
        <K>export async function</K> <F>prewarm</F>(region: <T>Region</T>) {'{'}
      </>
    ),
  },
  {
    line: (
      <>
        {'  '}
        <K>const</K> pool = <K>await</K> <T>Pool</T>.<F>open</F>(region, {'{'} min: <N>8</N> {'}'});
      </>
    ),
  },
  { line: '' },
  {
    line: (
      <>
        {'  '}
        <K>for</K> (<K>const</K> fn <K>of</K> <F>hotPaths</F>(region)) {'{'}
      </>
    ),
  },
  {
    hot: true,
    line: (
      <>
        {'    '}pool.<F>snapshot</F>(fn); <C>{'// freeze after init'}</C>
      </>
    ),
  },
  { line: '  }' },
  { line: '' },
  {
    line: (
      <>
        {'  '}
        <K>return</K> pool.<F>ready</F>();
      </>
    ),
  },
  { line: '}' },
];

const bars = [
  { label: 'Before', value: 412, color: 'rgba(234, 255, 243, 0.22)', text: c.soft },
  { label: 'After', value: 119, color: c.mint, text: c.text },
];

const css = `
  ${baseCss}
  @keyframes eg-blink { 50% { opacity: 0; } }
  @keyframes eg-grow { from { transform: scaleX(0); } }
  @keyframes eg-code { from { opacity: 0; transform: translateX(-14px); } }
  .eg-caret { animation: eg-blink 1.1s steps(1) infinite; animation-fill-mode: none; }
  .eg-grow { transform-origin: left; animation-name: eg-grow; animation-duration: 1.2s; }
  .eg-code { animation-name: eg-code; animation-duration: 0.6s; }
`;

export function Edge() {
  return (
    <div style={{ ...canvas, background: c.bg, color: c.text }}>
      <style>{css}</style>

      <div
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: 'radial-gradient(rgba(61, 255, 162, 0.2) 1.5px, transparent 1.5px)',
          backgroundSize: '40px 40px',
          backgroundPosition: '12px 20px',
          maskImage: 'radial-gradient(1100px 760px at 78% 46%, #000 0%, transparent 78%)',
          WebkitMaskImage: 'radial-gradient(1100px 760px at 78% 46%, #000 0%, transparent 78%)',
        }}
      />
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: 1080,
          top: 140,
          width: 760,
          height: 760,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(61, 255, 162, 0.16) 0%, rgba(61, 255, 162, 0) 66%)',
        }}
      />

      <div
        style={{
          position: 'absolute',
          left: 112,
          top: 92,
          bottom: 88,
          width: 780,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          className="ds ds-fade"
          style={{ fontFamily: font.mono, fontSize: 21, color: c.muted, whiteSpace: 'pre' }}
        >
          <span style={{ color: c.mint }}>$</span> edge-summit <span>--track</span>{' '}
          <span style={{ color: c.text }}>systems</span>
          <span
            className="ds ds-loop eg-caret"
            style={{
              display: 'inline-block',
              width: 12,
              height: 24,
              marginLeft: 10,
              verticalAlign: -4,
              background: c.mint,
            }}
          />
        </div>

        <h3
          className="ds ds-rise"
          style={{
            margin: '64px 0 0',
            fontFamily: font.pixel,
            fontWeight: 500,
            fontSize: 148,
            lineHeight: 0.94,
            letterSpacing: '-0.03em',
            ...delay(140),
          }}
        >
          Cold starts,
          <br />
          <span style={{ color: c.mint }}>solved.</span>
        </h3>

        <p
          className="ds ds-rise"
          style={{
            margin: '44px 0 0',
            maxWidth: 700,
            fontSize: 29,
            lineHeight: 1.5,
            color: c.soft,
            ...delay(280),
          }}
        >
          How snapshotting the hot path cut our p99 by 71%, without adding a single machine.
        </p>

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div
            className="ds ds-fade"
            style={{
              fontFamily: font.mono,
              fontSize: 15,
              letterSpacing: '0.16em',
              textTransform: 'uppercase',
              color: c.muted,
              ...delay(440),
            }}
          >
            p99 cold start
          </div>
          {bars.map((bar, i) => (
            <div
              key={bar.label}
              className="ds ds-fade"
              style={{ display: 'flex', alignItems: 'center', gap: 24, ...delay(520 + i * 160) }}
            >
              <span style={{ width: 92, fontFamily: font.mono, fontSize: 20, color: c.soft }}>
                {bar.label}
              </span>
              <span
                className="ds eg-grow"
                style={{
                  width: (bar.value / 412) * 440,
                  height: 30,
                  borderRadius: '0 6px 6px 0',
                  background: bar.color,
                  boxShadow: bar.label === 'After' ? '0 0 28px rgba(61, 255, 162, 0.5)' : undefined,
                  ...delay(560 + i * 160),
                }}
              />
              <span
                style={{
                  fontFamily: font.pixel,
                  fontSize: 42,
                  lineHeight: 1,
                  color: bar.text,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {bar.value}
                <span style={{ marginLeft: 8, fontSize: 24, color: c.muted }}>ms</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      <div
        className="ds ds-rise"
        style={{
          position: 'absolute',
          left: 984,
          right: 112,
          top: 150,
          borderRadius: 22,
          background: c.panel,
          boxShadow:
            '0 0 0 1px rgba(234, 255, 243, 0.1), 0 40px 90px -30px rgba(0, 0, 0, 0.9), 0 0 120px -40px rgba(61, 255, 162, 0.35)',
          ...delay(200),
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: 68,
            padding: '0 30px',
            borderBottom: `1px solid ${c.rule}`,
            fontFamily: font.mono,
            fontSize: 18,
            color: c.muted,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 12, color: c.soft }}>
            <i style={{ width: 9, height: 9, borderRadius: 3, background: c.sky }} />
            runtime/prewarm.ts
          </span>
          <span>TypeScript</span>
        </div>
        <div
          style={{
            padding: '26px 0 30px',
            fontFamily: font.mono,
            fontSize: 22.5,
            lineHeight: '46px',
            color: c.plain,
            whiteSpace: 'pre',
          }}
        >
          {code.map((row, i) => (
            <div
              key={i}
              className="ds eg-code"
              style={{
                display: 'flex',
                padding: '0 30px 0 0',
                background: row.hot ? 'rgba(61, 255, 162, 0.09)' : undefined,
                boxShadow: row.hot ? `inset 3px 0 0 ${c.mint}` : undefined,
                ...delay(420 + i * 55),
              }}
            >
              <span
                style={{
                  width: 76,
                  paddingRight: 26,
                  textAlign: 'right',
                  color: row.hot ? c.mint : 'rgba(234, 255, 243, 0.22)',
                }}
              >
                {i + 1}
              </span>
              <span>{row.line}</span>
            </div>
          ))}
        </div>
        <div
          className="ds ds-fade"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            height: 66,
            padding: '0 30px',
            borderTop: `1px solid ${c.rule}`,
            fontFamily: font.mono,
            fontSize: 19,
            color: c.soft,
            ...delay(1200),
          }}
        >
          <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path
              d="m4 10.5 4 4 8-9"
              stroke={c.mint}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          snapshot restored in <span style={{ color: c.lime }}>38 ms</span>
          <span style={{ marginLeft: 'auto', color: c.muted }}>fra1 · 8 warm</span>
        </div>
      </div>

      <div
        className="ds ds-fade"
        style={{
          position: 'absolute',
          left: 984,
          right: 112,
          bottom: 88,
          display: 'flex',
          justifyContent: 'space-between',
          fontFamily: font.mono,
          fontSize: 15,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          color: c.muted,
          ...delay(900),
        }}
      >
        <span>Edge Summit 2026 · Systems track</span>
        <span>12 / 34</span>
      </div>
    </div>
  );
}
