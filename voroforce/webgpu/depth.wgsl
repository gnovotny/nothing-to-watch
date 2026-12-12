@group(0) @binding(3) var colors: texture_2d<f32>;

@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let hit = trace(pixel.xy);
  let scale = hit.scale;
  let limit = hit.limit;
  let relief = hit.relief;
  let ray = hit.ray;
  let dx = vec2f(0.0025 * scale.x, 0.0);
  let dy = vec2f(0.0, 0.0025 * scale.y);
  let slope = vec2f(height(hit.uv - dx, limit) - height(hit.uv + dx, limit),
                    height(hit.uv - dy, limit) - height(hit.uv + dy, limit));
  let screen = hit.uv * (0.5 * view.size.y) / scale;
  let wave = sampleWake(screen).xy;
  let tilt = wave * 0.0008;
  // Convert screen derivatives of the broad dome to the same units as
  // the bevel samples. Peripheral pixels can span two native pixels.
  var spacing = view.size / view.frameSize;
  if (foveated) {
    let point = expand(pixel.xy);
    spacing = vec2f(dpdx(point.x), dpdy(point.y)) * view.size / canvasSize();
  }
  let dome = -vec2f(dpdx(hit.lift), dpdy(hit.lift)) * (0.5 * view.size.y) / spacing;
  let bevel = vec3f(slope * relief + tilt, -0.005);
  let normal = normalize(bevel + vec3f(dome * 0.005, 0.0));
  let uv = hitUV(hit);
  let edge = hit.edge;
  // Fade the artwork into the frame where the inner slope turns away.
  // Otherwise the rim light amplifies a thin strip of compressed poster color.
  let back = max(dot(normalize(bevel).xy, ray.xy), 0.0);
  let bounds = vec2f(encodeSurface(0.02), encodeSurface(0.0225));
  // Direct projection leaves more artwork visible along the inside wall.
  let fade = select(vec2f(0.02, 0.1), vec2f(0.08, 0.30), analyticDepth);
  let blend = smoothstep(bounds.x, bounds.y, edge) * (1.0 - smoothstep(fade.x, fade.y, back));
  var color = vec3f(0.05);
  if (blend > 0.0) {
    let sample = textureSampleLevel(colors, filtering, uv, 0);
    color = mix(color, sample.rgb, blend);
  }
  // Keep the center of each poster readable. Tint only the sloped rims.
  let facing = clamp(dot(normal, -ray), 0.0, 1.0);
  let fresnel = pow(1.0 - facing, 4.0);
  // Keep the warm reflection on the frame as the poster comes into view.
  let reflection = select(back, back * (1.0 - 0.86 * blend), analyticDepth);
  let rim = relief * (vec3f(0, 1.5, 5) * fresnel + vec3f(24, 1.5, 1) * reflection);
  let shadow = min(1.6 * pow(surfaceHeight(edge) + 0.02, 0.8), 1.0);
  let shine = pow(facing, 8.0) * (1.0 + normal.z);
  // Soft directional light keeps detail on the shaded side of the basin.
  let key = dot(normal.xy, vec2f(0.6, 0.8));
  let diffuse = 0.68 + key * (0.42 + 0.14 * key);
  let ambient = diffuse * smoothstep(-1.0, 1.0, -normal.z);
  let lighting = mix(shadow, 1.0, blend) * ambient;
  // Catch the light on the curved frame without washing out the artwork.
  let glint = max(0.0, 0.8 * key - 0.6 * normal.z);
  // A passing crest catches the rim facing it. Keep the glint off the
  // artwork and let it vanish with the local wave slope.
  let catchLight = max(0.0, dot(normal.xy, wave));
  let travelling = 0.36 * catchLight * catchLight * (-normal.z);
  let frameLight = (0.08 * pow(glint, 12.0) + travelling) * relief * (1.0 - blend) * shadow;
  let lit = (color * (1.0 + rim) + 0.4 * shine) * lighting + vec3f(0.75, 0.86, 1.0) * frameLight;
  // Ease bright reflections toward white without dimming the poster underneath.
  let knee = max(color * lighting, vec3f(0.75));
  let excess = max(lit - knee, vec3f(0.0));
  let mapped = lit - excess * excess / (max(1.0 - knee, vec3f(0.001)) + excess);
  return vec4f(pow(mapped, vec3f(0.77)), 1);
}
