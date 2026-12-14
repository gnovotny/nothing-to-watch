override focusSpread: f32 = 0.0;
const MESH_PREVIEW = 1.0;
const ARROW_PIN = 2.0;

struct Frame {
  cols: f32, focus: f32, levels: f32, spring: f32,
  linkSize: vec2f, springAxes: vec2f,
  focusOffset: vec2f, scale: f32, damping: f32,
  originAxes: vec2f, center: vec2f,
  radius: f32, radiusSquared: f32, push: f32, stretch: f32,
  pushAxes: vec2f, focusFactor: f32, softRadius: f32,
  stretchLimit: vec2f, alignCols: f32, alignment: f32,
  motionMode: f32, breathLag: f32, breathAxes: vec2f,
  momentum: vec2f, selectionDrag: vec2f,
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
  // Apply the same local displacement before zooming into Select.
  if (any(frame.focusOffset != vec2f(0.0))) {
    let relative = (origin + frame.focusOffset - frame.center) * (7.0 / frame.radius);
    origin += frame.focusOffset / (1.0 + dot(relative, relative));
  }
  if (frame.scale != 1.0) {
    origin = (origin - frame.center) * frame.scale + frame.center;
  }
  // Separate compressed rows under the lens without changing the push
  // or moving the focus itself. The radial slope stays positive even at
  // maximum spread (minimum slope = 1 - focusSpread / 8).
  if (focusSpread > 0.0 && focused && frame.radius > 0.0) {
    let delta = origin - frame.center;
    let relative = delta / (0.18 * frame.radius);
    origin += delta * (focusSpread / (1.0 + dot(relative, relative)));
  }
  velocity += (origin - position) * frame.originAxes;
  let delta = position + velocity - frame.center;
  let squared = dot(delta, delta);
  let pushed = focused && squared > 0.0 && squared < frame.radiusSquared;
  if (pushed) {
    let distance = sqrt(squared);
    // Fade to zero at the center so crossing it cannot reverse a full push.
    var offset = delta * ((frame.radius - distance) / max(distance, frame.softRadius) * frame.push);
    if (frame.motionMode == MESH_PREVIEW) {
      // A moving push can fold narrow tiles if a displaced site crosses the
      // center before its neighbors. Guide the direction with the rest grid,
      // retaining some momentum and the simulated distance for the strength.
      let radial = origin - frame.center + 0.1 * delta;
      let direction = radial / max(length(radial), 2.5 * frame.linkSize.x);
      offset = direction * ((frame.radius - distance) * frame.push);
    }
    var impulse = offset * frame.pushAxes;
    if (frame.stretch > 0.0 && all(gap < frame.stretchLimit)) {
      let ratio = gap / frame.stretchLimit;
      impulse.x *= 1.0 + frame.stretch * ratio.x * (1.0 - ratio.y) * abs(offset.x);
    }
    if (gap.y == 0.0 && gap.x < frame.alignCols) {
      impulse.y *= 1.0 - frame.alignment * (1.0 - max(gap.x, 1.0) / frame.alignCols);
    }
    if (f32(i) == frame.focus) {
      impulse *= frame.focusFactor;
    } else if (frame.breathLag != 0.0 || any(frame.breathAxes != vec2f(0.0))) {
      // Opposite walls breathe together. The double-angle terms change
      // smoothly across neighbors and vanish at the optical center.
      let axis = vec2f(delta.x * delta.x - delta.y * delta.y, 2.0 * delta.x * delta.y);
      let local = dot(axis, frame.breathAxes) / (squared + 0.001 * frame.radiusSquared);
      let outer = squared / (squared + 0.025 * frame.radiusSquared);
      impulse *= 1.0 + mix(local, frame.breathLag, outer);
    }
    if (f32(i) != frame.focus && any(frame.momentum != vec2f(0.0))) {
      // Carry the neighbors forward by opening the leading side and
      // relaxing the trailing side. Peak at a tenth of the push radius.
      let shoulder = 0.2 * frame.radius / (squared + 0.01 * frame.radiusSquared);
      impulse *= 1.0 + shoulder * dot(delta, frame.momentum);
    }
    velocity += impulse;
  }
  // Stagger the surrounding rows without delaying the pointer or focus.
  if (focused && f32(i) != frame.focus && any(frame.selectionDrag != vec2f(0.0))) {
    let outer = smoothstep(1.0, 7.0, length(gap));
    velocity *= 1.0 - mix(frame.selectionDrag.x, frame.selectionDrag.y, outer);
  }
  velocity *= frame.damping;
  var moved = position + velocity;
  // Arrow navigation in Depth Select. Move the neighborhood as one so
  // closing the gap to the pin doesn't compress the surrounding posters.
  if (frame.motionMode == ARROW_PIN && focused) {
    let pinned = previous[u32(frame.focus)];
    let shift = frame.center - vec2f(pinned.x, pinned.y);
    let gain = min(0.18, 0.018 * frame.radius / max(length(shift), 1.0));
    let falloff = 1.0 - smoothstep(0.0625, 1.0, squared / frame.radiusSquared);
    moved += shift * (gain * falloff);
  }
  next[i] = updatedCell(moved, velocity, pushed);
}
