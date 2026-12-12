// Scalar fields keep the temporary WebGL readback tightly packed (20 bytes).
struct Cell {
  x: f32, y: f32, vx: f32, vy: f32, pushed: f32,
}

struct Frame {
  cols: f32, focus: f32, levels: f32, spring: f32,
  linkSize: vec2f, springAxes: vec2f,
  originCenter: vec2f, scale: f32, damping: f32,
  originAxes: vec2f, center: vec2f,
  radius: f32, radiusSquared: f32, push: f32, stretch: f32,
  pushAxes: vec2f, focusAxes: vec2f,
  stretchLimit: vec2f, alignCols: f32, alignment: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> origins: array<vec2f>;
@group(0) @binding(2) var<storage, read> previous: array<Cell>;
@group(0) @binding(3) var<storage, read_write> next: array<Cell>;

fn grid(i: u32) -> vec2f {
  let cols = u32(frame.cols);
  return vec2f(f32(i % cols), f32(i / cols));
}

// The lower/right endpoint owns a link. Both endpoints gather the same
// impulse with opposite signs, without writing to neighboring invocations.
fn link(p: vec2f, neighbor: u32, owner: vec2f, focus: vec2f, size: f32) -> vec2f {
  let offset = owner - focus;
  if (any(owner < vec2f(1.0)) || any(offset < vec2f(-frame.levels)) ||
      any(offset >= vec2f(frame.levels))) {
    return vec2f(0.0);
  }
  let other = previous[neighbor];
  let delta = vec2f(other.x, other.y) + vec2f(other.vx, other.vy) - p;
  let distance = length(delta);
  if (distance == 0.0) { return vec2f(0.0); }
  let falloff = 1.0 - max(abs(offset.x), abs(offset.y)) / frame.levels;
  return delta * ((distance - size) / distance * frame.spring * falloff) * frame.springAxes;
}

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let count = arrayLength(&previous);
  if (i >= count) { return; }

  let cell = previous[i];
  let position = vec2f(cell.x, cell.y);
  var velocity = vec2f(cell.vx, cell.vy);
  let predicted = position + velocity;
  let cols = u32(frame.cols);
  let here = grid(i);
  let focused = frame.focus >= 0.0;
  let focus = grid(u32(max(frame.focus, 0.0)));
  let gap = abs(here - focus);
  if (focused && max(gap.x, gap.y) <= frame.levels) {
    if (here.x > 0.0 && here.y > 0.0) {
      velocity += link(predicted, i - 1u, here, focus, frame.linkSize.x);
      velocity += link(predicted, i - cols, here, focus, frame.linkSize.y);
    }
    if (i + cols < count) {
      velocity += link(predicted, i + cols, here + vec2f(0, 1), focus, frame.linkSize.y);
    }
    if (i + 1u < count && i % cols + 1u < cols) {
      velocity += link(predicted, i + 1u, here + vec2f(1, 0), focus, frame.linkSize.x);
    }
  }

  var origin = origins[i];
  if (frame.scale != 1.0) {
    origin = (origin - frame.originCenter) * frame.scale + frame.originCenter;
  }
  velocity += (origin - position) * frame.originAxes;
  let delta = position + velocity - frame.center;
  let squared = dot(delta, delta);
  let pushed = focused && squared > 0.0 && squared < frame.radiusSquared;
  if (pushed) {
    let distance = sqrt(squared);
    let offset = delta * ((frame.radius - distance) / distance * frame.push);
    var impulse = offset * frame.pushAxes;
    if (frame.stretch > 0.0 && all(gap < frame.stretchLimit)) {
      let ratio = gap / frame.stretchLimit;
      impulse.x *= 1.0 + frame.stretch * ratio.x * (1.0 - ratio.y) * abs(offset.x);
    }
    if (gap.y == 0.0 && gap.x < frame.alignCols) {
      impulse.y *= 1.0 - frame.alignment * (1.0 - max(gap.x, 1.0) / frame.alignCols);
    }
    if (f32(i) == frame.focus) { impulse *= frame.focusAxes; }
    velocity += impulse;
  }
  velocity *= frame.damping;
  let moved = position + velocity;
  next[i] = Cell(moved.x, moved.y, velocity.x, velocity.y, select(0.0, 1.0, pushed));
}
