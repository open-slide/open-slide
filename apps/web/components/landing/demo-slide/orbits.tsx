import type { CSSProperties } from 'react';
import { baseCss, canvas, delay, font } from './shared';

const c = {
  text: '#f3efe6',
  soft: 'rgba(243, 239, 230, 0.64)',
  muted: 'rgba(243, 239, 230, 0.42)',
  rule: 'rgba(243, 239, 230, 0.12)',
  gold: '#ffc15e',
};

const CX = 1338;
const CY = 540;
const AU = 322;
const TILT = 0.62;
const EARTH_YEAR_S = 22;

const planets = [
  { name: 'Mercury', a: 0.387, t: 0.241, size: 15, color: '#c2b8a8', start: 12 },
  { name: 'Venus', a: 0.723, t: 0.615, size: 24, color: '#f2cf8c', start: 58 },
  { name: 'Earth', a: 1, t: 1, size: 26, color: '#6fa8ff', start: 84 },
  { name: 'Mars', a: 1.524, t: 1.881, size: 20, color: '#f2764e', start: 36 },
];

const ellipse = (a: number) => {
  const rx = a * AU;
  const ry = rx * TILT;
  return `M ${CX + rx} ${CY} A ${rx} ${ry} 0 1 0 ${CX - rx} ${CY} A ${rx} ${ry} 0 1 0 ${CX + rx} ${CY} Z`;
};

// Fixed seed: the sky has to match between server and client render.
const stars = (() => {
  let seed = 7;
  const next = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 120 }, () => ({
    x: next() * 1920,
    y: next() * 1080,
    r: 0.8 + next() * 1.5,
    o: 0.15 + next() * 0.55,
  })).filter((s) => s.x > 820 && !(s.x > 1280 && s.y > 950 && s.y < 1020));
})();

const css = `
  ${baseCss}
  @keyframes ob-orbit { to { offset-distance: calc(var(--start) + 100%); } }
  @keyframes ob-ring { from { opacity: 0; transform: scale(0.86); } }
  @keyframes ob-sun { from { opacity: 0; transform: scale(0.5); } }
  .ob-planet {
    offset-rotate: 0deg; offset-distance: var(--start);
    animation: ob-orbit linear infinite; animation-fill-mode: none;
  }
  .ob-ring { transform-origin: ${CX}px ${CY}px; animation-name: ob-ring; animation-duration: 1.6s; }
  .ob-sun { animation-name: ob-sun; animation-duration: 1.4s; }
`;

const cell: CSSProperties = { flex: 1, textAlign: 'right' };

export function Orbits() {
  return (
    <div
      style={{
        ...canvas,
        color: c.text,
        background:
          'radial-gradient(1100px 820px at 70% 50%, #18203f 0%, #0b0e1f 52%, #06070f 100%)',
      }}
    >
      <style>{css}</style>

      <svg
        aria-hidden
        width="1920"
        height="1080"
        viewBox="0 0 1920 1080"
        style={{ position: 'absolute', inset: 0 }}
      >
        {stars.map((s) => (
          <circle key={`${s.x}-${s.y}`} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />
        ))}
        {planets.map((p, i) => (
          <path
            key={p.name}
            className="ds ob-ring"
            d={ellipse(p.a)}
            fill="none"
            stroke={p.name === 'Earth' ? 'rgba(111, 168, 255, 0.5)' : 'rgba(243, 239, 230, 0.2)'}
            strokeWidth="1.5"
            style={delay(200 + i * 120)}
          />
        ))}
      </svg>

      <div
        aria-hidden
        className="ds ob-sun"
        style={{
          position: 'absolute',
          left: CX - 230,
          top: CY - 230,
          width: 460,
          height: 460,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(255, 190, 92, 0.5) 0%, rgba(255, 150, 50, 0.16) 30%, rgba(255, 150, 50, 0) 68%)',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 198,
            borderRadius: '50%',
            background: 'radial-gradient(circle at 38% 34%, #fff6d8 0%, #ffd27a 38%, #ff9d2e 100%)',
            boxShadow: '0 0 40px 6px rgba(255, 176, 72, 0.7)',
          }}
        />
      </div>

      {planets.map((p, i) => (
        <div
          key={p.name}
          aria-hidden
          className="ds ds-fade"
          style={{ position: 'absolute', inset: 0, ...delay(500 + i * 120) }}
        >
          <div
            className="ds ds-loop ob-planet"
            style={
              {
                position: 'absolute',
                left: 0,
                top: 0,
                width: p.size,
                height: p.size,
                borderRadius: '50%',
                background: `radial-gradient(circle at 34% 30%, #fff 0%, ${p.color} 42%, rgba(0, 0, 0, 0.55) 135%)`,
                boxShadow: `0 0 18px 2px ${p.color}55`,
                offsetPath: `path("${ellipse(p.a)}")`,
                animationDuration: `${p.t * EARTH_YEAR_S}s`,
                '--start': `${p.start}%`,
              } as CSSProperties
            }
          >
            <span
              style={{
                position: 'absolute',
                left: p.size + 12,
                top: '50%',
                transform: 'translateY(-50%)',
                fontFamily: font.mono,
                fontSize: 15,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                color: c.soft,
              }}
            >
              {p.name}
            </span>
          </div>
        </div>
      ))}

      <div
        style={{
          position: 'absolute',
          left: 112,
          top: 88,
          bottom: 84,
          width: 660,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          className="ds ds-fade"
          style={{
            fontFamily: font.mono,
            fontSize: 18,
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: c.gold,
          }}
        >
          Astronomy 101 · Lecture 04
        </div>

        <h3
          className="ds ds-rise"
          style={{
            margin: '40px 0 0',
            fontFamily: font.serif,
            fontWeight: 400,
            fontSize: 104,
            lineHeight: 1,
            letterSpacing: '-0.035em',
            ...delay(120),
          }}
        >
          The harmony
          <br />
          of the worlds.
        </h3>

        <p
          className="ds ds-rise"
          style={{
            margin: '36px 0 0',
            maxWidth: 600,
            fontSize: 27,
            lineHeight: 1.5,
            color: c.soft,
            ...delay(260),
          }}
        >
          A planet's year is set by its orbit's semi-major axis, and by nothing else.
        </p>

        <div
          className="ds ds-rise"
          style={{ marginTop: 52, display: 'flex', alignItems: 'center', gap: 30, ...delay(400) }}
        >
          <span
            style={{
              fontFamily: font.serif,
              fontSize: 92,
              lineHeight: 1,
              letterSpacing: '-0.02em',
            }}
          >
            T<sup style={{ fontSize: '0.5em', color: c.gold }}>2</sup> = a
            <sup style={{ fontSize: '0.5em', color: c.gold }}>3</sup>
          </span>
          <span
            style={{
              fontFamily: font.mono,
              marginTop: 14,
              fontSize: 16,
              lineHeight: 1.6,
              letterSpacing: '0.06em',
              color: c.muted,
            }}
          >
            T: period in years
            <br />
            a: semi-major axis in AU
          </span>
        </div>

        <div
          style={{
            marginTop: 'auto',
            fontFamily: font.mono,
            fontSize: 19,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <div
            className="ds ds-fade"
            style={{
              display: 'flex',
              paddingBottom: 14,
              fontSize: 15,
              letterSpacing: '0.08em',
              color: c.muted,
              ...delay(560),
            }}
          >
            <span style={{ flex: 1.5 }}>Planet</span>
            <span style={cell}>a (AU)</span>
            <span style={cell}>T (yr)</span>
            <span style={cell}>T² / a³</span>
          </div>
          {planets.map((p, i) => (
            <div
              key={p.name}
              className="ds ds-rise"
              style={{
                display: 'flex',
                alignItems: 'center',
                height: 50,
                borderTop: `1px solid ${c.rule}`,
                ...delay(620 + i * 70),
              }}
            >
              <span style={{ flex: 1.5, display: 'flex', alignItems: 'center', gap: 14 }}>
                <i style={{ width: 10, height: 10, borderRadius: '50%', background: p.color }} />
                {p.name}
              </span>
              <span style={{ ...cell, color: c.soft }}>{p.a.toFixed(3)}</span>
              <span style={{ ...cell, color: c.soft }}>{p.t.toFixed(3)}</span>
              <span style={{ ...cell, color: c.gold }}>{(p.t ** 2 / p.a ** 3).toFixed(3)}</span>
            </div>
          ))}
        </div>
      </div>

      <div
        className="ds ds-fade"
        style={{
          position: 'absolute',
          right: 112,
          bottom: 84,
          fontFamily: font.mono,
          fontSize: 15,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          color: c.muted,
          ...delay(900),
        }}
      >
        After Kepler, 1619 <span style={{ margin: '0 10px' }}>·</span> 04 / 22
      </div>
    </div>
  );
}
