// Runs inside the benchmark page. Resolve timestamps into a separate aligned
// slot per submission, then read them all after the measured interval.
export async function measureSimulation({
  preset,
  geometry,
  cells,
  width,
  height,
  compareResolution,
}) {
  const name = performance
    .getEntriesByType('resource')
    .find((e) => e.name.includes('/app/store/index.ts')).name
  const { store } = await import(name)
  const engine = store.getState().voroforce
  const { display, controls } = engine
  const { device, gpu, pipelines } = display
  const profiler = window.frameProfiler
  if (
    !device ||
    engine.cells.length !== cells ||
    pipelines.mesh !== (geometry === 'mesh') ||
    !!display.edges !== (preset === 'depth') ||
    display.nativeFrame.width !== width ||
    display.nativeFrame.height !== height
  )
    throw new Error('Unexpected simulation or renderer')

  const names = new Map([
    [gpu.pipeline, 'physics'],
    [pipelines.prepare, 'prepare'],
    [pipelines.wake, 'wake'],
    [pipelines.picking, 'pick'],
    [pipelines.blockPicking, 'pick'],
    [pipelines.render, 'scene'],
    [pipelines.coarse, 'coarse'],
    [pipelines.refine, 'refine'],
    [pipelines.junction, 'junction'],
    [pipelines.drawCorners, 'refine'],
    [pipelines.post, 'depth'],
    [pipelines.present, 'present'],
  ])
  const queries = device.createQuerySet({ type: 'timestamp', count: 32 })
  const stride = 256
  const size = 1024 * stride
  const data = device.createBuffer({
    size,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  })
  const read = device.createBuffer({
    size,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  const create = device.createCommandEncoder.bind(device)
  const nextFrame = () =>
    new Promise((resolve) => requestAnimationFrame(resolve))
  const results = {}
  const startupUploads = profiler?.attach(display)
  const cases = compareResolution
    ? ['auto', ...display.quality.frames.keys()]
    : ['breathing', 'slow', 'fast', 'selected']
  for (const scenario of cases) {
    const mode = compareResolution ? 'fast' : scenario
    const widths = {}
    if (typeof scenario === 'number') {
      display.quality.sample = () => {}
      display.quality.level = scenario
    }
    if (mode === 'breathing') controls.freezePointer()
    if (mode === 'slow' || scenario === 'auto') {
      controls.attach()
      controls.options.freezeOnJolt = controls.options.freezeOnShake = false
    }
    if (mode === 'selected') {
      controls.freezePointer()
      if (profiler) {
        // Let the fast sweep settle before requesting a normal selection.
        for (let i = 0; i < 120 && controls.selectableIndex() == null; i++)
          await nextFrame()
        controls.requestSelection({ index: engine.cells.focusedIndex })
      } else controls.selectCell(engine.cells.focusedIndex)
      await new Promise((resolve) => setTimeout(resolve, 1800))
      if (!engine.cells.selected) throw new Error('Selection failed')
    }
    const move = (i) => {
      if (mode !== 'slow' && mode !== 'fast') return
      const offset =
        mode === 'slow' ? i - 60 : (i % 40 < 20 ? 1 : -1) * width * 0.28
      controls.rawPosition = {
        x: width / 2 + offset,
        y: height / 2 + offset * 0.6,
      }
    }
    let previous
    for (let i = 0; i < 30; i++) {
      move(i)
      previous = await nextFrame()
    }
    const intervals = []
    profiler?.start()
    const submissions = []
    const timer = display.timer
    const resolveTimer = timer?.resolve
    // Our per-pass timestamps replace the adaptive timer's writes. Feed
    // preparation, optional upscale start and finish back to the controller.
    const feedback = new WeakMap()
    if (timer)
      timer.resolve = (encoder, staging) => feedback.set(encoder, staging)
    device.createCommandEncoder = (...args) => {
      const encoder = create(...args)
      const passes = []
      for (const method of ['beginRenderPass', 'beginComputePass']) {
        const begin = encoder[method].bind(encoder)
        encoder[method] = (options = {}) => {
          const index = passes.length
          passes.push(undefined)
          const pass = begin({
            ...options,
            timestampWrites: {
              querySet: queries,
              beginningOfPassWriteIndex: 2 * index,
              endOfPassWriteIndex: 2 * index + 1,
            },
          })
          const set = pass.setPipeline.bind(pass)
          pass.setPipeline = (pipeline) => {
            passes[index] = names.get(pipeline)
            set(pipeline)
          }
          return pass
        }
      }
      const finish = encoder.finish.bind(encoder)
      encoder.finish = (...args) => {
        if (passes.length) {
          encoder.resolveQuerySet(
            queries,
            0,
            2 * passes.length,
            data,
            stride * submissions.length,
          )
          const staging = feedback.get(encoder)
          if (staging) {
            const offset = stride * submissions.length
            encoder.copyBufferToBuffer(
              data,
              offset + 16 * passes.indexOf('prepare'),
              staging,
              0,
              8,
            )
            const bytes = passes.at(-1) === 'present' ? 16 : 8
            encoder.copyBufferToBuffer(
              data,
              offset + 16 * passes.length - bytes,
              staging,
              8,
              bytes,
            )
          }
          submissions.push({ passes, frame: intervals.length })
        }
        return finish(...args)
      }
      return encoder
    }
    let speed = 0
    for (let i = 30; i < 120; i++) {
      move(i)
      const now = await nextFrame()
      intervals.push(now - previous)
      previous = now
      if (compareResolution) {
        const w = display.frame.width
        widths[w] = (widths[w] ?? 0) + 1
      }
      speed += controls.pointer.speedScale
    }
    const report = profiler?.stop(intervals)
    if (timer) timer.resolve = resolveTimer
    device.createCommandEncoder = create
    const encoder = create()
    encoder.copyBufferToBuffer(data, 0, read, 0, stride * submissions.length)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const t = new BigUint64Array(read.getMappedRange())
    const samples = { physics: [], prepare: [], pick: [], render: [] }
    const gpuFrames = intervals.map(() => 0)
    submissions.forEach(({ passes, frame }, slot) => {
      const start = (slot * stride) / 8
      let firstRender
      passes.forEach((pass, i) => {
        if (!pass) throw new Error('Unknown GPU pass')
        const k = start + 2 * i
        samples[pass] ??= []
        const ns = Number(t[k + 1] - t[k])
        samples[pass].push(ns)
        gpuFrames[frame] += ns / 1e6
        if (['scene', 'coarse', 'refine'].includes(pass)) firstRender ??= k
      })
      if (firstRender !== undefined)
        samples.render.push(
          Number(t[start + 2 * passes.length - 1] - t[firstRender]),
        )
    })
    read.unmap()
    if (
      gpu.failure ||
      samples.physics.length < 20 ||
      samples.render.length < 20 ||
      samples.prepare.length !== samples.render.length
    )
      throw new Error('Missing GPU samples')
    // Individual compute passes can be shorter than Chrome's timestamp
    // increment. Include zero-duration samples in the arithmetic mean.
    const mean = (a) => a.reduce((sum, v) => sum + v, 0) / a.length
    results[scenario] = {
      ...(compareResolution ? { widths } : {}),
      ...report?.(gpuFrames),
      frames: samples.render.length,
      ticks: samples.physics.length,
      picks: samples.pick.length,
      speed: Number((speed / 90).toFixed(2)),
      meanUs: Object.fromEntries(
        Object.entries(samples).map(([pass, a]) => [
          pass,
          a.length ? Number((mean(a) / 1000).toFixed(2)) : null,
        ]),
      ),
    }
  }
  return { startupUploads, results }
}
