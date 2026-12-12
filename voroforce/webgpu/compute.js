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

export function createComputePipeline(device, label, code) {
  return device.createComputePipelineAsync({
    label,
    layout: 'auto',
    compute: {
      module: device.createShaderModule({ label, code }),
      entryPoint: 'main',
    },
  })
}
