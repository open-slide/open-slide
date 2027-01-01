import type { Canvas } from './visual-dom';

export type ShapeKind = 'rect' | 'rounded' | 'ellipse' | 'line';

// Mirrors `ASSET_TOKEN` in the edit server, which swaps in the import binding.
const ASSET_TOKEN = '__asset';
const FALLBACK_ACCENT = '#3b82f6';
const CASCADE_STEP = 24;

type StyleValue = string | number;

function jsString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function styleAttr(style: Record<string, StyleValue>): string {
  const entries = Object.entries(style).map(
    ([key, value]) => `${key}: ${typeof value === 'number' ? value : jsString(value)}`,
  );
  return `style={{ ${entries.join(', ')} }}`;
}

function jsxLine(line: string): string {
  if (line === '') return '';
  return /[{}<>]/.test(line) || /^\s|\s$/.test(line) ? `{${jsString(line)}}` : line;
}

function designToken(canvas: Canvas, name: string): string | null {
  return getComputedStyle(canvas.root).getPropertyValue(name).trim() ? `var(${name})` : null;
}

function round(value: number): number {
  return Math.round(value);
}

// Successive inserts step down and right so each new element stays visible.
function centered(canvas: Canvas, width: number, height: number, cascade: number) {
  const offset = (cascade % 8) * CASCADE_STEP;
  return {
    position: 'absolute',
    left: round((canvas.width - width) / 2 + offset),
    top: round((canvas.height - height) / 2 + offset),
  };
}

export function textJsx(canvas: Canvas, text: string, cascade: number): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const body = lines.map(jsxLine).join('<br />');
  const style = {
    ...centered(canvas, 420, 72, cascade),
    fontSize: designToken(canvas, '--osd-size-body') ?? 48,
    lineHeight: 1.2,
  };
  return `<div ${styleAttr(style)}>${body}</div>`;
}

export function shapeJsx(canvas: Canvas, kind: ShapeKind, cascade: number): string {
  const backgroundColor = designToken(canvas, '--osd-accent') ?? FALLBACK_ACCENT;
  const size =
    kind === 'line'
      ? { width: 480, height: 6 }
      : kind === 'ellipse'
        ? { width: 320, height: 320 }
        : { width: 480, height: 300 };
  const style: Record<string, StyleValue> = {
    ...centered(canvas, size.width, size.height, cascade),
    ...size,
    backgroundColor,
  };
  if (kind === 'rounded') style.borderRadius = 32;
  if (kind === 'ellipse') style.borderRadius = '50%';
  return `<div ${styleAttr(style)} />`;
}

export function imageJsx(
  canvas: Canvas,
  natural: { width: number; height: number },
  cascade: number,
): string {
  const scale = Math.min(
    1,
    (canvas.width * 0.5) / natural.width,
    (canvas.height * 0.6) / natural.height,
  );
  const width = round(natural.width * scale);
  const height = round(natural.height * scale);
  const style = {
    ...centered(canvas, width, height, cascade),
    width,
    height,
    objectFit: 'cover',
    objectPosition: '50% 50%',
  };
  return `<img src={${ASSET_TOKEN}} alt="" ${styleAttr(style)} />`;
}

export function loadImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    const fallback = { width: 960, height: 540 };
    image.onload = () =>
      resolve(
        image.naturalWidth && image.naturalHeight
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : fallback,
      );
    image.onerror = () => resolve(fallback);
    image.src = url;
  });
}
