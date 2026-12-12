// Start Vite first. Run with node scripts/benchmark-geometry.js.
// Each comma-separated case gives preset, geometry, cells, height and optional search mode.
// Add --simulation to report per-pass GPU timings for four interaction states.
// Use --resolution or --resolution=adaptive-browser to compare automatic
// motion quality with each fixed level.
// Use --profile for CPU, GPU, frame pacing, picks and uploads at automatic resolution.
import { chromium } from '@playwright/test'
import { measureSimulation } from './measure-simulation.js'
import { installFrameProfiler } from './profile-frames.js'

// Keep instrumentation out of the production renderer. At full resolution
// Depth is the last render pass, even when Voronoi uses a coarse pass.
function enableTimestamps() {
  const request = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = function (options = {}) {
    return request.call(this, {
      ...options,
      requiredFeatures: [
        ...new Set([...(options.requiredFeatures ?? []), 'timestamp-query']),
      ],
    })
  }
}

async function measure({ preset, geometry, width, height }) {
  const name = performance
    .getEntriesByType('resource')
    .find((e) => e.name.includes('/app/store/index.ts')).name
  const { store } = await import(name)
  const engine = store.getState().voroforce
  const { display, controls } = engine
  if (
    !display.device ||
    display.pipelines.mesh !== (geometry === 'mesh') ||
    !!display.edges !== (preset === 'depth') ||
    display.frame.width !== width ||
    display.frame.height !== height
  )
    throw new Error('Unexpected renderer or resolution')
  controls.attach()
  controls.options.freezeOnJolt = controls.options.freezeOnShake = false
  let side = 1
  function sweep() {
    if (controls.pointer.x > width * 0.72) side = -1
    if (controls.pointer.x < width * 0.28) side = 1
    controls.rawPosition = {
      x: width * (0.5 + side * 0.3),
      y: height * (0.5 + side * 0.2),
    }
    requestAnimationFrame(sweep)
  }
  sweep()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const { device } = display
  const queries = device.createQuerySet({ type: 'timestamp', count: 8 })
  const resolveBuffer = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.QUERY_RESOLVE,
  })
  const buffers = Array.from({ length: 8 }, () =>
    device.createBuffer({
      size: 64,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }),
  )
  const samples = []
  const create = device.createCommandEncoder.bind(device)
  device.createCommandEncoder = (...args) => {
    const encoder = create(...args)
    const begin = encoder.beginRenderPass.bind(encoder)
    const finish = encoder.finish.bind(encoder)
    let count = 0
    encoder.beginRenderPass = (options) =>
      begin({
        ...options,
        timestampWrites: {
          querySet: queries,
          beginningOfPassWriteIndex: count++,
          endOfPassWriteIndex: count++,
        },
      })
    encoder.finish = () => {
      const buffer = buffers.find((b) => b.mapState === 'unmapped')
      if (count && buffer) {
        encoder.resolveQuerySet(queries, 0, count, resolveBuffer, 0)
        encoder.copyBufferToBuffer(resolveBuffer, 0, buffer, 0, count * 8)
        // The renderer submits synchronously after finish().
        queueMicrotask(async () => {
          await buffer.mapAsync(GPUMapMode.READ)
          const t = new BigUint64Array(buffer.getMappedRange())
          const last = count - 1
          const sceneEnd = preset === 'depth' ? last - 2 : last
          samples.push([
            Number(t[sceneEnd] - t[0]),
            Number(t[last] - t[last - 1]),
            Number(t[last] - t[0]),
          ])
          buffer.unmap()
        })
      }
      return finish()
    }
    return encoder
  }
  await new Promise((resolve) => setTimeout(resolve, 2000))
  if (samples.length < 20 || display.gpu.failure)
    throw new Error('Insufficient GPU samples')
  const ms = (i, p = 0.5) =>
    Number(
      (
        samples.map((s) => s[i]).sort((a, b) => a - b)[
          Math.floor(samples.length * p)
        ] / 1e6
      ).toFixed(3),
    )
  return {
    frames: samples.length,
    scene: ms(0),
    depth: preset === 'depth' ? ms(1) : 0,
    total: ms(2),
    p95: ms(2, 0.95),
  }
}

const cases = process.argv.slice(2)
const profile = cases[0] === '--profile'
const browserScale = cases[0] === '--resolution=adaptive-browser'
const compareResolution = browserScale || cases[0] === '--resolution'
const simulation = profile || compareResolution || cases[0] === '--simulation'
if (simulation) cases.shift()
if (!cases.length) {
  for (const cells of simulation ? [10000, 50000, 100000] : [50000, 100000])
    for (const height of compareResolution
      ? [1440, 2160]
      : simulation && !profile
        ? [1080]
        : [1080, 2160])
      for (const preset of ['minimal', 'depth'])
        for (const geometry of ['voronoi', 'mesh'])
          cases.push([preset, geometry, cells, height].join(','))
}
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--enable-features=Vulkan'],
})
try {
  for (const spec of cases) {
    const [preset, geometry, cells, h, search = 'auto'] = spec.split(',')
    const height = Number(h),
      width = Math.round((height * 16) / 9)
    const page = await browser.newPage({ viewport: { width, height } })
    await page.addInitScript(enableTimestamps)
    if (profile) await page.addInitScript(installFrameProfiler)
    const url = new URL(process.env.BASE_URL ?? 'http://localhost:3000/')
    url.search = new URLSearchParams({
      preset,
      geometry,
      cells,
      search,
      renderer: 'webgpu',
      ...(profile
        ? {}
        : {
            resolution: browserScale
              ? 'adaptive-browser'
              : compareResolution
                ? 'adaptive'
                : 'full',
          }),
      noLoaderUI: '1',
      disableUI: '1',
    })
    await page.goto(url.href)
    await page.waitForSelector('canvas[data-renderer="webgpu"]', {
      timeout: 10000,
    })
    await page.waitForTimeout(1200)
    const result = await page.evaluate(
      simulation ? measureSimulation : measure,
      {
        cells: Number(cells),
        compareResolution,
        preset,
        geometry,
        width,
        height,
      },
    )
    console.log(
      JSON.stringify({
        preset,
        geometry,
        search,
        ...(compareResolution
          ? { resolution: url.searchParams.get('resolution') }
          : {}),
        cells: Number(cells),
        height,
        ...result,
      }),
    )
    await page.close()
  }
} finally {
  await browser.close()
}
