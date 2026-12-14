import { expect, test } from '@playwright/test'

test('WebGPU motion follows elapsed time and discards excess catch-up', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  const { rates, stalled } = await page.evaluate(async () => {
    const { MotionClock } = await import('/voroforce/webgpu/motion-clock.js')
    const rates = [30, 60, 120, 144].map((hz) => {
      const clock = new MotionClock()
      let steps = 0
      let error = 0
      let last = 0
      for (let i = 1; i <= hz; i++) {
        const now = Math.round((i * 10000) / hz) / 10
        steps += clock.advance(now - last)
        error = Math.max(error, Math.abs(steps - clock.ahead - now * 0.06))
        last = now
      }
      return { steps, error }
    })
    const clock = new MotionClock()
    const stalled = [100, 1000 / 60, 1000 / 120, 5000, 1000 / 60].map((delta) =>
      clock.advance(delta),
    )
    return { rates, stalled }
  })
  for (const { steps, error } of rates) {
    expect(steps).toBe(60)
    expect(error).toBeLessThan(0.01)
  }
  expect(stalled).toEqual([2, 1, 1, 1, 1])
})

async function enableStorageReadback(page) {
  await page.addInitScript(() => {
    if (!window.GPUDevice) return
    const create = GPUDevice.prototype.createBuffer
    GPUDevice.prototype.createBuffer = function (desc) {
      if (desc.usage & GPUBufferUsage.STORAGE)
        desc.usage |= GPUBufferUsage.COPY_SRC
      return create.call(this, desc)
    }
  })
}

for (const geometry of ['voronoi', 'mesh']) {
  test(`WebGPU ${geometry} preserves poster IDs and fades the previous focus until resize`, async ({
    page,
  }) => {
    await enableStorageReadback(page)
    await page.goto(
      `/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=${geometry}&cells=10000`,
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    const result = await page.evaluate(async () => {
      const { ticker, display, cells } = window.instance
      ticker.kill()
      // Let the last queued tick finish before setting synthetic weights.
      await new Promise(requestAnimationFrame)
      const { device, cache } = display
      // Read the final site in the partial workgroup.
      const index = cells.length - 1
      const staging = device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      })
      const draw = async (focus) => {
        cells.focusedIndex = focus
        cells.focused.weight = 0.5
        display.clock.steps = 1
        display.finishStep(false)
        display.update()
        const encoder = device.createCommandEncoder()
        encoder.copyBufferToBuffer(cache, 32 * index, staging, 0, 32)
        device.queue.submit([encoder.finish()])
        await staging.mapAsync(GPUMapMode.READ)
        const data = staging.getMappedRange()
        const weight = new Float32Array(data)[2]
        const id = new Uint32Array(data)[3]
        staging.unmap()
        return { weight, id }
      }
      const frames = [await draw(index), await draw(0), await draw(0)]
      display.resize()
      frames.push(await draw(0))
      staging.destroy()
      return { frames, id: cells[index].id }
    })
    for (const [i, expected] of [0.5, 0.45, 0.405, 0].entries()) {
      expect(result.frames[i].weight).toBeCloseTo(expected, 6)
      expect(result.frames[i].id).toBe(result.id)
    }
  })
}

test('Depth marks only sites with all eight neighbors, including a partial last row', async ({
  page,
}) => {
  await enableStorageReadback(page)
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10007')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.display.previousMotion)
  const result = await page.evaluate(async () => {
    const { display, cells } = window.instance
    const { device, cache, uniforms } = display
    const cols = uniforms[2]
    const staging = device.createBuffer({
      size: cache.size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    const encoder = device.createCommandEncoder()
    encoder.copyBufferToBuffer(cache, 0, staging, 0, cache.size)
    device.queue.submit([encoder.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    const sites = new Float32Array(staging.getMappedRange())
    const wrong = []
    for (let i = 0; i < cells.length; i++) {
      const col = i % cols
      const interior =
        col > 0 && col + 1 < cols && i >= cols && i + cols + 1 < cells.length
      if (sites[8 * i + 7] < 0 !== interior) wrong.push(i)
    }
    staging.unmap()
    staging.destroy()
    return { partial: cells.length % cols !== 0, wrong }
  })
  expect(result).toEqual({ partial: true, wrong: [] })
})

test('WebGPU interpolates between steps and draws once during catch-up', async ({
  page,
}) => {
  await enableStorageReadback(page)
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=minimal&cells=10000')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.cells.focused)
  const result = await page.evaluate(async () => {
    const v = window.instance
    const { ticker, display, controls } = v
    ticker.kill()
    await new Promise(requestAnimationFrame)
    controls.attach()
    controls.options.freezeOnJolt = controls.options.freezeOnShake = false
    controls.rawPosition = { x: 80, y: 70 }
    v.update()
    const first = display.posters.frame
    const { device, cache } = display
    const staging = device.createBuffer({
      size: cache.size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    const sample = async (delta) => {
      v.update({ delta })
      const encoder = device.createCommandEncoder()
      encoder.copyBufferToBuffer(cache, 0, staging, 0, cache.size)
      device.queue.submit([encoder.finish()])
      await staging.mapAsync(GPUMapMode.READ)
      const positions = new Float32Array(staging.getMappedRange()).slice()
      staging.unmap()
      return positions
    }
    const start = await sample(1000 / 30)
    const mid = await sample(1000 / 120)
    const end = await sample(1000 / 120)
    staging.destroy()
    let movement = 0
    let error = 0
    // Each Site begins with the displayed x and y coordinates.
    for (let i = 0; i < start.length; i += 8) {
      for (const k of [i, i + 1]) {
        movement = Math.max(movement, Math.abs(end[k] - start[k]))
        error = Math.max(error, Math.abs(mid[k] - (start[k] + end[k]) / 2))
      }
    }
    return { movement, error, draws: display.posters.frame - first }
  })
  expect(result.draws).toBe(3)
  expect(result.movement).toBeGreaterThan(0.01)
  expect(result.error).toBeLessThan(0.001)
})

test('GPU lattice tracks CPU motion through focus, zoom and mode changes', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  const supported = await page.evaluate(
    async () => !!(await navigator.gpu?.requestAdapter()),
  )
  test.skip(!supported, 'No WebGPU adapter')

  const metrics = await page.evaluate(async () => {
    const { GpuLattice } = await import('/voroforce/webgpu/lattice.js')
    const { omniForce } = await import(
      '/voroforce/simulation/steps/forces-step/forces/omni-force.js'
    )
    const { previewForceSimulationStepConfig: preview } = await import(
      '/app/vf/config/simulation/force/preview-force.ts'
    )
    const { selectForceSimulationStepConfig: select } = await import(
      '/app/vf/config/simulation/force/select-force.ts'
    )
    const { packLattice } = await import('/voroforce/common/lattice/lattice.js')
    const { initSharedCellData } = await import(
      '/voroforce/common/data/init-shared-cell-data.js'
    )
    const count = 2101 // partial last row and workgroup
    const lattice = {
      cols: 65,
      rows: 33,
      cellWidth: 6,
      cellHeight: 8,
      latticeWidth: 390,
      latticeHeight: 264,
    }
    const globalConfig = {
      lattice,
      media: { enabled: true, versions: [0, 1, 2, 3] },
    }
    const pointer = { x: 180, y: 120, speedScale: 0, zoom: 1 }
    const gpu = await GpuLattice.create()
    const pair = [undefined, gpu].map((device) => {
      const { cells } = initSharedCellData(count, globalConfig)
      packLattice(cells, lattice, true)
      const blueprint = omniForce()
      return {
        cells,
        init({ forces, parameters }) {
          const force = blueprint.init({
            cells,
            globalConfig,
            pointer,
            sharedData: {},
            gpu: device,
            config: forces,
            dimensions: { get: () => 470 },
            handleMedia() {},
            handleEnd(cell) {
              cell.localX = cell.x += cell.vx *= 1 - parameters.velocityDecay
              cell.localY = cell.y += cell.vy *= 1 - parameters.velocityDecay
              cell.initialVx = cell.vx
              cell.initialVy = cell.vy
            },
          })
          return () => force(parameters.alpha, parameters.velocityDecay)
        },
      }
    })
    let worst = 0,
      maxMotion = 0,
      mediaDifferences = 0,
      time = 1000
    // Both solvers get the same simulation time. A 1 ms wall-clock skew
    // used to change the breathing force and cell 1949's media request.
    const originalNow = Date.now
    let skew = 0
    Date.now = () => 301000 + time + skew
    Object.defineProperty(performance, 'now', {
      configurable: true,
      value: () => time,
    })
    try {
      for (const mode of [preview, select, preview]) {
        gpu.reset()
        const [cpuStep, gpuStep] = pair.map((sim) => sim.init(mode))
        for (let tick = 0; tick < 60; tick++) {
          time += 16
          const index = [undefined, 0, 1050, 1051, 2100, undefined][
            Math.floor(tick / 10)
          ]
          pointer.indices = [index, index === 2100 ? 2099 : index + 1]
          pointer.speedScale = (tick % 9) / 10
          pointer.zoom = 1 + (tick % 8) / 50
          pointer.x = 180 + Math.sin(tick / 5) * 80
          for (const sim of pair) sim.cells.focusedIndex = index
          skew = 0
          cpuStep()
          skew = 1
          await gpuStep()
          for (let i = 0; i < count; i++) {
            const a = pair[0].cells[i],
              b = pair[1].cells[i]
            worst = Math.max(worst, Math.abs(a.x - b.x), Math.abs(a.y - b.y))
            maxMotion = Math.max(maxMotion, Math.abs(b.x - b.ix))
            if (a.targetMediaVersion !== b.targetMediaVersion)
              mediaDifferences++
          }
        }
      }
      return { worst, maxMotion, mediaDifferences }
    } finally {
      Date.now = originalNow
      Reflect.deleteProperty(performance, 'now')
      gpu.dispose()
    }
  })
  expect(metrics.maxMotion).toBeGreaterThan(10)
  expect(metrics.mediaDifferences).toBe(0)
  expect(metrics.worst).toBeLessThan(0.01)
})

test('WebGPU softens center crossings without weakening distant cells', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  test.skip(
    !(await page.evaluate(
      async () => !!(await navigator.gpu?.requestAdapter()),
    )),
    'No WebGPU adapter',
  )
  const results = await page.evaluate(async () => {
    const { GpuLattice } = await import('/voroforce/webgpu/lattice.js')
    const gpu = await GpuLattice.create()
    try {
      const run = async (softRadius, mesh = false) => {
        gpu.reset()
        const cells = [-25, -0.1, 0, 0.1, 25].map((x) => ({
          x,
          ix: mesh ? -x : x,
          y: 0,
          iy: 0,
          vx: 0,
          vy: 0,
        }))
        // Isolate a radial push at the origin, without springs or drag.
        const frame = new Float32Array(36)
        frame.set([5, 2])
        frame[4] = 1
        frame[28] = Number(mesh)
        frame.set([1, 1], 10)
        frame.set([100, 10000, 1, 0, 1, 1, 1, softRadius], 16)
        await gpu.step(cells, frame, () => {})
        return cells.map((cell) => cell.vx)
      }
      return [await run(0), await run(20), await run(0, true)]
    } finally {
      gpu.dispose()
    }
  })
  const [rest, moving, mesh] = results
  // After crossing the center, the mesh should push sites back to their
  // original side, with a smaller impulse close to the crossing.
  expect(mesh[3]).toBeLessThan(0)
  expect(mesh[1]).toBeGreaterThan(0)
  expect(Math.abs(mesh[3])).toBeLessThan(Math.abs(mesh[4]))
  expect(rest[3]).toBeGreaterThan(99)
  expect(moving[3]).toBeCloseTo(0.5, 2)
  expect(moving[1]).toBeCloseTo(-moving[3])
  expect(moving[2]).toBe(0)
  expect(moving[0]).toBe(rest[0])
  expect(moving[4]).toBe(rest[4])
})

async function requirePosterSupport(page) {
  const supported = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    return (
      adapter?.features.has('texture-compression-bc') ||
      adapter?.features.has('texture-compression-etc2')
    )
  })
  test.skip(!supported, 'Requires WebGPU with BC or ETC2 textures')
}

async function waitForPreview(page) {
  await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    while (!store.getState().voroforce) await new Promise(requestAnimationFrame)
    window.instance = store.getState().voroforce
  })
}

for (const [preset, count, search, format, mesh = false] of [
  ['minimal', 10000, 'fast', 'rgba16uint'],
  ['minimal', 50000, 'shared', 'rgba16uint'],
  ['depth', 100000, 'shared', 'rgba16uint+r8uint'],
  ['minimal', 100000, 'full', 'rgba16uint+r8uint'],
  ['depth', 50000, 'full', 'rgba16uint'],
  ['depth', 100000, 'full', 'rgba16uint+r8uint'],
  ['minimal', 200000, 'full', 'rgba16uint+r8uint'],
  ['depth', 500000, 'full', 'rgba32uint'],
  ['depth', 50000, 'auto', 'r32uint', true],
  ['minimal', 100000, 'auto', 'r32uint', true],
  ['mobile', 5000, 'full', 'rgba16uint'],
]) {
  test(`${preset}${mesh ? ' with mesh' : ''} renders, picks and recovers from device loss with ${count} cells (${search})`, async ({
    page,
  }) => {
    if (preset === 'mobile')
      await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(
      `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&cells=${count}&search=${search}${mesh ? '&geometry=mesh' : ''}`,
    )
    await requirePosterSupport(page)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await waitForPreview(page)
    await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(1)
    await page.waitForFunction(
      () =>
        window.instance.cells.focused && window.instance.loader.loadedIndex > 0,
    )
    if (preset === 'depth') {
      await page.waitForFunction(() => {
        const { display, loader, cells } = window.instance
        const { single, detailIds, versions } = display.posters
        const streamed =
          versions.every((v) => v.layers === 1) || loader.loadedIndex > 3
        return streamed && (!single || detailIds.includes(cells.focused.id))
      })
    }
    const check = async () => {
      if (search === 'shared') {
        await page.waitForFunction(() => {
          const { display } = window.instance
          return (
            display.blocks &&
            display.posters.highPipeline === display.pipelines.refine &&
            display.blocks.width === Math.ceil(display.canvas.width / 2) &&
            display.blocks.height === Math.ceil(display.canvas.height / 2)
          )
        })
      }
      return page.evaluate(async () => {
        const { display, dimensions, cells } = window.instance
        // Exercise the upper bits of all four IDs near the bottom of dense grids.
        const large = cells.length >= 100000
        const ids = await display.getPositionCellIndices({
          x: dimensions.width / 2,
          y: dimensions.height * (large ? 0.95 : 0.5),
        })
        return {
          historyCount: display.targets.length,
          format: display.targets[0].map((t) => t.format).join('+'),
          displaced: !!display.edges,
          valid:
            ids.length === 4 &&
            (!large ||
              ids.every(
                (i) => i > (cells.length > 0x3ffff ? 0x3ffff : 0xffff),
              )) &&
            new Set(ids).size === 4 &&
            ids.every(
              (i) => !!cells[i] && Number.isFinite(cells[i].x + cells[i].y),
            ),
          direct:
            !display.gpu.readback &&
            display.gpu.states.every(
              (state) => state.size === cells.length * 16,
            ) &&
            display.gpu.states.includes(display.previousMotion),
          failed: !!display.gpu.failure,
        }
      })
    }
    expect(await check()).toEqual({
      historyCount: search === 'shared' || mesh ? 1 : 2,
      format,
      displaced: preset === 'depth',
      valid: true,
      direct: true,
      failed: false,
    })
    await page.setViewportSize({ width: 855, height: 725 })
    await page.waitForFunction(
      () =>
        window.instance.canvas.width ===
        Math.round(855 * window.instance.dimensions.pixelRatio),
    )
    expect(await check()).toEqual({
      historyCount: search === 'shared' || mesh ? 1 : 2,
      format,
      displaced: preset === 'depth',
      valid: true,
      direct: true,
      failed: false,
    })
    await page.evaluate(() => window.instance.display.device.destroy())
    await page.waitForFunction(
      () => window.instance.display.gl && window.instance.displayWarmedUp,
    )
    expect(
      await page.evaluate(() => window.instance.display.gl.getError()),
    ).toBe(0)
    expect(errors).toEqual([])
  })
}

test('automatic rendering uses hardware WebGPU and recovers after device loss', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1&preset=minimal&cells=10000')
  const hardware = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    return (
      adapter && !adapter.info?.isFallbackAdapter && !adapter.isFallbackAdapter
    )
  })
  test.skip(!hardware, 'Requires a hardware adapter')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(1)
  await page.waitForFunction(() => window.instance.cells.focused)
  await page.evaluate(() => window.instance.display.device.destroy())
  await page.waitForFunction(
    () => window.instance.display.gl && window.instance.displayWarmedUp,
  )
  expect(await page.evaluate(() => window.instance.display.gl.getError())).toBe(
    0,
  )
})

for (const [reason, query, expectedRequests] of [
  ['explicit WebGL', '&renderer=webgl', 0],
  ['missing API', '', 0],
  ['fallback adapter', '', 1],
  ['missing compression', '', 1],
  ['device unavailable', '', 1],
]) {
  test(`automatic renderer handles ${reason}`, async ({ page }) => {
    await page.addInitScript((reason) => {
      window.adapterRequests = 0
      window.deviceRequests = 0
      Object.defineProperty(navigator, 'gpu', {
        value:
          reason === 'missing API'
            ? undefined
            : {
                requestAdapter: async () => {
                  window.adapterRequests++
                  return {
                    info: { isFallbackAdapter: reason === 'fallback adapter' },
                    features: new Set(
                      reason === 'missing compression'
                        ? []
                        : ['texture-compression-bc'],
                    ),
                    requestDevice: async () => {
                      window.deviceRequests++
                      throw new Error('device unavailable')
                    },
                  }
                },
              },
      })
    }, reason)
    await page.goto(`/?noLoaderUI=1&preset=depth&cells=10000${query}`)
    await waitForPreview(page)
    await page.waitForFunction(
      () => window.instance.display.gl && window.instance.cells.focused,
    )
    expect(
      await page.evaluate(() => [
        window.adapterRequests,
        window.deviceRequests,
        window.instance.display.gl.getError(),
      ]),
    ).toEqual([expectedRequests, reason === 'device unavailable' ? 1 : 0, 0])
    await openSettings(page)
    await expect(page.locator('#webgl')).toBeChecked()
    await expect(page.locator('#webgpu')).toBeDisabled()
    await page.locator('label[for="webgpu"]').hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      'WebGPU is unavailable or unsupported on this device',
    )
    await expect(page.locator('#chaos')).toBeEnabled()
  })
}

test('WebGL recovers when WebGPU cannot configure its canvas', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!window.GPUCanvasContext) return
    GPUCanvasContext.prototype.configure = () => {
      window.configureFailed = true
      throw new Error('Cannot configure canvas')
    }
  })
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=minimal&cells=10000')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () => window.instance.display.gl && window.instance.cells.focused,
  )
  expect(
    await page.evaluate(() => [
      window.configureFailed,
      window.instance.display.gl.getError(),
    ]),
  ).toEqual([true, 0])
  await expect(page.locator('#voroforce canvas')).toHaveCount(1)
})

test('WebGL handles a missing WebGPU adapter before acquiring the canvas', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => null },
    }),
  )
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000')
  await waitForPreview(page)
  await page.waitForFunction(
    () => window.instance.display.gl && window.instance.cells.focused,
  )
  await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(0)
  const top = await page.evaluate(() =>
    window.instance.display.getPositionCellIndices({ x: 100, y: 0 }),
  )
  expect(top?.[0]).toBeGreaterThanOrEqual(0)
})

for (const [renderer, preset, geometry] of [
  ['webgpu', 'minimal', 'voronoi'],
  ['webgpu', 'depth', 'voronoi'],
  ['webgpu', 'depth', 'mesh'],
  ['webgl', 'minimal', 'voronoi'],
]) {
  test(`${renderer} ${preset} ${geometry} holds a slow hover at the border but clicks the exact neighbor`, async ({
    page,
  }) => {
    await page.goto(
      `/?renderer=${renderer}&preset=${preset}&geometry=${geometry}&cells=10000&noLoaderUI=1`,
    )
    if (renderer === 'webgpu') await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    // Let the initial expansion settle so the pointer is inside the
    // focused cell before we search outward for its first boundary.
    await page.waitForFunction(() => window.instance.ticker.elapsed > 1200)
    const result = await page.evaluate(async () => {
      const { ticker, controls, display, cells } = window.instance
      ticker.kill()
      await new Promise(requestAnimationFrame)
      controls.attach()
      const focus = cells.focusedIndex
      const y = Math.floor(controls.pointer.y)
      const pick = (x, focusMargin = 0) =>
        display.getPositionCellIndices({ x, y, focusMargin })
      // Find the first pixel across the horizontal boundary on a fixed frame.
      let left = Math.floor(controls.pointer.x)
      let right = innerWidth - 1
      while (right - left > 1) {
        const x = Math.floor((left + right) / 2)
        if ((await pick(x))?.[0] === focus) left = x
        else right = x
      }
      const [hover, exact, inside] = await Promise.all([
        pick(right, 2),
        pick(right),
        pick(right + 5, 2),
      ])
      // Press on the neighbor, then drift one pixel back before release.
      controls.onPointerDown({ button: 0, clientX: right, clientY: y })
      controls.onPointerMove({ clientX: left, clientY: y })
      controls.onPointerUp()
      controls.onPointerClick({ clientX: left, clientY: y })
      for (let i = 0; i < 30 && cells.selectedIndex == null; i++)
        await new Promise(requestAnimationFrame)
      return { focus, hover, exact, inside, selected: cells.selectedIndex }
    })
    expect(result.exact[0]).not.toBe(result.focus)
    expect(result.hover.slice(0, 2)).toEqual([result.focus, result.exact[0]])
    expect(result.inside[0]).not.toBe(result.focus)
    expect(result.selected).toBe(result.exact[0])
  })
}

test('a delayed pick selects the original poster, including cell zero', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  const result = await page.evaluate(async () => {
    const { default: Controls } = await import(
      '/voroforce/controls/controls.js'
    )
    const pick = Promise.withResolvers()
    const controls = Object.assign(Object.create(Controls.prototype), {
      pointer: {},
      cells: { focusedIndex: 0 },
      frozenPosition: { x: 120, y: 150 },
      avgSpeedTotal: 0,
      options: { interactionMaxSpeed: 1 },
      display: { getPositionCellIndices: () => pick.promise },
      dispatchEvent: () => {},
    })
    controls.onPointerClick({ clientX: 120, clientY: 150 })
    controls.cells.focusedIndex = 1
    controls.avgSpeedTotal = 5
    controls.updateRawPositionFromEvent({ clientX: 240, clientY: 200 })
    controls.rawPosition.index = 1
    pick.resolve([0, 1, 2, 3])
    await pick.promise
    return [controls.cells.selectedIndex, controls.rawPosition.index]
  })
  expect(result).toEqual([0, 1])
})

async function openSettings(page) {
  await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    store.getState().setSettingsOpen(true)
  })
}

test('Returning visitors see Karst once and keep their display choices', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.settings)
      localStorage.settings = JSON.stringify({
        version: 2,
        playedIntro: true,
        theme: 'dark',
        preset: 'depth',
        geometry: 'mesh',
        cellLimit: 25000,
        meshRounding: 65,
        userConfig: {},
      })
  })
  await page.goto('/?preset=minimal&geometry=voronoi')
  await requirePosterSupport(page)
  await waitForPreview(page)
  const banner = page.getByRole('complementary', { name: 'Karst' })
  await expect(banner).toHaveCount(0)
  await page.goto('/')
  for (const [name, url] of [
    ['Sandbox', 'https://karstbox.port80.ch/'],
    ['GitHub', 'https://github.com/gnovotny/karst'],
  ]) {
    const link = banner.getByRole('link', { name })
    await expect(link).toHaveAttribute('href', url)
    await expect(link).toHaveAttribute('target', '_blank')
  }
  await expect(banner.locator('img')).toHaveJSProperty('naturalWidth', 448)
  await expect(page.locator('#depth')).toBeChecked()
  await expect(page.locator('#mesh')).toBeChecked()
  await expect(
    page.getByRole('radio', { name: '25k', exact: true }),
  ).toBeChecked()
  await page.getByRole('button', { name: 'Continue' }).click()
  await waitForPreview(page)
  await page.waitForFunction(
    () => JSON.parse(localStorage.settings).playedIntro,
  )
  await expect(banner).toHaveCount(0)
  await page.reload()
  await waitForPreview(page)
  await expect(banner).toHaveCount(0)
  expect(
    await page.evaluate(() => JSON.parse(localStorage.settings)),
  ).toMatchObject({
    version: 3,
    playedIntro: true,
    preset: 'depth',
    geometry: 'mesh',
    cellLimit: 25000,
    meshRounding: 65,
  })
})

test('Replay Intro keeps floating film info on screen while crossing the grid', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.addInitScript(() => {
    if (!localStorage.settings)
      localStorage.settings = JSON.stringify({
        version: 3,
        playedIntro: true,
        preset: 'depth',
        geometry: 'voronoi',
        theme: 'dark',
        cellLimit: 50000,
        userConfig: {},
      })
  })
  await page.goto('/')
  await requirePosterSupport(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await Promise.all([
    page.waitForEvent('load'),
    page.getByText('Replay Intro', { exact: true }).click(),
  ])
  await page.getByRole('button', { name: 'Continue' }).click()
  await waitForPreview(page)
  const title = page.locator('h3').filter({ visible: true }).first()
  await expect(title).toBeVisible()
  const missed = await title.evaluate(async (el) => {
    const { store } = await import('/app/store/index.ts')
    const { controls } = window.instance
    while (store.getState().mode !== 0) await new Promise(requestAnimationFrame)
    controls.attach()
    controls.rawPosition = { x: 1340, y: 740 }
    let outside = 0
    for (let i = 0; i < 180; i++) {
      await new Promise(requestAnimationFrame)
      const rect = el.getBoundingClientRect()
      if (
        rect.left >= innerWidth ||
        rect.right <= 0 ||
        rect.top >= innerHeight ||
        rect.bottom <= 0
      )
        outside++
    }
    return outside
  })
  expect(missed).toBe(0)
})

test('Continue animates the WebGPU intro grid into Preview', async ({
  page,
}) => {
  await page.goto('/')
  await requirePosterSupport(page)
  await page.getByRole('button', { name: 'Continue' }).click()
  await waitForPreview(page)
  await page.waitForFunction(() => {
    const { lattice } = window.instance.config
    return lattice.cellWidth && !lattice.targetCellSizeViewportPercentage
  })
  const [first, later, target] = await page.evaluate(async () => {
    const { display, config } = window.instance
    const { device } = display
    // Read two adjacent sites from the actual simulation. The CPU copy
    // only holds the target grid once WebGPU owns the motion.
    const read = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    async function spacing() {
      const encoder = device.createCommandEncoder()
      encoder.copyBufferToBuffer(display.previousMotion, 0, read, 0, 32)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const data = new Float32Array(read.getMappedRange())
      const width = data[4] - data[0]
      read.unmap()
      return width
    }
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame)
    const start = await spacing()
    for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame)
    const end = await spacing()
    read.destroy()
    return [start, end, config.lattice.cellWidth]
  })
  expect(later).toBeLessThan(first * 0.95)
  expect(later).toBeGreaterThan(target)
})

for (const gpu of [true, false]) {
  test(`Intro hides Engine and defaults to ${gpu ? 'WebGPU' : 'WebGL'}`, async ({
    page,
  }) => {
    await page.addInitScript((gpu) => {
      if (!gpu) Object.defineProperty(navigator, 'gpu', { value: undefined })
    }, gpu)
    await page.goto('/')
    if (gpu) await requirePosterSupport(page)
    await expect(page.getByText('Your device')).toHaveCount(0)
    await expect(page.getByText('10k', { exact: true })).toHaveCount(0)
    await expect(
      page.getByRole('radio', { name: gpu ? '50k' : '25k', exact: true }),
    ).toBeChecked()
    for (const name of ['100k', '200k', '500k']) {
      const option = page.getByRole('radio', { name, exact: true })
      if (gpu) await expect(option).toBeEnabled()
      else await expect(option).toHaveCount(0)
    }
    await expect(page.locator('#minimal')).toBeChecked()
    await expect(page.getByText('Engine', { exact: true })).toHaveCount(0)
    if (gpu) {
      await expect(page.locator('#chaos')).toBeDisabled()
      await page.locator('label[for="mesh"]').click()
      await expect(page.locator('#mesh')).toBeChecked()
      await expect(page.getByText('Mesh rounding')).toHaveCount(0)
      await page.locator('label[for="voronoi"]').click()
    } else {
      await expect(page.locator('#chaos')).toBeEnabled()
      await expect(page.getByText('Geometry', { exact: true })).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'Continue' }).click()
    await waitForPreview(page)
    expect(
      await page.evaluate(
        () => window.instance.canvas.dataset.renderer ?? 'webgl',
      ),
    ).toBe(gpu ? 'webgpu' : 'webgl')
  })
}

for (const [device, width, height, preset, count, userAgent] of [
  [
    'phone',
    390,
    844,
    'mobile',
    10000,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  ],
  [
    'tablet',
    1024,
    1366,
    'minimal',
    25000,
    'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  ],
]) {
  test.describe(`First visit on a ${device}`, () => {
    test.use({ userAgent, viewport: { width, height }, hasTouch: true })
    test('applies the default preset and film count in one step', async ({
      page,
    }) => {
      await page.goto('/')
      if (device === 'phone') {
        const banner = page.getByRole('complementary', { name: 'Karst' })
        await expect(banner.getByRole('link', { name: 'GitHub' })).toBeVisible()
        await expect(banner.getByRole('link')).toHaveCount(1)
        await expect(banner.locator('img')).toHaveCount(0)
      }
      await page.getByRole('button', { name: 'Continue' }).click()
      await waitForPreview(page)
      expect(
        await page.evaluate(() => JSON.parse(localStorage.settings)),
      ).toMatchObject({ preset, cellLimit: count })
      expect(await page.evaluate(() => window.instance.cells.length)).toBe(
        count,
      )
    })
  })
}

for (const apply of [true, false]) {
  test(`Slow rendering suggestion can be ${apply ? 'applied' : 'dismissed'} without automatic changes`, async ({
    page,
  }) => {
    await page.goto(
      '/?noLoaderUI=1&preset=minimal&geometry=voronoi&cells=50000',
    )
    await waitForPreview(page)
    await page.waitForFunction(async () => {
      const { store } = await import('/app/store/index.ts')
      return (
        store.getState().voroforceMediaPreloaded &&
        window.instance.ticker.elapsed > 1200
      )
    })
    await page.evaluate(async () => {
      const { store } = await import('/app/store/index.ts')
      const monitor = store.getState().performanceMonitor
      monitor.reset()
      for (let t = 0; t <= 13000; t += 40) monitor.onTick(t)
    })
    const suggestion = page.getByLabel('Performance suggestion')
    await expect(suggestion).toContainText('25 FPS')
    expect(await page.evaluate(() => window.instance.cells.length)).toBe(50000)
    if (apply) {
      await suggestion.getByText('Use 25,000 films').click()
      await page.waitForFunction(() => !window.instance)
      await waitForPreview(page)
      expect(await page.evaluate(() => window.instance.cells.length)).toBe(
        25000,
      )
    } else {
      await suggestion.getByText('Keep current settings').click()
      await expect(suggestion).toHaveCount(0)
      expect(await page.evaluate(() => window.instance.cells.length)).toBe(
        50000,
      )
    }
  })
}

test('Mobile at 10k keeps the focused poster large in Preview and Select', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    let seed = 123
    Math.random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
  })
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=mobile&geometry=voronoi',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () =>
      window.instance.cells.focused && window.instance.ticker.elapsed > 3000,
  )
  expect(await page.evaluate(() => window.instance.cells.length)).toBe(10000)
  const covers = (halfWidth, halfHeight) =>
    page.waitForFunction(
      async ([w, h]) => {
        const { cells, display, controls } = window.instance
        const { x, y } = controls.pointer
        const id = cells.focusedIndex
        const picks = await Promise.all(
          [
            [w, 0],
            [-w, 0],
            [0, h],
            [0, -h],
          ].map(([dx, dy]) =>
            display.getPositionCellIndices({ x: x + dx, y: y + dy }),
          ),
        )
        return picks.every((hit) => hit?.[0] === id)
      },
      [halfWidth, halfHeight],
    )
  await covers(53, 70)
  await page.evaluate(() => {
    const { controls } = window.instance
    controls.requestSelection(controls.pointer)
  })
  await page.waitForFunction(() => window.instance.controls.hasSelection())
  await covers(81, 118)
  await expect(page.getByRole('dialog')).toBeVisible()
})

for (const preset of ['minimal', 'mobile', 'depth']) {
  test(`Returning ${preset} WebGPU visits skip the loader through resize`, async ({
    page,
  }) => {
    const mobile = preset === 'mobile'
    await page.setViewportSize(
      mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    )
    await page.addInitScript((preset) => {
      localStorage.settings = JSON.stringify({
        version: 3,
        preset,
        geometry: 'voronoi',
        playedIntro: true,
        theme: 'dark',
        userConfig: {},
      })
      window.sawLoader = false
      new MutationObserver(() => {
        if (document.querySelector('h1')) window.sawLoader = true
      }).observe(document, { subtree: true, childList: true })
    }, preset)
    await page.goto('/')
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    const next = mobile
      ? { width: 844, height: 390 }
      : { width: 1920, height: 1080 }
    await page.setViewportSize(next)
    await page.waitForFunction(({ width }) => {
      const { dimensions, displayWarmedUp, cells } = window.instance
      return dimensions.width === width && displayWarmedUp && !!cells.focused
    }, next)
    await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(1)
    expect(await page.evaluate(() => window.sawLoader)).toBe(false)
  })
}

test('Returning WebGL visits retain the loader on load and resize', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.settings = JSON.stringify({
      version: 3,
      preset: 'minimal',
      engine: 'webgl',
      playedIntro: true,
      theme: 'dark',
      userConfig: {},
    })
  })
  await page.goto('/')
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.locator('h1')).toHaveCount(0)
  await page.setViewportSize({ width: 1100, height: 700 })
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Karst' })).toHaveCount(
    0,
  )
})

for (const portrait of [false, true]) {
  test(`Settings drags only from header and footer in ${portrait ? 'portrait' : 'landscape'}`, async ({
    page,
  }) => {
    if (portrait) await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(
      '/?noLoaderUI=1&preset=minimal&geometry=voronoi&cells=10000',
    )
    await waitForPreview(page)
    await openSettings(page)
    const dialog = page.getByRole('dialog')
    const header = dialog.locator('header')
    await header.hover()
    // Vaul ignores vertical gestures during the opening animation.
    if (portrait) await page.waitForTimeout(510)
    const drag = async (target, moves) => {
      const box = await target.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const axis = portrait ? 'y' : 'x'
      const start = (await dialog.boundingBox())[axis]
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + (portrait ? 0 : 50), y + (portrait ? 50 : 0), {
        steps: 6,
      })
      const travel = (await dialog.boundingBox())[axis] - start
      await page.mouse.move(x, y, { steps: 6 })
      await page.mouse.up()
      if (moves) expect(travel).toBeGreaterThan(20)
      else expect(Math.abs(travel)).toBeLessThan(1)
    }
    await drag(dialog.getByText('Engine', { exact: true }), false)
    await drag(header, true)
    await dialog.locator('footer').hover()
    await drag(dialog.locator('footer'), true)
  })
}

test('WebGL caps the picker at 50k and preserves pending WebGPU choices', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=200000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  await page.locator('label[for="500000"]').click()
  await page.locator('label[for="webgl"]').click()
  await expect(page.getByRole('radio', { name: '50k' })).toBeChecked()
  await expect(
    page.getByRole('radio', { name: /^(100|200|500)k$/ }),
  ).toHaveCount(0)
  await page.locator('label[for="webgpu"]').click()
  await expect(page.getByRole('radio', { name: '500k' })).toBeChecked()
  await page.locator('label[for="webgl"]').click()
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForURL('**/?noLoaderUI=1')
  await waitForPreview(page)
  expect(await page.evaluate(() => window.instance.cells.length)).toBe(50000)
})

test('Reset restores display defaults without replaying Intro or losing saved films and links', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.settings)
      localStorage.settings = JSON.stringify({
        version: 3,
        playedIntro: true,
        theme: 'dark',
        engine: 'webgl',
        geometry: 'mesh',
        meshRounding: 12,
        cellLimit: 25000,
        preset: 'depth',
        userConfig: {
          fastDepth: true,
          fullResolution: true,
          favorites: { 42: { title: 'Saved', tmdbId: 42 } },
          customLinks: [{ name: 'Saved link', baseUrl: 'https://example.org' }],
        },
      })
  })
  await page.goto(
    '/?noLoaderUI=1&renderer=webgl&preset=depth&geometry=voronoi&cells=25000&resolution=full&depthMode=analytic&search=fast',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  await page.getByRole('button', { name: 'Reset' }).click()
  await page.waitForURL('**/?noLoaderUI=1')
  await waitForPreview(page)
  expect(await page.evaluate(() => JSON.parse(localStorage.settings))).toEqual({
    version: 3,
    playedIntro: true,
    theme: 'dark',
    preset: 'minimal',
    cellLimit: 50000,
    userConfig: {
      favorites: { 42: { title: 'Saved', tmdbId: 42 } },
      customLinks: [{ name: 'Saved link', baseUrl: 'https://example.org' }],
    },
  })
  await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(1)
})

test('rendering switches follow pending choices and override links on Apply', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=depth&geometry=voronoi&resolution=adaptive&depthMode=standard',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  const rendering = page.getByRole('group', { name: 'Rendering', exact: true })
  const fast = rendering.getByRole('switch', { name: 'Fast Depth' })
  const full = rendering.getByRole('switch', { name: 'Full resolution' })
  const choose = (id) => page.locator(`label[for="${id}"]`).click()
  await expect(fast).not.toBeChecked()
  await expect(full).not.toBeChecked()
  await full.hover()
  await expect(page.getByRole('tooltip')).toContainText('frame rate')
  await full.click()
  await fast.click()
  await choose('mesh')
  await expect(full).toHaveCount(0)
  await expect(fast).toBeChecked()
  await choose('minimal')
  await expect(rendering).toHaveCount(0)
  await choose('webgl')
  await expect(full).toHaveCount(0)
  await choose('webgpu')
  await choose('depth')
  await choose('voronoi')
  await expect(full).toBeChecked()
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForURL('**/?noLoaderUI=1')
  await waitForPreview(page)
  expect(
    await page.evaluate(() => {
      const { display } = window.instance
      return [
        display.pipelines.analyticDepth,
        display.config.display.renderer.resolution,
      ]
    }),
  ).toEqual([true, 'full'])
  await openSettings(page)
  await expect(fast).toBeChecked()
  await expect(full).toBeChecked()
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=depth&geometry=voronoi&resolution=adaptive&depthMode=standard',
  )
  await waitForPreview(page)
  await openSettings(page)
  await expect(full).not.toBeChecked()
  await expect(fast).not.toBeChecked()
})

test('picker descriptions appear only when hovering unselected choices', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=50000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  const tooltip = page.getByRole('tooltip')
  const option = (id) => page.locator(`label[for="${id}"]`)
  await page.locator('#depth').focus()
  await page.waitForTimeout(300)
  await expect(tooltip).toHaveCount(0)
  for (const [id, text] of [
    ['webgl', 'Fallback'],
    ['depth', 'Curved rims'],
    ['mesh', 'Flexible grid'],
  ]) {
    await option(id).hover()
    await expect(tooltip).toContainText(text)
  }
  await option('mesh').click()
  await expect(tooltip).toHaveCount(0)
  await option('voronoi').hover()
  await expect(tooltip).toHaveText('Organic cells')
  for (const id of ['webgpu', 'minimal', 'mesh']) {
    await option(id).hover()
    await page.waitForTimeout(300)
    await expect(tooltip).toHaveCount(0)
  }
  await option('webgl').click()
  await option('webgpu').hover()
  await expect(tooltip).toHaveText('State of the art')
})

test('Engine settings restrict Chaos and persist the applied renderer', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=50000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  await expect(page.locator('#webgpu')).toBeChecked()
  await expect(page.locator('#chaos')).toBeDisabled()
  const chaos = page.locator('label[for="chaos"]')
  await expect(chaos).toHaveCSS('cursor', 'not-allowed')
  await chaos.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Only available in WebGL')
  await page.locator('label[for="webgl"]').click()
  await expect(page.getByText('Geometry', { exact: true })).toHaveCount(0)
  await chaos.click()
  await expect(page.locator('#chaos')).toBeChecked()
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForURL('**/?noLoaderUI=1&cells=50000')
  await page.waitForFunction(() => !window.instance)
  await waitForPreview(page)
  await page.waitForFunction(
    () => window.instance.display.gl && window.instance.cells.focused,
  )
  expect(
    await page.evaluate(() => JSON.parse(localStorage.settings)),
  ).toMatchObject({ engine: 'webgl', preset: 'chaos', geometry: 'voronoi' })
  await openSettings(page)
  await expect(page.locator('#webgl')).toBeChecked()
  await page.locator('label[for="webgpu"]').click()
  await expect(page.locator('#chaos')).toBeDisabled()
  await expect(page.locator('#minimal')).toBeChecked()
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForFunction(() => !window.instance)
  await waitForPreview(page)
  await expect(page.locator('canvas[data-renderer="webgpu"]')).toHaveCount(1)
})

test('geometry survives preset changes and applying settings clears link overrides', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&preset=depth&geometry=voronoi&meshRounding=145',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await openSettings(page)
  const slider = page.getByRole('slider', { name: 'Mesh rounding' })
  const number = page.getByRole('spinbutton', { name: 'Mesh rounding value' })
  await expect(slider).toBeHidden()
  await page.locator('label[for="mesh"]').click()
  const additional = page.getByRole('group', { name: 'Additional settings' })
  await expect(additional.locator('#mesh-rounding')).toBeVisible()
  await expect(additional.getByText('Cell seeds')).toHaveCount(0)
  await expect(number).toHaveValue('145')
  await slider.press('End')
  await expect(number).toHaveValue('200')
  await number.fill('0')
  await expect(slider).toHaveValue('0')
  await expect(page.locator('#chaos')).toBeDisabled()
  await page.locator('label[for="webgl"]').click()
  await expect(slider).toBeHidden()
  await expect(additional.getByText('Cell seeds')).toBeVisible()
  await expect(page.getByText('Geometry', { exact: true })).toHaveCount(0)
  await expect(page.locator('#voronoi, #mesh')).toHaveCount(0)
  await page.locator('label[for="webgpu"]').click()
  await page.locator('label[for="minimal"]').click()
  await expect(page.locator('#mesh')).toBeChecked()
  await expect(number).toHaveValue('0')
  await page.locator('label[for="depth"]').click()
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForURL('**/?noLoaderUI=1')
  await page.waitForFunction(() => !window.instance)
  await waitForPreview(page)
  expect(
    await page.evaluate(() => {
      const { display } = window.instance
      const { preset, geometry, meshRounding } = JSON.parse(
        localStorage.settings,
      )
      return [
        preset,
        geometry,
        display.pipelines.mesh,
        !!display.edges,
        meshRounding,
        display.config.display.renderer.meshRounding,
      ]
    }),
  ).toEqual(['depth', 'mesh', true, true, 0, 0])
})

for (const query of ['', '&renderer=webgpu', '&simulation=webgpu']) {
  test(`Chaos stays on WebGL with CPU simulation${query}`, async ({ page }) => {
    await page.goto(
      `/?noLoaderUI=1&preset=chaos&geometry=mesh&cells=50000${query}`,
    )
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    expect(
      await page.evaluate(() => {
        const { display, config } = window.instance
        return [display.gl?.getError(), config.multiThreading.webgpu]
      }),
    ).toEqual([0, false])
  })
}

test('legacy Mesh preferences migrate and unsupported presets use Voronoi', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.settings)
      localStorage.settings = JSON.stringify({
        version: 1,
        preset: 'mesh',
        cellLimit: 10000,
        playedIntro: true,
        theme: 'dark',
        userConfig: {},
      })
  })
  await page.goto('/?noLoaderUI=1&preset=chaos')
  await requirePosterSupport(page)
  await waitForPreview(page)
  expect(
    await page.evaluate(() => {
      const { preset, geometry, cellLimit } = JSON.parse(localStorage.settings)
      return [preset, geometry, cellLimit, !!window.instance.display.gl]
    }),
  ).toEqual(['minimal', 'mesh', 10000, true])
  await page.goto('/?noLoaderUI=1')
  await waitForPreview(page)
  expect(
    await page.evaluate(() => window.instance.display.pipelines.mesh),
  ).toBe(true)
})

test('Mesh selection follows the rasterized poster through motion and resize', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!window.GPUDevice) return
    const create = GPUDevice.prototype.createTexture
    GPUDevice.prototype.createTexture = function (desc) {
      if (desc.format === 'r32uint') desc.usage |= GPUTextureUsage.COPY_SRC
      return create.call(this, desc)
    }
  })
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=mesh&cells=50000')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () => window.instance.display.posters.stableFrames >= 30,
  )
  const check = () =>
    page.evaluate(async () => {
      const { display, dimensions } = window.instance
      const { device, targets, frame } = display
      const image = targets[0][0]
      const stride = Math.ceil(frame.width / 64) * 64
      const buffer = device.createBuffer({
        size: stride * frame.height * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      })
      const encoder = device.createCommandEncoder()
      encoder.copyTextureToBuffer(
        { texture: image },
        { buffer, bytesPerRow: stride * 4 },
        [frame.width, frame.height],
      )
      device.queue.submit([encoder.finish()])
      const points = [
        [0.2, 0.7],
        [0.5, 0.5],
        [0.8, 0.3],
      ]
      const hits = await Promise.all(
        points.map(([x, y]) =>
          display.getPositionCellIndices({
            x: x * dimensions.width,
            y: y * dimensions.height,
          }),
        ),
      )
      await buffer.mapAsync(GPUMapMode.READ)
      const data = new Uint32Array(buffer.getMappedRange())
      let covered = true
      for (let y = 0; y < frame.height; y++) {
        const start = y * stride
        if (data.subarray(start, start + frame.width).includes(0)) {
          covered = false
          break
        }
      }
      const matches = points.every(([x, y], i) => {
        const pixel =
          Math.floor(y * frame.height) * stride + Math.floor(x * frame.width)
        return (
          data[pixel] > 0 &&
          hits[i]?.[0] === data[pixel] - 1 &&
          new Set(hits[i]).size === 4
        )
      })
      buffer.unmap()
      buffer.destroy()
      return covered && matches
    })
  expect(await check()).toBe(true)
  await page.evaluate(() => {
    const { controls, cells } = window.instance
    controls.requestSelection({ index: cells.focusedIndex })
  })
  await page.waitForFunction(
    () =>
      window.instance.cells.selected &&
      window.instance.cells.selected === window.instance.cells.focused,
  )
  await page.setViewportSize({ width: 960, height: 540 })
  await page.waitForFunction(
    () =>
      window.instance.display.frame.width === 960 &&
      window.instance.display.posters.stableFrames >= 24,
  )
  expect(await check()).toBe(true)
  await page.evaluate(() => {
    const { controls } = window.instance
    controls.deselect()
    controls.attach()
    controls.rawPosition = { x: 800, y: 100 }
  })
  await page.waitForFunction(
    () => window.instance.controls.pointer.speedScale > 0.1,
  )
  expect(await check()).toBe(true)
})

for (const [preset, geometry] of [
  ['depth', 'voronoi'],
  ['depth', 'mesh'],
  ['minimal', 'mesh'],
  ['minimal', 'voronoi'],
]) {
  test(`${preset} ${geometry} launches without the loader and retains detail in Select mode`, async ({
    page,
  }) => {
    await checkSelectedDetail(page, preset, geometry)
  })
}

async function checkSelectedDetail(page, preset, geometry) {
  await page.goto(
    `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&geometry=${geometry}&cells=50000`,
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await expect(page.locator('#root h1')).toHaveCount(0)
  await page.waitForFunction(
    () => window.instance.display.posters.stableFrames >= 24,
  )
  if (preset === 'minimal') {
    expect(
      await page.evaluate(() =>
        window.instance.display.posters.detailTargets(),
      ),
    ).toHaveLength(1)
  }
  const modes = await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    const { controls, cells } = window.instance
    const preview = store.getState().mode
    controls.attach()
    controls.selectCell(cells.focusedIndex)
    return [preview, store.getState().mode]
  })
  expect(modes).toEqual([0, 1])
  await page.waitForFunction(() => {
    const { cells, display } = window.instance
    const { posters } = display
    return (
      cells.selected === cells.focused &&
      posters.stableFrames >= 24 &&
      posters.detailIds.includes(cells.selected.id)
    )
  })
  if (preset === 'minimal') {
    // Entering Select can leave focus unchanged. The surrounding JPEGs
    // must still be fetched and their layers visible to the shader.
    expect(
      await page.evaluate(() =>
        window.instance.display.posters.detailTargets(),
      ),
    ).toHaveLength(9)
    await page.waitForFunction(() => {
      const { display, cells } = window.instance
      const { posters, uniforms } = display
      const cols = posters.config.lattice.cols
      const ids = [uniforms[40], ...uniforms.slice(68, 76)]
      return [-cols, 0, cols].every((row) =>
        [-1, 0, 1].every((col) => {
          const id = cells[cells.focusedIndex + row + col]?.id
          return id == null || id >= posters.single.layers || ids.includes(id)
        }),
      )
    })
  }
  await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    store.getState().exitSelectMode()
  })
  await page.waitForFunction(() => window.instance.cells.selectedIndex == null)
}

test('Depth delays neighbor downloads and reuses cached detail across focus changes', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000')
  await requirePosterSupport(page)
  await waitForPreview(page)
  test.skip(
    !(await page.evaluate(() => !!window.instance.display.posters.single)),
    'No individual JPEGs configured',
  )
  await page.waitForFunction(() => {
    const { posters } = window.instance.display
    return (
      posters.stableFrames >= 24 &&
      posters
        .detailTargets()
        .every(
          (id) =>
            id == null ||
            id >= posters.single.layers ||
            posters.detailIds.includes(id),
        )
    )
  })
  const result = await page.evaluate(async () => {
    const { ticker, display } = window.instance
    ticker.kill()
    await new Promise(requestAnimationFrame)
    const posters = display.posters
    posters.refresh()
    posters.detailIds.fill(-1)
    // Exercise a 3-column grid with a partial last row and a duplicate poster.
    const cells = [0, 1, 2, 3, 4, 5, 3, 7].map((id) => ({ id }))
    posters.cells = cells
    posters.config = { lattice: { cols: 3 } }
    const requests = []
    posters.loadDetail = (id, layer, signal) =>
      requests.push({ id, layer, signal })
    const tick = (index, frames) => {
      cells.focusedIndex = index
      cells.focused = cells[index]
      for (let i = 0; i < frames; i++) posters.update({ clearBuffer() {} })
      return requests.map((r) => r.id)
    }
    const sweep = tick(0, 5)
    const focus = tick(4, 23)
    const settled = tick(4, 1)
    for (const { id, layer } of requests.slice().reverse())
      posters.detailIds[layer] = id
    const cached = Array.from(posters.detailIds)
    const previous = requests.splice(0)
    const edge = tick(3, 24)
    const cancelled = previous.every((r) => r.signal.aborted)
    const replaced = requests.map((r) => cached[r.layer])
    return { sweep, focus, settled, cached, edge, cancelled, replaced }
  })
  expect(result.sweep).toEqual([])
  expect(result.focus).toEqual([4])
  expect(result.settled).toEqual([4, 3, 5, 1, 7])
  expect(result.cached).toEqual(result.settled)
  expect(result.edge).toEqual([0])
  expect(result.cancelled).toBe(true)
  expect(result.replaced).toEqual([5])
})

for (const geometry of ['voronoi', 'mesh']) {
  for (const mode of ['default', 'analytic', 'adaptive-foveated', 'wake']) {
    test(`Depth ${geometry} ${mode} picks the drawn texels and validates the surface`, async ({
      page,
    }) => {
      await checkDepthSurface(page, geometry, mode)
    })
  }
}

test('Depth Voronoi Select settles on a pinned diagonal neighbor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(
    '/?renderer=webgpu&preset=depth&geometry=voronoi&cells=50000&noLoaderUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.cells.focused != null)
  const result = await page.evaluate(async () => {
    const { controls, cells, config, display } = window.instance
    const advance = async (frames) => {
      for (let i = 0; i < frames; i++) await new Promise(requestAnimationFrame)
    }
    await advance(30)
    controls.attach()
    controls.rawPosition = { x: 1215, y: 307 }
    await advance(110)
    controls.selectCell(cells.focusedIndex)
    await advance(70)
    const index = cells.focusedIndex + config.lattice.cols + 1
    controls.requestSelection({ index }, index)
    await advance(100)
    let travel = 0
    const focused = new Set()
    for (let i = 0; i < 45; i++) {
      await advance(1)
      travel += controls.speed.total
      focused.add(cells.focusedIndex)
    }
    const [picked] = await display.getPositionCellIndices(controls.pointer)
    return { index, focused: [...focused], travel, picked }
  })
  expect(result.travel).toBeLessThan(2)
  expect(result.focused).toEqual([result.index])
  expect(result.picked).toBe(result.index)

  // The logical focus can advance while the visible poster still lags behind.
  const cols = await page.evaluate(() => window.instance.config.lattice.cols)
  let target = result.index
  for (const [key, delta] of [
    ['ArrowLeft', -1],
    ['ArrowUp', -cols],
    ['ArrowRight', 1],
    ['ArrowDown', cols],
  ]) {
    target += delta
    await page.keyboard.press(key)
    const sample = await page.evaluate(async () => {
      const { controls, cells, display } = window.instance
      const start = performance.now()
      while (performance.now() - start < 500)
        await new Promise(requestAnimationFrame)
      const { pointer } = controls
      const [picked] = await display.getPositionCellIndices(pointer)
      const poster = cells.selected
      return {
        selected: poster.index,
        picked,
        distance: Math.hypot(poster.x - pointer.x, poster.y - pointer.y),
      }
    })
    expect(sample.selected).toBe(target)
    expect(sample.distance).toBeLessThan(20)
    expect(sample.picked).toBe(target)
  }
})

test('dense Depth Select stops scrolling after a sweep and rapid zoom reversals', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(
    '/?renderer=webgpu&preset=depth&geometry=voronoi&cells=500000&noLoaderUI=1&disableUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.cells.focusedIndex != null)
  await page.mouse.move(720, 450)
  await page.evaluate(() => {
    const { cells, controls, display } = window.instance
    const gpu = display.gpu
    const step = gpu.step.bind(gpu)
    window.ticks = 0
    gpu.step = (...args) => {
      step(...args)
      window.ticks++
    }
    controls.attach()
    controls.selectCell(cells.focusedIndex)
  })
  const advance = async (ticks) => {
    const start = await page.evaluate(() => window.ticks)
    await page.waitForFunction((end) => window.ticks >= end, start + ticks)
  }
  await advance(80)
  await page.mouse.move(400, 235, { steps: 3 })
  await advance(30)
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.instance.controls.deselect())
    await advance(12)
    await page.evaluate(() => {
      const { cells, controls } = window.instance
      controls.selectCell(cells.focusedIndex)
    })
    await advance(14)
  }
  await page.waitForFunction(() => {
    const { pointer } = window.instance.controls
    return Math.hypot(pointer.x - 400, pointer.y - 235) < 1
  })
  await advance(100)
  const focus = () =>
    page.evaluate(() => {
      const { col, row } = window.instance.cells.focused
      return [col, row]
    })
  const [x, y] = await focus()
  await advance(60)
  const [nextX, nextY] = await focus()
  // Allow a final handoff at a border, but no continued travel across rows.
  expect(
    Math.max(Math.abs(nextX - x), Math.abs(nextY - y)),
  ).toBeLessThanOrEqual(2)
})

test('Minimal Select keeps the Voronoi lens shape steady across horizontal focus changes', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=50000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.cells.focused)
  const start = await page.evaluate(() => {
    const { controls, cells, display } = window.instance
    controls.attach()
    controls.selectCell(cells.focusedIndex)
    return display.posters.frame
  })
  await page.waitForFunction(
    (frame) => window.instance.display.posters.frame > frame + 60,
    start,
  )
  const change = await page.evaluate(async () => {
    const { ticker, cells, display } = window.instance
    ticker.kill()
    await new Promise(requestAnimationFrame)
    // Hold motion fixed and alternate the winner across the same border.
    // The fitted radius used to change even with a stationary center.
    const { device, lensShape } = display
    const staging = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    const first = cells.focusedIndex
    const sample = async (index) => {
      cells.focusedIndex = index
      display.clock.steps = 1
      display.update()
      const encoder = device.createCommandEncoder()
      encoder.copyBufferToBuffer(lensShape, 0, staging, 0, 16)
      device.queue.submit([encoder.finish()])
      await staging.mapAsync(GPUMapMode.READ)
      const fit = Array.from(new Float32Array(staging.getMappedRange()))
      staging.unmap()
      return fit
    }
    const a = await sample(first)
    const b = await sample(first + 1)
    const c = await sample(first)
    staging.destroy()
    return Math.max(
      ...a.map((x, i) => Math.max(Math.abs(x - b[i]), Math.abs(b[i] - c[i]))),
    )
  })
  expect(change).toBeLessThan(0.0001)
})

test('Voronoi lens follows diagonal spacing and stays bounded during turns', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=10000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  const shapes = await page.evaluate(async () => {
    const { display } = window.instance
    const { device, pipelines } = display
    const sample = async (shear, stretch = 0) => {
      const view = new Float32Array(display.uniforms.length)
      view.set([300, 300, 3, 9])
      view.set([1, 4, 0, 0, 1.5], 11)
      view[47] = 1 // Enable the Preview lens fit.
      view[66] = stretch
      // Mirror the diagonals while keeping identical width and height.
      const motion = new Float32Array(9 * 4)
      for (let i = 0; i < 9; i++) {
        const x = (i % 3) - 1
        const y = Math.floor(i / 3) - 1
        motion.set(
          [100 + 20 * (x + shear * y), 100 + 30 * (y + shear * x)],
          4 * i,
        )
      }
      const buffers = [
        view,
        motion,
        new Float32Array(18),
        new Float32Array(72),
        new Float32Array(4),
      ].map((data, i) => {
        const buffer = device.createBuffer({
          size: data.byteLength,
          usage:
            (i ? GPUBufferUsage.STORAGE : GPUBufferUsage.UNIFORM) |
            GPUBufferUsage.COPY_DST |
            GPUBufferUsage.COPY_SRC,
        })
        device.queue.writeBuffer(buffer, 0, data)
        return buffer
      })
      const staging = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      })
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipelines.prepare)
      pass.setBindGroup(
        0,
        display.group(
          pipelines.prepare,
          buffers.map((buffer, i) => [i === 4 ? 16 : i, { buffer }]),
        ),
      )
      pass.dispatchWorkgroups(1)
      pass.end()
      encoder.copyBufferToBuffer(buffers[4], 0, staging, 0, 16)
      device.queue.submit([encoder.finish()])
      await staging.mapAsync(GPUMapMode.READ)
      const shape = Array.from(new Float32Array(staging.getMappedRange()))
      staging.destroy()
      for (const buffer of buffers) buffer.destroy()
      return shape
    }
    return [
      await sample(0),
      await sample(0.2),
      await sample(-0.2),
      await sample(0.7, 0.13),
    ]
  })
  const [neutral, down, up, turn] = shapes
  expect(neutral).toEqual([0, 0, 0, 0])
  expect(down.slice(0, 3)).toEqual([0, 0, 0])
  expect(down[3]).toBeGreaterThan(0.05)
  expect(up[3]).toBeCloseTo(-down[3], 5)
  expect(turn[3]).toBeCloseTo(0.05, 5)
})

test('Voronoi recovers stale winners and crosses a compressed row at the lens edge', async ({
  page,
}) => {
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&search=blocks&cells=10000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  const winners = await page.evaluate(async () => {
    const { display } = window.instance
    const { device, pipelines, wakeBindings } = display
    const pipeline = pipelines.coarse
    // A single texel makes every history probe return the same old four IDs.
    const texture = device.createTexture({
      size: [1, 1],
      format: pipelines.blockFormat,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    })
    device.queue.writeTexture(
      { texture },
      new Uint16Array([10, 11, 19, 20]),
      {},
      [1, 1],
    )
    const target = device.createTexture({
      size: [1, 1],
      format: pipelines.blockFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })
    const staging = device.createBuffer({
      size: 80,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const view = new Float32Array(display.uniforms.length)
    view.set([1, 1, 9, 27])
    view.set([0.5, 8, 10, 0], 8)
    view[15] = 1
    view.set([1, 1, 1, 1], 52)
    const buffer = (data, usage) => {
      const result = device.createBuffer({
        size: data.byteLength,
        usage: usage | GPUBufferUsage.COPY_DST,
      })
      device.queue.writeBuffer(result, 0, data)
      return { buffer: result }
    }
    const encoder = device.createCommandEncoder()
    // The first grid moved five columns. In the second, a sideways bend
    // puts the closest site beyond a local minimum at column one.
    const grids = [
      [-5, -4, -3, -2, -1, 0, 1, 2, 3],
      [-2, -1, 1.2, 0.1, 2, 3, 4, 5, 6],
      // A turn can leave the focus and its nearest site beyond both rings.
      [-2, -1, 1.2, 2, 1.5, 0.1, 1.1, 2, 3],
      // A thin folded row can bring column eight closer than column three.
      [9, 7, 5, 1, 2, 3, 4, 5, 6],
      // At the periphery the missing site is two columns and one row away.
      [-4, -1, -3, 3, 4, 5, 6, 7, 8],
    ]
    // Exercise both full-resolution history and the 2x2 block search.
    const cases = [...grids, ...grids]
    cases.forEach((xs, slot) => {
      const index = slot % grids.length
      view[62] = slot < grids.length ? 1 : 2
      view[4] = index >= 3 ? 0.55 : 0
      view[9] = index < 2 ? 8 : 0.5
      view[12] = index === 2 ? 15 : 9
      const sites = new Float32Array(27 * 8)
      for (let i = 0; i < 27; i++)
        sites.set([0.5 + xs[i % 9], 0.5 + 5 * (Math.floor(i / 9) - 1)], 8 * i)
      if (index === 3) {
        sites.set([-0.5, -0.5], 12 * 8)
        sites.set([0.6, 0.6], 26 * 8)
      }
      if (index === 4) {
        view[9] = 25
        sites.set([-0.5, 1.5], 10 * 8)
        sites.set([0.6, 0.4], 3 * 8)
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: target.createView(), loadOp: 'clear', storeOp: 'store' },
        ],
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        display.group(pipeline, [
          [0, buffer(view, GPUBufferUsage.UNIFORM)],
          [4, buffer(sites, GPUBufferUsage.STORAGE)],
          [5, texture.createView()],
          ...wakeBindings,
        ]),
      )
      pass.draw(3)
      pass.end()
      encoder.copyTextureToBuffer(
        { texture: target },
        { buffer: staging, offset: slot * 8 },
        [1, 1],
      )
    })
    device.queue.submit([encoder.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    const ids = new Uint16Array(staging.getMappedRange())
    return cases.map((_, i) => ids[i * 4] - 1)
  })
  expect(winners).toEqual([14, 12, 14, 26, 3, 14, 12, 14, 26, 3])
})

for (const geometry of ['voronoi', 'mesh']) {
  test(`${geometry} selection sends one outward pulse and a softer return after idle`, async ({
    page,
  }) => {
    await page.goto(
      `/?noLoaderUI=1&renderer=webgpu&preset=depth&geometry=${geometry}&cells=10000`,
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    await page.evaluate(() => {
      const { display, controls, cells } = window.instance
      const wake = display.wake
      const encode = wake.encode.bind(wake)
      window.pulses = []
      wake.encode = (...args) => {
        const before = wake.time
        encode(...args)
        if (wake.time !== before && wake.time != null)
          window.pulses.push(wake.params[11])
      }
      controls.requestSelection({ index: cells.focusedIndex })
    })
    await page.waitForFunction(() => {
      const { cells, display } = window.instance
      return cells.selected && display.wake.time == null
    })
    await page.evaluate(() => window.instance.controls.deselect())
    await page.waitForFunction(() => {
      const wake = window.instance.display.wake
      return !wake.selected && wake.time != null && wake.pulseTicks === 0
    })
    const pulses = await page.evaluate(() => window.pulses)
    const outward = Math.max(...pulses)
    const inward = -Math.min(...pulses)
    expect(outward).toBeGreaterThan(0)
    expect(inward).toBeGreaterThan(0)
    expect(inward).toBeLessThan(outward)
    expect(pulses.filter((p, i) => p > 0 && !(pulses[i - 1] > 0))).toHaveLength(
      1,
    )
    expect(pulses.filter((p, i) => p < 0 && !(pulses[i - 1] < 0))).toHaveLength(
      1,
    )
  })
}

test('the Voronoi bulge slows waves on its sides and leaves the center alone', async ({
  page,
}) => {
  await enableStorageReadback(page)
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=minimal&geometry=voronoi&cells=10000',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  const [flat, raised] = await page.evaluate(async () => {
    const { ticker, display } = window.instance
    ticker.kill()
    await new Promise(requestAnimationFrame)
    const { device, wake, view, uniforms } = display
    const [width, height] = wake.size
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const center = cy * width + cx
    // Identical peaks at the center and halfway down the side. Measure
    // how far each falls in one step, with the same local material.
    const data = new Float32Array(width * height * 2)
    data[center * 2] = data[(center + 40) * 2] = 1
    const read = device.createBuffer({
      size: 8,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const step = async (zoom) => {
      uniforms.fill(0)
      uniforms.set([width, height])
      uniforms[38] = 1 // ripple
      uniforms.set([72, zoom], 50)
      device.queue.writeBuffer(view, 0, uniforms)
      device.queue.writeBuffer(wake.states[wake.index], 0, data)
      wake.x = cx + 0.5
      wake.y = cy + 0.5
      wake.vx = wake.vy = wake.time = 0
      wake.echo.fill(0)
      const encoder = device.createCommandEncoder()
      wake.encode(encoder, wake.x, wake.y, width, height, 1 / 120, true)
      const state = wake.states[wake.index]
      encoder.copyBufferToBuffer(state, center * 8 + 4, read, 0, 4)
      encoder.copyBufferToBuffer(state, (center + 40) * 8 + 4, read, 4, 4)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const velocities = Array.from(
        new Float32Array(read.getMappedRange()),
        Math.abs,
      )
      read.unmap()
      return velocities
    }
    const result = [await step(0), await step(0.8)]
    read.destroy()
    return result
  })
  expect(flat[0]).toBeGreaterThan(0)
  expect(raised[0]).toBeCloseTo(flat[0], 5)
  expect(raised[1]).toBeLessThan(flat[1] * 0.9)
  expect(raised[1]).toBeGreaterThan(flat[1] * 0.5)
})

async function startWake(page) {
  // Drive the lens directly so a synthetic mouse jump cannot freeze it.
  await page.evaluate(() => {
    const { controls } = window.instance
    controls.attach()
    controls.options.freezeOnJolt = controls.options.freezeOnShake = false
    controls.rawPosition = { x: innerWidth * 0.85, y: innerHeight * 0.65 }
  })
  await page.waitForFunction(() => window.instance.display.wake.vx > 0.1)
}

async function checkDepthSurface(page, geometry, mode) {
  const resolution = mode === 'adaptive-foveated' ? mode : 'full'
  await page.goto(
    `/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000&search=full&resolution=${resolution}&geometry=${geometry}${mode === 'analytic' ? '&depthMode=analytic' : ''}`,
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () =>
      window.instance.cells.focused &&
      window.instance.display.posters.frame > 60,
  )
  if (mode === 'wake') await startWake(page)
  if (mode === 'adaptive-foveated') {
    // Hold the compact viewport while compiling the reference pipelines.
    await page.evaluate(() => {
      const { display } = window.instance
      display.nextFrame = () => display.outputFrame(display.motionFrame)
    })
    await page.waitForFunction(() => {
      const { display, canvas } = window.instance
      return display.frame.width < canvas.width
    })
  }
  const result = await page.evaluate(async () => {
    const { default: view } = await import('/voroforce/webgpu/view.wgsl?raw')
    const { default: profile } = await import(
      '/voroforce/webgpu/profile.wgsl?raw'
    )
    const { default: trace } = await import('/voroforce/webgpu/trace.wgsl?raw')
    const { display } = window.instance
    const { device } = display
    device.pushErrorScope('validation')
    // Exercise both shader stages. A CPU reference misses stage-specific rounding.
    const module = device.createShaderModule({
      code: `
      const foveated=${display.pipelines.foveated};
      ${view}
      const mesh=${display.pipelines.mesh};
      const analyticDepth=${display.pipelines.analyticDepth};
      ${profile}
      ${trace}
      @vertex fn vertex(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
        return vec4f(f32((i << 1u) & 2u)*2-1, f32(i & 2u)*2-1, 0, 1);
      }
      @fragment fn draw(@builtin(position) p:vec4f) -> @location(0) vec2u {
        let hit = trace(p.xy);
        let uv = hitUV(hit);
        // A steep drop in bevel lighting draws a ring across unrelated
        // posters. Limit relative relief change to 6% per 1% of half-height.
        let point = select(p.xy, expand(p.xy), foveated);
        let height = select(view.frameSize.y, canvasSize().y, foveated);
        let slope = vec2f(dpdx(hit.relief), dpdy(hit.relief)) /
                    vec2f(dpdx(point.x), dpdy(point.y));
        if (length(slope) * (0.5 * height) > 6.0 * hit.relief) {
          atomicAdd(&errors[3], 1u);
        }
        // Lighting must receive the signed surface at the final texel,
        // including rays that used the entire step budget.
        if (hit.edge != textureSampleLevel(edges, filtering, uv, 0).r) {
          atomicAdd(&errors[2], 1u);
        }
        return vec2u(uv * vec2f(textureDimensions(edges)));
      }
      @group(0) @binding(3) var drawn:texture_2d<u32>;
      @group(0) @binding(4) var<storage,read_write> errors:array<atomic<u32>,4>;
      @group(0) @binding(5) var ids:texture_2d<u32>;
      // Invert the signed profile over its visible range to keep checking
      // continuity in CSS pixels. The flat bottom saturates in R16F.
      fn distanceFromEdge(value:f32) -> f32 {
        var lo = 0.0;
        var hi = 0.06;
        for (var i = 0; i < 14; i++) {
          let mid = (lo + hi) * 0.5;
          if (encodeSurface(mid) < value) { lo = mid; } else { hi = mid; }
        }
        return lo * view.scale;
      }
      fn nearFocus(id:u32) -> bool {
        let cols = u32(view.cols);
        let focus = u32(view.focus);
        let cell = vec2i(vec2u(id % cols, id / cols));
        let center = vec2i(vec2u(focus % cols, focus / cols));
        return all(abs(cell-center) <= vec2i(1));
      }
      @compute @workgroup_size(8,8) fn check(@builtin(global_invocation_id) i:vec3u) {
        if(any(i.xy>=textureDimensions(drawn))){return;}
        if(any(textureLoad(drawn,vec2i(i.xy),0).xy!=pickPixel(i.xy))){
          atomicAdd(&errors[0],1u);
        }
        // Adjacent pixels within a poster should vary smoothly. Allow
        // four CSS pixels for lens distortion and half-float rounding.
        let p = vec2i(i.xy);
        let id = textureLoad(ids,p,0).x;
        if (id == 0u || !nearFocus(id-1u)) { return; }
        let edge = textureLoad(edges,p,0).r;
        if (!(abs(edge) <= maxHeight)) { atomicAdd(&errors[1],1u); }
        if (mesh) { return; }
        let distance = distanceFromEdge(edge);
        for (var axis = 0; axis < 2; axis++) {
          let q = p - vec2i(axis,1-axis);
          if (all(q >= vec2i(0)) && textureLoad(ids,q,0).x == id &&
              abs(distance-distanceFromEdge(textureLoad(edges,q,0).r)) > 4.0) {
            atomicAdd(&errors[1],1u);
          }
        }
      }`,
    })
    const format = 'rg32uint'
    const draw = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module },
      // Compare native sampler clamping with the explicitly bounded
      // compute reference. Adaptive Voronoi uses a partial texture.
      fragment: {
        module,
        constants: {
          fullSurface: Number(
            display.pipelines.mesh || !display.pipelines.foveated,
          ),
        },
        targets: [{ format }],
      },
    })
    const check = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module },
    })
    const { width, height } = display.frame
    const drawn = device
      .createTexture({
        size: [width, height],
        format,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
      .createView()
    const errors = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    })
    const read = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const inputs = [
      [0, { buffer: display.view }],
      [1, display.edges.createView()],
      [2, display.sampler],
    ]
    const encoder = device.createCommandEncoder()
    const render = encoder.beginRenderPass({
      colorAttachments: [{ view: drawn, loadOp: 'clear', storeOp: 'store' }],
    })
    render.setPipeline(draw)
    render.setBindGroup(
      0,
      display.group(draw, [...inputs, [4, { buffer: errors }]]),
    )
    render.draw(3)
    render.end()
    const compare = encoder.beginComputePass()
    compare.setPipeline(check)
    compare.setBindGroup(
      0,
      display.group(check, [
        ...inputs,
        [3, drawn],
        [4, { buffer: errors }],
        [5, display.targets[display.index][0].createView()],
      ]),
    )
    compare.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8))
    compare.end()
    encoder.copyBufferToBuffer(errors, 0, read, 0, 16)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const error = await device.popErrorScope()
    if (error) throw error
    return [
      ...new Uint32Array(read.getMappedRange()),
      display.pipelines.analyticDepth,
    ]
  })
  const [mismatches, cracks, sampleErrors, steepRelief, analytic] = result
  expect(analytic).toBe(mode === 'analytic')
  expect(mismatches).toBe(0)
  expect(cracks).toBe(0)
  expect(sampleErrors).toBe(0)
  expect(steepRelief).toBe(0)
}

for (const [preset, moving] of [
  ['minimal'],
  ['depth'],
  ['minimal', true],
  ['depth', true],
]) {
  test(`Block history reconstructs all four ${preset} IDs at the drawn pixel${moving ? ' while moving' : ''}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    const count = 100000
    await page.goto(
      `/?noLoaderUI=1&renderer=webgpu&cells=${count}&resolution=full&preset=${preset}&geometry=voronoi&search=blocks`,
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => {
      const { display, cells } = window.instance
      return display.blockFrames && cells.focused && display.posters.frame > 60
    })
    if (moving) await startWake(page)
    const samples = await page.evaluate(async (preset) => {
      const { display, ticker } = window.instance
      ticker.kill()
      await new Promise(requestAnimationFrame)
      const { device, targets, index, cache, canvas } = display
      const depth = preset === 'depth'
      // Compare the compute picker with fragment-stage refinement, including
      // the Depth displacement. Store uncompressed IDs in this test only.
      const { default: view } = await import('/voroforce/webgpu/view.wgsl?raw')
      const { default: site } = await import('/voroforce/webgpu/site.wgsl?raw')
      const { wakeSampling } = await import('/voroforce/webgpu/wake.js')
      const { default: refinement } = await import(
        '/voroforce/webgpu/refinement.wgsl?raw'
      )
      const { default: profile } = await import(
        '/voroforce/webgpu/profile.wgsl?raw'
      )
      const { default: trace } = await import(
        '/voroforce/webgpu/trace.wgsl?raw'
      )
      const module = device.createShaderModule({
        code: `
        const mesh=false; const foveated=false; const analyticDepth=false;
        const chaos=false; const depth=${depth};
        ${view} ${wakeSampling(true)} ${site} ${refinement} ${depth ? profile + trace : ''}
        @group(0) @binding(3) var blocks:texture_2d<u32>;
        @group(0) @binding(4) var<storage,read> sites:array<Site>;
        @vertex fn vertex(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
          return vec4f(f32((i << 1u) & 2u)*2-1, f32(i & 2u)*2-1, 0, 1);
        }
        @fragment fn draw(@builtin(position) p:vec4f)->@location(0) vec4u {
          let pixel=${depth ? 'vec2f(pickPixel(vec2u(p.xy)))+0.5' : 'p.xy'};
          return refinePool(blocks,pixel,project(pixel)).indices;
        }`,
      })
      const pipeline = await device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: [{ format: 'rgba32uint' }] },
      })
      const output = device.createTexture({
        size: [canvas.width, canvas.height],
        format: 'rgba32uint',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      })
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: output.createView(), loadOp: 'clear', storeOp: 'store' },
        ],
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            ...display.pickBindings,
            { binding: 3, resource: targets[index][0].createView() },
            { binding: 4, resource: { buffer: cache } },
          ],
        }),
      )
      pass.draw(3)
      pass.end()
      const points = [
        [0, 0],
        [639, 359],
        [640, 360],
        [641, 361],
        [490, 250],
        [810, 470],
        [640, 685],
        [1279, 719],
      ]
      const staging = device.createBuffer({
        size: 16 * points.length,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      })
      points.forEach((origin, i) =>
        encoder.copyTextureToBuffer(
          { texture: output, origin },
          { buffer: staging, offset: 16 * i },
          [1, 1],
        ),
      )
      device.queue.submit([encoder.finish()])
      const picked = await Promise.all(
        points.map(([x, y]) => display.getPositionCellIndices({ x, y })),
      )
      await staging.mapAsync(GPUMapMode.READ)
      const drawn = Array.from(new Uint32Array(staging.getMappedRange()))
      staging.unmap()
      staging.destroy()
      output.destroy()
      return {
        drawn,
        picked: picked.flatMap((ids) => Array.from(ids)),
        sizes: targets.map(([t]) => [t.width, t.height]),
      }
    }, preset)
    expect(samples.sizes).toEqual([
      [640, 360],
      [640, 360],
    ])
    expect(samples.drawn.every((id) => id < count)).toBe(true)
    expect(samples.drawn.some((id) => id > 65535)).toBe(true)
    expect(samples.picked).toEqual(samples.drawn)
  })
}

test('Depth shared corners match per-pixel color and relief at a partial block', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => {
    if (!window.GPUDevice) return
    const create = GPUDevice.prototype.createTexture
    GPUDevice.prototype.createTexture = function (desc) {
      if (['rgb10a2unorm', 'r16float'].includes(desc.format))
        desc.usage |= GPUTextureUsage.COPY_SRC
      return create.call(this, desc)
    }
  })
  await page.goto(
    '/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000&resolution=full&search=blocks',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => {
    const { display, cells } = window.instance
    return (
      cells.focused &&
      display.extras &&
      display.posters.highPipeline === display.pipelines.drawCorners
    )
  })
  const result = await page.evaluate(async () => {
    const { display, ticker } = window.instance
    ticker.kill()
    const { device, colors, edges, blockFrames, index, pipelines, posters } =
      display
    const encoder = device.createCommandEncoder()
    // Replay the original refinement on the exact grid the screen just used.
    const pixels = colors.width * colors.height
    const buffer = device.createBuffer({
      size: pixels * 12,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    const capture = (offset) => {
      for (const [texture, start, stride] of [
        [colors, 0, 4],
        [edges, pixels * 4, 2],
      ])
        encoder.copyTextureToBuffer(
          { texture },
          {
            buffer,
            offset: offset + start,
            bytesPerRow: texture.width * stride,
          },
          [texture.width, texture.height],
        )
    }
    // Replay both paths together so poster uploads between animation
    // frames cannot change the artwork midway through the comparison.
    const draw = (pipeline, group) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [colors, edges].map((texture) => ({
          view: texture.createView(),
          loadOp: 'clear',
          storeOp: 'store',
        })),
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.setBindGroup(1, posters.highGroup(pipeline))
      pass.draw(3)
      pass.end()
    }
    draw(pipelines.drawCorners, blockFrames[index].corners)
    capture(0)
    draw(pipelines.refine, blockFrames[index].refine)
    capture(pixels * 6)
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    const data = new Uint32Array(buffer.getMappedRange())
    const half = data.length / 2
    const match = data.subarray(0, half).every((v, i) => v === data[i + half])
    buffer.unmap()
    buffer.destroy()
    return [display.grid.size, match, !!display.gpu.failure]
  })
  expect(result).toEqual([3, true, false])
})

test('WebGPU picks the displayed frame without waiting for another draw', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000')
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(() => window.instance.cells.focused)
  const result = await page.evaluate(async () => {
    const { display, ticker } = window.instance
    ticker.stop()
    // Let the last scheduled tick finish before checking for additional draws.
    await new Promise(requestAnimationFrame)
    const frame = display.posters.frame
    const pick = (x) => display.getPositionCellIndices({ x, y: 300 })
    const first = pick(300)
    const duplicate = pick(300)
    const [a, b, again] = await Promise.all([first, pick(800), pick(300)])
    const stale = pick(300)
    display.resize()
    return {
      sameFrame: frame === display.posters.frame,
      coalesced: first === duplicate,
      valid: a[0] >= 0 && b[0] >= 0 && a[0] !== b[0],
      repeated: a.every((id, i) => id === again[i]),
      cancelled: (await stale) === null,
    }
  })
  expect(result).toEqual({
    sameFrame: true,
    coalesced: true,
    valid: true,
    repeated: true,
    cancelled: true,
  })
})

test('GPU picks preserve click order when readbacks finish out of order', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  const order = await page.evaluate(async () => {
    const { Picker } = await import('/voroforce/webgpu/picking.js')
    const picker = new Picker(null, null, [])
    const results = []
    const clicks = [1, 2, 1].map((x) =>
      picker.request({ x, y: 1 }).then((ids) => results.push(ids[0])),
    )
    const first = Promise.withResolvers()
    picker.encoded = picker.requests.map((request, i) => ({
      request,
      staging: {
        mapAsync: () => (i === 0 ? first.promise : Promise.resolve()),
        getMappedRange: () => {
          const data = new ArrayBuffer(144)
          new Int32Array(data)[0] = request.x
          return data
        },
        unmap: () => {},
      },
    }))
    picker.submit()
    await new Promise((resolve) => setTimeout(resolve, 0))
    first.resolve()
    await Promise.all(clicks)
    return results
  })
  expect(order).toEqual([1, 2, 1])
})

test.describe('WebGPU resolution', () => {
  test.use({ viewport: { width: 1291, height: 727 }, deviceScaleFactor: 2 })

  for (const [preset, query, shared, count = 50000, compact = false] of [
    ['minimal', '', true, 50000, true],
    ['minimal', '', true, 100000, true],
    ['minimal', '', false, 160000],
    ['depth', '', true, 50000, true],
    ['depth', '', true, 100000, true],
    ['depth', '', false, 160000],
    ['depth', '&search=full', false],
    ['mobile', '', false],
    ['minimal', '&search=full', false],
    ['minimal', '&resolution=foveated', false],
  ]) {
    test(`${preset} chooses the expected search for ${count} cells${query}`, async ({
      page,
    }) => {
      await page.goto(
        `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&cells=${count}${query}`,
      )
      await requirePosterSupport(page)
      await waitForPreview(page)
      const check = async (width, expected) => {
        await page.waitForFunction(
          ({ width, expected }) => {
            const { display, canvas } = window.instance
            return (
              canvas.width === width &&
              display.previousMotion &&
              display.posters.highPipeline ===
                (expected ? display.pipelines.refine : display.pipelines.render)
            )
          },
          { width, expected },
        )
        const state = await page.evaluate(async () => {
          const { display, dimensions } = window.instance
          const ids = await display.getPositionCellIndices({
            x: dimensions.width / 2,
            y: dimensions.height / 2,
          })
          return [
            !!display.blocks,
            !!display.blockFrames,
            display.targets.length,
            display.warmup,
            new Set(ids).size,
            !!display.gpu.failure,
          ]
        })
        expect(state).toEqual([
          expected,
          expected && compact,
          expected && !compact ? 1 : 2,
          0,
          4,
          false,
        ])
      }
      await check(2582, shared)
      if (shared) {
        await page.setViewportSize({ width: 800, height: 450 })
        await check(1600, compact)
        await page.setViewportSize({ width: 640, height: 360 })
        await check(1280, compact && count === 50000)
        await page.setViewportSize({ width: 639, height: 360 })
        await check(1278, false)
        await page.setViewportSize({ width: 960, height: 540 })
        await check(1920, true)
      }
    })
  }

  function holdPointerMotion() {
    const { controls, display } = window.instance
    if (display.quality) {
      // Hold motion across GPU readbacks, independent of machine speed.
      display.quality.sample = () => {}
      const nextFrame = display.nextFrame.bind(display)
      display.nextFrame = () => {
        if (!controls.isDetached()) controls.pointer.speedScale = 1
        return nextFrame()
      }
    }
    controls.attach()
    controls.options.freezeOnJolt = controls.options.freezeOnShake = false
    controls.rawPosition = { x: 1220, y: 540 }
    return display.strip[0]
  }

  for (const [
    preset,
    geometry,
    direct,
    query = '&resolution=adaptive-browser',
  ] of [
    ['minimal', 'voronoi', true],
    ['depth', 'voronoi', true],
    ['depth', 'mesh', true],
    ['minimal', 'mesh', false],
    ['minimal', 'voronoi', true, ''],
    ['depth', 'voronoi', true, ''],
    ['minimal', 'voronoi', false, '&search=full'],
  ]) {
    test(`browser scaling preserves native picks and restores detail for ${preset} ${geometry}${query}`, async ({
      page,
    }) => {
      await page.goto(
        `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&geometry=${geometry}&cells=10000${query}`,
      )
      await requirePosterSupport(page)
      await waitForPreview(page)
      await page.waitForFunction(() => window.instance.cells.focused)
      await page.evaluate(holdPointerMotion)
      await page.waitForFunction(() => {
        const { controls, display } = window.instance
        // A late startup focus can pin the synthetic pointer. Keep the
        // gesture active until the reduced frame is actually displayed.
        if (controls.isDetached()) controls.attach()
        return display.frame.width === 1937
      })
      const result = await page.evaluate(async () => {
        const { canvas, display, controls, dimensions } = window.instance
        const { width, height } = canvas.getBoundingClientRect()
        const backing = [canvas.width, canvas.height]
        const point = { x: dimensions.width - 1, y: dimensions.height - 1 }
        // Compare the real pick with an explicit native-grid reference in
        // the same frame. Passing the smaller canvas would scale it twice.
        const picker = display.picker
        const encode = picker.encode.bind(picker)
        const actual = display.getPositionCellIndices(point)
        display.flushPicks()
        picker.encode = (encoder, targets, motion, size, _, ...rest) =>
          encode(
            encoder,
            targets,
            motion,
            size,
            { width: 2582, height: 1454 },
            ...rest,
          )
        const expected = display.getPositionCellIndices(point)
        display.flushPicks()
        picker.encode = encode
        controls.freezePointer()
        return {
          backing,
          width,
          height,
          intermediate: !!display.reduced,
          actual: await actual,
          expected: await expected,
        }
      })
      expect(result.backing).toEqual(direct ? [1937, 1091] : [2582, 1454])
      expect([result.width, result.height]).toEqual([1291, 727])
      expect(result.intermediate).toBe(!direct)
      expect(result.actual?.[0]).toBeGreaterThanOrEqual(0)
      expect(result.actual).toEqual(result.expected)
      await page.waitForFunction(() => {
        const { display, canvas } = window.instance
        return (
          display.frame.width === 2582 &&
          canvas.width === 2582 &&
          canvas.height === 1454
        )
      })
      expect(
        await page.evaluate(() => !!window.instance.display.gpu.failure),
      ).toBe(false)
      if (!query) {
        await page.setViewportSize({ width: 854, height: 480 })
        await page.waitForFunction(() => window.instance.canvas.width === 1708)
        expect(
          await page.evaluate(() => {
            const { display } = window.instance
            return (
              !display.motionFrame && !display.browserScale && !display.reduced
            )
          }),
        ).toBe(true)
      }
    })
  }

  for (const resolution of ['foveated', 'adaptive-foveated']) {
    test(`${resolution} picks match the rendered IDs as the focus moves`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        if (!window.GPUDevice) return
        const create = GPUDevice.prototype.createTexture
        GPUDevice.prototype.createTexture = function (desc) {
          if (desc.format === 'rgba16uint')
            desc.usage |= GPUTextureUsage.COPY_SRC
          return create.call(this, desc)
        }
      })
      await page.goto(
        `/?noLoaderUI=1&renderer=webgpu&preset=minimal&cells=10000&resolution=${resolution}`,
      )
      await requirePosterSupport(page)
      await waitForPreview(page)
      await page.waitForFunction(() => window.instance.cells.focused)
      const start = await page.evaluate(holdPointerMotion)
      await page.waitForFunction(
        (x) => Math.abs(window.instance.display.strip[0] - x) > 20,
        start,
      )
      const check = async (expected) => {
        const results = await page.evaluate(async () => {
          const { display, canvas } = window.instance
          const { device, frame } = display
          // Independently locate the texel on either side of each native strip.
          function texel(pixel, native, compact, start) {
            if (pixel < start) return Math.floor(pixel / 2)
            if (pixel < start + 2 * compact - native) return pixel - start / 2
            return compact - Math.ceil((native - pixel) / 2)
          }
          const samples = []
          await Promise.all(
            [
              [0, 0],
              [1291, 727],
              [display.strip[0], display.strip[1]],
              [
                Math.max(0, display.strip[0] - 1),
                Math.max(0, display.strip[1] - 1),
              ],
              [2581, 1453],
            ].map(async ([x, y]) => {
              const [left, top] = display.strip
              const origin = [
                texel(x, canvas.width, frame.width, left),
                texel(y, canvas.height, frame.height, top),
              ]
              const texture = display.targets[display.index][0]
              const buffer = device.createBuffer({
                size: 8,
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
              })
              const encoder = device.createCommandEncoder()
              encoder.copyTextureToBuffer(
                { texture, origin },
                { buffer },
                [1, 1],
              )
              device.queue.submit([encoder.finish()])
              const [ids] = await Promise.all([
                display.getPositionCellIndices({ x: x / 2, y: y / 2 }),
                buffer.mapAsync(GPUMapMode.READ),
              ])
              samples.push({
                picked: Array.from(ids),
                rendered: Array.from(
                  new Uint16Array(buffer.getMappedRange()),
                  (id) => id - 1,
                ),
              })
              buffer.destroy()
            }),
          )
          return { samples, size: [frame.width, frame.height] }
        })
        expect(results.size).toEqual(expected)
        for (const { picked, rendered } of results.samples) {
          expect(rendered[0]).toBeGreaterThanOrEqual(0)
          expect(picked).toEqual(rendered)
        }
      }
      if (resolution === 'foveated') {
        await check([1722, 970])
        return
      }
      await check([1539, 975])
      await page.evaluate(() => {
        window.instance.display.quality.level = 2
      })
      await page.waitForFunction(() => {
        const { display } = window.instance
        return display.frame === display.quality.frames[2]
      })
      await check([1466, 902])
      await page.evaluate(() => {
        const { controls, cells } = window.instance
        controls.selectCell(cells.focusedIndex)
        controls.pinPointer(cells.selected)
      })
      await page.waitForFunction(() => {
        const { display, canvas } = window.instance
        return !!window.instance.cells.selected && display.frame === canvas
      })
      await check([2582, 1454])
    })
  }

  test('shared search adjusts blocks for motion and odd viewport sizes', async ({
    page,
  }) => {
    await page.goto(
      '/?noLoaderUI=1&renderer=webgpu&preset=minimal&cells=22000&search=shared',
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    const checkGrid = async (size) => {
      await page.waitForFunction((expected) => {
        const { display } = window.instance
        return (
          display.grid?.size === expected &&
          display.posters.highPipeline === display.pipelines.refine
        )
      }, size)
      const result = await page.evaluate(async () => {
        const { display, dimensions } = window.instance
        const { grid, blocks, frame } = display
        const pending = display.getPositionCellIndices({
          x: dimensions.width - 0.1,
          y: dimensions.height - 0.1,
        })
        return {
          grid,
          frame: [frame.width, frame.height],
          capacity: [blocks.width, blocks.height],
          ids: await pending,
        }
      })
      expect(result.grid).toEqual({
        size,
        width: Math.ceil(result.frame[0] / size),
        height: Math.ceil(result.frame[1] / size),
      })
      expect(result.capacity[0]).toBeGreaterThanOrEqual(result.grid.width)
      expect(result.capacity[1]).toBeGreaterThanOrEqual(result.grid.height)
      expect(new Set(result.ids).size).toBe(4)
      expect(result.ids.every((id) => id >= 0 && id < 22000)).toBe(true)
    }
    await checkGrid(4)
    await page.evaluate(() => {
      const { controls } = window.instance
      controls.attach()
      controls.options.freezeOnJolt = false
      controls.options.freezeOnShake = false
      controls.rawPosition = { x: 1220, y: 540 }
    })
    await checkGrid(3)
    await page.evaluate(() => window.instance.controls.freezePointer())
    await checkGrid(4)
    await page.setViewportSize({ width: 853, height: 479 })
    await checkGrid(2)
  })

  for (const [preset, search] of [
    ['depth', 'auto'],
    ['depth', 'blocks'],
    ['depth', 'shared'],
    ['minimal', 'auto'],
  ]) {
    const compact = search !== 'shared'
    test(`4K ${preset} ${search} keeps selection through resize and history changes`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.goto(
        `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&cells=100000&search=${search}`,
      )
      await requirePosterSupport(page)
      await waitForPreview(page)
      await page.waitForFunction(() => {
        const { display, cells } = window.instance
        return (
          display.blocks && cells.focused && display.posters.stableFrames >= 30
        )
      })
      expect(
        await page.evaluate(() => window.instance.display.browserScale),
      ).toBe(true)
      const selected = await page.evaluate(() => {
        const { controls, cells } = window.instance
        controls.requestSelection({ index: cells.focusedIndex })
        return cells.selectedIndex
      })
      expect(selected).toBeGreaterThanOrEqual(0)
      await page.waitForFunction(
        (frame) => window.instance.display.posters.frame >= frame + 30,
        await page.evaluate(() => window.instance.display.posters.frame),
      )
      const check = () =>
        page.evaluate(async () => {
          const { display, cells } = window.instance
          const ids = await display.getPositionCellIndices({
            x: cells.selected.ix,
            y: cells.selected.iy,
          })
          return {
            twoPass: !!display.blocks,
            histories: display.targets.length,
            compact: !!display.blockFrames,
            selection: cells.selectedIndex,
            focus: cells.focusedIndex,
            winner: ids[0],
            valid: new Set(ids).size === 4 && ids.every((id) => !!cells[id]),
          }
        })
      const expected = {
        selection: selected,
        focus: selected,
        winner: selected,
        valid: true,
      }
      expect(await check()).toEqual({
        twoPass: true,
        histories: compact ? 2 : 1,
        compact,
        ...expected,
      })
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.waitForFunction(() => {
        const { display } = window.instance
        return (
          display.canvas.width === 2560 &&
          display.posters.stableFrames >= 30 &&
          (!display.blocks ||
            !display.pipelines.blockPicking ||
            !!display.blockFrames)
        )
      })
      expect(await check()).toEqual({
        twoPass: true,
        histories: compact ? 2 : 1,
        compact,
        ...expected,
      })
    })
  }

  test('1440p Depth keeps block picking at its lowest motion resolution', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=100000')
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(
      () => window.instance.display.blockFrames != null,
    )
    await page.evaluate(holdPointerMotion)
    await page.evaluate(() => {
      window.instance.display.quality.level = 2
    })
    await page.waitForFunction(
      () => window.instance.display.frame.width === 1440,
    )
    const result = await page.evaluate(async () => {
      const { display } = window.instance
      const ids = await display.getPositionCellIndices({ x: 1279, y: 719 })
      return {
        height: display.frame.height,
        compact: !!display.blockFrames,
        valid:
          new Set(ids).size === 4 && ids.every((i) => i >= 0 && i < 100000),
      }
    })
    expect(result).toEqual({ height: 810, compact: true, valid: true })
  })

  test('4K picks resolve exact texel boundaries at two-thirds scale', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.addInitScript(() => {
      if (!window.GPUDevice) return
      const create = GPUDevice.prototype.createTexture
      GPUDevice.prototype.createTexture = function (desc) {
        if (desc.format === 'rgba16uint') desc.usage |= GPUTextureUsage.COPY_DST
        return create.call(this, desc)
      }
    })
    // This test writes a marker directly into per-pixel history.
    await page.goto(
      '/?noLoaderUI=1&renderer=webgpu&preset=minimal&cells=10000&search=shared',
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.display.previousMotion)
    const ids = await page.evaluate(async () => {
      const { controls, display } = window.instance
      controls.attach()
      // Keep the initial motion scale for the boundary check even if a
      // slow browser frame would otherwise outlast a single gesture.
      controls.update = () => {
        controls.pointer.speedScale = 1
      }
      display.quality.sample = () => {}
      while (display.frame.width !== 2560)
        await new Promise(requestAnimationFrame)
      // Canvas pixel (2515, 1354) has its center exactly at (1677, 903)
      // in the source. Mark that texel so its neighbors are distinguishable.
      display.device.queue.writeTexture(
        { texture: display.targets[display.index][0], origin: [1677, 903] },
        new Uint16Array([1, 2, 3, 4]),
        {},
        [1, 1],
      )
      return display.getPositionCellIndices({ x: 2515 / 2, y: 1354 / 2 })
    })
    expect(ids).toEqual([0, 1, 2, 3])
  })

  test('4K Depth changes motion detail only after sustained timing samples', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(
      '/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000&resolution=adaptive',
    )
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.cells.focused)
    const { widths, timed, supported } = await page.evaluate(async () => {
      const { display, controls } = window.instance
      controls.attach()
      // Keep motion constant and supply deterministic completion times
      // through the real poster feedback callback.
      controls.update = () => {
        controls.pointer.speedScale = 1
      }
      const { quality } = display
      const sample = quality.sample.bind(quality)
      const samples = [
        30,
        10,
        20,
        20,
        20,
        ...Array(8).fill(8),
        ...Array(8).fill(5),
        20,
        20,
        20,
      ]
      const widths = []
      const timed = new Set()
      await new Promise((resolve) => {
        quality.sample = (_, gpuMs, upscaleMs) => {
          const validUpscale =
            display.frame === display.canvas
              ? upscaleMs === 0
              : upscaleMs > 0 && upscaleMs < gpuMs
          if (gpuMs > 0 && validUpscale) timed.add(display.frame.width)
          if (!samples.length) return
          widths.push(display.frame.width)
          sample(samples.shift())
          if (!samples.length) resolve()
        }
      })
      await new Promise(requestAnimationFrame)
      widths.push(display.frame.width)
      controls.freezePointer()
      await new Promise(requestAnimationFrame)
      widths.push(display.frame.width)
      return {
        widths,
        timed: [...timed],
        supported: display.device.features.has('timestamp-query'),
      }
    })
    if (supported) expect(timed).toEqual([2560, 1920, 3840])
    expect(widths).toEqual([
      ...Array(5).fill(2560),
      ...Array(8).fill(1920),
      ...Array(8).fill(2560),
      ...Array(3).fill(3840),
      2560,
      3840,
    ])
  })

  test('4K Depth waits out brief pauses before restoring native detail', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto('/?noLoaderUI=1&renderer=webgpu&preset=depth&cells=10000')
    await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(() => window.instance.display.previousMotion)
    const widths = await page.evaluate(() => {
      const { controls, display } = window.instance
      controls.attach()
      // Each synthetic sample represents one simulation step.
      display.clock.steps = 1
      const step = (speed) => {
        controls.pointer.speedScale = speed
        display.frame = display.nextFrame()
        return display.frame.width
      }
      const frames = [0.4, 0.5, 0.3, 0.2, 0.1, 0, 0.4, 0, 0, 0, 0, 0, 1].map(
        step,
      )
      controls.freezePointer()
      frames.push(step(0))
      return frames
    })
    expect(widths).toEqual([3840, ...Array(10).fill(2560), 3840, 2560, 3840])
  })

  for (const preset of ['depth', 'minimal']) {
    test(`${preset} explicit adaptive keeps the canvas and picks stable across high-DPI resolution changes`, async ({
      page,
    }) => {
      await page.goto(
        `/?noLoaderUI=1&renderer=webgpu&preset=${preset}&cells=10000&resolution=adaptive`,
      )
      await requirePosterSupport(page)
      await waitForPreview(page)
      await page.waitForFunction(() => window.instance.cells.focused)
      await page.evaluate(holdPointerMotion)
      await page.waitForFunction(() => {
        const { controls, display, canvas } = window.instance
        // Startup focus can detach the synthetic pointer before motion starts.
        if (controls.isDetached()) controls.attach()
        return display.frame.width < canvas.width
      })
      const moving = await page.evaluate(async () => {
        const { canvas, display, controls, dimensions } = window.instance
        const { width, height } = display.frame
        // This pixel is outside the reduced viewport in native coordinates.
        const pending = display.getPositionCellIndices({
          x: dimensions.width - 1,
          y: dimensions.height - 1,
        })
        controls.freezePointer()
        const ids = await pending
        return {
          canvas: [canvas.width, canvas.height],
          scene: [width, height],
          target: [display.reduced.width, display.reduced.height],
          winner: ids?.[0],
        }
      })
      expect(moving.canvas).toEqual([2582, 1454])
      expect(moving.scene).toEqual([1937, 1091])
      expect(moving.target).toEqual(
        preset === 'depth' ? moving.scene : moving.canvas,
      )
      expect(moving.winner).toBeGreaterThanOrEqual(0)
      expect(moving.winner).toBeLessThan(10000)
      await page.waitForFunction(() => {
        const { display, canvas } = window.instance
        return (
          display.frame.width === canvas.width &&
          display.frame.height === canvas.height
        )
      })
      await page.setViewportSize({ width: 854, height: 480 })
      await page.waitForFunction(() => window.instance.canvas.width === 1708)
      expect(
        await page.evaluate(() => {
          const { display } = window.instance
          return (
            !!display.motionFrame &&
            !display.browserScale &&
            !display.gpu.failure
          )
        }),
      ).toBe(true)
    })
  }
})

test('high-resolution posters survive page compaction and reload in the correct slots', async ({
  page,
}) => {
  await page.goto('/?noLoaderUI=1')
  const result = await page.evaluate(async () => {
    const { Posters } = await import('/voroforce/webgpu/posters.js')
    const versions = [1, 1, 31].map((layers) => ({
      width: 4,
      height: 4,
      layers,
      cols: 1,
      rows: 1,
    }))
    const released = []
    const loader = {
      releaseMediaLayer(version, layer) {
        if (version === 2) released.push(layer)
      },
      addEventListener() {},
      preloadFirstMediaLayerAllGridVersions() {},
    }
    const store = {
      get: (key) => ({ loader, config: { media: { versions } } })[key],
    }
    const resident = []
    const device = {
      features: new Set(),
      createTexture: ({ size }) => ({
        layers: Array(size[2]).fill(null),
        destroy() {
          this.layers = null
        },
      }),
      createBuffer: () => ({}),
      createCommandEncoder: () => ({
        copyTextureToTexture(src, dst) {
          dst.texture.layers[dst.origin[2]] = src.texture.layers[src.origin[2]]
        },
        finish() {},
      }),
      queue: {
        submit() {},
        writeTexture({ texture, origin }, bytes) {
          texture.layers[origin[2]] = bytes[0]
        },
        writeBuffer(_, offset, data) {
          data.forEach((slot, i) => {
            resident[offset / 4 + i] = slot
          })
        },
      },
    }
    const posters = new Posters(device, store, true)
    const upload = (layerIndex) =>
      posters.upload({
        data: { versionIndex: 2, layerIndex, bytes: [layerIndex] },
      })
    upload(30)
    const first = posters.pages.map((p) => p.layers.length)
    for (let i = 0; i < 31; i++) upload((i * 7) % 31)
    const active = [0, 7, 24]
    for (let i = 0; i < 60; i++) posters.trackHigh(active)
    const compact = posters.pages.flatMap((p) => p.layers)
    const sample = (slot) => {
      const address = slot - 1
      return posters.pages[address >>> 16].layers[address & 0xffff]
    }
    const retained = active.map((id) => sample(resident[2 + id]))
    for (let i = 0; i < 60; i++) posters.trackHigh([0, 7])
    const warm = posters.pages.flatMap((p) => p.layers)
    const missing = released.every((id) => resident[2 + id] === 0)
    for (const id of released.reverse()) upload(id)
    const layers = posters.pages.flatMap((p) => p.layers)
    return {
      first,
      retained,
      missing,
      compactSize: compact.length,
      warm,
      total: layers.length,
      ids: resident.slice(2).map(sample),
    }
  })
  expect(result.first).toEqual([4])
  expect(result.compactSize).toBe(8)
  expect(result.warm).toHaveLength(4)
  expect(result.warm.filter((id) => id !== null)).toEqual(
    expect.arrayContaining([0, 7]),
  )
  expect(result.retained).toEqual([0, 7, 24])
  expect(result.missing).toBe(true)
  expect(result.total).toBe(31)
  expect(result.ids).toEqual(Array.from({ length: 31 }, (_, i) => i))
})

test('Info, Settings and Favorites switch in a single open drawer', async ({
  page,
}) => {
  await page.goto(
    '/?renderer=webgpu&preset=depth&geometry=voronoi&cells=100000&noLoaderUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    store
      .getState()
      .setUserConfig({ favorites: { 42: { tmdbId: 42, title: 'Saved film' } } })
  })
  const toggle = (name) =>
    page.locator(`[data-panel-toggle][aria-label="${name}"]`).click()
  await toggle('Info')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Copyright Disclaimer')).toBeVisible()
  await dialog.evaluate((el) => {
    window.drawer = el
  })
  for (const [panel, text] of [
    ['Settings', 'Engine'],
    ['Favorites', 'Clear favorites'],
    ['Info', 'Copyright Disclaimer'],
    ['Settings', 'Reset'],
  ]) {
    await toggle(panel)
    await expect(dialog.getByText(text, { exact: true })).toBeVisible()
    await expect(page.locator('[data-vaul-overlay]')).toHaveCount(1)
    expect(
      await dialog.evaluate(
        (el) => el === window.drawer && el.dataset.state === 'open',
      ),
    ).toBe(true)
  }
  await toggle('Settings')
  await expect(dialog).toHaveCount(0)
})

test('scrolling the info panel never zooms the canvas, even at the scroll limits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 580 })
  await page.goto(
    '/?renderer=webgpu&preset=minimal&geometry=voronoi&cells=25000&noLoaderUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () =>
      window.instance.cells.focused && window.instance.controls.boundOnWheel,
  )
  await page.evaluate(async () => {
    const { store } = await import('/app/store/index.ts')
    store.getState().setAboutOpen(true)
  })
  const panel = page
    .getByRole('dialog')
    .locator('[data-slot="scroll-area-viewport"]')
  await panel.hover()
  await page.mouse.wheel(0, 250)
  await expect
    .poll(() => panel.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0)
  await panel.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await page.mouse.wheel(0, 200)
  await panel.evaluate((el) => {
    el.scrollTop = 0
  })
  await page.mouse.wheel(0, -200)
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  expect(await page.evaluate(() => window.instance.controls.zoom)).toBe(1)
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(panel).toBeHidden()
  await page.mouse.move(500, 290)
  await page.mouse.wheel(0, -100)
  await page.waitForFunction(() => window.instance.controls.pointer.zoom > 1.09)
})

for (const [renderer, preset] of [
  ['webgpu', 'minimal'],
  ['webgpu', 'depth'],
  ['webgl', 'minimal'],
]) {
  test(`${renderer} ${preset} wheel zoom enters Select and ignores a small rebound`, async ({
    page,
  }) => {
    await page.goto(
      `/?renderer=${renderer}&preset=${preset}&geometry=voronoi&cells=10000&noLoaderUI=1`,
    )
    if (renderer === 'webgpu') await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(
      () =>
        window.instance.cells.focused && window.instance.controls.boundOnWheel,
    )
    await page.mouse.wheel(0, -100)
    await page.waitForFunction(
      () => window.instance.controls.pointer.zoom > 1.09,
    )
    await page.mouse.wheel(0, -400)
    await page.waitForFunction(
      () => window.instance.cells.selectedIndex != null,
    )
    await page.mouse.wheel(0, -100)
    await page.mouse.wheel(0, 15)
    await page.waitForFunction(
      () =>
        window.instance.controls.wheelOut > 0 ||
        window.instance.cells.selectedIndex == null,
    )
    expect(
      await page.evaluate(() => window.instance.controls.hasSelection()),
    ).toBe(true)
    await page.mouse.wheel(0, 100)
    await page.waitForFunction(
      () => window.instance.cells.selectedIndex == null,
    )
    expect(
      await page.evaluate(() => window.instance.controls.pointer.zoom),
    ).toBe(1)
  })
}

test('rapid arrow taps and Enter target the destination through mode changes', async ({
  page,
}) => {
  await page.goto(
    '/?renderer=webgpu&preset=minimal&geometry=voronoi&cells=50000&noLoaderUI=1&disableUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () =>
      window.instance.controls.pinnedIsFocused() &&
      window.instance.ticker.elapsed > 900,
  )
  const start = await page.evaluate(() => window.instance.cells.focusedIndex)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.instance.controls.pinnedIsFocused())
  expect(await page.evaluate(() => window.instance.cells.selectedIndex)).toBe(
    start + 2,
  )
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => window.instance.controls.pinnedIsFocused())
  expect(await page.evaluate(() => window.instance.cells.selectedIndex)).toBe(
    start + 1,
  )
})

for (const renderer of ['webgpu', 'webgl']) {
  test(`${renderer} Mobile pinch opens the poster between the fingers and keeps it in focus`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Touch injection uses Chrome DevTools',
    )
    await page.setViewportSize({ width: 390, height: 844 })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: 5,
    })
    await page.goto(
      `/?noLoaderUI=1&renderer=${renderer}&preset=mobile&geometry=voronoi&cells=10000&disableUI=1`,
    )
    if (renderer === 'webgpu') await requirePosterSupport(page)
    await waitForPreview(page)
    await page.waitForFunction(
      () =>
        window.instance.controls.pinnedIsFocused() &&
        window.instance.ticker.elapsed > 2000,
    )
    expect(
      await page.evaluate(
        () => window.instance.canvas.dataset.renderer ?? 'webgl',
      ),
    ).toBe(renderer)
    const target = await page.evaluate(async () => {
      const { controls, display, cells } = window.instance
      const x = Math.round(controls.pointer.x)
      const y = Math.round(controls.pointer.y) + 160
      const [index] = await display.getPositionCellIndices({ x, y })
      return { x, y, index, previous: cells.focusedIndex }
    })
    expect(target.index).not.toBe(target.previous)
    const send = (type, ...xs) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: xs.map((dx, id) => ({
          x: target.x + dx,
          y: target.y,
          id,
        })),
      })
    await send('touchStart', -45, 45)
    await send('touchMove', -80, 80)
    await send('touchEnd')
    await page.waitForFunction(() => window.instance.controls.hasSelection())
    expect(await page.evaluate(() => window.instance.cells.selectedIndex)).toBe(
      target.index,
    )
    await page.waitForFunction(
      (index) => window.instance.cells.focusedIndex === index,
      target.index,
      { timeout: 5000 },
    )
  })
}

test('touch cancellation, taps and pinches coexist with mouse selection', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Touch injection uses Chrome DevTools')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 5,
  })
  await page.goto(
    '/?renderer=webgpu&preset=minimal&geometry=voronoi&cells=50000&noLoaderUI=1&disableUI=1',
  )
  await requirePosterSupport(page)
  await waitForPreview(page)
  await page.waitForFunction(
    () =>
      window.instance.controls.pinnedIsFocused() &&
      window.instance.ticker.elapsed > 900,
  )
  const { width, height } = page.viewportSize()
  const x = width / 2,
    y = height / 2
  const send = (type, ...offsets) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: offsets.map((dx, id) => ({ x: x + dx, y, id })),
    })
  const selected = () =>
    page.evaluate(() => window.instance.cells.selectedIndex)
  await send('touchStart', 0)
  await send('touchMove', 80)
  await send('touchCancel')
  await page.waitForFunction(() => !window.instance.controls.isTouching)
  expect(await selected()).toBeUndefined()
  await send('touchStart', 0)
  await send('touchEnd')
  await page.waitForFunction(() => window.instance.controls.hasSelection())
  const poster = await selected()
  await send('touchStart', -100, 100)
  await send('touchMove', -98, 98)
  await send('touchEnd')
  expect(await selected()).toBe(poster)
  await send('touchStart', -100, 100)
  await send('touchMove', -70, 70)
  await send('touchEnd')
  await page.waitForFunction(() => !window.instance.controls.hasSelection())
  await page.mouse.click(x, y)
  await page.waitForFunction(() => window.instance.controls.hasSelection())
})

for (const momentum of [false, true]) {
  test(`WebGPU ${momentum ? 'momentum favors the leading side' : 'breathing balances opposite sites'} and leaves the center still`, async ({
    page,
  }) => {
    await page.goto('/?noLoaderUI=1')
    test.skip(
      !(await page.evaluate(
        async () => !!(await navigator.gpu?.requestAdapter()),
      )),
      'No WebGPU adapter',
    )
    const speeds = await page.evaluate(async (momentum) => {
      const { GpuLattice } = await import('/voroforce/webgpu/lattice.js')
      const gpu = await GpuLattice.create()
      try {
        const cells = Array.from({ length: 9 }, (_, i) => {
          const x = 10 * ((i % 3) - 1)
          const y = 10 * (Math.floor(i / 3) - 1)
          return { x, y, ix: x, iy: y, vx: 0, vy: 0 }
        })
        const frame = new Float32Array(36)
        frame.set([3, 4])
        frame.set([1, 1], 10)
        frame.set([100, 10000, 1, 0, 1, 1, 1], 16)
        if (momentum) frame[32] = 0.08
        else frame.set([0.02, 0.04, -0.03], 29)
        await gpu.step(cells, frame, () => {})
        return cells.map((c) => Math.hypot(c.vx, c.vy))
      } finally {
        gpu.dispose()
      }
    }, momentum)
    expect(speeds[4]).toBe(0)
    if (momentum) {
      expect(speeds[5]).toBeCloseTo(90 * 1.08, 4)
      expect(speeds[3]).toBeCloseTo(90 * 0.92, 4)
      expect(speeds[1]).toBeCloseTo(90, 4)
      return
    }
    for (let i = 0; i < 4; i++) expect(speeds[i]).toBeCloseTo(speeds[8 - i], 5)
    expect(speeds[5]).toBeGreaterThan(speeds[1])
    expect(speeds[0]).toBeLessThan(speeds[2])
  })
}
