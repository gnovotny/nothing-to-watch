@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

override sharpenFocus: bool = false;

@fragment fn present(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(image));
  let source = sourcePixel(pixel.xy);
  let center = textureSampleLevel(image, filtering, source / size, 0);
  if (!sharpenFocus) { return center; }

  // Follow the same lens center as the Depth trace. Keep the distant grid
  // free of sharpening so its thin ridges stay smooth during motion.
  let canvas = canvasSize();
  let focus = mix(0.5 * canvas, view.center * view.pixelRatio, 0.85);
  let radius = length(pixel.xy - focus) / canvas.y;
  if (radius >= 0.28) { return center; }

  // A smaller quality level can occupy only part of the texture. Keep all
  // samples inside the active rectangle, including at the right and bottom.
  let hi = view.frameSize - 0.5;
  let dx = vec2f(1, 0);
  let dy = vec2f(0, 1);
  let neighbors = textureSampleLevel(image, filtering, min(source + dx, hi) / size, 0)
                + textureSampleLevel(image, filtering, min(source + dy, hi) / size, 0)
                + textureSampleLevel(image, filtering, (source - dx) / size, 0)
                + textureSampleLevel(image, filtering, (source - dy) / size, 0);
  // Limit contrast at hard transitions such as bright text on a dark poster.
  let detail = clamp(0.6 * (center - 0.25 * neighbors), vec4f(-0.055), vec4f(0.055));
  return center + detail * (1.0 - smoothstep(0.15, 0.28, radius));
}
