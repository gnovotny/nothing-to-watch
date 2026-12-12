// Prefix of the shared view uniform. Work in coordinates normalized by half
// the viewport height, with positive y pointing down.
struct Camera {
  size: vec2f, grid: vec2f, centers: vec4f, focus: vec2f,
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var surface: texture_2d<f32>;
@group(0) @binding(2) var indices: texture_2d<u32>;
@group(0) @binding(3) var filtering: sampler;

fn sampleSurface(p: vec2f) -> vec4f {
  return textureSampleLevel(surface, filtering, p * 0.5 * camera.size.y / camera.size + 0.5, 0);
}

fn profile(edge: f32) -> f32 {
  let h = max(edge, 0.0) * 51.5;
  let rim = 1.0 - exp(-h * 8.0);
  let dip = smoothstep(0.845, 1.345, h) * (1.0 - exp(-max(0.0, h - 0.845) * 2.0));
  return 0.65 * (rim - dip);
}

fn height(p: vec2f) -> f32 {
  return profile(sampleSurface(p).a);
}

struct Fragment { @location(0) color: vec4f, @location(1) ids: vec4u }
@fragment fn fragment(@builtin(position) pixel: vec4f) -> Fragment {
  let size = vec2f(textureDimensions(surface));
  let u = (pixel.xy / size * 2.0 - 1.0) * camera.size / camera.size.y;
  let focus = (camera.focus * 2.0 - camera.size) * 0.85 / camera.size.y;
  let strength = 1.0 - (min(1.0, length(u - focus)) + 0.3) * (0.45 / 1.3);
  let relief = strength * strength * strength;
  let origin = vec3f(mix(u, focus, strength), -strength);
  let ray = normalize(vec3f(u - focus, 2.0));
  var p = origin + ray * (1.0 - strength);
  let steps = 40.0 * strength;
  for (var i = 1.0; i < steps; i += 1.0) {
    let distance = (1.0 - height(p.xy)) * relief - p.z;
    if (abs(distance) < 0.01) { break; }
    p += ray * (distance * 0.28 * strength * min(1.0, steps - i));
  }
  let dx = vec2f(0.0025, 0.0);
  let slope = vec2f(height(p.xy - dx) - height(p.xy + dx),
                    height(p.xy - dx.yx) - height(p.xy + dx.yx));
  let normal = normalize(vec3f(slope * relief, -0.005));
  let sample = sampleSurface(p.xy);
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
  let uv = p.xy * 0.5 * camera.size.y / camera.size + 0.5;
  let coord = clamp(vec2i(uv * size), vec2i(0), vec2i(size) - 1);
  return Fragment(vec4f(pow(lit, vec3f(0.77)), 1), textureLoad(indices, coord, 0));
}
