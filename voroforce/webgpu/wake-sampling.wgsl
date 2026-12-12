@group(0) @binding(14) var wake: texture_2d<f32>;
@group(0) @binding(15) var wakeSampler: sampler;

fn rippleSlope(screen: vec2f) -> vec2f {
  let slope = textureSampleLevel(wake, wakeSampler, screen / view.size, 0).xy;
  let r = distance(screen, view.center) / view.scale;
  // Widen the quiet center while the selected poster expands.
  let guard = 0.32 * (1.0 - view.ripple);
  let mask = smoothstep(0.10 + guard, 0.34 + guard, r) * view.ripple;
  // Limit steep overlapping wakes without clipping their direction.
  return 1.35 * mask * slope * inverseSqrt(0.20 + dot(slope, slope));
}
