// One request returns four ordered indices and the motion needed for focus.
struct Pick {
  indices: vec4u,
  motion: array<vec4f, 7>,
  weights: vec4f,
}
@group(0) @binding(3) var image: texture_2d<u32>;
@group(0) @binding(4) var<storage, read> states: array<Cell>;
@group(0) @binding(5) var<uniform> request: vec4u;
@group(0) @binding(6) var<storage, read_write> result: Pick;

@group(0) @binding(7) var<storage, read> sites: array<Site>;

fn sourceTexel(pixel: vec2u) -> vec2u {
  if (foveated) { return vec2u(sourcePixel(vec2f(pixel) + 0.5)); }
  // Scale the pixel center exactly. At 2/3 scale a float reciprocal can
  // round an integer boundary down to the preceding row or column.
  return ((2u * pixel + 1u) * vec2u(view.frameSize)) / (2u * vec2u(canvasSize()));
}

fn pickAt(pixel: vec2u) -> vec4u {
  return readHistory(image, vec2i(pickPixel(sourceTexel(pixel))));
}

// Only probe a contested border. Sample in native pixels before applying
// resolution scaling and Depth projection, just like an exact click.
fn hover(indices: vec4u) -> vec4u {
  if (request.w == 0u || view.focus < 0.0 || indices.x >= u32(view.count)) { return indices; }
  let focus = u32(view.focus);
  if (focus == indices.x || all(indices.yzw != vec3u(focus))) { return indices; }
  let r = i32(request.w);
  let offsets = array<vec2i, 4>(vec2i(r, 0), vec2i(-r, 0), vec2i(0, r), vec2i(0, -r));
  for (var i = 0; i < 4; i++) {
    let p = clamp(vec2i(request.xy) + offsets[i], vec2i(0), vec2i(canvasSize()) - 1);
    if (pickAt(vec2u(p)).x == focus) {
      // Keep the real winner second for the force simulation.
      if (indices.y == focus) { return indices.yxzw; }
      if (indices.z == focus) { return indices.zxyw; }
      return indices.wxyz;
    }
  }
  return indices;
}

@compute @workgroup_size(1) fn main() {
  let indices = hover(pickAt(request.xy));
  result.indices = indices;
  // The floating film info follows the cells above and below the winner.
  // Neither is guaranteed to be among the four nearest sites.
  let cols = u32(view.cols);
  let tracked = array<u32, 7>(indices.x, indices.y, indices.z, indices.w,
    request.z, indices.x - cols, indices.x + cols);
  for (var k = 0u; k < 7u; k++) {
    let i = tracked[k];
    if (i >= arrayLength(&states)) { continue; }
    if (k < 4u) { result.weights[k] = sites[i].weight; }
    let cell = states[i];
    result.motion[k] = vec4f(cell.x, cell.y, cell.vx, cell.vy);
  }
}
