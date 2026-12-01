import { hash2 } from "@vgpu/wgsl-std/hash";

struct Params {
  time: f32,
  intensity: f32,
  pulse: f32,
  pixelRatio: f32,
  resolution: vec2f,
  pointer: vec2f,
  slide: vec4f,
  colorA: vec3f,
  colorB: vec3f,
}

@group(0) @binding(0) var<uniform> params: Params;

fn roundedBox(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

// One even bloom round the slide, its two colours turning slowly about it.
@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let size = params.resolution / params.pixelRatio;
  let px = uv * size;
  let halfPx = params.slide.zw * size * 0.5;
  let center = params.slide.xy * size + halfPx;
  // One unit is the slide's width, so the light keeps its proportions at every breakpoint.
  let unit = max(halfPx.x * 2.0, 1.0);
  let p = (px - center) / unit;
  let half = halfPx / unit;
  let t = params.time;

  let d = max(roundedBox(p, half, 0.011), 0.0);
  // Light pools under the slide and thins out above it.
  let low = smoothstep(-half.y, half.y, p.y);
  let reach = mix(0.055, 0.105, low) * (1.0 + params.pulse * 0.3);
  // Measured so the slide's corners sit on the diagonals.
  let angle = atan2(p.y / half.y, p.x / half.x);
  // Two slow waves travelling round the border in opposite directions.
  let wave = 0.6 + 0.25 * sin(angle * 2.0 - t * 0.32) + 0.15 * sin(angle * 3.0 + t * 0.21 + 1.7);
  let aim = clamp((params.pointer * size - center) / unit, -half, half);
  let toAim = (p - aim) / 0.24;
  let near = 1.0 + 0.5 * exp(-dot(toAim, toAim));

  // Nothing frames the light, so it has to reach zero on its own before the canvas ends.
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let glow = exp(-pow(d / reach, 2.0)) * wave * near * mix(0.6, 1.0, low) * 0.42
    * smoothstep(0.0, 0.1, edge) * params.intensity;

  let grain = hash2(uv * params.resolution + fract(t * 0.37) * vec2f(173.0, 311.0)).x - 0.5;
  let alpha = clamp(glow + grain * 0.02 * smoothstep(0.0, 0.03, glow), 0.0, 1.0);
  let tint = mix(params.colorA, params.colorB, 0.5 + 0.5 * sin(angle - t * 0.24 + 0.8));
  return vec4f(tint * alpha, alpha);
}
