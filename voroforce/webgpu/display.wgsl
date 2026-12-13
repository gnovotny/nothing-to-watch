@group(0) @binding(5) var history: texture_2d<u32>;
@group(0) @binding(16) var<storage, read_write> lensShape: vec4f;
override crowding: f32 = 0.0;
override chaos: bool = false;

fn neighbor(i: u32, x: i32, y: i32) -> u32 {
  let cols = i32(view.cols);
  let col = i32(i) % cols + x;
  let j = u32(i32(i) + y * cols + x);
  return select(u32(view.count), j, col >= 0 && col < cols && j < u32(view.count));
}

fn borderRadius(width: f32) -> f32 {
  return max(0.5 * view.roundness * sqrt(width), 0.001);
}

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

@compute @workgroup_size(128)
fn prepare(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x;
  if (i >= u32(view.count)) { return; }
  let p = positionAt(i);
  let weight = updateWeight(i, true);
  var nearFocus = f32(i) == view.focus;
  var lo = vec2f(1e10);
  var hi = vec2f(-1e10);
  var sum = vec2f(0);
  var n = 0.0;
  var closestSquared = 1e20;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let j = neighbor(i, x, y);
      if (j == i || j >= u32(view.count)) { continue; }
      nearFocus = nearFocus || f32(j) == view.focus;
      let other = positionAt(j);
      if (crowding > 0.0) {
        let delta = other - p;
        closestSquared = min(closestSquared, dot(delta, delta));
      }
      let midpoint = (p + other) * 0.5;
      sum += midpoint;
      lo = min(lo, midpoint);
      hi = max(hi, midpoint);
      n += 1.0;
    }
  }
  let span = max(hi - lo, vec2f(1));
  // One writer per frame. Use the same neighbor midpoints as poster
  // framing, before the focus weight artificially expands the artwork.
  if (f32(i) == view.focus || (view.focus < 0.0 && i == 0u)) {
    var fit = vec4f(0);
    if (view.focus >= 0.0 && n == 8.0 && view.force > 0.0 && view.strength > 0.0) {
      let bias = (sum / n - p) / span;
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
  let width = max(max(span.x, span.y / 1.5), sqrt(view.power * weight) * 1.5);
  // Keep poster framing independent of the geometry used for edges and picks.
  let inset = (1.0 - view.softness) * view.border;
  var posterWidth = max(1.0, width * (1.0 + 2.0 * view.mediaWeight * weight) - 2.0 * inset) * view.posterScale;
  var border = select(width, borderRadius(width), depth);
  // The long side of a squeezed cell overestimates the room for corners.
  // Limit the smooth minimum before it consumes the entire short side.
  if (crowding > 0.0) {
    border = min(borderRadius(width), max(0.001, 0.8 * sqrt(closestSquared)));
  }
  if (depth) {
    // Reuse the neighborhood walk above. The radius is strictly positive,
    // so its sign can flag cells needing a complete border in shade().
    border = select(border, -border, nearFocus);
    // Share the result of the lattice bounds checks with every pixel.
    if (n == 8.0) { posterWidth = -posterWidth; }
  }
  cache[i] = Site(p, weight, siteState[i].id, sum / max(n, 1.0), border, posterWidth);
}

fn historyAt(pixel: vec2i) -> vec4u {
  var coord = pixel;
  if (foveated) {
    coord = vec2i(floor(compress(vec2f(pixel) + 0.5, view.previousStrip, view.historySize)));
  }
  let samplePixel = clamp(coord, vec2i(0), vec2i(view.historySize) - 1);
  if (blockHistory && view.previousBlockScale < 1.0) {
    return textureLoad(history, vec2i((vec2f(samplePixel) + 0.5) * view.previousBlockScale), 0) - 1u;
  }
  return readHistory(history, samplePixel);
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
  // Rapid lens motion can carry sites beyond the four axial probes.
  // In block history, recover distant winners near the lens before a
  // missing site cuts a staircase into a poster or the Depth surface.
  if (blockHistory && !chaos && view.blockSize > 1.0 &&
      distance(p, view.center) < 2.0 * view.radius) {
    let step = 4 * radius;
    let nw = historyAt(pixel - vec2i(step, step)).x;
    let se = historyAt(pixel + vec2i(step, step)).x;
    let ne = historyAt(pixel + vec2i(step, -step)).x;
    let sw = historyAt(pixel - vec2i(step, -step)).x;
    consider(&pool, se, p);
    consider(&pool, nw, p);
    consider(&pool, ne, p);
    consider(&pool, sw, p);
    // Probe a side midpoint only when its corners disagree.
    if (nw != ne) { consider(&pool, historyAt(pixel - vec2i(0, step)).x, p); }
    if (sw != se) { consider(&pool, historyAt(pixel + vec2i(0, step)).x, p); }
    if (nw != sw) { consider(&pool, historyAt(pixel - vec2i(step, 0)).x, p); }
    if (ne != se) { consider(&pool, historyAt(pixel + vec2i(step, 0)).x, p); }
  }
  if (pool.indices.x == 0xffffffffu || view.radius == 0.0) {
    // During the intro the whole grid contracts. Seed from its current extent.
    let last = sites[u32(view.count) - 1u].center;
    let start = sites[0].center;
    let rows = ceil(view.count / view.cols);
    let dx = (sites[u32(view.cols) - 1u].center.x - start.x) / max(1.0, view.cols - 1.0);
    let dy = (last.y - start.y) / max(1.0, rows - 1.0);
    let cell = max(round((p - start) / max(vec2f(dx,dy), vec2f(0.01))), vec2f(0));
    // A partial last row has no site in some columns. Seed directly
    // above the gap instead of stretching the last poster across it.
    let col = min(view.cols - 1.0, cell.x);
    let row = min(cell.y, floor((view.count - 1.0 - col) / view.cols));
    consider(&pool, u32(row * view.cols + col), p);
    // After resize the expanded grid can put the selected cell outside
    // the estimated neighborhood on the first frame without history.
    if (view.focus >= 0.0) { consider(&pool, u32(view.focus), p); }
  }
  // On a fast turn the expanded focus can cross multiple compressed
  // rows. Seed from its current neighborhood independently of history.
  let lensDistance = distance(p, view.center);
  let fastSweep = dot(view.drag, view.drag) > 0.16;
  if (!chaos && view.focus >= 0.0 && lensDistance < 0.6 * view.radius) {
    // Full history lacks the extra long-range probes and block merges.
    // Only widen its central seed while the lens trails a fast gesture.
    let reach = select(1, 6, fastSweep && view.blockSize == 1.0);
    for (var y = -reach; y <= reach; y++) {
      for (var x = -reach; x <= reach; x++) {
        consider(&pool, neighbor(u32(view.focus), x, y), p);
      }
    }
  }
  // A mode change can move the grid several rows between draws. Follow
  // improving winners until the lattice settles, bounding work on a jump.
  for (var step = 0; step < 6; step++) {
    let previous = pool.indices.x;
    pool = checkNeighbors(pool, p);
    if (chaos) { break; }
    if (previous != pool.indices.x) { continue; }
    // During a sweep, neighboring rows can slide several columns apart.
    // Check the row facing the pixel from the local winner, even when
    // both sites are outside the focus seed. Near the lens the ring
    // below already covers the first two columns on either side.
    let peripheral = lensDistance >= 1.5 * view.radius;
    if (fastSweep && view.blockSize <= 2.0) {
      let row = select(-1, 1, p.y >= sites[previous].center.y);
      let first = select(3, 2, peripheral);
      let last = select(6, 2, peripheral);
      for (var x = first; x <= last; x++) {
        consider(&pool, neighbor(previous, x, row), p);
        consider(&pool, neighbor(previous, -x, row), p);
      }
    }
    // Compressed rows near the lens can put the true winner on the far
    // side of a local minimum. Resume the walk if the outer ring wins.
    if (peripheral) {
      if (previous == pool.indices.x) { break; }
      continue;
    }
    for (var k = -2; k <= 2; k++) {
      consider(&pool, neighbor(previous, k, -2), p);
      consider(&pool, neighbor(previous, k, 2), p);
      if (abs(k) < 2) {
        consider(&pool, neighbor(previous, -2, k), p);
        consider(&pool, neighbor(previous, 2, k), p);
      }
    }
    if (previous == pool.indices.x) { break; }
  }
  return pool;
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

@fragment fn refine(@builtin(position) pixel: vec4f) -> Fragment {
  let q = project(pixel.xy);
  return shade(pixel.xy, q, refinePool(history, pixel.xy, q));
}

// Block history stores the candidates already. Write only the visible
// scene and optional Depth surface, without a full-size ID attachment.
struct BlockPixel {
  @location(0) color: vec4f,
  @location(1) edge: f32,
}

@fragment fn drawBlocks(@builtin(position) pixel: vec4f) -> BlockPixel {
  let q = project(pixel.xy);
  let frame = shade(pixel.xy, q, refinePool(history, pixel.xy, q));
  return BlockPixel(frame.color, frame.edge);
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
  let rounding = select(borderRadius(border), border, depth || crowding > 0.0);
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
  // Narrow the rim on crowded sites. Use the same distance for the
  // poster reveal, wall curvature and relief so their edges agree.
  if (crowding > 0.0) {
    let small = 1.0 - smoothstep(0.010, 0.028, rounding / view.scale);
    edge *= 1.0 + crowding * small * select(1.65, 5.0, depth);
  }
  let inset = (1.0 - view.softness) * view.border;
  let t = max(edge, 0.0) / max(1.0, sqrt(border * view.scale) * 0.044);
  let blend = select(smoothstep(inset, max(inset + 0.01, view.border), edge),
                     smoothstep(0.8, 1.2, t), chaos);
  // Covered pixels still report texture demand once per 4x4 block.
  let report = view.feedback > 0.0 && all((vec2u(pixel) & vec2u(3)) == vec2u(0));
  var color = view.background;
  // Depth still writes relief and pick IDs where the frame hides the image.
  if (select(blend > 0.0 || report, artworkVisible(edge), depth)) {
    let width = abs(site.posterWidth);
    var local = (p - site.posterCenter) / vec2f(width, width * 1.5);
    if (depth) { local = recessedPoster(local, edge, width); }
    let uv = 0.005 + 0.99 * (1.0 - abs(fract(local * 0.5 + 0.25) * 2.0 - 1.0));
    let size = width * view.pixelRatio.x / (1.0 - zoom);
    color = poster(site.id, uv, size, report);
    if (!depth) { color = blendPoster(site.id, uv, size, report, color); }
  }
  if (chaos) {
    let fade = view.fade * (1.0 - site.weight);
    color = mix(color, view.background, 0.5 * fade);
    return scenePixel(chaosColor(screen, color, t, blend), pool.indices, 0);
  }
  color = litPoster(color, winner, site, screen);
  if (depth) { return scenePixel(color, pool.indices, encodeSurface(edge / view.scale)); }
  color = mix(view.background, color, blend);
  if (view.debug > 0.0 && length(p - site.center) < 1.5) { color = vec3f(1, 0, 0); }
  return scenePixel(color, pool.indices, 0);
}
