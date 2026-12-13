# Renderer performance in December 2026

Linux, Chrome 158 in headless mode with GPU acceleration, Ryzen 7 PRO 8840HS and integrated Radeon 780M.
All builds used the same local collection and Vite development servers.

## Four generations at native 4K

[The comparison script](benchmark-history.js) opens a fresh Chrome process per case with 50,000 cells at
3840 × 2160. It seeds the page's random number generator, disables the UI and checks the renderer, preset,
canvas size, cell count, pointer movement and selection. Each case runs twice, reversing the order on the second run.

Preview follows a diagonal sweep with a four-second period and a horizontal range of 192 pixels.
This keeps the input slow enough for the original controls, which limit movement per frame.
Select holds the focused poster still. Each sample lasts four seconds after warmup.
The same input can produce different pictures because the controls, geometry and effects have changed.

The table shows the mean of the two runs. Each pair gives Preview / Select.

| Preset | Renderer | Updates/s | CPU ms/update | Chrome PSS (MiB) | p95 update gap (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| Minimal | Original WebGL | 30.9 / 29.1 | 16.59 / 22.74 | 654 / 692 | 65.7 / 79.6 |
| Minimal | Optimized WebGL | 60.0 / 60.0 | 5.92 / 7.23 | 550 / 600 | 16.9 / 16.9 |
| Minimal | WebGPU Voronoi | 60.0 / 60.1 | 2.40 / 2.35 | 689 / 718 | 17.3 / 17.0 |
| Minimal | WebGPU Mesh | 60.0 / 60.0 | 2.50 / 2.04 | 592 / 628 | 17.5 / 17.1 |
| Depth | Original WebGL | 23.9 / 23.6 | 14.57 / 18.72 | 648 / 697 | 84.9 / 96.0 |
| Depth | Optimized WebGL | 53.3 / 56.6 | 7.50 / 7.79 | 549 / 601 | 38.6 / 29.8 |
| Depth | WebGPU Voronoi | 60.0 / 60.0 | 2.42 / 2.08 | 496 / 623 | 17.2 / 17.1 |
| Depth | WebGPU Mesh | 60.0 / 60.0 | 2.52 / 1.98 | 528 / 583 | 17.4 / 17.1 |

- Updates per second count calls to the engine's display update. Chrome scheduled animation callbacks at
  about 60 Hz. These numbers describe how often the app submitted work. They cannot tell us which frames
  reached a physical screen or how much faster a renderer could run on a high-refresh display.
- CPU time per update includes Chrome renderer processes and the simulation worker. GPU process time is separate
  and excluded. A millisecond of CPU time can span multiple threads.
- Memory is a snapshot of proportional set size (PSS) summed across processes reported by Chrome after each
  sample. This includes browser overhead and apportions shared pages. It does not measure dedicated GPU memory.

## WebGPU since the last performance pass

The last optimization checkpoint was `9af4dfa`, just before the directional ripples, lens, lighting and
controls work. These tests use **100,000 cells**, a 4K output and the default resolution policy.
Each entry is mean GPU render time in milliseconds before → after, with two runs of 90 frames per state.
The interval starts with the first scene pass and ends with the last render pass. It excludes simulation,
picking and browser compositing.

| Preset | Geometry | Breathing | Slow diagonal | Fast reversals | Select |
| --- | --- | ---: | ---: | ---: | ---: |
| Minimal | Voronoi | 7.42 → 7.73 | 6.70 → 7.30 | mixed resolution | 5.93 → 6.61 |
| Minimal | Mesh | 3.43 → 3.67 | 3.54 → 3.46 | 3.67 → 3.63 | 3.36 → 3.16 |
| Depth | Voronoi | 8.37 → 8.41 | 8.40 → 8.37 | 6.84 → 7.10 | 8.27 → 8.55 |
| Depth | Mesh | 6.24 → 8.00 | 6.57 → 7.78 | 7.24 → 8.09 | 6.14 → 7.64 |

Depth Voronoi used 1440p for fast reversals. Minimal Voronoi switched between 1440p and 4K at different
times across runs, so a direct comparison would be misleading. All other samples used native 4K.

Depth Mesh incurred the largest cost. While breathing, the final Depth pass grew from 4.59 to 6.14 ms,
accounting for about 89% of the increase. The separate wave simulation took 0.06 ms. In Minimal Voronoi
Select, cell refinement grew from 4.87 to 5.40 ms.

Across the four configurations and four states, average pick latency stayed close to 3.7 ms.
The main thread spent 0.66 ms per update inside the measured engine code, up from 0.54 ms.
This measures elapsed time inside the update, whereas the historical comparison counts CPU across threads.

Neither build had an animation callback gap above 25 ms in 2,880 measured frames per build.
These short runs exclude startup and mode transitions. GPU clocks and scene content vary, so small differences may be noise.

## Reproduce

Use a separate checkout for each revision below. In each one, install dependencies with
`bun install --frozen-lockfile`, configure the same media and metadata, and run
`bunx vite --host localhost --port PORT --strictPort` with the corresponding port.

| Port | Revision | Build |
| ---: | --- | --- |
| 3002 | `1364b37` | Original WebGL with the one-line Linux integer precision fix |
| 3003 | `8312818` | Optimized WebGL before the WebGPU port |
| 3004 | `9af4dfa` | WebGPU performance checkpoint |
| 3005 | `8342c6f` | WebGPU after the visual changes |

Run the scripts from the checkout containing this document. The first command needs Linux access to
Chrome's `/proc` memory counters. The second runs the same GPU profiler against both WebGPU builds.

```sh
node scripts/benchmark-history.js
for port in 3004 3005 3005 3004; do
  BASE_URL=http://localhost:$port node scripts/benchmark-geometry.js --profile \
    depth,voronoi,100000,2160 depth,mesh,100000,2160 \
    minimal,voronoi,100000,2160 minimal,mesh,100000,2160
done
```

To repeat the README's 1080p to 4K scaling comparison, use the fixed 1920-pixel-wide samples from
`results[2].meanUs.render`. Browser scaling reduced average GPU render time by 22% across two runs
per method. Browser compositing happens outside the measured interval.

```sh
for mode in adaptive adaptive-browser adaptive-browser adaptive; do
  BASE_URL=http://localhost:3005 node scripts/benchmark-geometry.js \
    --resolution="$mode" depth,voronoi,100000,2160
done
```
