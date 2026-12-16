export type Glyph = { char: string; x: number; baseline: number };

// Glyph positions and the box they sit in, in CSS px.
export type GlyphLayout = {
  font: string;
  glyphs: Glyph[];
  width: number;
  height: number;
};

const INF = 1e20;
const MAX_DISTANCE = 4096;

export function rasterizeGlyphs(
  ctx: CanvasRenderingContext2D,
  layout: GlyphLayout,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  ctx.canvas.width = width;
  ctx.canvas.height = height;
  ctx.setTransform(width / layout.width, 0, 0, height / layout.height, 0, 0);
  ctx.font = layout.font;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000';
  for (const glyph of layout.glyphs) ctx.fillText(glyph.char, glyph.x, glyph.baseline);

  const rgba = ctx.getImageData(0, 0, width, height).data;
  const coverage = new Uint8Array(width * height);
  for (let i = 0; i < coverage.length; i++) coverage[i] = rgba[i * 4 + 3];
  return coverage;
}

// Felzenszwalb's squared distance transform, seeded from antialiased coverage
// so the zero crossing lands on the glyph edge instead of a pixel boundary.
export function signedDistance(coverage: Uint8Array, width: number, height: number): Float32Array {
  const size = width * height;
  const outer = new Float64Array(size);
  const inner = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const a = coverage[i] / 255;
    if (a === 0) {
      outer[i] = INF;
    } else if (a === 1) {
      inner[i] = INF;
    } else {
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }

  const span = Math.max(width, height);
  const f = new Float64Array(span);
  const z = new Float64Array(span + 1);
  const v = new Uint32Array(span);
  transform(outer, width, height, f, v, z);
  transform(inner, width, height, f, v, z);

  const distance = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
    distance[i] = Math.min(MAX_DISTANCE, Math.max(-MAX_DISTANCE, d));
  }
  return distance;
}

function transform(
  grid: Float64Array,
  width: number,
  height: number,
  f: Float64Array,
  v: Uint32Array,
  z: Float64Array,
) {
  for (let x = 0; x < width; x++) transformLine(grid, x, width, height, f, v, z);
  for (let y = 0; y < height; y++) transformLine(grid, y * width, 1, width, f, v, z);
}

function transformLine(
  grid: Float64Array,
  offset: number,
  stride: number,
  length: number,
  f: Float64Array,
  v: Uint32Array,
  z: Float64Array,
) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const qr = q - r;
    grid[offset + q * stride] = f[r] + qr * qr;
  }
}

const floatView = new Float32Array(1);
const bitsView = new Uint32Array(floatView.buffer);

function toHalf(value: number): number {
  floatView[0] = value;
  const bits = bitsView[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 112;
  if (exponent <= 0) return sign;
  if (exponent >= 31) return sign | 0x7c00;
  return sign | (exponent << 10) | ((bits & 0x7fffff) >>> 13);
}

export function toHalfFloats(values: Float32Array, scale: number): Uint16Array<ArrayBuffer> {
  const halves = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) halves[i] = toHalf(values[i] * scale);
  return halves;
}
