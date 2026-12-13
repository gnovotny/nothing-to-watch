# Rendering performance

## Baseline after the visual changes

[Measurements and reproduction steps](scripts/benchmark-history.md) compare the original WebGL renderer, optimized WebGL and WebGPU on a Radeon 780M in Linux Chrome. At native 4K with 50,000 cells, Depth Preview went from 24 to 53 to 60 updates/s. Both WebGPU geometries hit the browser's 60 Hz ceiling. Use GPU timestamps to measure remaining headroom.

At 100,000 cells, comparing the last performance checkpoint (`9af4dfa`) with the visual update (`8342c6f`), neither build had a callback gap over 25 ms in 2,880 warmed frames. Average picking latency stayed near 3.7 ms. Main-thread update time rose from 0.54 to 0.66 ms. Memory varies by preset and geometry.

## Priorities

1. **Depth shading.** Mesh GPU render time rose from 6.24 to 8.00 ms while breathing and 6.14 to 7.64 ms in Select. The final Depth pass accounts for 89% of the breathing increase. Start there. Preserve the warped basin, rim highlights, moving reflections and accurate picks. Check Voronoi too because it shares the shader. The separate wave simulation costs only about 0.06 ms.
2. **Minimal Voronoi refinement.** In Select, rendering rose from 5.93 to 6.61 ms, including 4.87 to 5.40 ms for refinement. Test conservative rejection of candidates for whole blocks. Keep ambiguous blocks on the existing path. Compare ranked IDs, color and surface during slow diagonals, reversals and rapid mode changes. Recheck 1080p where earlier sharing cost more than it saved.
3. **Startup and immediate Select.** Request Select 250 ms after first focus. Compare with stationary Preview and a fast sweep followed by a stop using the same seed. Earlier traces saw 50 and 33 ms gaps before the warmed tests began. Record the first three seconds, correlate long gaps with main-thread tasks, poster downloads, uploads and GPU passes, and measure time to full poster detail. Track compositor intervals separately from animation callbacks. Add the scenario to the benchmark once reproducible.

Leave active-region simulation for a measured bottleneck. Breathing moves the grid even with a stationary pointer.

## Verification

Start Vite with `bun dev`. Test [Depth Mesh](http://localhost:3000/?renderer=webgpu&preset=depth&geometry=mesh&cells=100000&noLoaderUI=1&disableUI=1) and [Depth Voronoi](http://localhost:3000/?renderer=webgpu&preset=depth&geometry=voronoi&cells=100000&noLoaderUI=1&disableUI=1) at 3840 × 2160.

```sh
node scripts/benchmark-geometry.js --profile depth,mesh,100000,2160 depth,voronoi,100000,2160
node scripts/benchmark-geometry.js --profile minimal,voronoi,100000,2160 minimal,voronoi,100000,1080
```

Reverse the order on repeat runs. Compare the same render sizes in each state. Automatic resolution can change during fast motion. Report individual pass timings, total GPU render time and frame pacing separately. Include Preview, Select and a slow diagonal sweep across the focused rim in visual checks.
