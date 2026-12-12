// Runs inside the benchmark page. Resolve timestamps into a separate aligned
// slot per submission, then read them all after the measured interval.
export async function measureSimulation({
  preset,
  geometry,
  cells,
  width,
  height,
}) {
  const name = performance
    .getEntriesByType('resource')
    .find((e) => e.name.includes('/app/store/index.ts')).name
  const { store } = await import(name)
  const engine = store.getState().voroforce
  const { display, controls } = engine
  const { device, gpu, pipelines } = display
  if (
    !device ||
    engine.cells.length !== cells ||
    pipelines.mesh !== (geometry === 'mesh') ||
    !!display.edges !== (preset === 'depth') ||
    display.frame.width !== width ||
    display.frame.height !== height
  )
    throw new Error('Unexpected simulation or renderer')

  const names = new Map([
    [gpu.pipeline, 'physics'],
    [pipelines.prepare, 'prepare'],
    [pipelines.picking, 'pick'],
    [pipelines.blockPicking, 'pick'],
    [pipelines.render, 'scene'],
    [pipelines.coarse, 'coarse'],
    [pipelines.refine, 'refine'],
    [pipelines.post, 'depth'],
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
  for (const mode of ['breathing', 'slow', 'fast', 'selected']) {
    if (mode === 'breathing') controls.freezePointer()
    if (mode === 'slow') {
      controls.attach()
      controls.options.freezeOnJolt = controls.options.freezeOnShake = false
    }
    if (mode === 'selected') {
      controls.freezePointer()
      controls.selectCell(engine.cells.focusedIndex)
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
    for (let i = 0; i < 30; i++) {
      move(i)
      await nextFrame()
    }
    const submissions = []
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
          submissions.push(passes)
        }
        return finish(...args)
      }
      return encoder
    }
    let speed = 0
    for (let i = 30; i < 120; i++) {
      move(i)
      await nextFrame()
      speed += controls.pointer.speedScale
    }
    device.createCommandEncoder = create
    const encoder = create()
    encoder.copyBufferToBuffer(data, 0, read, 0, stride * submissions.length)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const t = new BigUint64Array(read.getMappedRange())
    const samples = { physics: [], prepare: [], pick: [], render: [] }
    submissions.forEach((passes, slot) => {
      const start = (slot * stride) / 8
      let firstRender
      passes.forEach((pass, i) => {
        if (!pass) throw new Error('Unknown GPU pass')
        const k = start + 2 * i
        samples[pass] ??= []
        samples[pass].push(Number(t[k + 1] - t[k]))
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
    results[mode] = {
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
  return { results }
}
