// The lens expands the center while keeping radial distances monotonic.
fn projectMesh(p: vec2f) -> vec2f {
  let delta = p - view.center;
  let r = length(delta) / max(1.0, view.scale);
  return p + delta * (2.6 * view.force / (1.0 + 5.0 * r));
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
  var weight = cache[i].weight * view.weightDecay;
  if (f32(i) == view.focus) { weight = view.weight; }
  cache[i] = Site(projectMesh(p), weight, ids[i], projectMesh(corner), 0, 0);
}

// Mesh Minimal blends the existing 4, 22 and 110 px wide artwork levels.
// Only sample two layers in the transition bands (in screen pixels).
const midStart = 8.5;
const midEnd = 10.0;
const highStart = 22.0;
const highEnd = 32.0;

struct MeshVertex {
  @builtin(position) position: vec4f,
  @location(0) uvq: vec3f,
  @location(1) @interpolate(flat) index: u32,
  @location(2) @interpolate(flat) width: f32,
  @location(3) @interpolate(flat) edgeScale: f32,
  // Atlas column, row, resident layer (-1 if missing) and filter width.
  @location(4) @interpolate(flat) tile: vec4f,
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
  var tile = vec4f(-1);
  if (!depth) {
    // A long, oblique tile can still be only a few pixels thick.
    let size = 0.5 * (span + min(span, thickness)) * view.pixelRatio.x;
    let grid = select(view.low, view.mid, size > midStart);
    let id = sites[i].id;
    let layer = atlasLayer(id, grid);
    let loaded = resident[u32(grid.w) + layer] != 0u;
    tile = vec4f(atlasTile(id, grid), select(-1.0, f32(layer), loaded), size);
  }
  return MeshVertex(vec4f(clip, 0, 1), vec3f(uv, 1) / weights[vertexId], i,
                    width, min(span, thickness), tile);
}

struct MeshPixel {
  @location(0) color: vec4f,
  @location(1) id: u32,
  @location(2) edge: f32,
}

@fragment fn meshFragment(v: MeshVertex) -> MeshPixel {
  let site = sites[v.index];
  let uv = v.uvq.xy / v.uvq.z;
  let width = v.width;
  let q = (abs(uv - 0.5) - 0.5) * vec2f(1, 1.5) + 0.16;
  let edge = 0.16 - length(max(q, vec2f(0))) - min(max(q.x, q.y), 0.0);
  let aa = max(0.001, 0.6 * fwidth(edge));
  let inset = 0.043 + 0.07 * (1.0 - smoothstep(6, 35, width));
  let mask = smoothstep(inset - aa, inset + aa, edge);
  let report = view.feedback > 0.0 && all((vec2u(v.position.xy) & vec2u(3)) == vec2u(0));
  let distance = edge * v.edgeScale;
  // Artwork starts at 0.02 * scale. The maximum edge distance is half
  // the tile thickness. Leave half the rim as a margin for filtering.
  if (depth && v.edgeScale < 0.02 * view.scale) {
    return MeshPixel(vec4f(0, 0, 0, 1), v.index + 1u, encodeSurface(distance / view.scale));
  }
  let st = clamp(uv, vec2f(0.005), vec2f(0.995));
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
    let fallback = select(midThreshold, highThreshold, size > midStart);
    let requestWidth = select(fallback, width, depth || size > highStart);
    image = poster(site.id, st, requestWidth, report, distance);
  }
  if (!depth && size > midStart && size < midEnd) {
    let l = atlasLayer(site.id, view.low);
    if (lookup(view.low, l, report, false) != 0u) {
      let coarse = atlas(low, view.low, site.id, st, l);
      image = mix(coarse, image, smoothstep(midStart, midEnd, size));
    }
  }
  if (!depth && size > highStart && size < highEnd) {
    let m = atlasLayer(site.id, view.mid);
    if (lookup(view.mid, m, report, false) != 0u) {
      let coarse = atlas(mid, view.mid, site.id, st, m);
      image = mix(coarse, image, smoothstep(highStart, highEnd, size));
    }
  }
  let light = 0.26 + 0.74 * smoothstep(3, 55, width);
  let media = duotone(image, 0.75 * view.fade * (1.0 - site.weight));
  if (depth) { return MeshPixel(vec4f(media, 1), v.index + 1u, encodeSurface(distance / view.scale)); }
  let bevel = smoothstep(0.0, 0.03, edge) * (1.0 - smoothstep(0.03, 0.08, edge));
  let rim = vec3f(0.06,0.08,0.12) * bevel * (1.0 - uv.y);
  let color = mix(view.background + rim, media * light, mask);
  return MeshPixel(vec4f(color, 1), v.index + 1u, 0);
}
