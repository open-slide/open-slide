import type { CSSProperties } from 'react';
import { baseCss, canvas, delay, font } from './shared';

const lineup = ['Vela Moreau', 'The Low Tides', 'Kiko Arden', 'Nine Lanterns', 'Odessa Bloom'];

const css = `
  ${baseCss}
  @keyframes ps-sun { from { opacity: 0; transform: translateY(190px) scale(0.92); } }
  @keyframes ps-word { from { transform: translateY(105%); } }
  @keyframes ps-drift { 50% { transform: translate(var(--dx), var(--dy)) scale(1.12); } }
  .ps-sun { animation-name: ps-sun; animation-duration: 1.9s; }
  .ps-word { animation-name: ps-word; animation-duration: 1.3s; }
  .ps-blob {
    animation: ps-drift 16s ease-in-out infinite; animation-fill-mode: none;
  }
`;

const label: CSSProperties = {
  fontFamily: font.mono,
  fontSize: 17,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
};

const blobs = [
  { left: -260, top: -320, size: 1100, color: '#ff2d87', dx: '90px', dy: '70px' },
  { left: 900, top: 380, size: 1200, color: '#5b2bff', dx: '-110px', dy: '-60px' },
  { left: 1180, top: -420, size: 900, color: '#ff7a1a', dx: '-70px', dy: '90px' },
];

export function Poster() {
  return (
    <div style={{ ...canvas, background: '#1a0730', color: '#fff' }}>
      <style>{css}</style>

      {blobs.map((b) => (
        <div
          key={b.color}
          aria-hidden
          className="ds ds-loop ps-blob"
          style={
            {
              position: 'absolute',
              left: b.left,
              top: b.top,
              width: b.size,
              height: b.size,
              borderRadius: '50%',
              background: `radial-gradient(circle, ${b.color} 0%, ${b.color}00 68%)`,
              '--dx': b.dx,
              '--dy': b.dy,
            } as CSSProperties
          }
        />
      ))}

      <div
        aria-hidden
        className="ds ps-sun"
        style={{
          position: 'absolute',
          left: 968,
          top: 96,
          width: 760,
          height: 760,
          borderRadius: '50%',
          background: 'linear-gradient(180deg, #ffe08a 0%, #ffab4a 34%, #ff5f55 68%, #ff2d87 100%)',
          boxShadow:
            '0 0 160px 20px rgba(255, 150, 80, 0.45), inset 0 -40px 120px rgba(120, 20, 160, 0.35)',
          ...delay(100),
        }}
      />

      <div
        className="ds ds-fade"
        style={{
          position: 'absolute',
          left: 96,
          right: 96,
          top: 84,
          display: 'flex',
          justifyContent: 'space-between',
          ...label,
        }}
      >
        <span>Solstice Festival — Vol. 07</span>
        <span>19–21 June 2027</span>
      </div>

      <div
        className="ds ds-rise"
        style={{
          position: 'absolute',
          left: 96,
          top: 236,
          width: 620,
          fontSize: 56,
          fontWeight: 500,
          lineHeight: 1.08,
          letterSpacing: '-0.035em',
          ...delay(500),
        }}
      >
        Three nights of sound and light on the water.
      </div>

      <h3
        style={{
          position: 'absolute',
          left: 78,
          right: 0,
          bottom: 190,
          margin: 0,
          overflow: 'hidden',
          fontSize: 358,
          fontWeight: 800,
          lineHeight: 0.84,
          letterSpacing: '-0.038em',
          textTransform: 'uppercase',
        }}
      >
        <span className="ds ps-word" style={{ display: 'block', ...delay(260) }}>
          Solstice
        </span>
      </h3>

      <div
        className="ds ds-fade"
        style={{
          position: 'absolute',
          left: 96,
          right: 96,
          bottom: 84,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: 30,
          borderTop: '1px solid rgba(255, 255, 255, 0.34)',
          ...label,
          ...delay(800),
        }}
      >
        <span style={{ display: 'flex', gap: 34 }}>
          {lineup.map((name) => (
            <span key={name}>{name}</span>
          ))}
        </span>
        <span>Pier 9 · Doors 18:00</span>
      </div>
    </div>
  );
}
