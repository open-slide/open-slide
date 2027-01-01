import { baseCss, canvas, delay, font } from './shared';

const c = {
  bg: '#fbfbfd',
  ink: '#0c1222',
  soft: '#3d465a',
  muted: '#6b7386',
  rule: '#e4e7ee',
  blue: '#2f5bff',
  blueSoft: 'rgba(47, 91, 255, 0.1)',
  up: '#0d9467',
};

const quarters = [
  ["Q4 '24", 29.1],
  ["Q1 '25", 31.4],
  ["Q2 '25", 33.8],
  ["Q3 '25", 36.5],
  ["Q4 '25", 39.4],
  ["Q1 '26", 42.1],
  ["Q2 '26", 45.0],
  ["Q3 '26", 48.2],
] as const;

const PLOT = { x: 112, y: 606, w: 1696, h: 356, inset: 56, min: 20, max: 50 };
const px = (i: number) =>
  PLOT.x + PLOT.inset + (i * (PLOT.w - PLOT.inset * 2)) / (quarters.length - 1);
const py = (v: number) => PLOT.y + PLOT.h - ((v - PLOT.min) / (PLOT.max - PLOT.min)) * PLOT.h;

const points = quarters.map(([, v], i) => [px(i), py(v)] as const);
const line = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
const area = `${line} L ${points[points.length - 1][0]} ${PLOT.y + PLOT.h} L ${points[0][0]} ${PLOT.y + PLOT.h} Z`;
const [lastX, lastY] = points[points.length - 1];

const stats = [
  ['Net revenue retention', '124%', '6 pts'],
  ['Gross margin', '81%', '2 pts'],
  ['Customers', '2,940', '410'],
];

const css = `
  ${baseCss}
  @keyframes mt-draw { from { stroke-dashoffset: 1; } }
  @keyframes mt-pop { from { opacity: 0; transform: scale(0.4); } }
  .mt-draw { stroke-dasharray: 1; stroke-dashoffset: 0; animation-name: mt-draw; animation-duration: 1.8s; }
  .mt-pop { transform-box: fill-box; transform-origin: center; animation-name: mt-pop; animation-duration: 0.6s; }
`;

const Up = () => (
  <svg role="img" aria-label="Up" width="16" height="16" viewBox="0 0 16 16" fill={c.up}>
    <path d="M8 2.5 14 12H2z" />
  </svg>
);

export function Metrics() {
  return (
    <div style={{ ...canvas, background: c.bg, color: c.ink }}>
      <style>{css}</style>

      <div
        className="ds ds-fade"
        style={{
          position: 'absolute',
          left: 112,
          right: 112,
          top: 78,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            fontSize: 28,
            fontWeight: 600,
            letterSpacing: '-0.025em',
          }}
        >
          <svg aria-hidden width="32" height="32" viewBox="0 0 32 32">
            <rect width="32" height="32" rx="8" fill={c.blue} />
            <path
              d="M9 21V11l7 6 7-6v10"
              fill="none"
              stroke="#fff"
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
          Meridian
        </span>
        <span
          style={{
            fontFamily: font.mono,
            fontSize: 17,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: c.muted,
          }}
        >
          Business review · Q3 2026 · 07
        </span>
      </div>
      <div
        className="ds ds-line"
        style={{
          position: 'absolute',
          left: 112,
          right: 112,
          top: 148,
          height: 1,
          background: c.rule,
        }}
      />

      <div style={{ position: 'absolute', left: 112, top: 196 }}>
        <div className="ds ds-rise" style={{ fontSize: 27, color: c.muted, ...delay(100) }}>
          Annual recurring revenue
        </div>
        <h3
          className="ds ds-rise"
          style={{
            margin: '10px 0 0 -10px',
            fontSize: 232,
            fontWeight: 600,
            lineHeight: 1,
            letterSpacing: '-0.06em',
            fontVariantNumeric: 'tabular-nums',
            ...delay(180),
          }}
        >
          <span style={{ color: c.muted, fontWeight: 400 }}>$</span>48.2
          <span style={{ fontSize: '0.56em', letterSpacing: '-0.04em', marginLeft: 10 }}>M</span>
        </h3>
        <div
          className="ds ds-rise"
          style={{
            marginTop: 22,
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            fontSize: 25,
            color: c.soft,
            ...delay(300),
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 9,
              height: 44,
              padding: '0 16px 0 13px',
              borderRadius: 999,
              background: 'rgba(13, 148, 103, 0.1)',
              fontWeight: 600,
              color: c.ink,
            }}
          >
            <Up />
            32% year over year
          </span>
          from $36.5M in Q3 2025
        </div>
      </div>

      <div style={{ position: 'absolute', left: 1196, right: 112, top: 192 }}>
        {stats.map(([label, value, change], i) => (
          <div
            key={label}
            className="ds ds-rise"
            style={{
              display: 'flex',
              alignItems: 'center',
              height: 106,
              borderBottom: i < stats.length - 1 ? `1px solid ${c.rule}` : undefined,
              ...delay(260 + i * 90),
            }}
          >
            <span style={{ flex: 1, fontSize: 25, color: c.soft }}>{label}</span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                marginRight: 30,
                fontSize: 21,
                color: c.muted,
              }}
            >
              <Up />
              {change}
            </span>
            <span
              style={{
                width: 174,
                textAlign: 'right',
                fontSize: 60,
                fontWeight: 600,
                letterSpacing: '-0.045em',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {value}
            </span>
          </div>
        ))}
      </div>

      <svg
        role="img"
        aria-label="ARR grew every quarter, from $29.1M in Q4 2024 to $48.2M in Q3 2026."
        width="1920"
        height="1080"
        viewBox="0 0 1920 1080"
        style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
      >
        <defs>
          <linearGradient id="mt-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c.blue} stopOpacity="0.2" />
            <stop offset="1" stopColor={c.blue} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[30, 40, 50].map((v) => (
          <g key={v} className="ds ds-fade" style={delay(380)}>
            <line
              x1={PLOT.x}
              x2={PLOT.x + PLOT.w}
              y1={py(v)}
              y2={py(v)}
              stroke={c.rule}
              strokeDasharray="2 8"
              strokeLinecap="round"
              strokeWidth="2"
            />
            <text
              x={PLOT.x}
              y={py(v) - 12}
              fontSize="16"
              letterSpacing="1"
              fill={c.muted}
              style={{ fontFamily: font.mono }}
            >
              ${v}M
            </text>
          </g>
        ))}
        <line
          className="ds ds-fade"
          x1={PLOT.x}
          x2={PLOT.x + PLOT.w}
          y1={PLOT.y + PLOT.h}
          y2={PLOT.y + PLOT.h}
          stroke={c.rule}
          strokeWidth="2"
          style={delay(380)}
        />
        <path
          className="ds ds-fade"
          d={area}
          fill="url(#mt-area)"
          style={{ animationDuration: '1.6s', ...delay(1000) }}
        />
        <path
          className="ds mt-draw"
          d={line}
          pathLength="1"
          fill="none"
          stroke={c.blue}
          strokeWidth="4"
          strokeLinejoin="round"
          strokeLinecap="round"
          style={delay(500)}
        />
        {quarters.map(([label], i) => (
          <g key={label}>
            {i < quarters.length - 1 ? (
              <circle
                className="ds mt-pop"
                cx={points[i][0]}
                cy={points[i][1]}
                r="6"
                fill={c.bg}
                stroke={c.blue}
                strokeWidth="3"
                style={delay(620 + i * 150)}
              />
            ) : null}
            <text
              className="ds ds-fade"
              x={points[i][0]}
              y={PLOT.y + PLOT.h + 40}
              textAnchor="middle"
              fontSize="16"
              letterSpacing="1"
              fill={i === quarters.length - 1 ? c.ink : c.muted}
              style={{ fontFamily: font.mono, ...delay(420 + i * 40) }}
            >
              {label}
            </text>
          </g>
        ))}
        <g className="ds mt-pop" style={delay(1800)}>
          <circle cx={lastX} cy={lastY} r="24" fill={c.blue} opacity="0.14" />
          <circle cx={lastX} cy={lastY} r="10" fill={c.blue} stroke={c.bg} strokeWidth="4" />
        </g>
        <g className="ds ds-rise" style={delay(1900)}>
          <rect x={lastX - 142} y={lastY - 86} width="128" height="48" rx="12" fill={c.ink} />
          <text
            x={lastX - 78}
            y={lastY - 54}
            textAnchor="middle"
            fontSize="23"
            fontWeight="600"
            fill="#fff"
            style={{ fontFamily: font.sans }}
          >
            $48.2M
          </text>
        </g>
      </svg>
    </div>
  );
}
