# There's nothing to watch...

The silver screen's heyday is arguably behind us. Luckily, we have
over a hundred years of cinema to fall back on.

[![Code licensed under MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Shaders licensed under CC BY-NC-SA 3.0](https://img.shields.io/badge/shaders-CC%20BY--NC--SA%203.0-lightgrey)](LICENSE)
[![Film data licensed under ODC-By 1.0](https://img.shields.io/badge/film%20data-ODC--By%201.0-green)](LICENSE)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6)](package.json)
[![React 19.1](https://img.shields.io/badge/React-19.1-61dafb)](package.json)
[![WebGPU and WebGL 2](https://img.shields.io/badge/rendering-WebGPU%20%2F%20WebGL%202-7952b3)](voroforce/)

An experimental WebGPU and WebGL2 gallery that visualizes tens of thousands of film posters in an interactive force-directed voronoi diagram.

[Live gallery](https://nothing-to-watch.port80.ch/)

## December 2026 Slop Update

The `main` branch remains a snapshot from before the “AI slop era”.
The latest version lives on `slop`.

- **WebGPU** now handles the force simulation, rendering and picking for Minimal,
  Depth and Chaos. WebGL 2 is still available as a fallback.
- **Mesh** gives Minimal and Depth a second geometry option. Posters form a grid
  of quads that bend with the simulation while keeping the same neighbors.
- **Motion** feels steadier near poster edges. The lens stretches through turns
  and settles with less wobble. Mouse drags no longer trigger clicks, and touch
  controls distinguish taps, drags and pinches.
- **Depth** now lights the curved surface of the lens and the raised poster rims.
  Optional ripples in Minimal and Depth leave a wake that follows the gesture.
- **Performance** improves on large displays by lowering resolution during motion
  and restoring full detail at rest. On supported Voronoi paths, the browser
  scales the frame, saving a full-screen GPU pass.

In a 4K Depth test with 100,000 Voronoi cells, switching from WebGPU to browser
scaling for 1080p motion frames cut average GPU render time from 5.12 to 4.11 ms
in Chrome on a Radeon 780M. This excludes browser compositing.

## How it works

[Voroforce](voroforce/) separates the force simulation from the geometry it draws.
The same lattice of moving points can drive a weighted Voronoi diagram or a mesh
of connected quads. The [WebGPU backend](voroforce/webgpu/) runs both simulation
and rendering on the GPU. WebGL 2 remains available as a fallback.

### Force simulation

Each poster has a position, velocity and rest position. A [compute shader](voroforce/webgpu/lattice.wgsl)
updates one point per invocation. It combines local spring forces, radial repulsion
and a pull toward the rest position, then applies damping. Each invocation reads
from the previous state and writes to a separate buffer, so neighboring points
can update in parallel.

### Geometry and shading

- **Voronoi** uses a [weighted distance function](voroforce/webgpu/refinement.wgsl)
  to determine which poster owns each pixel. The renderer keeps the four closest
  candidates from the previous frame, recalculates their distances and tests
  candidates from nearby pixels. This avoids searching the entire lattice per pixel.
- **Mesh** computes each [shared corner](voroforce/webgpu/mesh.wgsl) once by averaging
  four neighboring points. The GPU then draws one instanced quad per poster.
- **Depth** adds a second pass to either geometry. It treats the distance to cell
  edges as a height field and [traces rays through it](voroforce/webgpu/trace.wgsl)
  to render raised borders and parallax.

### Textures and picking

Poster images are stored at multiple resolutions in
texture atlases. Shaders flag the high-resolution layers they need in a bitset.
The [poster loader](voroforce/webgpu/posters.js) reads it asynchronously and loads those layers on demand.

[Picking](voroforce/webgpu/picking.js) uses data from the displayed frame.
In Voronoi mode, a compute shader maps the pointer to the render resolution
and checks the stored candidates. The Depth pass and the picker share the same
ray tracing code so both account for the displacement of the surface.

## Run locally

Use [Bun](https://bun.sh/) or a package manager of your choice. The examples use Bun.

```sh
git clone --branch slop https://github.com/gnovotny/nothing-to-watch.git
cd nothing-to-watch
bun install
cp .env.local.example .env.local
bun dev
```

Open [localhost:3000](http://localhost:3000). The repo includes a sample of the film collection.

The sample lives in `public/media` (posters) and `public/json` (film details).
You can change both paths in `.env.local`.

| Command | Purpose |
| --- | --- |
| `bun run test --run` | Run the unit tests once |
| `bun run build` | Check types and build for production |
| `bun run preview` | Serve the production build locally |

## Data and licenses

Film data comes from the [TMDB Movies Dataset on Kaggle](https://www.kaggle.com/datasets/asaniczka/tmdb-movies-dataset-2023-930k-movies/data).

The MIT license covers the code except for shaders (CC BY-NC-SA 3.0).
Film data and images are covered by ODC-By 1.0. See [LICENSE](LICENSE) for details.
