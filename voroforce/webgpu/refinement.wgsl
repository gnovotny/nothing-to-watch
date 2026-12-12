// Shared by scene rendering and on-demand picking from block history.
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
  insertSite(pool, i, d);
}

fn insertSite(pool: ptr<function, Pool>, i: u32, d: f32) {
  let old = (*pool).d;
  // Refinement often changes only the last slot. Insert from the back
  // and keep existing candidates ahead of newcomers on equal distances.
  let ids = (*pool).indices;
  if (d >= old.z) {
    (*pool).d.w = d;
    (*pool).indices.w = i;
    return;
  }
  if (d >= old.y) {
    (*pool).d = vec4f(old.xy, d, old.z);
    (*pool).indices = vec4u(ids.xy, i, ids.z);
    return;
  }
  if (d >= old.x) {
    (*pool).d = vec4f(old.x, d, old.yz);
    (*pool).indices = vec4u(ids.x, i, ids.yz);
    return;
  }
  (*pool).d = vec4f(d, old.xyz);
  (*pool).indices = vec4u(i, ids.xyz);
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

// All eight IDs are distinct. Only the starting pool can contain repeats,
// so duplicate checks can run independently of the preceding insertion.
fn considerInterior(pool: ptr<function, Pool>, seen: vec4u, i: u32, p: vec2f) {
  let d = distanceToSite(i, p);
  if ((d < (*pool).d.w) & all(seen != vec4u(i))) { insertSite(pool, i, d); }
}

fn checkNeighbors(seed: Pool, p: vec2f) -> Pool {
  var pool = seed;
  let center = pool.indices.x;
  let cols = u32(view.cols);
  if (depth && center < u32(view.count) && sites[center].posterWidth < 0.0) {
    let seen = seed.indices;
    considerInterior(&pool, seen, center - cols - 1u, p);
    considerInterior(&pool, seen, center - cols, p);
    considerInterior(&pool, seen, center - cols + 1u, p);
    considerInterior(&pool, seen, center - 1u, p);
    considerInterior(&pool, seen, center + 1u, p);
    considerInterior(&pool, seen, center + cols - 1u, p);
    considerInterior(&pool, seen, center + cols, p);
    considerInterior(&pool, seen, center + cols + 1u, p);
    return pool;
  }
  // Keep the same row order at the boundary. Unsigned row underflow and
  // indices past the last cell are rejected by consider's count check.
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
    if (view.liquid > 0.0) {
      let wake = rippleSlope(screen) * (0.019 * view.scale * (1.0 - zoom));
      return Projection(screen, priorPixel, screen - delta * zoom + wake, zoom);
    }
    let r = length(delta) / view.scale;
    let envelope = max(2.0 - r, 0.0);
    let wave = sin(30.0 * r - view.time * 2.0) * envelope * envelope;
    zoom -= (1.0 - zoom) * wave * 0.01 * view.strength * view.force * view.ripple;
  }
  return Projection(screen, priorPixel, screen - delta * zoom, zoom);
}

fn blockCandidates(imageIds: texture_2d<u32>, block: vec2i) -> vec4u {
  let limit = vec2i(view.blockCount) - 1;
  return textureLoad(imageIds, clamp(block, vec2i(0), limit), 0) - 1u;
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

fn refinePool(imageIds: texture_2d<u32>, pixel: vec2f, q: Projection) -> Pool {
  let position = pixel.xy * view.inverseBlockSize;
  let block = vec2i(position);
  // Score candidates from the three facing blocks at the actual pixel.
  let offset = select(vec2i(-1), vec2i(1), fract(position) >= vec2f(0.5));
  var pool = mergeFacing(imageIds, block, offset, q.point);
  if (depth) { pool = checkNeighbors(pool, q.point); }
  return pool;
}

fn mergeFacing(imageIds: texture_2d<u32>, block: vec2i, offset: vec2i, p: vec2f) -> Pool {
  var pool = initialPool(textureLoad(imageIds, block, 0) - 1u, p);
  let horizontal = blockCandidates(imageIds, block + vec2i(offset.x, 0));
  let vertical = blockCandidates(imageIds, block + vec2i(0, offset.y));
  let diagonal = blockCandidates(imageIds, block + offset);
  mergeBlock(&pool, horizontal, p);
  mergeBlock(&pool, vertical, p);
  mergeBlock(&pool, diagonal, p);
  return pool;
}
