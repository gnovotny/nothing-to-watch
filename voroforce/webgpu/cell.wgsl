// Direct rendering only needs motion. The WebGL bridge also tracks push state.
struct Cell {
  @align(16) x: f32, y: f32, vx: f32, vy: f32,
}

fn updatedCell(p: vec2f, v: vec2f, pushed: bool) -> Cell {
  return Cell(p.x, p.y, v.x, v.y);
}
