@group(0) @binding(1) var surface: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

fn profile(edge: f32) -> f32 {
  let h = max(edge, 0.0) * 51.5;
  let rim = 1.0 - exp(-h * 8.0);
  let dip = smoothstep(0.845, 1.345, h) * (1.0 - exp(-max(0.0, h - 0.845) * 2.0));
  return 0.65 * (rim - dip);
}

fn height(uv: vec2f, limit: vec2f) -> f32 {
  return profile(textureSampleLevel(surface, filtering, min(uv, limit), 0).a);
}

struct Hit {
  uv: vec2f, limit: vec2f, scale: vec2f, relief: f32, ray: vec3f,
}

fn trace(pixel: vec2f) -> Hit {
  let size = view.frameSize;
  let u = (pixel / size * 2.0 - 1.0) * view.size / view.size.y;
  let focus = (view.center * 2.0 - view.size) * 0.85 / view.size.y;
  let strength = 1.0 - (min(1.0, length(u - focus)) + 0.3) * (0.45 / 1.3);
  let relief = strength * strength * strength;
  let origin = vec3f(mix(u, focus, strength), -strength);
  let ray = normalize(vec3f(u - focus, 2.0));
  // March in texture coordinates so each height lookup stays inside the
  // active viewport and the final color and ID use the same location.
  let textureSize = vec2f(textureDimensions(surface));
  let limit = (size - 0.5) / textureSize;
  let halfFrame = size * 0.5 / textureSize;
  let scale = halfFrame * view.size.y / view.size;
  let direction = vec3f(ray.xy * scale, ray.z);
  var p = vec3f(origin.xy * scale + halfFrame, origin.z) + direction * (1.0 - strength);
  let steps = 40.0 * strength;
  for (var i = 1.0; i < steps; i += 1.0) {
    let distance = (1.0 - height(p.xy, limit)) * relief - p.z;
    if (abs(distance) < 0.01) { break; }
    p += direction * (distance * 0.28 * strength * min(1.0, steps - i));
  }
  return Hit(p.xy, limit, scale, relief, ray);
}

fn hitUV(hit: Hit) -> vec2f {
  return clamp(hit.uv, vec2f(0), hit.limit);
}

fn pickPixel(pixel: vec2u) -> vec2u {
  let hit = trace(vec2f(pixel) + 0.5);
  return vec2u(hitUV(hit) * vec2f(textureDimensions(surface)));
}
