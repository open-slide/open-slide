import type { Page, SlideMeta } from '@open-slide/core';

export const meta: SlideMeta = {
  title: 'Stacking Deck',
  createdAt: '2026-01-01T12:00:00.000Z',
};

const canvas = {
  position: 'relative',
  width: '100%',
  height: '100%',
  background: '#ffffff',
} as const;
const red = {
  position: 'absolute',
  left: 200,
  top: 200,
  width: 800,
  height: 600,
  background: '#ff0000',
} as const;
const blue = {
  position: 'absolute',
  left: 400,
  top: 400,
  width: 200,
  height: 200,
  background: '#0000ff',
} as const;

// In every page the preview paints blue over red.

// A positioned box inside a static wrapper paints in tree order with its positioned siblings.
const StaticWrapper: Page = () => (
  <div style={canvas}>
    <div style={red} />
    <div>
      <div style={blue} />
    </div>
  </div>
);

// Positioned descendants of a z-index:auto positioned box join the enclosing stacking context.
const AutoParent: Page = () => (
  <div style={canvas}>
    <div style={{ position: 'relative' }}>
      <div style={{ ...blue, zIndex: 2 }} />
    </div>
    <div>
      <div style={{ ...red, zIndex: 1 }} />
    </div>
  </div>
);

// A flex item with a z-index starts a stacking context, so its descendants stay inside it.
const FlexItem: Page = () => (
  <div style={{ ...canvas, display: 'flex' }}>
    <div style={{ zIndex: 0 }}>
      <div style={{ ...red, zIndex: 10 }} />
    </div>
    <div style={{ ...blue, zIndex: 1 }} />
  </div>
);

// Children of a display:contents wrapper take part in the same ordering.
const ContentsWrapper: Page = () => (
  <div style={canvas}>
    <div style={red} />
    <div style={{ display: 'contents' }}>
      <div style={blue} />
    </div>
  </div>
);

// will-change starts a stacking context, so the red box's z-index only counts inside it.
const WillChangeWrapper: Page = () => (
  <div style={canvas}>
    <div style={{ willChange: 'transform' }}>
      <div style={{ ...red, zIndex: 5 }} />
    </div>
    <div style={{ ...blue, zIndex: 1 }} />
  </div>
);

// z-index does not apply to a static block, so this opacity context paints at level 0, after the red box.
const StaticOpacity: Page = () => (
  <div style={canvas}>
    <div style={red} />
    <div style={{ opacity: 0.99, zIndex: -1 }}>
      <div style={blue} />
    </div>
  </div>
);

// An identity transform still starts a stacking context.
const IdentityTransform: Page = () => (
  <div style={canvas}>
    <div style={{ transform: 'scale(1)' }}>
      <div style={{ ...red, zIndex: 10 }} />
    </div>
    <div style={{ ...blue, zIndex: 1 }} />
  </div>
);

// will-change: transform-origin does not start a stacking context, so the blue box's z-index counts outside.
const WillChangeOrigin: Page = () => (
  <div style={canvas}>
    <div style={{ willChange: 'transform-origin' }}>
      <div style={{ ...blue, zIndex: 2 }} />
    </div>
    <div style={{ ...red, zIndex: 1 }} />
  </div>
);

// will-change: z-index on a static block does not start one either: z-index does not apply there.
const WillChangeZIndex: Page = () => (
  <div style={canvas}>
    <div style={{ willChange: 'z-index' }}>
      <div style={{ ...blue, zIndex: 2 }} />
    </div>
    <div style={{ ...red, zIndex: 1 }} />
  </div>
);

export default [
  StaticWrapper,
  AutoParent,
  FlexItem,
  ContentsWrapper,
  WillChangeWrapper,
  StaticOpacity,
  IdentityTransform,
  WillChangeOrigin,
  WillChangeZIndex,
] satisfies Page[];
