// One 1/120 s step. Store height and vertical velocity in grid units.
struct Stroke {
  center: vec2f, direction: vec2f, amplitude: f32, speed: f32,
  echoCenter: vec2f, echoDirection: vec2f, echoAmplitude: f32, pulse: f32,
}
@group(0) @binding(4) var<uniform> stroke: Stroke;
@group(0) @binding(1) var<storage, read> surface: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> next: array<vec2f>;
@group(0) @binding(3) var slopes: texture_storage_2d<rgba16float, write>;

// Height and velocity of a crest moving along the stroke. Velocity is
// minus the wave speed times the directional derivative of the height.
fn crest(along: f32, across: f32, width: f32, amplitude: f32, waveSpeed: f32) -> vec2f {
  let impulse = amplitude * exp(-0.5 * (along * along + across * across));
  return impulse * vec2f(along, -(waveSpeed / width) * (1.0 - along * along));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(slopes);
  if (any(id.xy >= size)) { return; }
  let i = id.y * size.x + id.x;
  let p = vec2f(id.xy) + 0.5;
  let edge = min(p, vec2f(size) - p);
  if (min(edge.x, edge.y) < 1.0) {
    next[i] = vec2f(0);
    textureStore(slopes, id.xy, vec4f(0));
    return;
  }
  let left = surface[i - 1u];
  let right = surface[i + 1u];
  let top = surface[i - size.x];
  let bottom = surface[i + size.x];
  let state = surface[i];
  let laplacian = left + right + top + bottom - 4.0 * state;
  // Three broad, fixed bands bend the wavefront without animating still
  // water. Fade the variation out in the absorbing boundary layer.
  let interior = smoothstep(0.0, 16.0, min(edge.x, edge.y));
  let phase = vec3f(dot(p, vec2f(0.049, 0.021)),
                    dot(p, vec2f(-0.024, 0.077)),
                    dot(p, vec2f(0.091, -0.056)));
  let material = interior * dot(sin(phase), vec3f(0.5, 0.3, 0.2));
  // The sloping sides lengthen the path of a passing front. Slow just
  // that part of the wave so it wraps around the moving bulge. Use the
  // unperturbed lens to avoid feeding a crest back into its own speed.
  let offset = p - stroke.center;
  let dome = lensFalloff(offset * (view.size / vec2f(size)), 0.0);
  let shoulder = 4.0 * dome * (1.0 - dome) * view.lensZoom * view.ripple * interior;
  let waveSpeed = 0.54 * (1.0 + 0.06 * material - 0.20 * shoulder);
  // Strong fronts carry farther. Use local motion so a new gesture
  // cannot change the viscosity of a wake across the screen.
  let gradient = 0.5 * vec2f(right.x - left.x, bottom.x - top.x);
  let energy = dot(gradient, gradient) + state.y * state.y / (waveSpeed * waveSpeed);
  let flow = smoothstep(0.012, 0.20, energy);
  // Ease sharp folds where fronts pile up without damping the long wake.
  let viscosity = mix(0.075, 0.025, flow);
  let breaking = 0.025 * smoothstep(1.05, 2.4, energy);
  let loss = breaking + mix(0.033, 0.014, flow) * (1.0 - 0.12 * material);
  let damping = mix(0.78, 1.0 - loss, interior);
  let velocity = damping * state.y + dot(laplacian, vec2f(waveSpeed * waveSpeed, viscosity));
  var result = vec2f(state.x + velocity, velocity);
  let fast = smoothstep(0.2, 1.8, stroke.speed);
  let width = mix(8.0, 5.0, fast);
  let along = dot(offset, stroke.direction) / width;
  let across = dot(offset, vec2f(-stroke.direction.y, stroke.direction.x)) / mix(19.0, 15.0, fast);
  result += crest(along, across, width, stroke.amplitude, waveSpeed);
  if (stroke.echoAmplitude > 0.0) {
    let delta = p - stroke.echoCenter;
    let dir = stroke.echoDirection;
    result += crest(dot(delta, dir) / 4.0, dot(delta, vec2f(-dir.y, dir.x)) / 12.0,
                    4.0, stroke.echoAmplitude, waveSpeed);
  }
  // Push fluid out to either side of the path. The balanced cross section
  // leaves two trailing ridges without raising the mean surface level.
  let lateral = across * 2.4;
  let trough = exp(-0.5 * (along * along + lateral * lateral));
  result.y -= 0.058 * stroke.amplitude * (1.0 - lateral * lateral) * trough;
  // Start along a rounded poster outline. The signed velocity sends
  // the same ridge outward on selection and inward on release.
  if (stroke.pulse != 0.0) {
    let q = abs(offset) - vec2f(10.0, 17.0);
    let distance = length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0);
    let radius = select(57.0, 25.0, stroke.pulse > 0.0);
    let d = (distance - radius) / 6.0;
    let bell = exp(-0.5 * d * d);
    result += bell * vec2f(abs(stroke.pulse), stroke.pulse * d * (waveSpeed / 6.0));
  }
  next[i] = result;
  // Use the same time step as the gradient. Bound the height here so
  // the lens can read both with one filtered sample, even on collisions.
  let lift = state.x * inverseSqrt(36.0 + state.x * state.x);
  textureStore(slopes, id.xy, vec4f(gradient, lift, 0));
}
