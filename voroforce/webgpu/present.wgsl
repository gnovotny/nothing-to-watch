@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

// The reduced frame occupies the upper left of a native-size attachment.
// Clamp to the final texel center so filtering cannot touch the unused area.
@fragment fn present(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(image));
  let source = min(pixel.xy * (view.frameSize / size), view.frameSize - 0.5);
  return textureSampleLevel(image, filtering, source / size, 0);
}
