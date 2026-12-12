// The rasterized cell owns the hit. Rank adjacent sites only when picking,
// so the simulation still gets an ordered neighborhood without a history pass.
fn readHistory(imageIds: texture_2d<u32>, pixel: vec2i) -> vec4u {
  let id = textureLoad(imageIds, pixel, 0).x - 1u;
  if (id >= u32(view.count)) { return vec4u(0xffffffffu); }
  // With foveated Depth only the post pass is compact. IDs stay native.
  let extent = select(view.frameSize, canvasSize(), foveated);
  let p = (vec2f(pixel) + 0.5) * view.size / extent;
  let cols = i32(view.cols);
  var indices = vec4u(id, 0xffffffffu, 0xffffffffu, 0xffffffffu);
  var distances = vec4f(1e30);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let col = i32(id) % cols + x;
      let j = i32(id) + y * cols + x;
      if (col < 0 || col >= cols || j < 0 || j >= i32(view.count) || j == i32(id)) { continue; }
      let delta = sites[j].center - p;
      var d = dot(delta, delta);
      var candidate = u32(j);
      for (var k = 1; k <= 3; k++) {
        if (d < distances[k]) {
          let oldD = distances[k];
          let oldId = indices[k];
          distances[k] = d;
          indices[k] = candidate;
          d = oldD;
          candidate = oldId;
        }
      }
    }
  }
  return indices;
}
