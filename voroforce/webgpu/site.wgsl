struct Site {
  center: vec2f, weight: f32, id: u32,
  // Depth stores the rounding radius, negative for the focus neighborhood.
  // Mesh stores the shared upper left corner in posterCenter and the
  // lens magnification in border. Keep the site stride at 32 bytes.
  // In Depth a negative poster width marks a complete eight-site neighborhood.
  posterCenter: vec2f, border: f32, posterWidth: f32,
}
