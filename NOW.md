# Performance work to resume after visual and behavior improvements

## 1. Trace the remaining stalls when entering Select immediately

Start with [WebGPU Depth, Voronoi, 100,000 cells](http://localhost:3000/?renderer=webgpu&preset=depth&geometry=voronoi&cells=100000&noLoaderUI=1&disableUI=1) at 3840 × 2160 in Linux Chrome. Request Select 250 ms after first focus. Compare against Preview with the same seed.

Commit `b79447a` eliminated 30 gaps over 25 ms across six matched runs measured from 600 ms after focus. An earlier Select probe still saw 50 ms and 33 ms gaps at frames 15 and 19. Record from first focus through three seconds. Correlate gaps with main-thread tasks, poster requests, GPU uploads and draw times before changing the loader again.

## 2. Make the startup check repeatable

Add a cold-start scenario alongside the warmed geometry benchmark. Cover Preview, immediate Select and a fast diagonal sweep followed by a stop. Report gaps over 25 ms, worst frame and time until all visible high-resolution layers are ready. Record animation callbacks and compositor intervals separately. Check that deferring work actually reduces stalls and preserves prompt focus detail.

## 3. Reprofile steady motion and breathing at 4K

Run `node scripts/benchmark-geometry.js --profile depth,voronoi,100000,2160 depth,mesh,100000,2160 minimal,voronoi,100000,2160` after the visual changes. Compare GPU pass times and pick latency across interaction states. Browser scaling already removed the explicit upscale pass on eligible Voronoi paths. Use the new profile to choose the next shader experiment.

## 4. If Voronoi refinement still dominates, reduce candidate ranking

Measure how often neighboring cells can be ruled out for an entire block before each pixel ranks them. Prototype a conservative rejection test and include its overhead in the timing. Keep the existing search for ambiguous blocks. Compare color, surface and ranked IDs during slow diagonal movement, fast reversals and Select. Check 1080p too, where previous block-sharing work cost more than it saved.

Leave active-region simulation for a measured simulation bottleneck. Breathing moves the grid even with a stationary pointer.
