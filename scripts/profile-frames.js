// Installed before navigation so startup texture transfers are counted too.
// The browser benchmark closes the page after one case.
export function installFrameProfiler() {
  const round = (n) => Number(n.toFixed(3))
  const sum = (values) => values.reduce((a, b) => a + b, 0)
  const stats = (values) => {
    if (!values.length) return null
    const sorted = [...values].sort((a, b) => a - b)
    return {
      mean: round(sum(values) / values.length),
      p95: round(sorted[Math.floor(sorted.length * 0.95)]),
      max: round(sorted.at(-1)),
    }
  }
  const uploads = []
  for (const method of ['writeTexture', 'copyExternalImageToTexture']) {
    const send = GPUQueue.prototype[method]
    GPUQueue.prototype[method] = function (...args) {
      const start = performance.now()
      const result = send.apply(this, args)
      const detail = method === 'copyExternalImageToTexture'
      uploads.push({
        detail,
        bytes: detail ? args[2][0] * args[2][1] * 4 : args[1].byteLength,
        ms: performance.now() - start,
      })
      return result
    }
  }
  function transfers() {
    const batch = uploads.splice(0)
    return {
      atlas: batch.filter((u) => !u.detail).length,
      detail: batch.filter((u) => u.detail).length,
      mib: round(sum(batch.map((u) => u.bytes)) / 2 ** 20),
      cpuMs: round(sum(batch.map((u) => u.ms))),
    }
  }

  let active
  window.frameProfiler = {
    attach(display) {
      const { clock, picker } = display
      const advance = clock.advance.bind(clock)
      const update = display.update.bind(display)
      const request = picker.request.bind(picker)
      let start
      clock.advance = (delta) => {
        start = performance.now()
        return advance(delta)
      }
      display.update = () => {
        const beforeDraw = performance.now()
        update()
        if (!active) return
        const end = performance.now()
        active.cpu.push(end - start)
        active.beforeDraw.push(beforeDraw - start)
        active.draw.push(end - beforeDraw)
        const size = `${display.frame.width}x${display.frame.height}`
        active.sizes[size] = (active.sizes[size] ?? 0) + 1
      }
      picker.request = (point) => {
        const sample = active
        const start = performance.now()
        const pending = request(point)
        if (sample)
          pending.then((ids) => {
            if (ids) sample.picks.push(performance.now() - start)
          })
        return pending
      }
      return transfers()
    },
    start() {
      active = {
        cpu: [],
        beforeDraw: [],
        draw: [],
        sizes: {},
        picks: [],
        warmup: transfers(),
      }
    },
    stop(intervals) {
      const sample = active
      active = null
      const batch = transfers()
      // Let outstanding pick promises finish during the GPU readback.
      return (gpuFrames) => ({
        sizes: sample.sizes,
        frameMs: stats(intervals),
        over25ms: intervals.filter((n) => n > 25).length,
        cpuMs: stats(sample.cpu),
        beforeDrawMs: stats(sample.beforeDraw),
        drawMs: stats(sample.draw),
        gpuPassMs: stats(gpuFrames),
        pickMs: stats(sample.picks),
        resolved: sample.picks.length,
        warmupUploads: sample.warmup,
        uploads: batch,
      })
    },
  }
}
