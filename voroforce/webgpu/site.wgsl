struct Site {
  center: vec2f, weight: f32, id: u32,
  // Depth stores the rounding radius, negative for the focus neighborhood.
  // Other presets use the cell width. Keep the site stride at 32 bytes.
  posterCenter: vec2f, border: f32, posterWidth: f32,
}
