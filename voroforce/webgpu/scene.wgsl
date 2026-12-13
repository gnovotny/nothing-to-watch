@group(0) @binding(1) var<storage, read> motion: array<Cell>;
struct SiteState { id: u32, weight: f32 }
@group(0) @binding(2) var<storage, read_write> siteState: array<SiteState>;
@group(0) @binding(3) var<storage, read_write> cache: array<Site>;
@group(0) @binding(4) var<storage, read> sites: array<Site>;
@group(0) @binding(6) var filtering: sampler;
@group(0) @binding(7) var low: texture_2d_array<f32>;
@group(0) @binding(8) var mid: texture_2d_array<f32>;
@group(1) @binding(0) var high0: texture_2d_array<f32>;
@group(1) @binding(1) var high1: texture_2d_array<f32>;
@group(1) @binding(2) var high2: texture_2d_array<f32>;
@group(1) @binding(3) var high3: texture_2d_array<f32>;
@group(1) @binding(4) var high4: texture_2d_array<f32>;
@group(1) @binding(5) var high5: texture_2d_array<f32>;
@group(1) @binding(6) var high6: texture_2d_array<f32>;
@group(1) @binding(7) var high7: texture_2d_array<f32>;
@group(0) @binding(10) var<storage, read> resident: array<u32>;

@group(0) @binding(11) var<storage, read_write> wanted: array<atomic<u32>>;
@group(0) @binding(12) var detail: texture_2d_array<f32>;

override depth: bool = false;

// The recessed print lags behind its frame. Blend both lens trails so a
// reversal carries through smoothly, and ignore drift from breathing.
fn recessedPoster(local: vec2f, edge: f32, span: f32) -> vec2f {
  // Stretch the print up the wall. Spread the bend over a fraction of
  // large posters so the mapping stays smooth as Select zooms in.
  let reach = max(0.05 * view.scale, 0.14 * span);
  let wall = 1.0 - smoothstep(0.016 * view.scale, 0.016 * view.scale + reach, edge);
  let taper = max(1.0 - 4.0 * local * local, vec2f(0.0));
  let curved = local - 0.16 * wall * local * taper;

  let travel = mix(view.drag, view.tail, 0.35);
  let motion = smoothstep(0.0004, 0.0144, dot(travel, travel));
  let floorDepth = smoothstep(0.021, 0.060, edge / view.scale);
  // Keep the middle planar. Anchor all four texture seams, even when
  // the Voronoi fit exposes a mirrored part of the poster.
  let inset = 1.0 - smoothstep(vec2f(0.28), vec2f(0.5), abs(local));
  let offset = travel * vec2f(0.024, 0.016);
  return curved + offset * (motion * floorDepth * inset.x * inset.y);
}

// Blend the existing 4, 22 and 110 px wide artwork levels.
// Only sample two layers in the transition bands (in screen pixels).
const midStart = 8.5;
const midEnd = 10.0;
const highStart = 22.0;
const highEnd = 32.0;

// Keep persistent state compact. Most sites have zero weight, so only
// the focus and its fading trail normally need a write.
fn updateWeight(i: u32, truncate: bool) -> f32 {
  let previous = siteState[i].weight;
  var weight = previous * view.weightDecay;
  if (truncate && weight < 0.001) { weight = 0.0; }
  if (f32(i) == view.focus) { weight = view.weight; }
  if (weight != previous) { siteState[i].weight = weight; }
  return weight;
}

// Each lattice step stores its displacement as velocity. Reconstruct the
// point between the last two positions without another motion buffer.
fn positionAt(i: u32) -> vec2f {
  let cell = motion[i];
  return vec2f(cell.x, cell.y) - view.ahead * vec2f(cell.vx, cell.vy);
}

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1);
}

// Atlas IDs are small exact integers in f32. Dividing from the center of
// each index keeps rounding away from row and layer boundaries.
fn atlasLayer(id: u32, grid: vec4f) -> u32 {
  let layer = (f32(id) + 0.5) / (grid.x * grid.y);
  return u32(floor(layer) - floor(layer / grid.z) * grid.z);
}

fn atlasTile(id: u32, grid: vec4f) -> vec2f {
  let row = floor((f32(id) + 0.5) / grid.x);
  let layer = floor((row + 0.5) / grid.y);
  return vec2f(f32(id) - row * grid.x, row - layer * grid.y);
}

fn atlas(tex: texture_2d_array<f32>, grid: vec4f, id: u32, uv: vec2f, layer: u32) -> vec3f {
  return sampleTile(tex, grid, atlasTile(id, grid), uv, layer);
}
fn sampleTile(tex: texture_2d_array<f32>, grid: vec4f, tile: vec2f, uv: vec2f, layer: u32) -> vec3f {
  let pad = 0.5 * grid.xy / vec2f(textureDimensions(tex));
  let coord = (tile + clamp(uv, pad, 1.0 - pad)) / grid.xy;
  return textureSampleLevel(tex, filtering, coord, i32(layer), 0).rgb;
}
fn highPoster(id: u32, uv: vec2f, slot: u32) -> vec3f {
  let layer = slot & 0xffffu;
  switch slot >> 16u {
    case 0u: { return atlas(high0, view.high, id, uv, layer); }
    case 1u: { return atlas(high1, view.high, id, uv, layer); }
    case 2u: { return atlas(high2, view.high, id, uv, layer); }
    case 3u: { return atlas(high3, view.high, id, uv, layer); }
    case 4u: { return atlas(high4, view.high, id, uv, layer); }
    case 5u: { return atlas(high5, view.high, id, uv, layer); }
    case 6u: { return atlas(high6, view.high, id, uv, layer); }
    default: { return atlas(high7, view.high, id, uv, layer); }
  }
}

fn lookup(grid: vec4f, layer: u32, report: bool, trackUsage: bool) -> u32 {
  let bit = u32(grid.w) + layer;
  let slot = resident[bit];
  if (report && (slot == 0u || trackUsage)) { atomicOr(&wanted[bit >> 5u], 1u << (bit & 31u)); }
  return slot;
}

// Keep half the rim or one feedback block for filtering and sparse sampling.
fn artworkVisible(edge: f32) -> bool {
  let start = artworkStart * view.scale;
  let margin = max(0.5 * start, 4.0 * view.size.y / view.frameSize.y);
  return edge > start - margin;
}

fn poster(id: u32, uv: vec2f, width: f32, report: bool) -> vec3f {
  if (width > 80.0 || (!depth && width > highEnd && view.extraDetailIds.x >= 0.0)) {
    if (view.detailId == f32(id)) {
      return textureSampleLevel(detail, filtering, uv, 0, 0).rgb;
    }
    // A cached focus can occupy any layer after a neighbor takes focus.
    let matches = view.extraDetailIds == vec4f(f32(id));
    var layer = dot(select(vec4u(0), vec4u(1,2,3,4), matches), vec4u(1));
    if (!depth) {
      let more = view.moreDetailIds == vec4f(f32(id));
      layer += dot(select(vec4u(0), vec4u(5,6,7,8), more), vec4u(1));
    }
    if (layer != 0u) {
      return textureSampleLevel(detail, filtering, uv, i32(layer), 0).rgb;
    }
  }
  // Compute only the atlas addresses needed for this size and its fallbacks.
  if (width > select(highStart, 16.0, depth)) {
    let h = atlasLayer(id, view.high);
    let slot = lookup(view.high, h, report, true);
    if (slot != 0u) { return highPoster(id, uv, slot - 1u); }
  }
  if (width > select(midStart, 5.0, depth)) {
    let m = atlasLayer(id, view.mid);
    if (lookup(view.mid, m, report, false) != 0u) { return atlas(mid, view.mid, id, uv, m); }
  }
  let l = atlasLayer(id, view.low);
  if (lookup(view.low, l, report, false) != 0u) { return atlas(low, view.low, id, uv, l); }
  return view.background;
}

fn blendPoster(id: u32, st: vec2f, size: f32, report: bool, fine: vec3f) -> vec3f {
  var image = fine;
  if (size > midStart && size < midEnd) {
    let l = atlasLayer(id, view.low);
    if (lookup(view.low, l, report, false) != 0u) {
      let coarse = atlas(low, view.low, id, st, l);
      image = mix(coarse, image, smoothstep(midStart, midEnd, size));
    }
  }
  if (size > highStart && size < highEnd) {
    let m = atlasLayer(id, view.mid);
    if (lookup(view.mid, m, report, false) != 0u) {
      let coarse = atlas(mid, view.mid, id, st, m);
      image = mix(coarse, image, smoothstep(highStart, highEnd, size));
    }
  }
  return image;
}

fn duotone(color: vec3f, amount: f32) -> vec3f {
  let gamma = sqrt(max(color, vec3f(0)));
  let grey = dot(gamma, vec3f(0.2125,0.7154,0.0721));
  let tone = mix(vec3f(0.125,0.125,0.133), vec3f(0.769,0.729,0.69), grey);
  let result = mix(gamma, tone, amount);
  return result * result;
}

// Sweep across the print in screen space. A soft reflection keeps the
// light visible on dark artwork without washing out pale highlights.
fn litPoster(image: vec3f, i: u32, site: Site, screen: vec2f) -> vec3f {
  let fade = 0.75 * view.fade * (1.0 - site.weight);
  if (view.idleLight.z > 0.0 && f32(i) != view.focus) {
    let light = idleLightAt(screen) * select(1.0, 0.9, depth);
    let color = duotone(image, fade * (1.0 - 0.4 * light));
    let sheen = vec3f(0.075, 0.11, 0.16) * light * light;
    return color + (0.72 * light * color + sheen) * (1.0 - color);
  }
  return duotone(image, fade);
}

// Both Minimal geometries measure the border in scene units. As the cell
// shrinks, the soft edge covers more of the artwork.
fn minimalCoverage(edge: f32) -> f32 {
  let inset = (1.0 - view.softness) * view.border;
  return smoothstep(inset, max(inset + 0.01, view.border), edge);
}

@group(0) @binding(16) var<storage, read_write> lensShape: vec4f;

// Measure the spread of opposite neighbors in poster proportions. The
// cross term detects diagonal compression even when the bounds are square.
// Only the focused invocation reads these four pairs.
fn localStretch(i: u32) -> vec2f {
  let cols = u32(view.cols);
  let offsets = vec4u(1u, cols, cols - 1u, cols + 1u);
  var squares = vec2f(0);
  var crossTerm = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let offset = offsets[k];
    let d = (positionAt(i + offset) - positionAt(i - offset)) * vec2f(view.aspect, 1.0);
    squares += d * d;
    crossTerm += d.x * d.y;
  }
  // Near uniform spacing, the squared spans double the relative stretch.
  let stretch = 0.21 * vec2f(squares.x - squares.y, 2.0 * crossTerm) / max(1.0, squares.x + squares.y);
  return stretch * (0.09 / max(0.09, length(stretch)));
}

fn fitLens(i: u32, offset: vec2f, span: vec2f, activeFit: bool) {
  var fit = vec4f(0);
  if (activeFit) {
    let bias = offset / span;
    // Favor the more open side without moving the optical center.
    let lean = 0.80 * bias / max(1.0, 10.0 * length(bias));
    fit = vec4f(lean, localStretch(i));
  }
  // Follow simulation ticks, including frames with zero or two steps.
  let fitted = mix(fit, lensShape, view.weightDecay * view.weightDecay);
  // Reduce the entire response during a fast turn. Clipping individual
  // directions would put a crease in the Depth lighting.
  let amplitude = length(fitted.xy) + length(fitted.zw);
  let room = max(0.0, 0.18 - length(view.stretch));
  lensShape = fitted * min(1.0, room / max(amplitude, 0.001));
}
