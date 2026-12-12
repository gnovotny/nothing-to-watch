// All geometry is in CSS pixels, with the origin at the top left.
struct View {
  size: vec2f, cols: f32, count: f32,
  smoothCenter: vec2f, slowCenter: vec2f,
  center: vec2f, radius: f32, strength: f32,
  focus: f32, weight: f32, power: f32, aspect: f32,
  background: vec3f, fade: f32,
  pixelRatio: vec2f, border: f32, roundness: f32,
  low: vec4f, mid: vec4f, high: vec4f,
  probe: f32, time: f32, ripple: f32, debug: f32,
  detailId: f32, grayscale: f32, scale: f32, feedback: f32,
  posterScale: f32, mediaWeight: f32, softness: f32, force: f32,
  smoothBulge: vec2f, slowBulge: vec2f,
  frameSize: vec2f, historySize: vec2f,
  strip: vec2f, previousStrip: vec2f,
  blockCount: vec2f, blockSize: f32, inverseBlockSize: f32,
  ahead: f32, weightDecay: f32,
  extraDetailIds: vec4f,
  previousBlockScale: f32, liquid: f32, waveCount: f32,
  waves: array<vec4f, 6>,
}
@group(0) @binding(0) var<uniform> view: View;

fn canvasSize() -> vec2f {
  return round(view.size * view.pixelRatio);
}

// The native strip has one sample per pixel. Outside it, pairs share a
// sample. Snap the strip to even pixels so moving it leaves both grids fixed.
fn stripWidth() -> vec2f {
  return 2.0 * view.frameSize - canvasSize();
}

fn compress(pixel: vec2f, start: vec2f, size: vec2f) -> vec2f {
  return 0.5 * (pixel + clamp(pixel - start, vec2f(0), 2.0 * size - canvasSize()));
}

fn expand(pixel: vec2f) -> vec2f {
  return 2.0 * pixel - clamp(pixel - 0.5 * view.strip, vec2f(0), stripWidth());
}

fn sourcePixel(pixel: vec2f) -> vec2f {
  if (foveated) { return min(compress(pixel, view.strip, view.frameSize), view.frameSize - 0.5); }
  return min(pixel * (view.frameSize / canvasSize()), view.frameSize - 0.5);
}

// The signed slope of a widening crest displaces the image and tilts the
// light on Depth rims. Both sides meet the untouched surface smoothly.
fn rippleSlope(screen: vec2f) -> vec2f {
  let p = (screen - view.center) / view.scale;
  let r = length(p);
  let mask = smoothstep(0.18, 0.48, r) * view.ripple * view.force;
  let t = view.time;
  let drift = sin(12.0 * r + 1.6 * p.x - 1.85 * t)
            + 0.55 * sin(18.0 * r + 2.4 * p.y - 2.45 * t);
  var slope = p * drift * 0.28 * (1.0 - smoothstep(0.4, 1.65, r));
  for (var i = 0u; i < u32(view.waveCount); i++) {
    let wave = view.waves[i];
    let offset = (screen - wave.xy) / view.scale;
    let age = wave.z;
    let radius = age * (1.65 - 0.32 * age);
    let width = 0.16 + 0.22 * age;
    // A slight directional stretch keeps overlapping fronts from forming perfect circles.
    let d = length(offset + 0.065 * offset.yx * vec2f(1.0, 0.5));
    let x = clamp((d - radius) / width, -1.0, 1.0);
    let falloff = 1.0 - x * x;
    let amplitude = wave.w * smoothstep(0.0, 0.16, age) * (1.0 - smoothstep(0.22, 1.2, age));
    slope += offset / max(d, width) * (amplitude * 3.5 * x * falloff * falloff * falloff);
  }
  return mask * slope;
}
