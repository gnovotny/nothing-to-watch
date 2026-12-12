@group(0) @binding(1) var<storage, read> motion: array<Cell>;
@group(0) @binding(2) var<storage, read> ids: array<u32>;
@group(0) @binding(3) var<storage, read_write> cache: array<Site>;
@group(0) @binding(4) var<storage, read> sites: array<Site>;
@group(0) @binding(5) var history: texture_2d<u32>;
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
override chaos: bool = false;

fn neighbor(i: u32, x: i32, y: i32) -> u32 {
  let cols = i32(view.cols);
  let col = i32(i) % cols + x;
  let j = u32(i32(i) + y * cols + x);
  return select(u32(view.count), j, col >= 0 && col < cols && j < u32(view.count));
}

// Each lattice step stores its displacement as velocity. Reconstruct the
// point between the last two positions without another motion buffer.
fn positionAt(i: u32) -> vec2f {
  let cell = motion[i];
  return vec2f(cell.x, cell.y) - view.ahead * vec2f(cell.vx, cell.vy);
}

fn borderRadius(width: f32) -> f32 {
  return max(0.5 * view.roundness * sqrt(width), 0.001);
}

@compute @workgroup_size(128)
fn prepare(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x;
  if (i >= u32(view.count)) { return; }
  let p = positionAt(i);
  var weight = cache[i].weight * view.weightDecay;
  if (weight < 0.001) { weight = 0.0; }
  if (f32(i) == view.focus) { weight = view.weight; }
  var nearFocus = f32(i) == view.focus;
  var lo = vec2f(1e10);
  var hi = vec2f(-1e10);
  var sum = vec2f(0);
  var n = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let j = neighbor(i, x, y);
      if (j == i || j >= u32(view.count)) { continue; }
      nearFocus = nearFocus || f32(j) == view.focus;
      let midpoint = (p + positionAt(j)) * 0.5;
      sum += midpoint;
      lo = min(lo, midpoint);
      hi = max(hi, midpoint);
      n += 1.0;
    }
  }
  let span = max(hi - lo, vec2f(1));
  let width = max(max(span.x, span.y / 1.5), sqrt(view.power * weight) * 1.5);
  // Keep poster framing independent of the geometry used for edges and picks.
  let inset = (1.0 - view.softness) * view.border;
  let posterWidth = max(1.0, width * (1.0 + 2.0 * view.mediaWeight * weight) - 2.0 * inset) * view.posterScale;
  var border = width;
  if (depth) {
    // Reuse the neighborhood walk above. The radius is strictly positive,
    // so its sign can flag cells needing a complete border in shade().
    let radius = borderRadius(width);
    border = select(radius, -radius, nearFocus);
  }
  cache[i] = Site(p, weight, ids[i], sum / max(n, 1.0), border, posterWidth);
}

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1);
}

struct Pool { d: vec4f, indices: vec4u }
fn distanceToSite(i: u32, p: vec2f) -> f32 {
  let site = sites[i];
  let delta = (p - site.center) * vec2f(view.aspect, 1);
  var metric = dot(delta, delta);
  if (chaos) {
    // The nonlinear distance is defined in normalized scene coordinates.
    let a = pow(abs(delta) / view.scale, vec2f(1.75));
    metric = pow(a.x + a.y, 1.3) * view.scale * view.scale;
  }
  return metric - site.weight * view.power;
}

fn consider(pool: ptr<function, Pool>, i: u32, p: vec2f) {
  // In the broad search, start cheap site loads independently of the
  // previous insertion. Avoid computing Chaos powers for duplicates.
  considerSite(pool, i, p, chaos);
}

fn considerSite(pool: ptr<function, Pool>, i: u32, p: vec2f, checkFirst: bool) {
  if (i >= u32(view.count) || (checkFirst && any((*pool).indices == vec4u(i)))) { return; }
  let d = distanceToSite(i, p);
  let old = (*pool).d;
  if (d >= old.w || (!checkFirst && any((*pool).indices == vec4u(i)))) { return; }
  let before = vec4f(d) < old;
  let shift = vec4<bool>(false, before.xyz);
  (*pool).d = select(select(old, vec4f(d), before), old.xxyz, shift);
  let indices = (*pool).indices;
  (*pool).indices = select(select(indices, vec4u(i), before), indices.xxyz, shift);
}

fn historyAt(pixel: vec2i) -> vec4u {
  var coord = pixel;
  if (foveated) { coord = vec2i(floor(compress(vec2f(pixel) + 0.5, view.previousStrip))); }
  let samplePixel = clamp(coord, vec2i(0), vec2i(view.historySize) - 1);
  return readHistory(history, samplePixel);
}

fn initialDistance(i: u32, p: vec2f) -> f32 {
  // Cleared history decodes to UINT_MAX. Keep its distance at the back.
  let count = u32(view.count);
  return select(1e30, distanceToSite(min(i, count - 1u), p), i < count);
}

// Compare adjacent pairs, then the middle two. Two rounds sort four
// candidates. Strict comparisons preserve the original order on ties.
fn sortRound(pool: Pool) -> Pool {
  let swap = (pool.d.xz > pool.d.yw).xxyy;
  let d = select(pool.d, pool.d.yxwz, swap);
  let ids = select(pool.indices, pool.indices.yxwz, swap);
  let middle = d.y > d.z;
  return Pool(select(d, d.xzyw, middle), select(ids, ids.xzyw, middle));
}

// The local history already contains distinct IDs, so evaluate all four
// distances independently before merging candidates from nearby pixels.
fn initialPool(ids: vec4u, p: vec2f) -> Pool {
  let d = vec4f(initialDistance(ids.x, p), initialDistance(ids.y, p),
                initialDistance(ids.z, p), initialDistance(ids.w, p));
  return sortRound(sortRound(Pool(d, ids)));
}

// Fast search propagates only the nearest two from each surrounding sample.
override fastSearch: bool = false;
fn probe(pool: ptr<function, Pool>, pixel: vec2i, p: vec2f) {
  let candidates = historyAt(pixel);
  consider(pool, candidates.x, p);
  consider(pool, candidates.y, p);
  if (!fastSearch) {
    consider(pool, candidates.z, p);
    consider(pool, candidates.w, p);
  }
}

fn search(pixel: vec2i, p: vec2f) -> Pool {
  var pool = initialPool(historyAt(pixel), p);
  let radius = i32(view.probe);
  probe(&pool, pixel + vec2i(radius, 0), p);
  probe(&pool, pixel - vec2i(radius, 0), p);
  probe(&pool, pixel + vec2i(0, radius), p);
  probe(&pool, pixel - vec2i(0, radius), p);
  if (pool.indices.x == 0xffffffffu || view.radius == 0.0) {
    // During the intro the whole grid contracts. Seed from its current extent.
    let last = sites[u32(view.count) - 1u].center;
    let start = sites[0].center;
    let rows = ceil(view.count / view.cols);
    let dx = (sites[u32(view.cols) - 1u].center.x - start.x) / max(1.0, view.cols - 1.0);
    let dy = (last.y - start.y) / max(1.0, rows - 1.0);
    let cell = max(round((p - start) / max(vec2f(dx,dy), vec2f(0.01))), vec2f(0));
    let i = cell.y * view.cols + min(view.cols - 1.0, cell.x);
    consider(&pool, u32(min(i, view.count - 1.0)), p);
    // After resize the expanded grid can put the selected cell outside
    // the estimated neighborhood on the first frame without history.
    if (view.focus >= 0.0) { consider(&pool, u32(view.focus), p); }
  }
  return checkNeighbors(pool, p);
}

fn checkNeighbors(seed: Pool, p: vec2f) -> Pool {
  var pool = seed;
  let center = pool.indices.x;
  // Walk the eight neighbors in row order. Unsigned row underflow and
  // indices past the last cell are rejected by consider's count check.
  let cols = u32(view.cols);
  let col = center % cols;
  let left = col > 0u;
  let right = col + 1u < cols;
  let above = center - cols;
  let below = center + cols;
  if (left) { consider(&pool, above - 1u, p); }
  consider(&pool, above, p);
  if (right) { consider(&pool, above + 1u, p); }
  if (left) { consider(&pool, center - 1u, p); }
  if (right) { consider(&pool, center + 1u, p); }
  if (left) { consider(&pool, below - 1u, p); }
  consider(&pool, below, p);
  if (right) { consider(&pool, below + 1u, p); }
  return pool;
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
  let tile = atlasTile(id, grid);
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

fn poster(id: u32, uv: vec2f, width: f32, report: bool, edge: f32) -> vec3f {
  if (view.detailId == f32(id) && width > 80.0) {
    return textureSampleLevel(detail, filtering, uv, 0, 0).rgb;
  }
  if (depth && width > 80.0) {
    let matches = view.extraDetailIds == vec4f(f32(id));
    if (any(matches)) {
      let layer = dot(select(vec4u(0), vec4u(1,2,3,4), matches), vec4u(1));
      return textureSampleLevel(detail, filtering, uv, i32(layer), 0).rgb;
    }
  }
  let h = atlasLayer(id, view.high);
  let m = atlasLayer(id, view.mid);
  let l = atlasLayer(id, view.low);
  if (width > 16.0) {
    // Depth reveals artwork at 0.02 * scale. Keep half the rim or one
    // feedback block as a margin for filtering and sparse sampling.
    let margin = max(0.01 * view.scale, 4.0 * view.size.y / view.frameSize.y);
    let visible = !depth || edge > 0.02 * view.scale - margin;
    let slot = lookup(view.high, h, report && visible, true);
    if (slot != 0u) { return highPoster(id, uv, slot - 1u); }
  }
  if (width > 5.0 && lookup(view.mid, m, report, false) != 0u) { return atlas(mid, view.mid, id, uv, m); }
  if (lookup(view.low, l, report, false) != 0u) { return atlas(low, view.low, id, uv, l); }
  return view.background;
}

// Shade the web in the same pass as the posters. Derivatives provide the
// surface normal without additional neighbor searches or texture reads.
fn chaosColor(screen: vec2f, media: vec3f, t: f32, blend: f32) -> vec3f {
  let relief = sin(min(t, 1.0) * 3.14159);
  var slope = vec2f(dpdx(relief), dpdy(relief));
  if (foveated) {
    // Keep lighting consistent where adjacent samples span two pixels.
    slope /= vec2f(dpdx(screen.x), dpdy(screen.y)) * view.pixelRatio;
  }
  let normal = normalize(vec3f(slope, 0.75));
  let cool = max(dot(normal, normalize(vec3f(-1,-1,2))), 0.0);
  let warm = max(dot(normal, normalize(vec3f(1,1,2))), 0.0);
  let light = vec3f(0.5,0.7,1) * cool + vec3f(1,0.7,0.5) * warm;
  let shine = pow(cool, 12.0) + pow(warm, 12.0);
  let frame = (0.045 + 0.13 * relief) * light + 0.22 * shine;
  let color = mix(frame, media, blend);
  return duotone(color, view.grayscale);
}

fn duotone(color: vec3f, amount: f32) -> vec3f {
  let gamma = sqrt(max(color, vec3f(0)));
  let grey = dot(gamma, vec3f(0.2125,0.7154,0.0721));
  let tone = mix(vec3f(0.125,0.125,0.133), vec3f(0.769,0.729,0.69), grey);
  let result = mix(gamma, tone, amount);
  return result * result;
}

fn falloff(v: vec2f, radius: f32) -> f32 {
  let t = clamp(dot(v, v) / max(radius * radius, 0.001), 0.0, 1.0);
  if (t > 0.5) { return t*t*t / (3.0*t*t - 3.0*t + 1.0); }
  return t*t*t*(t*(6.0*t - 15.0) + 10.0);
}

// Blend the trailing lenses smoothly, keeping the untouched grid stationary.
fn blendZoom(a: f32, b: f32) -> f32 {
  let k = min(min(a, b), 0.1);
  let h = max(k - abs(a - b), 0.0);
  return max(a, b) + 0.25 * h * h / max(k, 0.00001);
}

struct Projection {
  screen: vec2f, priorPixel: vec2i, point: vec2f, zoom: f32,
}

fn project(pixel: vec2f) -> Projection {
  var screen = pixel.xy * (view.size / view.frameSize);
  var priorPixel = vec2i(pixel.xy * (view.historySize / view.frameSize));
  if (foveated) {
    let native = expand(pixel.xy);
    screen = native * (view.size / canvasSize());
    priorPixel = vec2i(native);
  }
  let delta = screen - view.center;
  var zoom = 0.0;
  if (view.radius > 0.0 && view.strength > 0.0) {
    let main = (1.0 - falloff(delta, view.radius)) * view.strength;
    let trailing = (1.0 - falloff(screen - view.smoothCenter, view.smoothBulge.x)) * view.smoothBulge.y;
    let slow = (1.0 - falloff(screen - view.slowCenter, view.slowBulge.x)) * view.slowBulge.y;
    zoom = min(0.9, blendZoom(blendZoom(main, trailing), slow));
    let r = length(delta) / view.scale;
    let envelope = max(2.0 - r, 0.0);
    let wave = sin(30.0 * r - view.time * 2.0) * envelope * envelope;
    zoom -= (1.0 - zoom) * wave * 0.01 * view.strength * view.force * view.ripple;
  }
  return Projection(screen, priorPixel, screen - delta * zoom, zoom);
}

@fragment fn fragment(@builtin(position) pixel: vec4f) -> Fragment {
  let q = project(pixel.xy);
  return shade(pixel.xy, q, search(q.priorPixel, q.point));
}

// Search once at the center of each block. The intermediate texture
// stores one-based IDs, with zero reserved for missing candidates.
@fragment fn coarse(@builtin(position) pixel: vec4f) -> @location(0) vec4u {
  let q = project(min(pixel.xy * view.blockSize, view.frameSize - 0.5));
  return search(q.priorPixel, q.point).indices + 1u;
}

fn blockCandidates(block: vec2i) -> vec4u {
  let limit = vec2i(view.blockCount) - 1;
  return textureLoad(history, clamp(block, vec2i(0), limit), 0) - 1u;
}

fn mergeBlock(pool: ptr<function, Pool>, ids: vec4u, p: vec2f) {
  // Adjacent blocks often share sites. Reject repeats before loading them.
  considerSite(pool, ids.x, p, true);
  considerSite(pool, ids.y, p, true);
  // Depth turns small border errors into visible changes in the surface normal.
  if (depth) {
    considerSite(pool, ids.z, p, true);
    considerSite(pool, ids.w, p, true);
  }
}

@fragment fn refine(@builtin(position) pixel: vec4f) -> Fragment {
  let q = project(pixel.xy);
  let position = pixel.xy * view.inverseBlockSize;
  let block = vec2i(position);
  var pool = initialPool(textureLoad(history, block, 0) - 1u, q.point);
  // Score candidates from the three facing blocks at the actual pixel.
  let offset = select(vec2i(-1), vec2i(1), fract(position) >= vec2f(0.5));
  let horizontal = blockCandidates(block + vec2i(offset.x, 0));
  let vertical = blockCandidates(block + vec2i(0, offset.y));
  let diagonal = blockCandidates(block + offset);
  mergeBlock(&pool, horizontal, q.point);
  mergeBlock(&pool, vertical, q.point);
  mergeBlock(&pool, diagonal, q.point);
  if (depth) { pool = checkNeighbors(pool, q.point); }
  return shade(pixel.xy, q, pool);
}

fn roundedEdge(edge: f32, rounding: f32, diff: vec2f, gap: f32) -> f32 {
  var slope = max(2.0 * length(diff * vec2f(view.aspect * view.aspect, 1.0)), 0.001);
  // Chaos distance grows as radius^2.275. Correct the edge width for
  // its steeper gradient as the cells grow.
  if (chaos) { slope *= pow(0.25 * slope / view.scale, 0.275); }
  let d = gap / slope;
  let h = max(rounding - abs(edge - d), 0.0);
  return min(edge, d) - 0.25 * h*h / rounding;
}

fn shade(pixel: vec2f, q: Projection, pool: Pool) -> Fragment {
  let screen = q.screen;
  let p = q.point;
  let zoom = q.zoom;
  let site = sites[pool.indices.x];
  var edge = 1e10;
  let border = abs(site.border);
  let rounding = select(borderRadius(border), border, depth);
  for (var k = 1; k < 4; k++) {
    let j = pool.indices[k];
    if (j >= u32(view.count)) { break; }
    edge = roundedEdge(edge, rounding, sites[j].center - site.center, pool.d[k] - pool.d.x);
  }
  // Near focus, stretched cells can lose a bounding neighbor when the
  // fourth closest site changes. Depth turns that height jump into a crack.
  // Complete the local border without changing the four IDs used for picks.
  let winner = pool.indices.x;
  if (depth && site.border < 0.0) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let j = neighbor(winner, x, y);
        if (j >= u32(view.count) || any(pool.indices == vec4u(j))) { continue; }
        let gap = distanceToSite(j, p) - pool.d.x;
        edge = roundedEdge(edge, rounding, sites[j].center - site.center, gap);
      }
    }
  }
  let inset = (1.0 - view.softness) * view.border;
  let t = max(edge, 0.0) / max(1.0, sqrt(border * view.scale) * 0.044);
  let blend = select(smoothstep(inset, max(inset + 0.01, view.border), edge),
                     smoothstep(0.8, 1.2, t), chaos);
  // Covered pixels still report texture demand once per 4x4 block.
  // Depth needs the complete color surface for filtering after displacement.
  let report = view.feedback > 0.0 && all((vec2u(pixel) & vec2u(3)) == vec2u(0));
  var color = view.background;
  if (depth || blend > 0.0 || report) {
    let width = site.posterWidth;
    var local = (p - site.posterCenter) / vec2f(width, width * 1.5);
    if (depth) {
      // Ease the stretch on the basin walls while keeping the center and
      // the mirrored seams at +/-0.5 fixed in poster space.
      let wall = 1.0 - smoothstep(0.015, 0.055, edge / view.scale);
      let taper = max(1.0 - 4.0 * local * local, vec2f(0.0));
      local += 0.14 * wall * local * taper;
    }
    let uv = 0.005 + 0.99 * (1.0 - abs(fract(local * 0.5 + 0.25) * 2.0 - 1.0));
    color = poster(site.id, uv, width * view.pixelRatio.x / (1.0 - zoom), report, edge);
  }
  let fade = view.fade * (1.0 - site.weight);
  if (chaos) {
    color = mix(color, view.background, 0.5 * fade);
    return scenePixel(chaosColor(screen, color, t, blend), pool.indices, 0);
  }
  color = duotone(color, 0.75 * fade);
  if (depth) { return scenePixel(color, pool.indices, edge / view.scale); }
  color = mix(view.background, color, blend);
  if (view.debug > 0.0 && length(p - site.center) < 1.5) { color = vec3f(1, 0, 0); }
  return scenePixel(color, pool.indices, 0);
}
