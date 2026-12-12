// One-based indices reserve zero for empty history.
struct Fragment {
  @location(0) color: vec4f,
  @location(1) indices: vec4u,
  @location(2) edge: f32,
}

fn scenePixel(color: vec3f, indices: vec4u, edge: f32) -> Fragment {
  return Fragment(vec4f(color, 1), indices + 1u, edge);
}

fn readHistory(image: texture_2d<u32>, pixel: vec2i) -> vec4u {
  return textureLoad(image, pixel, 0) - 1u;
}
