// The lens expands the center while keeping radial distances monotonic.
fn projectMesh(p: vec2f) -> vec3f {
  let delta = p - view.center;
  let r = length(delta) / max(1.0, view.scale);
  // Modulate the reach, keeping the radial map increasing along each
  // direction. Ease out of the center so the focused artwork stays steady.
  // Fade back to the base grid outside the shoulder. Otherwise a small
  // turn near the center would swing even the most distant corners.
  let influence = smoothstep(0.0, 0.20, r) / (1.0 + 3.0 * r * r);
  let reach = mix(1.0, lensReach(delta), influence);
  let zoom = 2.6 * view.force / (1.0 + 5.0 * r / reach);
  let screen = p + delta * zoom;
  // Voronoi samples backwards from the screen. Push the shared corner
  // in the opposite direction, limiting travel near overlapping crests.
  let wave = sampleWake(screen);
  let radial = delta / max(1.0, length(delta));
  let drift = 0.014 * wave.xy - 0.006 * wave.z * radial;
  return vec3f(screen - view.scale * drift, 1.0 + zoom);
}

@compute @workgroup_size(128)
fn prepareMesh(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x;
  if (i >= u32(view.count)) { return; }
  let cols = u32(view.cols);
  let left = select(i, i - 1u, i % cols > 0u);
  let up = select(0u, cols, i >= cols);
  let p = positionAt(i);
  // Store the upper left corner once. All four incident tiles reference it.
  let corner = 0.25 * (p + positionAt(left) + positionAt(i-up) + positionAt(left-up));
  let weight = updateWeight(i, false);
  // Fit the next frame to the four corners around the focused tile.
  // Let the fit settle to neutral in Select, where crossing an edge
  // would otherwise tilt the entire magnified field.
  if (f32(i) == view.focus || (view.focus < 0.0 && i == 0u)) {
    let complete = view.focus >= 0.0 && left != i && (i+1u) % cols != 0u &&
                   up != 0u && i+cols+1u < u32(view.count) && view.force > 0.0;
    var offset = vec2f(0);
    var span = vec2f(1);
    if (complete) {
      let right = positionAt(i+1u);
      let down = positionAt(i+cols);
      let b = 0.25 * (p + right + positionAt(i-up) + positionAt(i-up+1u));
      let c = 0.25 * (p + down + positionAt(left) + positionAt(left+cols));
      let d = 0.25 * (p + right + down + positionAt(i+cols+1u));
      offset = 0.25 * (corner + b + c + d) - p;
      span = max(vec2f(1), max(abs(d-corner), abs(b-c)));
    }
    fitLens(i, offset, span, complete && view.ripple > 0.01);
  }
  let center = projectMesh(p);
  cache[i] = Site(center.xy, weight, siteState[i].id, projectMesh(corner).xy, center.z, 0);
}

struct MeshVertex {
  @builtin(position) position: vec4f,
  @location(0) uvq: vec3f,
  @location(1) @interpolate(flat) index: u32,
  @location(2) @interpolate(flat) width: f32,
  @location(3) @interpolate(flat) edgeScale: f32,
  // Atlas column, row, resident layer (-1 if missing) and filter width.
  @location(4) @interpolate(flat) tile: vec4f,
  @location(5) @interpolate(flat) verticalScale: f32,
  // Minimal frame fade start, end and artwork brightness.
  @location(6) @interpolate(flat) frame: vec3f,
}

fn meshCorner(col: u32, row: u32) -> vec2f {
  let cols = u32(view.cols);
  let rows = u32(ceil(view.count / view.cols));
  let i = row * cols + col;
  if (col < cols && i < u32(view.count)) { return sites[i].posterCenter; }
  // Extend the outside edges, including a partially occupied last row.
  let c = min(col, cols - 1u);
  let r = min(row, (u32(view.count) - 1u - c) / cols);
  let step = view.size / vec2f(f32(cols), f32(rows));
  return sites[r * cols + c].posterCenter + vec2f(vec2u(col - c, row - r)) * step;
}

fn cross2(a: vec2f, b: vec2f) -> f32 {
  return a.x * b.y - a.y * b.x;
}

@vertex fn meshVertex(@builtin(vertex_index) vertexId: u32,
                      @builtin(instance_index) i: u32) -> MeshVertex {
  let cols = u32(view.cols);
  let x = i % cols;
  let y = i / cols;
  let a = meshCorner(x, y);
  let b = meshCorner(x+1, y);
  let c = meshCorner(x, y+1);
  let d = meshCorner(x+1, y+1);
  // Choose projective weights so both diagonals meet at UV (0.5, 0.5).
  // Keep clip w constant for identical edge rasterization across tiles.
  let det = cross2(d-a, c-b);
  let t = vec2f(cross2(b-a, c-b), cross2(b-a, d-a)) / max(det, 0.0001);
  // Limit extreme perspective continuously so the artwork never snaps to affine UVs.
  let bounded = clamp(t, vec2f(0.16), vec2f(0.84));
  let weights = vec4f(1-bounded.x, 1-bounded.y, bounded.y, bounded.x);
  let uv = vec2f(vec2u(vertexId & 1u, vertexId >> 1u));
  let p = array(a, b, c, d)[vertexId];
  let clip = (2.0 * p / view.size - 1.0) * vec2f(1,-1);
  let span = 0.5 * (length(b-a) + length(d-c));
  // det is twice the tile area. Limit relief by the perpendicular thickness
  // of a sheared tile, while keeping its full span for poster detail.
  let height = 0.5 * (length(c-a) + length(d-b));
  let thickness = max(0.0, 0.5 * det) / max(0.001, max(height, 1.5 * span));
  let width = span * view.pixelRatio.x;
  // Small posters use one of two permanent atlases. Resolve the tile in
  // the vertex stage and keep the normal feedback path for missing layers.
  var edgeScale = min(span, thickness);
  var verticalScale = 1.5;
  var frame = vec3f(0);
  var tile = vec4f(-1);
  if (!depth) {
    // A long, oblique tile can still be only a few pixels thick.
    let size = 0.5 * (span + edgeScale) * view.pixelRatio.x;
    // Like Voronoi, measure the frame before lens magnification. Above
    // 100k cells, ease the frame back as lattice spacing shrinks.
    let crowded = max(0.0, 1.0 - sqrt(100000.0 / view.count));
    edgeScale *= (1.0 + crowded) / sites[i].border;
    // Tighten the soft band on large posters. Preserve the distant
    // grid's fade where the two opposing borders nearly meet.
    let large = smoothstep(2.0 * view.border, 6.0 * view.border, edgeScale);
    edgeScale *= 1.0 + 0.34 * large;
    // Blend border widths, which are inversely proportional to scale.
    // Keep some separation between rows even on tall, squeezed tiles.
    let aspect = max(1.5, height / max(span, 0.001));
    let fitted = aspect * (1.0 + 0.3 * large);
    verticalScale = 1.0 / mix(1.0 / 1.5, 1.0 / fitted, 0.5);
    // Blend the scene-space fade with a crisper inset proportional to
    // the poster. Interpolate the thresholds so there is only one edge.
    let inset = (0.043 + 0.07 * (1.0 - smoothstep(6, 35, width))) * edgeScale;
    let aa = 0.6 * edgeScale / max(1.0, width);
    let soft = vec2f(1.0 - view.softness, 1.0) * view.border;
    let compact = vec2f(inset - aa, inset + aa);
    let light = 0.26 + 0.74 * smoothstep(3, 55, width);
    frame = mix(vec3f(soft, 1.0), vec3f(compact, light), 0.45);
    let grid = select(view.low, view.mid, size > midStart);
    let id = sites[i].id;
    let layer = atlasLayer(id, grid);
    let loaded = resident[u32(grid.w) + layer] != 0u;
    tile = vec4f(atlasTile(id, grid), select(-1.0, f32(layer), loaded), size);
  }
  return MeshVertex(vec4f(clip, 0, 1), vec3f(uv, 1) / weights[vertexId], i,
                    width, edgeScale, tile, verticalScale, frame);
}

// 0 is square, 0.5 is the original rounded rectangle, 1 is the default.
override meshRounding: f32 = 1.0;

struct MeshPixel {
  @location(0) color: vec4f,
  @location(1) id: u32,
  @location(2) edge: f32,
}

@fragment fn meshFragment(v: MeshVertex) -> MeshPixel {
  let site = sites[v.index];
  let uv = v.uvq.xy / v.uvq.z;
  let width = v.width;
  // Round the corners first, then introduce the perspective-dependent
  // contour. These controls are constant for the entire pipeline.
  let corners = min(2.0 * meshRounding, 1.0);
  let curve = clamp(2.0 * meshRounding - 1.0, 0.0, meshRounding);
  let radius = mix(0.16 * corners, 0.37 - 0.32 / v.uvq.z, curve);
  // Bow the sides gently toward the corners without warping the poster.
  let offset = abs(uv - 0.5);
  let bow = vec2f(0.08, 0.12) * curve * offset.yx * offset.yx;
  let q = (offset - 0.5) * vec2f(1, v.verticalScale) + bow + radius;
  var interior = max(0.0, -max(q.x, q.y));
  if (depth) {
    // Blend the two inner slopes instead of switching the nearest wall
    // along a diagonal. Leave the rounded outer silhouette untouched.
    let sides = max(-q, vec2f(0));
    interior = sides.x * sides.y / max(length(sides), 0.00001);
  }
  let edge = radius - length(max(q, vec2f(0))) + interior;
  let report = view.feedback > 0.0 && all((vec2u(v.position.xy) & vec2u(3)) == vec2u(0));
  let distance = edge * v.edgeScale;
  // Maximum edge distance is half the tile thickness. Leave half
  // the rim as a margin for filtering.
  // On larger tiles, skip covered pixels with the same filtering and
  // feedback margin as Voronoi. Relief and picking still need every pixel.
  if (depth && (v.edgeScale < artworkStart * view.scale || !artworkVisible(distance))) {
    return MeshPixel(vec4f(0, 0, 0, 1), v.index + 1u, encodeSurface(distance / view.scale));
  }
  var st = uv;
  if (depth) { st = 0.5 + recessedPoster(uv - 0.5, distance, v.edgeScale); }
  st = clamp(st, vec2f(0.005), vec2f(0.995));
  var image: vec3f;
  let size = v.tile.w;
  if (!depth && size <= highStart && v.tile.z >= 0.0) {
    if (size > midStart) {
      image = sampleTile(mid, view.mid, v.tile.xy, st, u32(v.tile.z));
    } else {
      image = sampleTile(low, view.low, v.tile.xy, st, u32(v.tile.z));
    }
  } else {
    // Request the missing layer through the same path as larger posters.
    let requestWidth = select(size, width, depth || size > highStart);
    image = poster(site.id, st, requestWidth, report);
  }
  if (!depth) { image = blendPoster(site.id, st, size, report, image); }
  let screen = v.position.xy * (view.size / select(view.frameSize, canvasSize(), foveated));
  let media = litPoster(image, v.index, site, screen);
  if (depth) { return MeshPixel(vec4f(media, 1), v.index + 1u, encodeSurface(distance / view.scale)); }
  let mask = smoothstep(v.frame.x, max(v.frame.x + 0.01, v.frame.y), distance);
  let color = mix(view.background, media * v.frame.z, mask);
  return MeshPixel(vec4f(color, 1), v.index + 1u, 0);
}
