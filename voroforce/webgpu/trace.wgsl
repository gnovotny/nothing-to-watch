@group(0) @binding(1) var edges: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

const maxHeight = 0.65;

fn profile(edge: f32) -> f32 {
  let h = max(edge, 0.0) * 51.5;
  // Reuse one exponential per ray step. The dip's weight is zero below
  // its start, so the shifted exponential needs no clamp there.
  const dipStart = 0.845;
  let decay = exp(-2.0 * h);
  let squared = decay * decay;
  let rim = 1.0 - squared * squared;
  let dip = smoothstep(dipStart, 1.345, h) * (1.0 - decay * exp(2.0 * dipStart));
  return maxHeight * (rim - dip);
}

// Advance rays in uncompressed coordinates. Only texture lookups warp.
fn edgeUV(uv: vec2f) -> vec2f {
  if (foveated) {
    let start = view.strip / view.frameSize;
    let span = stripWidth() / view.frameSize;
    return 0.5 * (uv + clamp(uv - start, vec2f(0), span));
  }
  return uv;
}

fn height(uv: vec2f, limit: vec2f) -> f32 {
  return profile(textureSampleLevel(edges, filtering, min(edgeUV(uv), limit), 0).r);
}

struct Hit {
  uv: vec2f, limit: vec2f, scale: vec2f, relief: f32, ray: vec3f,
}

fn trace(pixel: vec2f) -> Hit {
  var size = view.frameSize;
  var point = pixel;
  if (foveated) {
    size = canvasSize();
    point = expand(pixel);
  }
  // Apply the same uniform scale in both shader stages. Dividing fragment
  // coordinates directly can round differently from the compute picker.
  let u = (point * (2.0 / size) - 1.0) * view.size / view.size.y;
  let focus = (view.center * 2.0 - view.size) * 0.85 / view.size.y;
  let strength = 1.0 - (min(1.0, length(u - focus)) + 0.3) * (0.45 / 1.3);
  let relief = strength * strength * strength;
  let origin = vec3f(mix(u, focus, strength), -strength);
  let ray = normalize(vec3f(u - focus, 2.0));
  // March in texture coordinates so each height lookup stays inside the
  // active viewport and the final color and ID use the same location.
  let textureSize = vec2f(textureDimensions(edges));
  let limit = (view.frameSize - 0.5) / textureSize;
  let halfFrame = size * 0.5 / textureSize;
  let scale = halfFrame * view.size.y / view.size;
  let direction = vec3f(ray.xy * scale, ray.z);
  var p = vec3f(origin.xy * scale + halfFrame, origin.z) + direction * (1.0 - strength);
  // Oblique rays can skip narrow ridges and leave speckles. Start closer
  // to the tallest possible ridge so shorter steps still reach the surface.
  // Preserve the original trace around the focused poster.
  let peripheral = 1.0 - smoothstep(0.75, 0.785, strength);
  let gap = (1.0 - maxHeight) * relief - p.z;
  p += direction * (peripheral * gap / ray.z);
  let stride = mix(0.28, 0.16, peripheral) * strength;
  let steps = mix(40.0 * strength, 28.0, peripheral);
  for (var i = 1.0; i < steps; i += 1.0) {
    let distance = (1.0 - height(p.xy, limit)) * relief - p.z;
    if (abs(distance) < 0.01) { break; }
    p += direction * (distance * stride * min(1.0, steps - i));
  }
  return Hit(p.xy, limit, scale, relief, ray);
}

fn hitUV(hit: Hit) -> vec2f {
  return clamp(edgeUV(hit.uv), vec2f(0), hit.limit);
}

fn pickPixel(pixel: vec2u) -> vec2u {
  let hit = trace(vec2f(pixel) + 0.5);
  return vec2u(hitUV(hit) * vec2f(textureDimensions(edges)));
}
