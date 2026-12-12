// Depth uses all four IDs from all four blocks facing a corner. Keep one
// block as the seed and store only the extra distinct IDs at that corner.
@group(0) @binding(13) var extras: texture_2d<u32>;

fn absent(ids: vec4u, seen: vec4u) -> vec4<bool> {
  return (ids != seen.xxxx) & (ids != seen.yyyy) &
         (ids != seen.zzzz) & (ids != seen.wwww);
}

fn bits(mask: vec4<bool>) -> u32 {
  return dot(select(vec4u(0), vec4u(1, 2, 4, 8), mask), vec4u(1));
}

@fragment fn junction(@builtin(position) pixel: vec4f) -> @location(0) vec4u {
  let corner = vec2i(pixel.xy);
  let a = blockCandidates(history, corner);
  let h = blockCandidates(history, corner - vec2i(1, 0));
  let v = blockCandidates(history, corner - vec2i(0, 1));
  let d = blockCandidates(history, corner - 1);
  var flags = bits(absent(h, a)) +
         16u * bits(absent(v, a) & absent(v, h)) +
        256u * bits(absent(d, a) & absent(d, h) & absent(d, v));
  // One-based IDs leave zero for padding. An all-ones first component
  // signals overflow and asks the pixel to read the original blocks.
  if (countOneBits(flags) > 4u) { return vec4u(0xffffffffu); }
  var ids = vec4u(0);
  for (var k = 0u; k < 4u && flags != 0u; k++) {
    let bit = firstTrailingBit(flags);
    flags &= flags - 1u;
    let source = select(select(h, v, bit >= 4u), d, bit >= 8u);
    ids[k] = source[bit & 3u] + 1u;
  }
  return ids;
}

fn addExtra(pool: ptr<function, Pool>, id: u32, p: vec2f) -> bool {
  let i = id - 1u;
  if (i >= u32(view.count)) { return false; }
  let d = distanceToSite(i, p);
  let tied = any((*pool).d == vec4f(d));
  if (d < (*pool).d.w) { insertSite(pool, i, d); }
  return tied;
}

fn junctionPool(pixel: vec2f, p: vec2f) -> Pool {
  let position = pixel * view.inverseBlockSize;
  let block = vec2i(position);
  let side = select(vec2i(0), vec2i(1), fract(position) >= vec2f(0.5));
  let corner = block + side;
  let ids = textureLoad(extras, corner, 0);
  var pool = initialPool(blockCandidates(history, corner), p);
  // A different seed changes tie order. Replay the original merge for
  // ties so picks and rounded edges keep exactly the same ranked IDs.
  var tied = any(pool.d.xyz == pool.d.yzw);
  tied = addExtra(&pool, ids.x, p) | tied;
  tied = addExtra(&pool, ids.y, p) | tied;
  tied = addExtra(&pool, ids.z, p) | tied;
  tied = addExtra(&pool, ids.w, p) | tied;
  if (tied || ids.x == 0xffffffffu) {
    pool = mergeFacing(history, block, 2 * side - 1, p);
  }
  return checkNeighbors(pool, p);
}

@fragment fn drawCorners(@builtin(position) pixel: vec4f) -> BlockPixel {
  let q = project(pixel.xy);
  let frame = shade(pixel.xy, q, junctionPool(pixel.xy, q.point));
  return BlockPixel(frame.color, frame.edge);
}
