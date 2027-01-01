import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { cn } from '@/lib/utils';
import { type DesignSystem, designToCssVars } from '../lib/design';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../lib/sdk';

type Props = {
  children: ReactNode;
  /** If set, use this scale directly. Otherwise fit to container. */
  scale?: number;
  center?: boolean;
  flat?: boolean;
  freezeMotion?: boolean;
  design?: DesignSystem;
};

export function SlideCanvas({
  children,
  scale,
  center = true,
  flat = false,
  freezeMotion = false,
  design,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (scale !== undefined) return;
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      setFitScale(Math.min(width / CANVAS_WIDTH, height / CANVAS_HEIGHT));
    };
    // Measure synchronously before paint so the fitted scale is applied on the
    // first visible frame — otherwise the canvas flashes at full size.
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scale]);

  const measured = scale ?? fitScale;
  const s = measured ?? 1;
  const scaledW = CANVAS_WIDTH * s;
  const scaledH = CANVAS_HEIGHT * s;
  const designVars = useMemo(() => (design ? designToCssVars(design) : undefined), [design]);

  return (
    <div ref={containerRef} className={cn('relative h-full w-full', flat && 'overflow-hidden')}>
      <div
        className={cn(
          'overflow-hidden bg-white text-start text-black',
          !flat && 'rounded-[6px] shadow-floating',
        )}
        style={
          {
            width: scaledW,
            height: scaledH,
            visibility: measured === null ? 'hidden' : undefined,
            // The frame's size never depends on the slide inside it, so it can
            // be a hard boundary: layout and paint work on either side stays
            // on that side. Frozen previews also skip rendering while they
            // are scrolled out of view.
            contain: 'strict',
            contentVisibility: freezeMotion ? 'auto' : undefined,
            ...(designVars
              ? {
                  ...designVars,
                  background: 'var(--osd-bg)',
                }
              : {}),
            ...(center
              ? {
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: `translate(-50%, -50%)`,
                }
              : {}),
          } as CSSProperties
        }
      >
        <div
          data-osd-canvas
          data-osd-freeze-motion={freezeMotion ? '' : undefined}
          style={
            {
              width: CANVAS_WIDTH,
              height: CANVAS_HEIGHT,
              transform: `scale(${s})`,
              transformOrigin: 'top left',
              ...(designVars ?? {}),
            } as CSSProperties
          }
        >
          {children}
        </div>
      </div>
      {freezeMotion && <div aria-hidden className="absolute inset-0 z-10" />}
    </div>
  );
}
