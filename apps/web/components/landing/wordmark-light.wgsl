import { hash2 } from "@vgpu/wgsl-std/hash";
import { fbmSimplex3d } from "@vgpu/wgsl-std/noise/simplex";

// Lengths are CSS px; `em` is the wordmark's font size, so the light scales with the type.
struct Params {
  size: vec2f,
  lamp: vec2f,
  lampExtent: vec2f,
  em: f32,
  time: f32,
  intensity: f32,
  dark: f32,
  ink: vec3f,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var glyphs: texture_2d<f32>;
@group(0) @binding(2) var field: texture_2d<f32>;
@group(0) @binding(3) var bilinear: sampler;

const DEEP = vec3f(0.32, 0.06, 0.03);
const EMBER = vec3f(0.996, 0.322, 0.149);
const HOT = vec3f(1.0, 0.66, 0.46);
const WARM = vec3f(1.0, 0.95, 0.89);
const PEACH = vec3f(1.0, 0.5, 0.28);
const UMBER = vec3f(0.3, 0.13, 0.07);
const SCORCH = vec3f(0.4, 0.12, 0.04);

const STEPS = 32;
// Letter height over lamp height. Below 1 the lamp hangs above the type, so a
// shadow only runs this fraction of its distance from the lamp.
const LIFT = 0.36;

fn glyphDistance(p: vec2f) -> f32 {
  return textureSampleLevel(field, bilinear, p / params.size, 0.0).r;
}

fn lampDistance(p: vec2f) -> f32 {
  let radius = params.lampExtent.y * 0.4;
  let q = abs(p - params.lamp) - params.lampExtent + radius;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

// Sphere-traces the glyph field toward the lamp; the nearest miss sets the penumbra.
fn visibility(origin: vec2f) -> f32 {
  let ray = params.lamp - origin;
  let span = max(length(ray), 0.001);
  let dir = ray / span;
  let reach = min(lampDistance(origin), span * LIFT);
  // On paper a soft shadow reads as a smudge, so the light theme keeps its edges tighter.
  let softness = mix(18.0, 9.0, params.dark);
  var travelled = 1.5;
  var lit = 1.0;
  var previous = 1e9;
  for (var i = 0; i < STEPS; i++) {
    if (travelled >= reach) { break; }
    let clearance = max(glyphDistance(origin + dir * travelled), 0.0);
    // While closing in, the closest pass lies between two steps; estimating it keeps
    // the penumbra free of step bands.
    var miss = clearance;
    var along = travelled;
    if (clearance < previous) {
      let back = clearance * clearance / (2.0 * previous);
      miss = sqrt(clearance * clearance - back * back);
      along = max(travelled - back, 0.001);
    }
    let tip = smoothstep(0.5, 1.0, travelled / reach);
    lit = min(lit, mix(softness * miss / along, 1.0, tip));
    if (lit < 0.004) { break; }
    previous = clearance;
    travelled += max(clearance, 1.0);
  }
  return smoothstep(0.0, 1.0, clamp(lit, 0.0, 1.0));
}

@fragment fn fs_main(@builtin(position) frag: vec4f, @location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params.size;
  let em = params.em;
  let power = params.intensity;
  let coverage = textureSampleLevel(glyphs, bilinear, uv, 0.0).r;

  let d = max(lampDistance(p), 0.0) / em;
  let halo = exp(-d * 2.4);
  let core = exp(-d * d * 14.0);
  let edge = min(min(p.x, params.size.x - p.x), min(p.y, params.size.y - p.y));
  let spill = smoothstep(0.0, 0.4 * em, edge) * (1.0 - smoothstep(2.2, 3.0, d)) * power;

  if (coverage <= 0.0 && spill <= 0.0) {
    return vec4f(0.0);
  }

  let sd = glyphDistance(p);
  let depth = max(-sd, 0.0);
  // Both bands stop short of the stroke's spine, where the field's slope flips.
  let band = 0.016 * em;
  let wrapBand = 0.044 * em;
  let h = 2.0;
  let slope = vec2f(
    glyphDistance(p + vec2f(h, 0.0)) - glyphDistance(p - vec2f(h, 0.0)),
    glyphDistance(p + vec2f(0.0, h)) - glyphDistance(p - vec2f(0.0, h)),
  );
  let normal = slope / max(length(slope), 0.0001);

  var seen = 0.0;
  if (coverage < 0.999 || depth < wrapBand) {
    seen = visibility(p + normal * max(2.0 - sd, 0.0));
  }

  let smoke = fbmSimplex3d(vec3f(p / em * 1.3, params.time * 0.06), 3, 2.0, 0.5);
  let breath = 1.0 + 0.05 * sin(params.time * 0.8);
  let flicker = (1.0 + smoke * 0.2) * breath;
  let shed = seen * spill * flicker;

  var ground = vec4f(0.0);
  if (params.dark > 0.5) {
    let amount = min((core * 0.5 + halo * 0.3) * shed + halo * 0.04 * spill, 1.0);
    var tint = mix(DEEP, EMBER, smoothstep(0.0, 0.4, amount));
    tint = mix(tint, HOT, smoothstep(0.6, 1.0, amount) * 0.6);
    ground = vec4f(tint * amount, amount);
  } else {
    // Kept paler than the lamp itself, or the hyphen dissolves into its own glow.
    let warmth = min((core * 0.36 + halo * 0.26) * shed, 1.0);
    let shade = exp(-d * 1.9) * (1.0 - seen) * 0.27 * spill;
    ground = vec4f(PEACH * warmth + UMBER * shade, warmth + shade);
  }
  let grain = (hash2(frag.xy).x - 0.5) / 255.0;
  ground *= max(1.0 + grain / max(ground.a, 0.004), 0.0);

  let toLamp = normalize(params.lamp - p);
  let facing = max(dot(normal, toLamp), 0.0);
  let reachOut = exp(-d * 1.5) * seen * power;
  let rim = pow(facing, 1.5) * (1.0 - smoothstep(0.0, band, depth)) * reachOut;
  let wrap = facing * (1.0 - smoothstep(0.0, wrapBand, depth)) * reachOut * 0.3;
  let face = exp(-d * 1.3) * power;

  var letter = params.ink;
  if (params.dark > 0.5) {
    letter = mix(letter * mix(1.0, 0.4, power), WARM, face * 0.9);
    letter = min(letter + HOT * (rim * 0.9 + wrap), vec3f(1.0));
  } else {
    letter = mix(letter, SCORCH, face * 0.7);
    letter = mix(letter, mix(EMBER, HOT, rim), clamp((rim + wrap) * 1.5, 0.0, 1.0));
  }

  let rgb = ground.rgb * (1.0 - coverage) + letter * coverage;
  let alpha = ground.a * (1.0 - coverage) + coverage;
  return vec4f(rgb, alpha);
}
