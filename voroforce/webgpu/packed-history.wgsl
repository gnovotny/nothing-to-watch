// Four 18-bit indices fit in an RGBA16 texture and one extra byte per pixel.
@group(0) @binding(9) var highBits: texture_2d<u32>;

struct Fragment {
  @location(0) color: vec4f,
  @location(1) low: vec4u,
  @location(2) high: u32,
  @location(3) edge: f32,
}

fn scenePixel(color: vec3f, indices: vec4u, edge: f32) -> Fragment {
  let ids = indices + 1u;
  let top = ids >> vec4u(16);
  let bits = top.x | (top.y << 2u) | (top.z << 4u) | (top.w << 6u);
  return Fragment(vec4f(color, 1), ids & vec4u(0xffff), bits, edge);
}

fn readHistory(image: texture_2d<u32>, pixel: vec2i) -> vec4u {
  let bits = textureLoad(highBits, pixel, 0).x;
  let top = (vec4u(bits) << vec4u(16, 14, 12, 10)) & vec4u(0x30000);
  return (textureLoad(image, pixel, 0) | top) - 1u;
}
