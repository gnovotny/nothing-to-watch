const maxHeight = 0.65;
const dipStart = 0.845;
const profileScale = 51.5;

fn profile(edge: f32) -> f32 {
  let h = max(edge, 0.0) * profileScale;
  // Reuse one exponential per height sample. The dip's weight is zero below
  // its start, so the shifted exponential needs no clamp there.
  let decay = exp(-2.0 * h);
  let squared = decay * decay;
  let rim = 1.0 - squared * squared;
  let dip = smoothstep(dipStart, 1.345, h) * (1.0 - decay * exp(2.0 * dipStart));
  return maxHeight * (rim - dip);
}

// Mesh stores the distance below the crest, signed so the two sides of
// the rim stay distinguishable after filtering in the same R16F texture.
fn meshSurface(edge: f32) -> f32 {
  let drop = maxHeight - profile(edge);
  return select(-drop, drop, edge * profileScale > dipStart);
}
