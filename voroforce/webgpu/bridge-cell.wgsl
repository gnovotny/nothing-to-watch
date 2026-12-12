// Scalar fields keep the temporary WebGL readback tightly packed (20 bytes).
struct Cell {
  x: f32, y: f32, vx: f32, vy: f32, pushed: f32,
}

fn updatedCell(p: vec2f, v: vec2f, pushed: bool) -> Cell {
  return Cell(p.x, p.y, v.x, v.y, select(0.0, 1.0, pushed));
}
