struct Site {
  center: vec2f, weight: f32, id: u32,
  // Depth stores the rounding radius, negative for the focus neighborhood.
  // Mesh uses posterCenter for the shared upper left corner and leaves
  // the last two fields unused. Keep the site stride at 32 bytes.
  posterCenter: vec2f, border: f32, posterWidth: f32,
}
