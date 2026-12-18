jest.mock('@deck.gl/core', () => ({ Layer: class {}, project32: {} }))
jest.mock('@luma.gl/engine', () => ({ Model: class {} }))

import TileGrid from 'ol/tilegrid/TileGrid'

import {
  clipToExtent,
  createFloatMapProxyLayer,
  createLabelProxyLayer,
  createValueTableProxyLayer,
  frameTileIndex,
  LabelmapDeckLayers,
  padRowsForUpload,
  paletteValueTable,
  presentLabels,
} from './labelmapDeck.js'

function createLayers() {
  const overlay = {
    addLayerSource: jest.fn(),
    removeLayerSource: jest.fn(),
    ensureReady: jest.fn(() => Promise.resolve(false)),
    onDeviceInitialized: jest.fn(),
    changed: jest.fn(),
  }
  const map = { render: jest.fn() }
  return { layers: new LabelmapDeckLayers({ map, overlay }), overlay, map }
}

function createInstance(layers, bitsAllocated = 8) {
  return layers.addInstance('series-1', {
    tileGrid: new TileGrid({
      extent: [0, -1024, 1024, 0],
      origin: [0, 0],
      resolutions: [4, 1],
      tileSize: 256,
    }),
    extent: [0, -1024, 1024, 0],
    loader: jest.fn(() => new Promise(() => {})),
    bitsAllocated,
  })
}

/** RGBA of a label in the lookup table */
function lut(instance, label) {
  return Array.from(instance.lut.slice(label * 4, label * 4 + 4))
}

describe('LabelmapDeckLayers', () => {
  it('registers as a segmentation source of the overlay', () => {
    const { layers, overlay } = createLayers()
    expect(overlay.addLayerSource).toHaveBeenCalledWith(
      'labelmap-segments',
      expect.objectContaining({ order: 100 }),
    )
    layers.dispose()
    expect(overlay.removeLayerSource).toHaveBeenCalledWith('labelmap-segments')
  })

  it('writes a segment color with its opacity as alpha when shown', () => {
    const { layers } = createLayers()
    const instance = createInstance(layers)
    expect(instance.lut.length).toBe(256 * 4)
    layers.setLabel(instance, 3, { color: [10, 20, 30], opacity: 0.5 })
    expect(lut(instance, 3)).toEqual([10, 20, 30, 0])
    layers.setLabel(instance, 3, { visible: true })
    expect(lut(instance, 3)).toEqual([10, 20, 30, 128])
    expect(instance.visibleCount).toBe(1)
    layers.setLabel(instance, 3, { visible: false })
    expect(lut(instance, 3)[3]).toBe(0)
    expect(instance.visibleCount).toBe(0)
    /** Label 0 (background) is never drawn */
    expect(lut(instance, 0)).toEqual([0, 0, 0, 0])
  })

  it('has a 256 x 256 table for 16-bit labels', () => {
    const { layers } = createLayers()
    const instance = createInstance(layers, 16)
    expect(instance.lut.length).toBe(256 * 256 * 4)
    layers.setLabel(instance, 300, { visible: true, color: [1, 2, 3] })
    expect(lut(instance, 300)).toEqual([1, 2, 3, 255])
  })

  it('draws every value but 0 of a BINARY instance as its segment', () => {
    const { layers } = createLayers()
    const instance = layers.addInstance('series-1:3', {
      tileGrid: new TileGrid({
        extent: [0, -1024, 1024, 0],
        origin: [0, 0],
        resolutions: [1],
        tileSize: 256,
      }),
      extent: [0, -1024, 1024, 0],
      loader: jest.fn(() => new Promise(() => {})),
      bitsAllocated: 1,
      binary: true,
    })
    layers.setLabel(instance, 1, {
      visible: true,
      color: [0, 128, 255],
      opacity: 1,
    })
    expect(lut(instance, 0)).toEqual([0, 0, 0, 0])
    expect(lut(instance, 1)).toEqual([0, 128, 255, 255])
    expect(lut(instance, 255)).toEqual([0, 128, 255, 255])
    layers.setLabel(instance, 1, { visible: false })
    expect(lut(instance, 255)[3]).toBe(0)
  })

  it('draws nothing before the deck device exists', () => {
    const { layers } = createLayers()
    const instance = createInstance(layers)
    layers.setLabel(instance, 1, { visible: true })
    expect(
      layers.getLayers({
        viewState: { resolution: 1, rotation: 0 },
        extent: [0, -1024, 1024, 0],
      }),
    ).toEqual([])
  })
})

describe('createLabelProxyLayer', () => {
  it('maps the OpenLayers layer calls of a segment to its table entry', () => {
    const { layers } = createLayers()
    const instance = createInstance(layers)
    const proxy = createLabelProxyLayer(layers, instance, 2, {
      opacity: 0.75,
      color: [255, 0, 0],
    })
    expect(proxy.isLabelmapDeckProxy).toBe(true)
    expect(proxy.getVisible()).toBe(false)
    expect(proxy.getSource()).toBeNull()
    proxy.setVisible(true)
    expect(proxy.getVisible()).toBe(true)
    expect(lut(instance, 2)).toEqual([255, 0, 0, 191])
    proxy.setOpacity(0.2)
    expect(proxy.getOpacity()).toBe(0.2)
    expect(lut(instance, 2)[3]).toBe(51)
    proxy.setColor([0, 0, 255])
    expect(lut(instance, 2)).toEqual([0, 0, 255, 51])
    proxy.setInterpolate(true)
    expect(instance.interpolate).toBe(true)
    proxy.dispose()
    expect(proxy.getVisible()).toBe(false)
    expect(lut(instance, 2)[3]).toBe(0)
  })
})

describe('padRowsForUpload', () => {
  it('pads 8-bit rows to 4 bytes', () => {
    const labels = Uint8Array.from([1, 2, 3, 4, 5, 6])
    const padded = padRowsForUpload(labels, 3, 2)
    expect(Array.from(padded)).toEqual([1, 2, 3, 0, 4, 5, 6, 0])
  })

  it('pads 16-bit rows to 4 bytes', () => {
    const labels = Uint16Array.from([1, 2, 3, 4, 5, 6])
    const padded = padRowsForUpload(labels, 3, 2)
    expect(padded).toBeInstanceOf(Uint16Array)
    expect(Array.from(padded)).toEqual([1, 2, 3, 0, 4, 5, 6, 0])
  })

  it('keeps rows that are already aligned', () => {
    const labels = new Uint8Array(256 * 2)
    expect(padRowsForUpload(labels, 256, 2)).toBe(labels)
  })
})

describe('paletteValueTable', () => {
  /** A 256-entry gray ramp whose first entry is transparent */
  const colormap = Array.from({ length: 256 }, (_, i) =>
    i === 0 ? [0, 0, 0, 0] : [i, i, i],
  )

  it('maps stored values 0-255 through a full window to the same entry', () => {
    const table = paletteValueTable({
      colormap,
      /** createWindow(0, 255) */
      windowCenter: 127.5,
      windowWidth: 255,
    })
    expect(Array.from(table.slice(0, 4))).toEqual([0, 0, 0, 0])
    expect(Array.from(table.slice(100 * 4, 100 * 4 + 4))).toEqual([
      100, 100, 100, 255,
    ])
    expect(Array.from(table.slice(255 * 4))).toEqual([255, 255, 255, 255])
  })

  it('clamps values outside a narrow window to its ends', () => {
    const table = paletteValueTable({
      colormap: [
        [0, 0, 0, 0],
        [255, 0, 0, 0.5],
      ],
      windowCenter: 100.5,
      windowWidth: 2,
    })
    expect(Array.from(table.slice(50 * 4, 50 * 4 + 4))).toEqual([0, 0, 0, 0])
    expect(Array.from(table.slice(200 * 4, 200 * 4 + 4))).toEqual([
      255, 0, 0, 128,
    ])
  })
})

describe('createValueTableProxyLayer', () => {
  it('scales the table alpha by opacity and clears it when hidden', () => {
    const { layers } = createLayers()
    const instance = createInstance(layers)
    const table = new Uint8Array(256 * 4)
    table.set([10, 20, 30, 200], 7 * 4)
    const proxy = createValueTableProxyLayer(layers, instance, {
      opacity: 0.5,
      table,
    })
    expect(proxy.getVisible()).toBe(false)
    expect(lut(instance, 7)[3]).toBe(0)
    proxy.setVisible(true)
    expect(lut(instance, 7)).toEqual([10, 20, 30, 100])
    expect(instance.visibleCount).toBe(1)
    proxy.setOpacity(1)
    expect(lut(instance, 7)[3]).toBe(200)
    proxy.setInterpolate(true)
    expect(instance.interpolate).toBe(true)
    proxy.dispose()
    expect(lut(instance, 7)[3]).toBe(0)
    expect(instance.visibleCount).toBe(0)
  })
})

describe('createFloatMapProxyLayer', () => {
  it('keeps the palette, window and opacity of a parametric map', () => {
    const { layers } = createLayers()
    const instance = layers.addInstance('mapping:series-1:1', {
      tileGrid: new TileGrid({
        extent: [0, -1024, 1024, 0],
        origin: [0, 0],
        resolutions: [1],
        tileSize: 256,
      }),
      extent: [0, -1024, 1024, 0],
      loader: jest.fn(() => new Promise(() => {})),
      bitsAllocated: 32,
      float: true,
      interpolate: true,
    })
    const palette = [
      [0, 0, 255],
      [255, 255, 255],
      [255, 0, 0],
    ]
    const proxy = createFloatMapProxyLayer(layers, instance, {
      palette,
      window: [-1, 1],
      opacity: 0.5,
    })
    expect(proxy.isLabelmapDeckProxy).toBe(true)
    expect(proxy.getVisible()).toBe(false)
    expect(instance.paletteSize).toBe(3)
    expect([instance.windowMin, instance.windowMax]).toEqual([-1, 1])
    expect(Array.from(instance.lut)).toEqual([
      0, 0, 255, 128, 255, 255, 255, 128, 255, 0, 0, 128,
    ])
    proxy.setVisible(true)
    expect(instance.visibleCount).toBe(1)
    proxy.setFloatStyle({ window: [0, 10] })
    expect([instance.windowMin, instance.windowMax]).toEqual([0, 10])
    proxy.setOpacity(1)
    expect(instance.lut[3]).toBe(255)
    proxy.setInterpolate(false)
    expect(instance.interpolate).toBe(false)
    proxy.dispose()
    expect(proxy.getVisible()).toBe(false)
    expect(instance.visibleCount).toBe(0)
  })
})

describe('presentLabels', () => {
  it('lists the labels other than 0 of a frame', () => {
    expect(presentLabels(Uint8Array.from([0, 3, 3, 1, 0]))).toEqual([1, 3])
    expect(presentLabels(Uint16Array.from([0, 300, 2]))).toEqual([2, 300])
    expect(presentLabels(new Uint8Array(4))).toEqual([])
  })
})

describe('per-frame instances', () => {
  function createFrameInstance(options = {}) {
    const { layers } = createLayers()
    layers.device = {
      createTexture: jest.fn((props) => ({ id: props.id, destroy: jest.fn() })),
    }
    layers.frameId = 1
    const loader = jest.fn(() => new Promise(() => {}))
    const instance = layers.addInstance('series-1', {
      extent: [0, 0, 100, 100],
      frames: [{ extent: [0, 0, 100, 100], nativeSize: [100, 100], loader }],
      frameMaxResolution: 2,
      ...options,
    })
    return { layers, instance, loader }
  }
  const frameState = (resolution) => ({
    viewState: { resolution, rotation: 0 },
    extent: [-1000, -1000, 1000, 1000],
  })

  it('stamps a frame small on screen without loading it', () => {
    const { layers, instance } = createFrameInstance()
    /** 100 map units at 10 per pixel: 10 px, grown to the 12 px minimum */
    const drawn = layers._collectFrames(instance, frameState(10))
    expect(drawn).toHaveLength(1)
    expect(drawn[0].bounds).toEqual([-10, -10, 110, 110])
    expect(drawn[0].texture.id).toBe('labelmap-value-8:1')
    expect(instance.tiles.size).toBe(0)
  })

  it('draws a loaded frame below the raster resolution, without a stamp', () => {
    const { layers, instance } = createFrameInstance()
    /** 100 map units at 0.5 per pixel: 200 px, past the stamp handoff */
    expect(layers._collectFrames(instance, frameState(0.5))).toEqual([])
    const tile = instance.tiles.get('0/0/0')
    expect(tile.state).toBe('queued')
    layers._onTileLoaded(tile, {
      labels: new Uint8Array(100 * 100).fill(1),
      width: 100,
      height: 100,
    })
    const drawn = layers._collectFrames(instance, frameState(0.5))
    expect(drawn).toHaveLength(1)
    expect(drawn[0].bounds).toEqual([0, 0, 100, 100])
  })

  it('stamps a LABELMAP frame with the labels it holds once loaded', () => {
    const { layers, instance } = createFrameInstance({ labelsPerFrame: true })
    /** 1.5 per pixel: below the raster resolution, still a stamp */
    expect(layers._collectFrames(instance, frameState(1.5))).toEqual([])
    const tile = instance.tiles.get('0/0/0')
    const labels = new Uint8Array(100 * 100)
    labels[5] = 2
    labels[9] = 4
    layers._onTileLoaded(tile, { labels, width: 100, height: 100 })
    const drawn = layers._collectFrames(instance, frameState(1.5))
    /** The raster, then a stamp per label */
    expect(drawn.map((item) => item.texture.id)).toEqual([
      'labelmap-tile-series-1|0/0/0',
      'labelmap-value-8:2',
      'labelmap-value-8:4',
    ])
  })
})

describe('sparse instances', () => {
  /** One level of 100 x 100 tiles of 256 units: a slide of 25,600 units */
  const tileGrid = new TileGrid({
    extent: [0, -25600, 25600, 0],
    origin: [0, 0],
    resolutions: [1],
    tileSize: 256,
  })
  /** Three frames of segment 2, near the slide's center */
  const frameMappings = [
    {
      '50-50-2': 'frames/1',
      '50-51-2': 'frames/2',
      '52-50-2': 'frames/3',
      '50-50-21': 'frames/4',
    },
  ]

  it('indexes the tiles of a channel and the extent they cover', () => {
    const tiles = frameTileIndex({ frameMappings, channel: 2, tileGrid })
    /** Key row-column; x is the column, y the row, 0-based */
    expect(tiles.has(0, 49, 49)).toBe(true)
    expect(tiles.has(0, 50, 49)).toBe(true)
    expect(tiles.has(0, 49, 51)).toBe(true)
    expect(tiles.has(0, 50, 50)).toBe(false)
    expect(tiles.extent).toEqual([
      49 * 256,
      -52 * 256,
      51 * 256,
      -49 * 256,
    ])
  })

  it('collects only the tiles of its frames at whole slide', () => {
    const { layers } = createLayers()
    layers.device = {
      createTexture: jest.fn((props) => ({ id: props.id, destroy: jest.fn() })),
    }
    layers.frameId = 1
    const tiles = frameTileIndex({ frameMappings, channel: 2, tileGrid })
    const loader = jest.fn(() => new Promise(() => {}))
    const instance = layers.addInstance('series-1', {
      tileGrid,
      extent: tiles.extent,
      hasTile: tiles.has,
      loader,
    })
    layers.setLabel(instance, 2, { visible: true })
    layers._collectTiles(instance, {
      viewState: { resolution: 1, rotation: 0 },
      extent: [0, -25600, 25600, 0],
    })
    expect([...instance.tiles.keys()].sort()).toEqual([
      '0/49/49',
      '0/49/51',
      '0/50/49',
    ])
    expect(layers.queue).toHaveLength(3)
  })
})

/** A device whose textures record whether they were destroyed */
function fakeDevice() {
  return {
    createTexture: jest.fn(() => {
      const texture = { destroyed: false }
      texture.destroy = () => {
        texture.destroyed = true
      }
      return texture
    }),
  }
}

/** A loaded tile of `instance` with its texture uploaded */
function loadedTile(layers, instance, x) {
  const tile = layers._getTile(instance, 1, x, 0, true)
  layers._onTileLoaded(tile, {
    labels: new Uint8Array(4).fill(1),
    width: 2,
    height: 2,
  })
  layers._ensureTexture(tile)
  return tile
}

describe('instance lifetime', () => {
  it('frees an instance with the last stand-in layer drawing through it', () => {
    const { layers } = createLayers()
    layers.device = fakeDevice()
    const instance = createInstance(layers)
    const first = createLabelProxyLayer(layers, instance, 1, {
      opacity: 1,
      color: [1, 2, 3],
    })
    const second = createLabelProxyLayer(layers, instance, 2, {
      opacity: 1,
      color: [4, 5, 6],
    })
    const tile = loadedTile(layers, instance, 0)
    const { texture } = tile
    layers._uploadLut(instance)
    const lutTexture = instance.lutTexture

    first.dispose()
    expect(layers.instances.get('series-1')).toBe(instance)
    expect(texture.destroyed).toBe(false)

    second.dispose()
    expect(layers.instances.has('series-1')).toBe(false)
    expect(texture.destroyed).toBe(true)
    expect(lutTexture.destroyed).toBe(true)
    expect(layers.textures.size).toBe(0)
    expect(layers.resident.size).toBe(0)
  })

  it('frees the textures of an instance added again under the same key', () => {
    const { layers } = createLayers()
    layers.device = fakeDevice()
    const before = createInstance(layers)
    const { texture } = loadedTile(layers, before, 0)
    const after = createInstance(layers)
    expect(layers.instances.get('series-1')).toBe(after)
    expect(texture.destroyed).toBe(true)
    expect(layers.textures.size).toBe(0)
  })

  it('drops a tile whose load ends after its instance was removed', () => {
    const { layers } = createLayers()
    layers.device = fakeDevice()
    const instance = createInstance(layers)
    const tile = layers._getTile(instance, 1, 0, 0, true)
    layers.removeInstance('series-1')
    layers._onTileLoaded(tile, {
      labels: new Uint8Array(4),
      width: 2,
      height: 2,
    })
    expect(tile.state).toBe('removed')
    expect(layers.resident.size).toBe(0)
  })

  it('keeps a bounded number of loaded tiles, least recently used out first', () => {
    const { layers } = createLayers()
    layers.device = fakeDevice()
    const instance = createInstance(layers)
    const tiles = []
    for (let x = 0; x < 1030; x++) {
      tiles.push(loadedTile(layers, instance, x))
    }
    expect(layers.resident.size).toBe(1024)
    /** The oldest were dropped with their labels and textures */
    expect(tiles[0].labels).toBeNull()
    expect(tiles[0].texture).toBeNull()
    expect(instance.tiles.has(tiles[0].tileKey)).toBe(false)
    expect(tiles[1029].labels).not.toBeNull()
  })

  it('reports a tile that failed to load', async () => {
    const overlay = {
      addLayerSource: jest.fn(),
      removeLayerSource: jest.fn(),
      ensureReady: jest.fn(() => Promise.resolve(false)),
      onDeviceInitialized: jest.fn(),
      changed: jest.fn(),
    }
    const onTileError = jest.fn()
    const layers = new LabelmapDeckLayers({
      map: { render: jest.fn() },
      overlay,
      onTileError,
    })
    const error = new Error('retrieval failed')
    const instance = layers.addInstance('series-1', {
      tileGrid: new TileGrid({
        extent: [0, -1024, 1024, 0],
        origin: [0, 0],
        resolutions: [4, 1],
        tileSize: 256,
      }),
      extent: [0, -1024, 1024, 0],
      loader: jest.fn(() => Promise.reject(error)),
    })
    layers.frameId = 1
    const tile = layers._getTile(instance, 1, 0, 0, true)
    tile.wanted = 1
    layers._pump()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(tile.state).toBe('error')
    expect(onTileError).toHaveBeenCalledWith(instance, error)
  })

  it('asks for the overlay again when a segment is shown later', () => {
    const { layers, overlay } = createLayers()
    const instance = createInstance(layers)
    overlay.ensureReady.mockClear()
    layers.setLabel(instance, 1, { visible: true })
    expect(overlay.ensureReady).toHaveBeenCalled()
  })
})

describe('collapsed windows', () => {
  it('maps a window of width 1 to a step at its center', () => {
    const colormap = [
      [0, 0, 0, 0],
      [255, 0, 0, 1],
    ]
    const table = paletteValueTable({
      colormap,
      windowCenter: 0.5,
      windowWidth: 1,
    })
    expect(Array.from(table.slice(0, 4))).toEqual([0, 0, 0, 0])
    expect(Array.from(table.slice(4, 8))).toEqual([255, 0, 0, 255])
    expect(Array.from(table.slice(255 * 4, 256 * 4))).toEqual([255, 0, 0, 255])
  })
})

describe('clipToExtent', () => {
  it('keeps a quad inside the extent as it is', () => {
    const bounds = [0, -256, 256, 0]
    const uvRect = [0, 0, 1, 1]
    expect(clipToExtent(bounds, uvRect, [0, -1000, 1000, 0])).toEqual({
      bounds,
      uvRect,
    })
  })

  it('crops the overhang of an edge tile with its texture coordinates', () => {
    /** The image ends at x = 192, y = -128: a quarter and half overhang */
    const clipped = clipToExtent([0, -256, 256, 0], [0, 0, 1, 1], [0, -128, 192, 0])
    expect(clipped.bounds).toEqual([0, -128, 192, 0])
    expect(clipped.uvRect).toEqual([0, 0, 0.75, 0.5])
  })

  it('crops a stand-in crop of a parent tile proportionally', () => {
    const clipped = clipToExtent(
      [0, -256, 256, 0],
      [0.5, 0, 1, 0.5],
      [0, -256, 128, 0],
    )
    expect(clipped.uvRect).toEqual([0.5, 0, 0.75, 0.5])
  })

  it('drops a quad outside the extent', () => {
    expect(clipToExtent([256, -256, 512, 0], [0, 0, 1, 1], [0, -256, 256, 0])).toBeNull()
  })
})

describe('tiles of only background', () => {
  const tileGrid = new TileGrid({
    extent: [0, -512, 512, 0],
    origin: [0, 0],
    resolutions: [1],
    tileSize: 256,
  })

  function setup() {
    const { layers } = createLayers()
    layers.device = fakeDevice()
    layers.frameId = 1
    const instance = layers.addInstance('series-1', {
      tileGrid,
      extent: [0, -512, 512, 0],
      loader: jest.fn(() => new Promise(() => {})),
    })
    const uniform = layers._getTile(instance, 0, 0, 0, true)
    layers._onTileLoaded(uniform, {
      labels: new Uint8Array(1),
      width: 1,
      height: 1,
      uniform: true,
    })
    const labeled = layers._getTile(instance, 0, 1, 0, true)
    layers._onTileLoaded(labeled, {
      labels: new Uint8Array(4).fill(1),
      width: 2,
      height: 2,
    })
    const collect = () =>
      layers._collectTiles(instance, {
        viewState: { resolution: 1, rotation: 0 },
        extent: [0, -256, 512, 0],
      })
    return { layers, instance, collect }
  }

  it('skips them while the background segment is hidden', () => {
    const { layers, instance, collect } = setup()
    layers.setLabel(instance, 1, { visible: true })
    expect(collect()).toHaveLength(1)
  })

  it('draws them while the background segment is shown', () => {
    const { layers, instance, collect } = setup()
    layers.setLabel(instance, 1, { visible: true })
    layers.setLabel(instance, 0, { visible: true, color: [255, 0, 0] })
    expect(collect()).toHaveLength(2)
  })
})
