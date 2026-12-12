// One request returns four ordered indices and the motion needed for focus.
struct Pick {
  indices: vec4u,
  motion: array<vec4f, 5>,
  weights: vec4f,
}
@group(0) @binding(3) var image: texture_2d<u32>;
@group(0) @binding(4) var<storage, read> states: array<Cell>;
@group(0) @binding(5) var<uniform> request: vec4u;
@group(0) @binding(6) var<storage, read_write> result: Pick;

@group(0) @binding(7) var<storage, read> sites: array<Site>;

@compute @workgroup_size(1) fn main() {
  let source = sourcePixel(vec2f(request.xy) + 0.5);
  let indices = readHistory(image, vec2i(pickPixel(vec2u(source))));
  result.indices = indices;
  for (var k = 0; k < 4; k++) {
    if (indices[k] < arrayLength(&states)) {
      result.weights[k] = sites[indices[k]].weight;
      let cell = states[indices[k]];
      result.motion[k] = vec4f(cell.x, cell.y, cell.vx, cell.vy);
    }
  }
  if (request.z < arrayLength(&states)) {
    let cell = states[request.z];
    result.motion[4] = vec4f(cell.x, cell.y, cell.vx, cell.vy);
  }
}
