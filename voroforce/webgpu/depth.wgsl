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
  let back = max(dot(normalize(bevel).xy, ray.xy), 0.0);
  let bounds = vec2f(encodeSurface(artworkStart), encodeSurface(artworkFull));
  let inner = smoothstep(bounds.x, bounds.y, edge);
  // Slope along the ray times lateral travel per unit depth. At one,
  // the projected wall folds and a strip of artwork collapses to a seam.
  // Direct projection has no such fold, so keep its grazing-angle fade.
  let compression = dot(bevel.xy, ray.xy) / (0.005 * ray.z);
  let hidden = select(smoothstep(0.16, 0.85, compression),
                      smoothstep(0.08, 0.30, back), analyticDepth);
  let blend = inner * (1.0 - hidden);
  var color = vec3f(0.05);
  if (blend > 0.0) {
    let sample = textureSampleLevel(colors, filtering, uv, 0);
    color = mix(color, sample.rgb, blend);
  }
  // Keep the center of each poster readable. Tint only the sloped rims.
  let facing = clamp(dot(normal, -ray), 0.0, 1.0);
  let fresnel = pow(1.0 - facing, 4.0);
  let frame = 1.0 - blend;
  let crest = clamp(surfaceHeight(edge) / maxHeight, 0.0, 1.0);
  let shadow = crest * (1.4 - 0.4 * crest);
  // The upper left is open to a broad cool light. A dimmer bounce
  // reaches the opposite wall. Keep the floor neutral under the artwork.
  let key = dot(normal.xy, vec2f(-0.55, -0.835));
  let diffuse = 0.68 + key * (0.42 + 0.14 * key);
  let ambient = diffuse * smoothstep(-1.0, 1.0, -normal.z);
  let lighting = mix(shadow, 1.0, blend) * ambient;
  let shine = pow(facing, 8.0) * (1.0 + normal.z);
  let cool = vec3f(0.46, 0.72, 1.0);
  let warm = vec3f(1.0, 0.61, 0.36);
  let sky = max(0.0, 0.84 * key - 0.54 * normal.z);
  let bounce = max(0.0, -0.70 * key - 0.71 * normal.z);
  let reflected = pow(bounce, 6.0);
  // Let the raised lip catch light along its length. Reduce contrast
  // on compressed, distant rims where a glint can be just one pixel.
  let crown = crest * crest;
  let reflection = cool * (0.34 * pow(sky, 8.0) + 0.23 * fresnel + 0.18 * crown * max(0.0, key))
                 + warm * (0.14 * reflected + 0.14 * back + 0.10 * crown * max(0.0, -key));
  let exposure = relief * (0.46 + 1.2 * relief);
  // The inner wall reflects the sky back into the recess. Let artwork
  // show through it and keep front-facing poster centers clear.
  let glaze = blend * (1.0 + normal.z) * reflected;
  // A passing crest catches the rim facing it. Keep the glint off the
  // artwork and let it vanish with the local wave slope.
  let catchLight = max(0.0, dot(normal.xy, wave));
  let travelling = 0.36 * catchLight * catchLight * (-normal.z);
  var frameLight = (reflection * exposure + cool * travelling * relief) * frame * shadow;
  if (!analyticDepth) {
    // The ray can jump from the crest to the floor while the steep wall
    // still masks the artwork. Replace the missing light with a neutral
    // bounce, never amplifying the compressed texels at the seam.
    let wall = (inner - blend) * (1.0 - shadow);
    let fill = vec3f(0.068, 0.078, 0.095) * ambient + 0.018 * relief;
    frameLight += fill * wall;
  }
  if (view.idleLight.z > 0.0) {
    let grazing = max(0.0, dot(normal.xy, view.idleLight.xy));
    frameLight += cool * ((0.15 + 0.85 * grazing * grazing) * idleLightAt(screen) * relief * frame * shadow);
  }
  let lit = (color + 0.4 * shine) * lighting + frameLight
          + (color + 0.17) * cool * glaze * relief * 2.6;
  // Ease bright reflections toward white without dimming the poster underneath.
  // Below the minimum knee every channel has zero excess. Skip the
  // three divisions for pixels outside the brightest reflections.
  var mapped = lit;
  if (any(lit > vec3f(0.75))) {
    let knee = max(color * lighting, vec3f(0.75));
    let excess = max(lit - knee, vec3f(0.0));
    mapped = lit - excess * excess / (max(1.0 - knee, vec3f(0.001)) + excess);
  }
  return vec4f(pow(mapped, vec3f(0.77)), 1);
}
