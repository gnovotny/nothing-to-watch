@group(0) @binding(1) var edges: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

fn surfaceHeight(value: f32) -> f32 {
  return maxHeight - abs(value);
}

// Advance rays in uncompressed coordinates. Only texture lookups warp.
fn edgeUV(uv: vec2f) -> vec2f {
  if (foveated && !mesh) {
    // Adaptive frames occupy a viewport in a native-sized texture.
    let size = vec2f(textureDimensions(edges));
    let start = view.strip / size;
    let span = stripWidth() / size;
    return 0.5 * (uv + clamp(uv - start, vec2f(0), span));
  }
  return uv;
}

// The sampler clamps to the texture edges. Only a smaller viewport needs
// an explicit upper bound to keep filtering inside the rendered region.
override fullSurface: bool = false;

fn sampleSurface(uv: vec2f, limit: vec2f) -> f32 {
  var point = edgeUV(uv);
  if (!fullSurface) { point = min(point, limit); }
  return textureSampleLevel(edges, filtering, point, 0).r;
}

fn height(uv: vec2f, limit: vec2f) -> f32 {
  return surfaceHeight(sampleSurface(uv, limit));
}

struct Hit {
  uv: vec2f, limit: vec2f, scale: vec2f, relief: f32, ray: vec3f, edge: f32, lift: f32,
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
  let radius = length(u - focus);
  // Round the distance cap so projection has no sudden change of slope
  // at one half-screen height, even when the lattice is nearly flat.
  let shoulder = max(0.32 - abs(radius - 1.0), 0.0);
  let capped = min(1.0, radius) - shoulder * shoulder / 1.28;
  let strength = 1.0 - (capped + 0.3) * (0.45 / 1.3);
  let relief = strength * strength * strength;
  // Raise the whole lens under the local bevels. Translating the ray by
  // its lateral travel through this height keeps the march interval intact.
  // Use the optical center for lift so off-center posters stay anchored.
  var lift = 0.0;
  let delta = point * (view.size / size) - view.center;
  if (view.radius > 0.0 && view.strength > 0.0) {
    let span = min(1.0, 2.0 * view.lensRadius / view.size.y);
    lift = 0.20 * span * view.lensZoom * lensFalloff(delta, 0.0);
  }
  let origin = vec3f(mix(u, focus, strength) - delta * (lift / view.size.y), -strength);
  let ray = normalize(vec3f(u - focus, 2.0));
  // March in texture coordinates so each height lookup stays inside the
  // active viewport and the final color and ID use the same location.
  let textureSize = vec2f(textureDimensions(edges));
  let extent = select(view.frameSize, textureSize, mesh && foveated);
  let limit = (extent - 0.5) / textureSize;
  let halfFrame = size * 0.5 / textureSize;
  let scale = halfFrame * view.size.y / view.size;
  // A narrow transition makes unrelated tiles darken in a visible circle.
  // Keep more bevel contrast than ray travel in the periphery.
  let outer = smoothstep(0.38, 1.2, radius);
  let lightingRelief = relief * mix(1.0, 0.58, outer);
  let compression = mix(1.0, 0.32, outer);
  if (analyticDepth) {
    // Project onto the poster floor near focus and the rim farther out.
    // The ray's lateral slope is (u - focus) / 2. Only lighting needs
    // the local bevel, so the projection stays smooth across steep edges.
    let plane = mix(0.98, 0.4, smoothstep(0.0, 0.75, radius));
    let travel = strength + plane * relief;
    let uv = halfFrame + scale * (origin.xy + (u - focus) * 0.5 * travel);
    return Hit(uv, limit, scale, lightingRelief * 0.7, ray, sampleSurface(uv, limit), lift);
  }
  let direction = vec3f(ray.xy * scale, ray.z);
  var p = vec3f(origin.xy * scale + halfFrame, origin.z) + direction * (1.0 - strength);
  // Oblique rays can skip narrow ridges and leave speckles. Start closer
  // to the tallest possible ridge so shorter steps still reach the surface.
  // Preserve the original trace around the focused poster.
  let peripheral = 1.0 - smoothstep(0.75, 0.785, strength);
  let gap = (1.0 - maxHeight) * relief - p.z;
  p += direction * (peripheral * gap / ray.z);
  // Beyond the focus neighborhood, compress relief below the crest.
  // Shorter lateral travel lets oblique rays converge in fewer steps
  // without jumping across narrow rims.
  let march = vec3f(direction.xy * compression, direction.z);
  // Trade three peripheral advances for a longer stride as the
  // remaining depth shrinks.
  let far = smoothstep(1.0, 1.1, radius);
  let stride = mix(0.28, mix(0.16, 0.25, outer), peripheral) * strength * (1.0 + 0.35 * far);
  let steps = mix(40.0 * strength, mix(28.0, 12.0, outer), peripheral) - 3.0 * far;
  // Keep the signed sample for lighting. On convergence it is already
  // available. On budget exhaustion sample once after the final advance.
  var edge = 0.0;
  for (var i = 1.0; ; i += 1.0) {
    edge = sampleSurface(p.xy, limit);
    if (i >= steps) { break; }
    let distance = (1.0 - surfaceHeight(edge)) * relief - p.z;
    if (abs(distance) < 0.01) { break; }
    p += march * (distance * stride * min(1.0, steps - i));
  }
  return Hit(p.xy, limit, scale, lightingRelief, ray, edge, lift);
}

fn hitUV(hit: Hit) -> vec2f {
  return clamp(edgeUV(hit.uv), vec2f(0), hit.limit);
}

fn pickPixel(pixel: vec2u) -> vec2u {
  let hit = trace(vec2f(pixel) + 0.5);
  return vec2u(hitUV(hit) * vec2f(textureDimensions(edges)));
}
