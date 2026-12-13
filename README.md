<a href="https://github.com/gnovotny/karst"><img src="https://github.com/gnovotny/nothing-to-watch/raw/slop/.github/readme/karst.svg" width="100%" height="136" align="top" alt="Latest project · Karst — An experimental AI builder for reshaping running apps."></a>

# There's _still_ nothing to watch...

An unnecessarily elaborate way to browse 50,000 films and still find nothing to watch.

[Voroforce](voroforce/) turns the posters into an interactive, force-directed Voronoi diagram or a flexible mesh.
The gallery runs on WebGPU with WebGL 2 as a fallback.

[![Code licensed under MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Shaders licensed under CC BY-NC-SA 3.0](https://img.shields.io/badge/shaders-CC%20BY--NC--SA%203.0-lightgrey)](LICENSE)
[![Film data licensed under ODC-By 1.0](https://img.shields.io/badge/film%20data-ODC--By%201.0-green)](LICENSE)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6)](package.json)
[![React 19.1](https://img.shields.io/badge/React-19.1-61dafb)](package.json)
[![WebGPU and WebGL 2](https://img.shields.io/badge/rendering-WebGPU%20%2F%20WebGL%202-7952b3)](voroforce/)

### [Live gallery](https://nothing-to-watch.port80.ch/)

## December 2026 Slop Update

The `main` branch remains a snapshot from before the Slop era. The latest version lives on the
[`slop` branch](https://github.com/gnovotny/nothing-to-watch/tree/slop).

The amount of effort invested in making it slightly more pleasant to find nothing to watch has gotten somewhat out of hand.

- **WebGPU** now handles the force simulation, rendering and picking in Minimal and Depth. WebGL 2 remains available
  as a fallback and powers Chaos.
- **Mesh** gives Minimal and Depth a more regular, less organic look. Each poster keeps the same neighbors as the
  grid bends. This also makes the scene cheaper to draw, especially at high resolutions.
- **Voronoi** tracks cell boundaries more reliably when the lens squeezes posters together or you change direction
  quickly. That means fewer missing cells and fewer flashes of the wrong poster.
- **Motion and lighting** follow your gestures. The lens stretches through turns and the raised rims in Depth
  catch the light as a ripple passes. Most of these effects require WebGPU.
- **Controls** make it easier to move between adjacent posters. You can tap the arrow keys in quick succession
  without losing your place. Drags no longer trigger clicks, and touch controls distinguish taps, drags and pinches.
- **Performance** improved even before the WebGPU port. In a [native 4K test](https://github.com/gnovotny/nothing-to-watch/blob/slop/scripts/benchmark-history.md)
  with 50,000 cells in Depth Preview (Linux, Chrome, Radeon 780M), WebGL went from **24 to 53
  updates per second**. Both WebGPU modes reached the test's 60 Hz ceiling. WebGPU Voronoi used **68% less
  renderer CPU time per update** than optimized WebGL.

In [another test](https://github.com/gnovotny/nothing-to-watch/blob/slop/PERF.md), WebGPU rendered **two million cells** in Minimal Mesh at 1080p on the same Radeon 780M.
You can override the cell count in the URL. [Try one million cells](https://nothing-to-watch.port80.ch/?renderer=webgpu&preset=minimal&geometry=mesh&cells=1000000).
The films repeat, so your odds of finding something to watch remain unchanged.

### One film, four ways to look at it

All four screenshots show the same film in Select mode with 50,000 cells.

| Preset | Voronoi | Mesh |
| --- | --- | --- |
| **Minimal** | ![Minimal with Voronoi cells](https://github.com/gnovotny/nothing-to-watch/raw/slop/.github/readme/minimal-voronoi.jpg) | ![Minimal with a flexible mesh](https://github.com/gnovotny/nothing-to-watch/raw/slop/.github/readme/minimal-mesh.jpg) |
| **Depth** | ![Depth with raised Voronoi rims](https://github.com/gnovotny/nothing-to-watch/raw/slop/.github/readme/depth-voronoi.jpg) | ![Depth with raised mesh rims](https://github.com/gnovotny/nothing-to-watch/raw/slop/.github/readme/depth-mesh.jpg) |

## Controls

| Input | Action |
| --- | --- |
| Move the mouse | Browse posters |
| Click a poster | Select it. Click it again to return to Preview. |
| Scroll or pinch | Zoom in or out |
| Shake the mouse in Preview | Freeze focus. Move back over the focused poster to resume. |
| Arrow keys | Move focus to a neighboring poster |
| Enter or Space | Switch between Preview and Select |
| Escape | Close the current panel or go back |

## How it works

A typical gallery only needs to draw the posters that fit on one screen. Here, that can be the entire collection.
The poster under the pointer can be hundreds of pixels tall. A few rows away, a film gets just a handful of pixels.

[Voroforce](voroforce/) separates the force simulation from the geometry it draws. The same lattice of moving points
can drive a weighted Voronoi diagram or a mesh of connected quads.

### Force simulation

Each poster has a position, velocity and rest position. A [compute shader](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/lattice.wgsl)
updates one point per invocation. It combines local spring forces, radial repulsion and a pull toward the rest position,
then applies damping. Each invocation reads from the previous state and writes to a separate buffer, so neighboring
points can update in parallel.

### Geometry and shading

- **Voronoi** uses a [weighted distance function](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/refinement.wgsl)
  to determine which poster owns each pixel. The renderer keeps the four closest candidates from the previous frame,
  recalculates their distances and tests candidates from nearby pixels. This avoids searching the entire lattice per
  pixel. At 100,000 cells, [packing the four IDs](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/packed-history.wgsl) cuts storage for this
  history from 16 to 9 bytes per pixel.
- **Mesh** computes each [shared corner](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/mesh.wgsl) once by averaging four neighboring points. The GPU
  then draws one instanced quad per poster.
- **Depth** adds a second pass to either geometry. It treats the distance to cell edges as a height field
  and [traces rays through it](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/trace.wgsl)
  to render raised borders and parallax.

### Motion and visual effects

The [lens](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/lens-spring.js) stretches in the direction of travel and rebounds when you stop.
A separate [wave simulation](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/wake.wgsl) sends ripples around the sides of the bulge.
In Depth, those waves tilt the surface and shift the reflections along the poster rims. When you pause in
Preview, the grid keeps breathing and a soft light moves across the surrounding posters.

### Adaptive rendering

On large displays, the renderer can reduce resolution during motion and return to full detail at rest.
Some modes keep the area around the pointer sharp while drawing the edges at a lower resolution.

In a [4K Depth benchmark](https://github.com/gnovotny/nothing-to-watch/blob/slop/scripts/benchmark-geometry.js), Chrome rendered 100,000 Voronoi cells on a Radeon 780M.
Letting the browser upscale 1080p motion frames saved a full-screen WebGPU pass.
Average GPU render time fell from **5.31 ms to 4.14 ms** across two 90-frame runs per method.
These timings exclude browser compositing.

### Textures and picking

Poster images are stored at multiple resolutions in texture atlases. The smallest versions are just 4 × 6 pixels.
Shaders flag the high-resolution layers they need in a bitset. The [poster loader](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/posters.js)
reads it asynchronously and loads those layers on demand.

[Picking](https://github.com/gnovotny/nothing-to-watch/blob/slop/voroforce/webgpu/picking.js) uses data from the displayed frame. In Voronoi mode, a compute shader maps the
pointer to the render resolution and checks the stored candidates. Mesh reads the ID of the poster drawn at that
pixel. Depth uses the same surface projection for rendering and picking, so clicks follow the curved artwork.

## Run locally

Use [Bun](https://bun.sh/) or a package manager of your choice. The examples use Bun.

```sh
git clone --branch slop https://github.com/gnovotny/nothing-to-watch.git
cd nothing-to-watch
bun install
cp .env.local.example .env.local
bun dev
```

Open [localhost:3000](http://localhost:3000). The repository includes a sample of the collection in
[`public/media`](public/media/) (posters) and [`public/json`](public/json/) (film details).
The sample repeats to fill the grid. You can change both paths in `.env.local`.

| Command              | Purpose                              |
|----------------------|--------------------------------------|
| `bun run test --run` | Run the unit tests once              |
| `bun run build`      | Check types and build for production |
| `bun run preview`    | Serve the production build locally   |

## Data and licenses

Film data comes from
the [TMDB Movies Dataset on Kaggle](https://www.kaggle.com/datasets/asaniczka/tmdb-movies-dataset-2023-930k-movies/data).

The MIT license covers the code except for shaders (CC BY-NC-SA 3.0). Film data and images are covered by ODC-By 1.0.
See [LICENSE](LICENSE) for details.
