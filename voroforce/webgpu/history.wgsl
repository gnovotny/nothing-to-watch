// One-based indices reserve zero for empty history.
struct Fragment { @location(0) color: vec4f, @location(1) indices: vec4u }

fn scenePixel(color: vec4f, indices: vec4u) -> Fragment {
  return Fragment(color, indices + 1u);
}

fn readHistory(image: texture_2d<u32>, pixel: vec2i) -> vec4u {
  return textureLoad(image, pixel, 0) - 1u;
}
