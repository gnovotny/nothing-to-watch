// All geometry is in CSS pixels, with the origin at the top left.
struct View {
  size: vec2f, cols: f32, count: f32,
  drag: vec2f, tail: vec2f,
  center: vec2f, radius: f32, strength: f32,
  focus: f32, weight: f32, power: f32, aspect: f32,
  background: vec3f, fade: f32,
  pixelRatio: vec2f, border: f32, roundness: f32,
  low: vec4f, mid: vec4f, high: vec4f,
  probe: f32, previousBlockScale: f32, ripple: f32, debug: f32,
  detailId: f32, grayscale: f32, scale: f32, feedback: f32,
  posterScale: f32, mediaWeight: f32, softness: f32, force: f32,
  lead: vec2f, lensRadius: f32, lensZoom: f32,
  frameSize: vec2f, historySize: vec2f,
  strip: vec2f, previousStrip: vec2f,
  blockCount: vec2f, blockSize: f32, inverseBlockSize: f32,
  ahead: f32, weightDecay: f32, stretch: vec2f,
  extraDetailIds: vec4f, moreDetailIds: vec4f,
  idleLight: vec4f,
  lensShape: vec4f,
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

// Keep one optical center. The radius varies by direction, so a turn can
// stretch the trailing side without a second lens folding the grid over.
fn lensReach(delta: vec2f) -> f32 {
  let lengthSquared = max(dot(delta, delta), 0.0001);
  let direction = delta * inverseSqrt(lengthSquared);
  let axes = direction * direction;
  // A taller, softly squared footprint follows the poster proportions.
  let shape = 1.0 + 0.095 * (axes.y - axes.x) + 0.30 * axes.x * axes.y;
  let forward = dot(direction, view.drag);
  let behind = max(0.0, -dot(direction, view.tail));
  // The spring stretches the direction of travel and squeezes across
  // it. Keep the response bounded even through repeated sharp turns.
  let axis = vec2f(axes.x - axes.y, 2.0 * direction.x * direction.y);
  let fit = dot(view.lensShape, vec4f(direction, axis));
  let elastic = clamp(dot(view.stretch, axis), -0.14, 0.14) + fit;
  // Open only toward the approaching poster. During a reversal the
  // slower trails can overlap the new lead, so cap the combined reach.
  let lead = max(0.0, dot(direction, view.lead));
  let trail = 0.17 * behind * behind - 0.12 * forward;
  let stretch = 1.0 + elastic + min(0.32, trail + 0.26 * lead * lead);
  return shape * stretch;
}

fn lensFalloff(delta: vec2f, lift: f32) -> f32 {
  let radius = length(delta) / max(0.001, view.lensRadius * lensReach(delta));
  // Crests open the shoulder and troughs draw it inward. Leave the
  // central magnification alone, including during a tight reversal.
  let r = radius * (1.0 - 0.065 * lift * smoothstep(0.32, 0.68, radius));
  // Spread compression across the shoulder. The extra -26*t³*(1-t)⁴
  // term in the reversed smootherstep lowers the peak inward slope of
  // r * falloff from 0.88 to 0.66 while keeping both ends flat through
  // the second derivative, so Depth lighting joins the grid smoothly.
  let t = clamp((r - 0.20) / 1.36, 0.0, 1.0);
  let u = 1.0 - t;
  return u*u*u * (1.0 + t * (3.0 + t * (6.0 - 26.0*t*u)));
}

// A broad, soft pool follows the shoulder of the lens.
fn idleLightAt(point: vec2f) -> f32 {
  let delta = (point - view.center) * view.idleLight.w - view.idleLight.xy;
  let falloff = max(0.0, 1.0 - 0.45 * dot(delta, delta));
  return view.idleLight.z * falloff * falloff;
}
