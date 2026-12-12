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

fn sourceTexel(pixel: vec2u) -> vec2u {
  if (foveated) { return vec2u(sourcePixel(vec2f(pixel) + 0.5)); }
  // Scale the pixel center exactly. At 2/3 scale a float reciprocal can
  // round an integer boundary down to the preceding row or column.
  return ((2u * pixel + 1u) * vec2u(view.frameSize)) / (2u * vec2u(canvasSize()));
}

@compute @workgroup_size(1) fn main() {
  let source = sourceTexel(request.xy);
  let indices = readHistory(image, vec2i(pickPixel(source)));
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
