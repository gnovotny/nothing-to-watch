// Keep device ownership with the caller so compute and rendering can share it.
export async function requestDevice(selectFeatures = () => []) {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw new Error('No WebGPU adapter available')
  const requiredFeatures = selectFeatures(adapter.features, adapter)
  return adapter.requestDevice({ requiredFeatures })
}

export function createFloatBuffer(device, label, usage, data) {
  const buffer = device.createBuffer({
    label,
    usage,
    size: data.byteLength,
    mappedAtCreation: true,
  })
  new Float32Array(buffer.getMappedRange()).set(data)
  buffer.unmap()
  return buffer
}

export function createComputePipeline(device, label, code, constants) {
  return device.createComputePipelineAsync({
    label,
    layout: 'auto',
    compute: {
      module: device.createShaderModule({ label, code }),
      entryPoint: 'main',
      constants,
    },
  })
}

export function displayFeatures(automatic = true, compressionFormat = '') {
  return (features, adapter) => {
    if (
      automatic &&
      (adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter)
    )
      throw new Error('WebGPU only offered a fallback adapter')
    const bc = 'texture-compression-bc'
    const etc = 'texture-compression-etc2'
    const compression = compressionFormat === 'ktx' ? [etc, bc] : [bc, etc]
    const format = compression.find((f) => features.has(f))
    if (!format) throw new Error('No supported poster compression format')
    return features.has('timestamp-query')
      ? [format, 'timestamp-query']
      : [format]
  }
}

// Only probe from setup or when switching away from a WebGL canvas.
let support
export function canStartWebGPU() {
  support ??= requestDevice(displayFeatures())
    .then((device) => {
      device.destroy()
      return true
    })
    .catch(() => false)
  return support
}
