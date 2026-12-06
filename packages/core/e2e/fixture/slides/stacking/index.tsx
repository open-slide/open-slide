import type { Page, SlideMeta } from '@open-slide/core';

export const meta: SlideMeta = {
  title: 'Stacking Deck',
  createdAt: '2026-01-01T12:00:00.000Z',
};

// The blue box is positioned inside a non-positioned wrapper, so CSS paints it
// in tree order with the red box: blue last, on top.
const Overlap: Page = () => (
  <div style={{ position: 'relative', width: '100%', height: '100%', background: '#ffffff' }}>
    <div
      style={{
        position: 'absolute',
        left: 200,
        top: 200,
        width: 800,
        height: 600,
        background: '#ff0000',
      }}
    />
    <div>
      <div
        style={{
          position: 'absolute',
          left: 400,
          top: 400,
          width: 200,
          height: 200,
          background: '#0000ff',
        }}
      />
    </div>
  </div>
);

export default [Overlap] satisfies Page[];
