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
