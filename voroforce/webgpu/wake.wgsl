// One 1/120 s step. Store height and vertical velocity in grid units.
struct Stroke {
  center: vec2f, direction: vec2f, amplitude: f32, speed: f32,
}
@group(0) @binding(0) var<uniform> stroke: Stroke;
@group(0) @binding(1) var<storage, read> surface: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> next: array<vec2f>;
@group(0) @binding(3) var slopes: texture_storage_2d<rgba16float, write>;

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
  // Strong fronts carry farther. Use local motion so a new gesture
  // cannot change the viscosity of a wake across the screen.
  let gradient = 0.5 * vec2f(right.x - left.x, bottom.x - top.x);
  let speed = 0.54; // Wave propagation in grid cells per step.
  let energy = dot(gradient, gradient) + state.y * state.y / (speed * speed);
  let flow = smoothstep(0.012, 0.20, energy);
  let viscosity = mix(0.075, 0.025, flow);
  let retention = mix(0.967, 0.986, flow);
  let damping = mix(0.78, retention, smoothstep(0.0, 16.0, min(edge.x, edge.y)));
  var velocity = damping * state.y + dot(laplacian, vec2f(speed * speed, viscosity));
  var height = state.x + velocity;
  // Inject a broad crest across the stroke, with a trough behind it.
  // The initial velocity is -speed * directional derivative of the height
  // impulse, favouring propagation along the gesture even after release.
  let offset = p - stroke.center;
  let fast = smoothstep(0.2, 1.8, stroke.speed);
  let width = mix(8.0, 5.0, fast);
  let along = dot(offset, stroke.direction) / width;
  let across = dot(offset, vec2f(-stroke.direction.y, stroke.direction.x)) / mix(19.0, 15.0, fast);
  let impulse = stroke.amplitude * exp(-0.5 * (along * along + across * across));
  height += impulse * along;
  velocity -= impulse * (speed / width) * (1.0 - along * along);
  // Push fluid out to either side of the path. The balanced cross section
  // leaves two trailing ridges without raising the mean surface level.
  let lateral = across * 2.4;
  let trough = exp(-0.5 * (along * along + lateral * lateral));
  velocity -= 0.058 * stroke.amplitude * (1.0 - lateral * lateral) * trough;
  next[i] = vec2f(height, velocity);
  textureStore(slopes, id.xy, vec4f(gradient, 0, 0));
}
