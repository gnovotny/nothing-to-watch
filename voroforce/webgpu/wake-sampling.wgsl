@group(0) @binding(14) var wake: texture_2d<f32>;
@group(0) @binding(15) var wakeSampler: sampler;

fn rippleSlope(screen: vec2f) -> vec2f {
  let slope = textureSampleLevel(wake, wakeSampler, screen / view.size, 0).xy;
  let r = distance(screen, view.center) / view.scale;
  let mask = smoothstep(0.10, 0.34, r) * view.ripple;
  // Limit steep overlapping wakes without clipping their direction.
  return 1.35 * mask * slope * inverseSqrt(0.20 + dot(slope, slope));
}
