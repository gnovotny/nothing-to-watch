# Working on Nothing to Watch

React, TypeScript, Vite and Zustand drive an interactive film-poster canvas. Start with `app/store/index.ts` for state and `app/vf/utils/config.ts` for URL options. The Voroforce engine lives in `voroforce/`. WebGPU rendering, simulation, picking and WGSL shaders live in `voroforce/webgpu/`. Preserve the WebGL fallback.

## Renderer

- Minimal and Depth support Voronoi and Mesh. Chaos uses WebGL Voronoi with CPU simulation only. Contours is a legacy experiment outside the WebGPU port.
- Always specify geometry in test links because saved preferences can override expectations. [Open WebGPU Depth in Voronoi mode](http://localhost:3000/?renderer=webgpu&preset=depth&geometry=voronoi&cells=100000&noLoaderUI=1&disableUI=1).
- Eligible Voronoi paths use browser scaling during motion. `resolution=adaptive` forces WebGPU upscaling. `resolution=full` keeps native detail. Keep picking aligned with the displayed frame across resolution changes.

## Verification

- Start Vite with `bun dev`. Use `bun run test --run` for Vitest and `bunx biome check <changed files>` for JS/TS.
- Run `bunx playwright test webgpu.spec.js --project="Google Chrome" --workers=1`. Headless Chrome works with the repository's Linux GPU flags.
- Check Preview and Select, especially focus followed by slow diagonal movement, fast gestures and stopping. Watch for poster shifts, rim cracks and incorrect picks.
- Measure optimizations on matched scenes with `node scripts/benchmark-geometry.js --profile depth,voronoi,100000,2160`. Distinguish GPU pass savings from frame pacing. Local design notes and results in `doc/` are intentionally gitignored.
- Commit each completed phase separately. Summarize changes, measured gains and visual tradeoffs briefly.
