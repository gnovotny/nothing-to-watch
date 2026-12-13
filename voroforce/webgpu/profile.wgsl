const maxHeight = 0.36;
const lipWidth = 0.009;
const wallWidth = 0.024;
const artworkStart = 0.014;
const artworkFull = 0.024;

// Signed distance below the crest. The narrow outer lip and the longer
// inner wall meet with zero slope. The wall levels out asymptotically
// so there is no second ridge where it meets the poster floor.
fn encodeSurface(edge: f32) -> f32 {
  let lip = clamp(1.0 - edge / lipWidth, 0.0, 1.0);
  let wall = max(0.0, edge - lipWidth) / wallWidth;
  let squared = wall * wall;
  return maxHeight * (squared / (1.0 + squared) - lip * lip * lip * lip * lip);
}
