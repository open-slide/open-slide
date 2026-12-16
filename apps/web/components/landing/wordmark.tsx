'use client';

import { useEffect, useRef } from 'react';
import {
  clock,
  effect,
  type Frame,
  type FrameLoopHandle,
  frame,
  frameLoop,
  type Gpu,
  init,
  sampler,
  surface,
  texture,
} from 'vgpu';
import { Container } from './frame';
import { type Glyph, rasterizeGlyphs, signedDistance, toHalfFloats } from './glyph-field';
import lightShader from './wordmark-light.wgsl';

// The canvas draws the letters, so it follows the screen's density rather than capping low.
const DPR = [1, 3] as const;
const IGNITE_S = 1.8;
const POINTER_EASE = 0.06;
const RESIZE_SETTLE_MS = 160;
// How far the lamp leans toward the pointer, in em.
const LEAN = { x: 0.14, y: 0.06 };
// Starting deep into the noise field avoids the symmetric pattern at t = 0.
const TIME_OFFSET = 40;

type Rgb = [number, number, number];

const parseColor = (color: string): Rgb => {
  const parts = (color.match(/-?[\d.]+/g) ?? []).slice(0, 3).map(Number);
  if (parts.length < 3) return [0.09, 0.08, 0.07];
  const scale = color.startsWith('rgb') ? 255 : 1;
  return [parts[0] / scale, parts[1] / scale, parts[2] / scale];
};

// The hyphen is the lamp: a shader redraws the letters lit by it, with their
// shadows thrown across the page. Without WebGPU the plain text stays as is.
export function Wordmark() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const text = textRef.current;
    const mark = markRef.current;
    if (!stage || !canvas || !text || !mark || !('gpu' in navigator)) return;
    const raster = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!raster) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const aim = { x: 0, y: 0, live: false };
    let disposed = false;
    let gpu: Gpu | undefined;
    let loop: FrameLoopHandle | undefined;
    let sync: (() => void) | undefined;
    let retint: (() => void) | undefined;
    let dim: (() => void) | undefined;
    let inView = false;
    let settle = 0;
    let width = stage.clientWidth;

    const onPointerMove = (e: PointerEvent) => {
      if (!inView) return;
      const box = canvas.getBoundingClientRect();
      aim.x = e.clientX - box.left;
      aim.y = e.clientY - box.top;
      aim.live = true;
    };

    const stop = () => {
      loop?.stop();
      loop = undefined;
    };

    const intersection = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync?.();
    });
    const resize = new ResizeObserver(() => {
      if (stage.clientWidth === width) return;
      width = stage.clientWidth;
      dim?.();
    });
    const theme = new MutationObserver(() => retint?.());
    const onChange = () => sync?.();

    void (async () => {
      try {
        gpu = await init({ powerPreference: 'low-power' });
        await document.fonts.ready;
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
        retint = undefined;
        dim = undefined;
        stop();
        clearTimeout(settle);
        delete stage.dataset.lit;
      });
      try {
        const target = surface(device, canvas, { dpr: DPR, clearColor: [0, 0, 0, 0] });
        const time = clock(device);
        const home = { x: 0, y: 0 };
        const lean = { x: 0, y: 0 };
        let em = 1;
        let density = target.dpr;
        let maps: ReturnType<typeof texture>[] = [];
        let light: ReturnType<typeof effect> | undefined;
        let elapsed = 0;
        let last = 0;
        let ignite = 0;

        const tone = () => {
          const ink = parseColor(getComputedStyle(stage).color);
          const luma = ink[0] * 0.2126 + ink[1] * 0.7152 + ink[2] * 0.0722;
          return { ink, dark: luma > 0.5 ? 1 : 0 };
        };

        // The letters are drawn glyph by glyph where the browser laid them out, so the
        // canvas copy lands on the DOM text it replaces.
        const build = () => {
          const box = canvas.getBoundingClientRect();
          const style = getComputedStyle(text);
          em = Number.parseFloat(style.fontSize);
          const font = `${style.fontStyle} ${style.fontWeight} ${em}px ${style.fontFamily}`;
          raster.font = font;
          const ascent = raster.measureText('x').fontBoundingBoxAscent;
          const range = document.createRange();
          const glyphs: Glyph[] = [];
          for (const node of text.childNodes) {
            if (node.nodeType !== Node.TEXT_NODE) continue;
            const chars = node.textContent ?? '';
            for (let i = 0; i < chars.length; i++) {
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const rect = range.getBoundingClientRect();
              glyphs.push({
                char: chars[i],
                x: rect.left - box.left,
                baseline: rect.top - box.top + ascent,
              });
            }
          }
          const lamp = mark.getBoundingClientRect();
          home.x = lamp.left - box.left + lamp.width / 2;
          home.y = lamp.top - box.top + lamp.height / 2;

          density = Math.min(Math.max(window.devicePixelRatio || 1, DPR[0]), DPR[1]);
          const size: [number, number] = [
            Math.max(1, Math.round(box.width * density)),
            Math.max(1, Math.round(box.height * density)),
          ];
          const fieldSize: [number, number] = [Math.ceil(size[0] / 2), Math.ceil(size[1] / 2)];
          const layout = { font, glyphs, width: box.width, height: box.height };
          const coverage = rasterizeGlyphs(raster, layout, size[0], size[1]);
          const distance = signedDistance(
            rasterizeGlyphs(raster, layout, fieldSize[0], fieldSize[1]),
            fieldSize[0],
            fieldSize[1],
          );

          const field = toHalfFloats(distance, box.width / fieldSize[0]);
          const geometry = {
            size: [box.width, box.height],
            lamp: [home.x, home.y],
            lampExtent: [lamp.width / 2, lamp.height / 2],
            em,
          };

          const fresh: ReturnType<typeof texture>[] = [];
          try {
            const glyphMap = texture(device, {
              kind: '2d',
              size,
              format: 'r8unorm',
              usage: ['texture_binding', 'copy_dst'],
              label: 'wordmark-glyphs',
            });
            fresh.push(glyphMap);
            const fieldMap = texture(device, {
              kind: '2d',
              size: fieldSize,
              format: 'r16float',
              usage: ['texture_binding', 'copy_dst'],
              label: 'wordmark-field',
            });
            fresh.push(fieldMap);
            device.gpu.queue.writeTexture(
              { texture: glyphMap.gpu },
              coverage,
              { bytesPerRow: size[0] },
              size,
            );
            device.gpu.queue.writeTexture(
              { texture: fieldMap.gpu },
              field,
              { bytesPerRow: fieldSize[0] * 2 },
              fieldSize,
            );
            if (light) {
              light.set({ glyphs: glyphMap, field: fieldMap, params: geometry });
            } else {
              light = effect(device, lightShader, {
                label: 'wordmark-light',
                set: {
                  glyphs: glyphMap,
                  field: fieldMap,
                  bilinear: sampler(device, { magFilter: 'linear', minFilter: 'linear' }),
                  params: { ...geometry, ...tone(), time: TIME_OFFSET, intensity: 0 },
                },
              });
            }
          } catch (error) {
            for (const map of fresh) map.destroy();
            throw error;
          }
          for (const map of maps) map.destroy();
          maps = fresh;
        };

        const paint = (f: Frame) => {
          if (!light) return;
          const intensity = motion.matches ? 1 : 1 - (1 - ignite) ** 3;
          light.set({
            params: {
              time: TIME_OFFSET + elapsed,
              intensity,
              lamp: [home.x + lean.x, home.y + lean.y],
            },
          });
          f.pass(target, light);
        };
        const still = () => frame(device, paint);

        sync = () => {
          if (stage.dataset.lit !== 'true') return;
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
              ignite = Math.min(ignite + dt / IGNITE_S, 1);
              const pull = aim.live ? 1 : 0;
              const leanX = Math.tanh((aim.x - home.x) / (em * 1.5)) * LEAN.x * em * pull;
              const leanY = Math.tanh((aim.y - home.y) / em) * LEAN.y * em * pull;
              lean.x += (leanX - lean.x) * POINTER_EASE;
              lean.y += (leanY - lean.y) * POINTER_EASE;
              paint(f);
            },
            { fps: 60 },
          );
        };

        // The first frame only redraws the letters as they already look, so swapping
        // the DOM text for the canvas is invisible; the light then fades up from there.
        const kindle = () => {
          build();
          ignite = 0;
          still();
          stage.dataset.lit = 'true';
          sync?.();
        };

        dim = () => {
          stop();
          delete stage.dataset.lit;
          clearTimeout(settle);
          settle = window.setTimeout(() => {
            try {
              kindle();
            } catch {
              // The plain text is already back; the next resize tries again.
              delete stage.dataset.lit;
            }
          }, RESIZE_SETTLE_MS);
        };

        retint = () => {
          light?.set({ params: tone() });
          if (!loop && stage.dataset.lit === 'true') still();
        };

        // Moving to a screen of another density keeps the CSS width, so only the surface
        // notices. It reports from inside a frame, hence the deferral.
        target.onResize(({ dpr }) => {
          if (Math.abs(dpr - density) > 0.01) queueMicrotask(() => dim?.());
        });

        kindle();
      } catch {
        sync = undefined;
        retint = undefined;
        dim = undefined;
        stop();
        clearTimeout(settle);
        delete stage.dataset.lit;
        device.dispose();
        gpu = undefined;
        return;
      }

      window.addEventListener('pointermove', onPointerMove, { passive: true });
    })();

    intersection.observe(canvas);
    resize.observe(stage);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', onChange);
    motion.addEventListener('change', onChange);

    return () => {
      disposed = true;
      sync = undefined;
      retint = undefined;
      dim = undefined;
      clearTimeout(settle);
      intersection.disconnect();
      resize.disconnect();
      theme.disconnect();
      document.removeEventListener('visibilitychange', onChange);
      motion.removeEventListener('change', onChange);
      window.removeEventListener('pointermove', onPointerMove);
      stop();
      delete stage.dataset.lit;
      gpu?.dispose();
    };
  }, []);

  return (
    <div ref={stageRef} className="wordmark-stage">
      <div aria-hidden className="wordmark-light">
        <canvas ref={canvasRef} />
      </div>
      <Container>
        <div className="wordmark select-none pt-2 pb-10 sm:pb-14" aria-hidden>
          <span ref={textRef}>
            open
            <span ref={markRef} className="slide-mark" />
            slide
          </span>
        </div>
      </Container>
    </div>
  );
}
