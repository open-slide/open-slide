'use client';

import { type RefObject, useEffect, useRef, useState } from 'react';
import {
  clock,
  effect,
  type FrameLoopHandle,
  frame,
  frameLoop,
  type Gpu,
  init,
  surface,
} from 'vgpu';
import stageShader from './stage-light.wgsl';

export type StagePalette = readonly [string, string];
type Rgb = [number, number, number];

const FADE_IN_S = 2.4;
const POINTER_EASE = 0.035;
const COLOR_RATE = 3.2;
const PULSE_RATE = 2.2;
const GAIN = { light: 1, dark: 1.2 };
// Starting deep into the noise field avoids the symmetric pattern at t = 0.
const TIME_OFFSET = 40;

const toRgb = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function StageLight({
  palette,
  slideRef,
}: {
  palette: StagePalette;
  slideRef: RefObject<HTMLElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [lit, setLit] = useState(false);
  const paletteRef = useRef(palette);
  const repaintRef = useRef<() => void>(() => {});

  useEffect(() => {
    paletteRef.current = palette;
    repaintRef.current();
  }, [palette]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !('gpu' in navigator)) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.documentElement;
    const pointer = { x: 0.5, y: 0.92 };
    const aim = { x: 0.5, y: 0.92 };
    let disposed = false;
    let gpu: Gpu | undefined;
    let loop: FrameLoopHandle | undefined;
    let sync: (() => void) | undefined;
    let inView = true;
    let resizeRaf = 0;

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      aim.x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      aim.y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    };

    const stop = () => {
      loop?.stop();
      loop = undefined;
    };

    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync?.();
    });
    const themeObserver = new MutationObserver(() => sync?.());
    const onChange = () => sync?.();

    void (async () => {
      try {
        gpu = await init({ powerPreference: 'low-power' });
      } catch {
        return;
      }
      if (disposed) {
        gpu.dispose();
        return;
      }

      const device = gpu;
      void device.lost.then(() => {
        if (disposed) return;
        sync = undefined;
        stop();
        cancelAnimationFrame(resizeRaf);
        setLit(false);
      });
      try {
        // The light is all low frequencies: half resolution costs a quarter and looks the same.
        const target = surface(device, canvas, { dpr: 0.5, clearColor: [0, 0, 0, 0] });
        const a = toRgb(paletteRef.current[0]);
        const b = toRgb(paletteRef.current[1]);
        let shown = paletteRef.current;

        // In canvas fractions, which the stage's load-in transform leaves unchanged.
        const slideRect = (): [number, number, number, number] => {
          const slide = slideRef.current?.getBoundingClientRect();
          const box = canvas.getBoundingClientRect();
          if (!slide || box.width === 0 || box.height === 0) return [0.06, 0.08, 0.88, 0.8];
          return [
            (slide.left - box.left) / box.width,
            (slide.top - box.top) / box.height,
            slide.width / box.width,
            slide.height / box.height,
          ];
        };

        const light = effect(device, stageShader, {
          label: 'stage-light',
          set: {
            params: {
              time: TIME_OFFSET,
              intensity: 0,
              pulse: 0,
              pixelRatio: target.dpr,
              resolution: target.size,
              pointer: [pointer.x, pointer.y],
              slide: slideRect(),
              colorA: a,
              colorB: b,
            },
          },
        });
        const time = clock(device);
        let elapsed = 0;
        let last = 0;
        let pulse = 0;

        const gain = () => (root.classList.contains('dark') ? GAIN.dark : GAIN.light);

        const still = () => {
          const [nextA, nextB] = paletteRef.current.map(toRgb);
          light.set({
            params: {
              time: TIME_OFFSET + elapsed,
              intensity: gain(),
              pulse: 0,
              colorA: nextA,
              colorB: nextB,
            },
          });
          frame(device, (f) => f.pass(target, light));
        };

        // Resizing clears the canvas, and vgpu forbids opening a frame inside a resize callback.
        target.onResize(() => {
          light.set({
            params: { resolution: target.size, pixelRatio: target.dpr, slide: slideRect() },
          });
          if (!motion.matches) return;
          cancelAnimationFrame(resizeRaf);
          resizeRaf = requestAnimationFrame(still);
        });

        sync = () => {
          if (motion.matches) {
            stop();
            still();
            return;
          }
          if (!inView || document.visibilityState !== 'visible') {
            stop();
            return;
          }
          if (loop) return;
          last = time.time;
          loop = frameLoop(
            device,
            (f) => {
              const dt = Math.min(time.time - last, 0.1);
              last = time.time;
              elapsed += dt;
              if (shown !== paletteRef.current) {
                shown = paletteRef.current;
                pulse = 1;
              }
              const [nextA, nextB] = shown.map(toRgb);
              const k = 1 - Math.exp(-dt * COLOR_RATE);
              for (let i = 0; i < 3; i++) {
                a[i] += (nextA[i] - a[i]) * k;
                b[i] += (nextB[i] - b[i]) * k;
              }
              pulse *= Math.exp(-dt * PULSE_RATE);
              pointer.x += (aim.x - pointer.x) * POINTER_EASE;
              pointer.y += (aim.y - pointer.y) * POINTER_EASE;
              const t = Math.min(elapsed / FADE_IN_S, 1);
              light.set({
                params: {
                  time: TIME_OFFSET + elapsed,
                  intensity: (1 - (1 - t) ** 3) * gain(),
                  pulse,
                  pointer: [pointer.x, pointer.y],
                  slide: slideRect(),
                  colorA: a,
                  colorB: b,
                },
              });
              f.pass(target, light);
            },
            { fps: 60 },
          );
        };
        repaintRef.current = () => {
          if (motion.matches) sync?.();
        };
        sync();
      } catch {
        sync = undefined;
        stop();
        device.dispose();
        gpu = undefined;
        return;
      }

      setLit(true);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
    })();

    observer.observe(canvas);
    themeObserver.observe(root, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', onChange);
    motion.addEventListener('change', onChange);

    return () => {
      disposed = true;
      sync = undefined;
      repaintRef.current = () => {};
      cancelAnimationFrame(resizeRaf);
      observer.disconnect();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', onChange);
      motion.removeEventListener('change', onChange);
      window.removeEventListener('pointermove', onPointerMove);
      stop();
      gpu?.dispose();
    };
  }, [slideRef]);

  return <canvas ref={canvasRef} aria-hidden data-lit={lit} className="stage-light" />;
}
