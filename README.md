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

## How it works

The [React app](app/) manages film data and settings with Zustand.
[Voroforce](voroforce/) is the custom engine that runs the force simulation and renders the gallery.

The simulation moves one point per poster. In Voronoi mode, the renderer assigns each
pixel to the nearest point. That gives each poster its shape without having to build
a polygon for every film.

The [WebGPU renderer](voroforce/webgpu/) keeps the simulation and rendering on the GPU.
It also uses the rendered cell IDs to identify the poster at any pixel.
WebGL 2 serves as the fallback.

## Run locally

Use [Bun](https://bun.sh/) or a package manager of your choice. The examples use Bun.

```sh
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
