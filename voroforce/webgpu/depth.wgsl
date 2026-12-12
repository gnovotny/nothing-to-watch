@group(0) @binding(1) var surface: texture_2d<f32>;
@group(0) @binding(2) var indices: texture_2d<u32>;
@group(0) @binding(3) var filtering: sampler;

fn profile(edge: f32) -> f32 {
  let h = max(edge, 0.0) * 51.5;
  let rim = 1.0 - exp(-h * 8.0);
  let dip = smoothstep(0.845, 1.345, h) * (1.0 - exp(-max(0.0, h - 0.845) * 2.0));
  return 0.65 * (rim - dip);
}

fn height(uv: vec2f, limit: vec2f) -> f32 {
  return profile(textureSampleLevel(surface, filtering, min(uv, limit), 0).a);
}

struct Fragment { @location(0) color: vec4f, @location(1) ids: vec4u }
@fragment fn fragment(@builtin(position) pixel: vec4f) -> Fragment {
  let size = view.frameSize;
  let u = (pixel.xy / size * 2.0 - 1.0) * view.size / view.size.y;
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
  let dx = vec2f(0.0025 * scale.x, 0.0);
  let dy = vec2f(0.0, 0.0025 * scale.y);
  let slope = vec2f(height(p.xy - dx, limit) - height(p.xy + dx, limit),
                    height(p.xy - dy, limit) - height(p.xy + dy, limit));
  let normal = normalize(vec3f(slope * relief, -0.005));
  let uv = clamp(p.xy, vec2f(0), limit);
  let sample = textureSampleLevel(surface, filtering, uv, 0);
  let blend = smoothstep(0.02, 0.0225, sample.a);
  let color = mix(vec3f(0.05), sample.rgb, blend);
  // Keep the center of each poster readable. Tint only the sloped rims.
  let facing = clamp(dot(normal, -ray), 0.0, 1.0);
  let fresnel = pow(1.0 - facing, 4.0);
  let back = max(dot(normal.xy, ray.xy), 0.0);
  let rim = relief * (vec3f(0, 1.5, 5) * fresnel + vec3f(24, 1.5, 1) * back);
  let shadow = min(1.6 * pow(profile(sample.a) + 0.02, 0.8), 1.0);
  let shine = pow(facing, 8.0) * (1.0 + normal.z);
  let ambient = length(sin(normal * 2.0) * 0.5 + 0.5) * 0.866 * smoothstep(-1.0, 1.0, -normal.z);
  let lit = (color * (1.0 + rim) + 0.4 * shine) * mix(shadow, 1.0, blend) * ambient;
  let coord = vec2i(uv * textureSize);
  return Fragment(vec4f(pow(lit, vec3f(0.77)), 1), textureLoad(indices, coord, 0));
}
