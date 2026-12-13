# There's nothing to watch...

The silver screen's heyday is arguably behind us. Luckily, we have
over a hundred years of cinema to fall back on.

[![Code licensed under MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Shaders licensed under CC BY-NC-SA 3.0](https://img.shields.io/badge/shaders-CC%20BY--NC--SA%203.0-lightgrey)](LICENSE)
[![Film data licensed under ODC-By 1.0](https://img.shields.io/badge/film%20data-ODC--By%201.0-green)](LICENSE)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6)](package.json)
[![React 19.1](https://img.shields.io/badge/React-19.1-61dafb)](package.json)
[![WebGPU and WebGL 2](https://img.shields.io/badge/rendering-WebGPU%20%2F%20WebGL%202-7952b3)](voroforce/)

[Browse the gallery](https://nothing-to-watch.port80.ch/) to explore tens of thousands of films by their posters.
The most popular films on TMDB sit at the center. The farther you move toward the edges,
the more likely you are to find something you've never heard of.

## Browsing

Select a poster to read the synopsis, open the film on IMDb or TMDB, or save it to your favorites.

- Use the arrow keys to move between posters.
- Press Enter or Space to switch views.
- Press Esc to close the current view.

## How it works

Each poster fills a cell in a Voronoi diagram. When you focus on a film, its cell grows
and the surrounding posters shift to make room.

[Voroforce](voroforce/) simulates that movement and draws the posters using WebGPU or WebGL 2.
The [React app](app/) handles the controls, film details and favorites. It uses Zustand for state.

## Run locally

With [Bun](https://bun.sh/) installed, run these commands from a fresh checkout.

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
