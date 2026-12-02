'use client';

import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { demoSlides } from './demo-slide';

const CANVAS_W = 1920;
const CANVAS_H = 1080;

type Props = {
  index: number;
  leaving: number | null;
  direction: 1 | -1;
  paused: boolean;
  onNavigate: (step: 1 | -1) => void;
  onIndexChange: (i: number) => void;
};

export function InlineSlidePlayer({
  index,
  leaving,
  direction,
  paused,
  onNavigate,
  onIndexChange,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const count = demoSlides.length;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    // Layout size, not the bounding rect: the stage's load-in transform would shrink the latter.
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width === 0 || height === 0) return;
      setScale(Math.min(width / CANVAS_W, height / CANVAS_H));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ']);
    const prev = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);
    if (next.has(e.key)) {
      e.preventDefault();
      onNavigate(1);
    } else if (prev.has(e.key)) {
      e.preventDefault();
      onNavigate(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onIndexChange(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onIndexChange(count - 1);
    }
  };

  const layers = leaving === null || leaving === index ? [index] : [leaving, index];

  return (
    <div
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the player owns arrow-key navigation, so it must be reachable by keyboard
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-roledescription="slide player"
      aria-label={`Slide ${index + 1} of ${count}: ${demoSlides[index].label}`}
      className="relative h-full w-full outline-none"
    >
      <div ref={stageRef} className="relative h-full w-full overflow-hidden">
        {layers.map((i) => {
          const { Page } = demoSlides[i];
          const current = i === index;
          const entering = current && leaving !== null;
          return (
            <div
              key={i}
              data-still={current ? undefined : ''}
              data-paused={current && paused ? '' : undefined}
              aria-hidden={current ? undefined : true}
              className="absolute left-0 top-0 overflow-hidden"
              style={{
                width: CANVAS_W,
                height: CANVAS_H,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                zIndex: current ? 1 : 0,
              }}
            >
              <div
                className={`h-full w-full ${entering ? 'stage-enter' : ''}`}
                style={{ '--enter-x': `${direction * 1.4}%` } as CSSProperties}
              >
                <Page />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
