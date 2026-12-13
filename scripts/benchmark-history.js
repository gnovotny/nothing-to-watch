// Run against three Vite servers on localhost. See README for revisions.
import { readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const width = 3840
const height = 2160
const variants = {
  original: [3002, 'webgl', 'voronoi'],
  optimized: [3003, 'webgl', 'voronoi'],
  voronoi: [3005, 'webgpu', 'voronoi'],
  mesh: [3005, 'webgpu', 'mesh'],
}

async function prepare({ renderer, geometry, preset }) {
  const name = performance
    .getEntriesByType('resource')
    .find((e) => e.name.includes('/app/store/index.ts')).name
  const { store } = await import(name)
  const engine = store.getState().voroforce
  const { display, controls, cells } = engine
  const canvas = display.canvas
  const ext = display.gl?.getExtension('WEBGL_debug_renderer_info')
  const adapter = ext
    ? display.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
    : display.device?.adapterInfo?.architecture ||
      display.device?.adapterInfo?.vendor
  if (!adapter || /swiftshader|llvmpipe/i.test(adapter))
    throw new Error(`Hardware acceleration unavailable: ${adapter}`)
  if (
    cells.length !== 50000 ||
    canvas.width !== innerWidth ||
    canvas.height !== innerHeight ||
    (renderer === 'webgpu'
      ? !display.device ||
        display.pipelines.mesh !== (geometry === 'mesh') ||
        !!display.edges !== (preset === 'depth')
      : !display.gl ||
        !!display.scene.config.post?.enabled !== (preset === 'depth'))
  )
    throw new Error(
      `Wrong renderer, cells or size: ${cells.length} ${canvas.width}x${canvas.height}`,
    )
  controls.attach()
  controls.options.freezeOnJolt = controls.options.freezeOnShake = false
  let frames = []
  let positions = []
  const update = display.update.bind(display)
  display.update = (...args) => {
    update(...args)
    frames.push(performance.now())
    positions.push(controls.pointer.x)
  }
  let moving = true
  const start = performance.now()
  function sweep() {
    if (!moving) return
    const offset =
      0.025 *
      innerWidth *
      Math.sin(((performance.now() - start) * Math.PI) / 2000)
    controls.rawPosition = {
      x: innerWidth / 2 + offset,
      y: innerHeight / 2 + offset * 0.6,
    }
    requestAnimationFrame(sweep)
  }
  sweep()
  window.select = async () => {
    moving = false
    controls.freezePointer()
    await new Promise((resolve) => setTimeout(resolve, 800))
    controls.selectCell(cells.focusedIndex)
  }
  window.sampleFrames = async (selected) => {
    frames = []
    positions = []
    await new Promise((resolve) => setTimeout(resolve, 4000))
    if (
      frames.length < 20 ||
      (!selected &&
        !(Math.max(...positions) - Math.min(...positions) > innerWidth / 40)) ||
      !!cells.selected !== selected ||
      display.gpu?.failure ||
      display.gl?.isContextLost()
    )
      throw new Error(
        JSON.stringify({
          adapter,
          frames: frames.length,
          selected,
          actual: !!cells.selected,
          min: Math.min(...positions),
          max: Math.max(...positions),
          frozen: !!controls.frozenPosition,
          pinned: !!controls.pinnedPosition,
          raw: controls.rawPosition?.x,
        }),
      )
    const gaps = frames
      .slice(1)
      .map((t, i) => t - frames[i])
      .sort((a, b) => a - b)
    return {
      frames: frames.length,
      adapter,
      fps: ((frames.length - 1) * 1000) / (frames.at(-1) - frames[0]),
      p95: gaps[Math.floor(gaps.length * 0.95)],
      over25: gaps.filter((g) => g > 25).length,
    }
  }
}

// Include the simulation worker in renderer CPU. Linux PSS apportions shared
// pages among processes. This is a Chrome footprint, not a VRAM counter.
async function counters(cdp, memory = false) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  let cpu = 0,
    pss = 0
  for (const { type, cpuTime, id } of processInfo) {
    if (type === 'renderer') cpu += cpuTime
    if (memory) {
      const data = readFileSync(`/proc/${id}/smaps_rollup`, 'utf8')
      pss += Number(data.match(/^Pss:\s+(\d+)/m)[1]) / 1024
    }
  }
  return { cpu, pss }
}

async function benchmark(variant, preset) {
  const [port, renderer, geometry] = variants[variant]
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-gpu', '--enable-features=Vulkan'],
  })
  try {
    const cdp = await browser.newBrowserCDPSession()
    const page = await browser.newPage({ viewport: { width, height } })
    page.on('pageerror', (error) => console.error(error.message))
    await page.addInitScript(() => {
      let seed = 123
      Math.random = () => {
        seed = (seed * 16807) % 2147483647
        return seed / 2147483647
      }
    })
    const query = new URLSearchParams({
      renderer,
      geometry,
      preset,
      cells: '50000',
      resolution: 'full',
      disableUI: '1',
      noLoaderUI: '1',
    })
    await page.goto(`http://localhost:${port}/?${query}`)
    await page.waitForSelector('canvas', { timeout: 15000 })
    await page.waitForTimeout(2500)
    await page.evaluate(prepare, { renderer, geometry, preset })
    for (const mode of ['preview', 'select']) {
      if (mode === 'select') await page.evaluate(() => window.select())
      await page.waitForTimeout(2200)
      const before = await counters(cdp)
      const sample = await page.evaluate(
        (selected) => window.sampleFrames(selected),
        mode === 'select',
      )
      const after = await counters(cdp, true)
      console.log(
        JSON.stringify({
          variant,
          preset,
          mode,
          ...sample,
          cpuMsPerFrame: ((after.cpu - before.cpu) * 1000) / sample.frames,
          pssMiB: after.pss,
        }),
      )
    }
  } finally {
    await browser.close()
  }
}
const cases = process.argv.slice(2)
if (!cases.length) {
  for (const preset of ['minimal', 'depth'])
    for (const variant of Object.keys(variants))
      cases.push([variant, preset].join(','))
  cases.push(...cases.slice().reverse())
}
for (const spec of cases) await benchmark(...spec.split(','))
