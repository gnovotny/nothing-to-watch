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
}
@group(0) @binding(0) var<uniform> view: View;
