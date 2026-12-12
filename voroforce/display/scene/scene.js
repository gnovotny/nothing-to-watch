import { Mesh, RenderTarget, Texture } from 'ogl'
import BaseScene from './base-scene'
import swap from './utils/swap'

export default class Scene extends BaseScene {
  initCustom() {
    this.initCustomDataTextures()

    const singleChannelEdge = this.config.post?.edgeBufferChannels === 1
    this.mainRenderTargets = this.initRenderTargets(2, {
      attachments: [
        {
          name: 'voroIndexBuffer',
          textureOptions: {
            format: this.gl.RGBA,
            internalFormat: this.gl.RGBA32F,
            type: this.gl.FLOAT,
            minFilter: this.gl.NEAREST,
          },
        },
        {
          name: 'output',
          shared: true,
        },
        ...(this.config.post?.enabled
          ? [
              {
                name: 'voroEdgeBuffer',
                shared: true,
                textureOptions: {
                  format: singleChannelEdge ? this.gl.RED : this.gl.RGBA,
                  internalFormat: singleChannelEdge
                    ? this.gl.R32F
                    : this.gl.RGBA32F,
                  type: this.gl.FLOAT,
                  // minFilter: this.gl.NEAREST,
                },
              },
            ]
          : []),
      ],
    })
    this.activeMainRenderTarget = this.mainRenderTargets[0]
    this.inactiveMainRenderTarget = this.mainRenderTargets[1]

    if (this.config.post?.enabled && this.config.post.voroIndexBuffer) {
      this.postRenderTargets = this.initRenderTargets(1, {
        attachments: [
          {
            name: 'output',
          },
          {
            name: 'voroIndexBuffer',
            textureOptions: {
              format: this.gl.RGBA,
              internalFormat: this.gl.RGBA32F,
              type: this.gl.FLOAT,
              minFilter: this.gl.NEAREST,
            },
          },
        ],
      })
      this.activePostRenderTarget = this.postRenderTargets[0]
      this.inactivePostRenderTarget = this.postRenderTargets[0]
    }
  }

  initMain() {
    const main = this.config.main
    if (!main?.enabled) return

    main.defines ??= {}
    main.defines.CELL_DATA_WIDTH = this.cellCoordsTexture.width
    main.defines.NEIGHBOR_DATA_WIDTH = this.cellNeighborsTexture.width
    const cacheEnabled = main.defines.PRECOMPUTE_MEDIA_BOUNDS === 1
    if (cacheEnabled) {
      // A constant power of two lets the shader use shifts and masks for lookups.
      main.defines.CELL_CACHE_WIDTH = 256
      // Empty edge slots used to sample this column in row zero of the
      // square texture. Preserve that startup behavior after repacking.
      main.defines.EMPTY_SITE_INDEX = 0xffffffff % this.cellCoordsTexture.width
    }
    super.initMain()
    if (!cacheEnabled) return

    // One texel per cell, independent of canvas size and device pixel ratio.
    const gl = this.gl
    this.mediaBoundsTarget = new RenderTarget(gl, {
      width: main.defines.CELL_CACHE_WIDTH,
      height: Math.ceil(this.numCells / main.defines.CELL_CACHE_WIDTH),
      color: 3,
      depth: false,
      internalFormat: gl.RGBA32F,
      type: gl.FLOAT,
      minFilter: gl.NEAREST,
    })
    const [bounds, sites, tiles] = this.mediaBoundsTarget.textures
    this.mainUniforms.uMediaBoundsTexture = { value: bounds }
    this.mainUniforms.uMediaTileTexture = { value: tiles }
    this.mainUniforms.uCellSiteTexture = { value: sites }
    this.mediaBoundsMesh = new Mesh(gl, {
      geometry: this.mainMesh.geometry,
      program: this.initProgram(
        { ...main, defines: { ...main.defines, MEDIA_BOUNDS_PASS: 1 } },
        this.mainUniforms,
      ),
    })
  }

  updateMain() {
    this.uploadCellRows(this.cellCoordsTexture)
    this.updateCellWeightsTexture()
    if (this.mediaBoundsMesh) {
      this.app.renderer.instance.render({
        scene: this.mediaBoundsMesh,
        sort: false,
        update: false,
        target: this.mediaBoundsTarget,
        clear: false,
      })
    }
    super.updateMain()
  }

  dispose() {
    if (this.mediaBoundsTarget) {
      this.mediaBoundsMesh.program.remove()
      for (const texture of this.mediaBoundsTarget.textures) {
        this.gl.deleteTexture(texture.texture)
      }
      this.gl.deleteFramebuffer(this.mediaBoundsTarget.buffer)
    }
    super.dispose()
  }

  initCustomDataTextures() {
    this.initCellCoordsTexture()
    this.initCellNeighborsTexture()
    this.initCellWeightsTexture()
    this.initCellMediaVersionsTexture()
    this.initCellIdsTexture()
  }

  beforeUpdateCustom() {
    const revision = Atomics.load(this.mediaVersionRevision, 0)
    if (revision !== this.lastMediaVersionRevision) {
      this.cellMediaVersionsTexture.needsUpdate = true
      this.lastMediaVersionRevision = revision
    }
  }

  afterUpdateCustom() {
    if (!this.config.main?.enabled) return

    this.swapMainRenderTargets()

    this.mainCustomUniforms.uVoroIndexBufferTexture.value =
      this.inactiveMainRenderTarget.voroIndexBuffer.texture // output to input

    if (this.config.post?.enabled && this.config.post.voroIndexBuffer) {
      this.postCustomUniforms.uVoroIndexBufferTexture.value =
        this.inactiveMainRenderTarget.voroIndexBuffer.texture
    }
  }

  swapMainRenderTargets() {
    swap(this.mainRenderTargets)
    this.activeMainRenderTarget = this.mainRenderTargets[0]
    this.inactiveMainRenderTarget = this.mainRenderTargets[1]
  }

  refreshCustom() {
    this.cellNeighborsTexture.needsUpdate = true
  }

  initMainCustomUniforms() {
    this.mainCustomUniforms = {
      uCellCoordsTexture: {
        value: this.cellCoordsTexture,
      },
      uCellNeighborsTexture: {
        value: this.cellNeighborsTexture,
      },
      uCellWeightsTexture: {
        value: this.cellWeightsTexture,
      },
      uCellMediaVersionsTexture: {
        value: this.cellMediaVersionsTexture,
      },
      uCellIdMapTexture: {
        value: this.cellIdsTexture,
      },
      uVoroIndexBufferTexture: {
        value: this.inactiveMainRenderTarget.voroIndexBuffer.texture,
      },
    }
    return {
      ...this.initCustomUniforms(),
      ...this.mainCustomUniforms,
    }
  }

  initPostCustomUniforms() {
    this.postCustomUniforms = {
      uVoroEdgeBufferTexture: {
        value: this.inactiveMainRenderTarget.voroEdgeBuffer.texture,
      },
      uMainOutputTexture: {
        value: this.inactiveMainRenderTarget.output.texture,
      },
      ...(this.config.post.voroIndexBuffer
        ? {
            uVoroIndexBufferTexture: {
              value: this.inactiveMainRenderTarget.voroIndexBuffer.texture,
            },
          }
        : {}),
    }
    return {
      ...this.initCustomUniforms(),
      ...this.postCustomUniforms,
    }
  }

  initCustomUniforms() {
    this.customUniforms = {}
    return this.customUniforms
  }

  getPositionRenderTarget() {
    if (this.config.post?.enabled && this.config.post.voroIndexBuffer) {
      return this.inactivePostRenderTarget
    }

    return this.inactiveMainRenderTarget
  }

  initCellNeighborsTexture() {
    this.cellNeighborsTexture = new Texture(this.gl, {
      width: this.store.get('sharedCellNeighborsTextureWidth'),
      height: this.store.get('sharedCellNeighborsTextureHeight'),
      image: this.store.get('sharedCellNeighbors'),
      format: this.gl.RED_INTEGER,
      internalFormat: this.gl.R32UI,
      type: this.gl.UNSIGNED_INT,
      wrapS: this.gl.CLAMP_TO_EDGE,
      wrapT: this.gl.CLAMP_TO_EDGE,
      minFilter: this.gl.NEAREST,
      magFilter: this.gl.NEAREST,
      generateMipmaps: false,
      flipY: false,
    })
  }

  updateCellWeightsTexture() {
    const texture = this.cellWeightsTexture
    const rows = this.dirtyWeightRows
    for (let row = 0; row < rows.length; row++) {
      if (!Atomics.load(rows, row)) continue
      // Clear before reading so a concurrent write schedules another upload.
      Atomics.store(rows, row, 0)
      this.uploadCellRows(texture, row, 1)
    }
  }

  uploadCellRows(texture, row = 0, count = texture.height) {
    // OGL allocates and uploads the full image on first use.
    if (!texture.store.image) return

    const gl = this.gl
    const elementsPerRow = texture.image.length / texture.height
    texture.bind()
    if (texture.glState.flipY) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      texture.glState.flipY = false
    }
    gl.texSubImage2D(
      texture.target,
      0,
      0,
      row,
      texture.width,
      count,
      texture.format,
      texture.type,
      texture.image,
      row * elementsPerRow,
    )
  }

  initCellWeightsTexture() {
    this.dirtyWeightRows = this.store.get('sharedDirtyWeightRows')
    this.cellWeightsTexture = new Texture(this.gl, {
      width: this.store.get('sharedCellWeightsTextureWidth'),
      height: this.store.get('sharedCellWeightsTextureHeight'),
      image: this.store.get('sharedCellWeights'),
      format: this.gl.RED,
      internalFormat: this.gl.R32F,
      type: this.gl.FLOAT,
      // internalFormat: this.gl.R16F,
      // type: this.gl.HALF_FLOAT,
      wrapS: this.gl.CLAMP_TO_EDGE,
      wrapT: this.gl.CLAMP_TO_EDGE,
      minFilter: this.gl.NEAREST,
      magFilter: this.gl.NEAREST,
      generateMipmaps: false,
      flipY: false,
    })
  }

  initCellMediaVersionsTexture() {
    this.mediaVersionRevision = this.store.get('sharedMediaVersionRevision')
    const versions = this.store.get('sharedCellMediaVersions')
    this.cellMediaVersionsTexture = new Texture(this.gl, {
      width: this.store.get('sharedCellMediaVersionsTextureWidth'),
      height: this.store.get('sharedCellMediaVersionsTextureHeight'),
      image: versions.subarray(0, versions.length / 2),
      format: this.gl.RED_INTEGER,
      internalFormat: this.gl.R8UI,
      type: this.gl.UNSIGNED_BYTE,
      unpackAlignment: 1,
      wrapS: this.gl.CLAMP_TO_EDGE,
      wrapT: this.gl.CLAMP_TO_EDGE,
      minFilter: this.gl.NEAREST,
      magFilter: this.gl.NEAREST,
      generateMipmaps: false,
      flipY: false,
    })
  }

  initCellIdsTexture() {
    this.cellIdsTexture = new Texture(this.gl, {
      width: this.store.get('sharedCellIdsTextureWidth'),
      height: this.store.get('sharedCellIdsTextureHeight'),
      image: this.store.get('sharedCellIds'),
      format: this.gl.RED_INTEGER,
      internalFormat: this.gl.R32UI,
      type: this.gl.UNSIGNED_INT,
      wrapS: this.gl.CLAMP_TO_EDGE,
      wrapT: this.gl.CLAMP_TO_EDGE,
      minFilter: this.gl.NEAREST,
      magFilter: this.gl.NEAREST,
      generateMipmaps: false,
      flipY: false,
    })
  }
}
