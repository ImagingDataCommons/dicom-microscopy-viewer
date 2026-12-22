/**
 * Checks of DMV's patch to OpenLayers' WebGL rendering
 * (patches/ol@10.9.0.patch): each tile layer clears and composes only the
 * part of the canvas its extent covers, helpers drawing to one canvas share
 * one offscreen render target, tile layers with the same shaders share one
 * linked program, a layer with the `lookAhead` property loads the tiles next
 * to the viewport, and feature lookups skip layers disposed since the last
 * frame.
 */
import Feature from 'ol/Feature.js'
import OlMap from 'ol/Map.js'
import View from 'ol/View.js'
import Point from 'ol/geom/Point.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import TileLayer from 'ol/layer/WebGLTile.js'
import DataTileSource from 'ol/source/DataTile.js'
import TileGrid from 'ol/tilegrid/TileGrid.js'
import TileQueue, { getTilePriority } from 'ol/TileQueue.js'
import { getForViewAndSize } from 'ol/extent.js'
import { get as getProjection } from 'ol/proj.js'
import WebGLHelper from 'ol/webgl/Helper.js'
import { getExtentScissor } from 'ol/renderer/webgl/TileLayer.js'
import { getCacheKey } from 'ol/renderer/webgl/TileLayerBase.js'
import ContextEventType from 'ol/webgl/ContextEventType.js'
import {
  create as createTransform,
  compose as composeTransform,
} from 'ol/transform.js'

/**
 * A WebGL context stand-in that records every call; constants are unique
 * numbers and created objects are plain objects.
 */
function createFakeGl(canvas) {
  const calls = []
  const constants = {}
  let next = 1
  const target = {
    canvas,
    calls,
    drawingBufferWidth: 200,
    drawingBufferHeight: 100,
    getContextAttributes: () => ({ preserveDrawingBuffer: true }),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    getParameter: () => 0,
    isContextLost: () => false,
    getExtension: () => ({ loseContext: () => {} }),
  }
  for (const name of [
    'createProgram',
    'createShader',
    'createTexture',
    'createFramebuffer',
    'createRenderbuffer',
    'createBuffer',
  ]) {
    target[name] = () => {
      const object = { id: next++, kind: name }
      calls.push([name, object])
      return object
    }
  }
  return new Proxy(target, {
    get(object, property) {
      if (property in object) {
        return object[property]
      }
      if (typeof property !== 'string') {
        return undefined
      }
      if (/^[A-Z0-9_]+$/.test(property)) {
        if (!(property in constants)) {
          constants[property] = 1000 + Object.keys(constants).length
        }
        return constants[property]
      }
      return (...args) => {
        calls.push([property, ...args])
      }
    },
  })
}

let getContextSpy

beforeEach(() => {
  getContextSpy = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(function () {
      if (!this.fakeGl) {
        this.fakeGl = createFakeGl(this)
      }
      return this.fakeGl
    })
})

afterEach(() => {
  getContextSpy.mockRestore()
})

let keyCount = 0

/** A canvas cache key no other test uses, so contexts are not shared. */
function uniqueKey() {
  keyCount += 1
  return `test-canvas-${keyCount}`
}

function createFrameState({
  size = [100, 50],
  pixelRatio = 2,
  center = [0, 0],
  resolution = 1,
  rotation = 0,
} = {}) {
  /** Same composition as ol/Map for coordinateToPixelTransform */
  const coordinateToPixelTransform = composeTransform(
    createTransform(),
    size[0] / 2,
    size[1] / 2,
    1 / resolution,
    -1 / resolution,
    -rotation,
    -center[0],
    -center[1],
  )
  return {
    size,
    pixelRatio,
    coordinateToPixelTransform,
    renderTargets: {},
    layerStatesArray: [{ opacity: 1 }],
    layerIndex: 0,
  }
}

describe('getExtentScissor', () => {
  it('returns null without an extent', () => {
    expect(getExtentScissor(createFrameState(), undefined)).toBeNull()
    expect(
      getExtentScissor(createFrameState(), [
        -Infinity,
        -Infinity,
        Infinity,
        Infinity,
      ]),
    ).toBeNull()
  })

  it('returns null when the extent covers the whole canvas', () => {
    expect(
      getExtentScissor(createFrameState(), [-100, -100, 100, 100]),
    ).toBeNull()
  })

  it('gives the covered box in device pixels from the bottom left', () => {
    /**
     * View 100x50 CSS px at pixel ratio 2, center 0,0, resolution 1:
     * x 0..20 maps to CSS px 50..70, y 0..10 to CSS px 25..15.
     */
    const box = getExtentScissor(createFrameState(), [0, 0, 20, 10])
    /** Device px x 100..140, rows 30..50 from the top, one px margin */
    expect(box).toEqual([99, 100 - 51, 42, 22])
  })

  it('bounds the rotated extent', () => {
    const box = getExtentScissor(createFrameState({ rotation: Math.PI }), [
      0, 0, 20, 10,
    ])
    /** Rotated half a turn the extent lands left of and below the center */
    expect(box).toEqual([59, 100 - 71, 42, 22])
  })

  it('gives an empty box for an extent off screen', () => {
    const box = getExtentScissor(createFrameState(), [500, 500, 600, 600])
    expect(box[2] === 0 || box[3] === 0).toBe(true)
    expect(box[1]).toBeGreaterThanOrEqual(0)
  })
})

describe('shared default render target', () => {
  it('shares one pass between helpers on the same canvas', () => {
    const key = uniqueKey()
    const a = new WebGLHelper({ canvasCacheKey: key })
    const b = new WebGLHelper({ canvasCacheKey: key })
    expect(a.getGL()).toBe(b.getGL())
    expect(a.postProcessPasses_[0]).toBe(b.postProcessPasses_[0])
    expect(a.sharesDefaultPostProcess()).toBe(true)
    const textures = a
      .getGL()
      .calls.filter(([name]) => name === 'createTexture')
    expect(textures).toHaveLength(1)
    a.dispose()
    b.dispose()
  })

  it('keeps separate passes on separate canvases', () => {
    const a = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    const b = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    expect(a.postProcessPasses_[0]).not.toBe(b.postProcessPasses_[0])
    a.dispose()
    b.dispose()
  })

  it('does not share custom post processes', () => {
    const key = uniqueKey()
    const a = new WebGLHelper({ canvasCacheKey: key })
    const b = new WebGLHelper({
      canvasCacheKey: key,
      postProcesses: [{}],
    })
    expect(b.postProcessPasses_[0]).not.toBe(a.postProcessPasses_[0])
    expect(b.sharesDefaultPostProcess()).toBe(false)
    a.dispose()
    b.dispose()
  })

  it('makes a new pass after the context is lost', () => {
    const key = uniqueKey()
    const a = new WebGLHelper({ canvasCacheKey: key })
    const lostPass = a.postProcessPasses_[0]
    a.getCanvas().dispatchEvent(
      new Event(ContextEventType.LOST, { cancelable: true }),
    )
    const b = new WebGLHelper({ canvasCacheKey: key })
    expect(b.postProcessPasses_[0]).not.toBe(lostPass)
    a.dispose()
    b.dispose()
  })
})

describe('scissored draw', () => {
  function drawOnce(helper, frameState) {
    const gl = helper.getGL()
    gl.calls.length = 0
    helper.prepareDraw(frameState)
    helper.drawElements(0, 6)
    helper.finalizeDraw(frameState)
    return gl.calls
  }

  function scissorStateAt(calls, gl, index) {
    let enabled = false
    for (let i = 0; i < index; i++) {
      const [name, capability] = calls[i]
      if (capability !== gl.SCISSOR_TEST) continue
      if (name === 'enable') enabled = true
      if (name === 'disable') enabled = false
    }
    return enabled
  }

  it('limits the clear and the composition to the box', () => {
    const helper = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    const gl = helper.getGL()
    helper.setScissor([10, 20, 30, 40])
    const calls = drawOnce(helper, createFrameState())

    const scissors = calls.filter(([name]) => name === 'scissor')
    expect(scissors).toEqual([
      ['scissor', 10, 20, 30, 40],
      ['scissor', 10, 20, 30, 40],
    ])
    const clears = calls
      .map((call, index) => [call, index])
      .filter(([[name]]) => name === 'clear')
    /** The target clear is limited; the canvas clear before composing is not */
    expect(scissorStateAt(calls, gl, clears[0][1])).toBe(true)
    expect(scissorStateAt(calls, gl, clears[1][1])).toBe(false)
    const compose = calls.findIndex(([name]) => name === 'drawArrays')
    expect(scissorStateAt(calls, gl, compose)).toBe(true)
    expect(scissorStateAt(calls, gl, calls.length)).toBe(false)
    helper.dispose()
  })

  it('draws the whole canvas once the box is used', () => {
    const helper = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    const gl = helper.getGL()
    helper.setScissor([10, 20, 30, 40])
    drawOnce(helper, createFrameState())
    const calls = drawOnce(helper, createFrameState())
    expect(calls.some(([name]) => name === 'scissor')).toBe(false)
    const clear = calls.findIndex(([name]) => name === 'clear')
    expect(scissorStateAt(calls, gl, clear)).toBe(false)
    helper.dispose()
  })

  it('ignores the box with custom post processes', () => {
    const helper = new WebGLHelper({
      canvasCacheKey: uniqueKey(),
      postProcesses: [{}],
    })
    helper.setScissor([10, 20, 30, 40])
    const calls = drawOnce(helper, createFrameState())
    expect(calls.some(([name]) => name === 'scissor')).toBe(false)
    helper.dispose()
  })

  it('turns the box off before drawing to another render target', () => {
    const helper = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    const gl = helper.getGL()
    gl.calls.length = 0
    helper.prepareDrawToRenderTarget(createFrameState(), {
      getSize: () => [4, 4],
      getFramebuffer: () => ({}),
      getDepthbuffer: () => ({}),
      getTexture: () => ({}),
    })
    const clear = gl.calls.findIndex(([name]) => name === 'clear')
    expect(scissorStateAt(gl.calls, gl, clear)).toBe(false)
    expect(gl.calls[0]).toEqual(['disable', gl.SCISSOR_TEST])
    helper.dispose()
  })
})

describe('shared programs', () => {
  it('links one program per shader pair and context', () => {
    const key = uniqueKey()
    const a = new WebGLHelper({ canvasCacheKey: key })
    const b = new WebGLHelper({ canvasCacheKey: key })
    const gl = a.getGL()
    gl.calls.length = 0
    const first = a.getSharedProgram('fragment', 'vertex')
    const second = b.getSharedProgram('fragment', 'vertex')
    const other = b.getSharedProgram('other fragment', 'vertex')
    expect(second).toBe(first)
    expect(other).not.toBe(first)
    expect(gl.calls.filter(([name]) => name === 'linkProgram')).toHaveLength(
      2,
    )
    a.dispose()
    b.dispose()
  })

  it('deletes the program when its last user gives it back', () => {
    const key = uniqueKey()
    const a = new WebGLHelper({ canvasCacheKey: key })
    const b = new WebGLHelper({ canvasCacheKey: key })
    const gl = a.getGL()
    const program = a.getSharedProgram('fragment', 'vertex')
    b.getSharedProgram('fragment', 'vertex')
    gl.calls.length = 0
    a.releaseSharedProgram(program)
    expect(gl.calls.some(([name]) => name === 'deleteProgram')).toBe(false)
    b.releaseSharedProgram(program)
    expect(gl.calls).toContainEqual(['deleteProgram', program])
    /** A later user links a new one */
    expect(a.getSharedProgram('fragment', 'vertex')).not.toBe(program)
    a.dispose()
    b.dispose()
  })

  it('deletes a program that is not shared at once', () => {
    const helper = new WebGLHelper({ canvasCacheKey: uniqueKey() })
    const gl = helper.getGL()
    const program = helper.getProgram('fragment', 'vertex')
    helper.releaseSharedProgram(program)
    expect(gl.calls).toContainEqual(['deleteProgram', program])
    helper.releaseSharedProgram(undefined)
    helper.dispose()
  })

  it('links again after the context is lost', () => {
    const key = uniqueKey()
    const helper = new WebGLHelper({ canvasCacheKey: key })
    const program = helper.getSharedProgram('fragment', 'vertex')
    helper
      .getCanvas()
      .dispatchEvent(new Event(ContextEventType.LOST, { cancelable: true }))
    expect(helper.getSharedProgram('fragment', 'vertex')).not.toBe(program)
    helper.dispose()
  })
})

describe('look-ahead', () => {
  /** A 10 x 10 grid of 100 px tiles; by default tile 4/4 alone is in view */
  function renderTiles({
    lookAhead,
    cacheSize,
    size = [80, 80],
    rotation = 0,
    resolutions = [1],
    viewHints = [0, 0],
    unloaded = [],
    views = [],
    tileSize = 100,
    preload,
  }) {
    const extent = [0, -1000, 1000, 0]
    const source = new DataTileSource({
      loader: () => new Promise(() => {}),
      projection: getProjection('EPSG:3857'),
      wrapX: false,
      tileGrid: new TileGrid({
        extent,
        origin: [0, 0],
        resolutions,
        tileSize,
      }),
    })
    const layer = new TileLayer({
      source,
      extent,
      cacheSize,
      lookAhead,
      preload,
    })
    const renderer = layer.getRenderer()
    const viewState = {
      center: [450, -450],
      resolution: 1,
      rotation,
      projection: source.getProjection(),
    }
    let frameState
    const tileQueue = new TileQueue(
      (...args) => getTilePriority(frameState, ...args),
      () => {},
    )
    frameState = {
      ...createFrameState({ size, center: viewState.center, rotation }),
      extent: getForViewAndSize(viewState.center, 1, rotation, size),
      viewState,
      tileQueue,
      wantedTiles: {},
      usedTiles: {},
      viewHints,
      time: 0,
      index: 0,
      layerStatesArray: [{ layer, extent, opacity: 1 }],
      layerIndex: 0,
      mapId: 'map',
    }
    const order = []
    const enqueue = tileQueue.enqueue.bind(tileQueue)
    tileQueue.enqueue = (element) => {
      order.push(element[0].tileCoord.slice(1).join('/'))
      return enqueue(element)
    }
    renderer.prepareFrame(frameState)
    for (const tileCoord of unloaded) {
      renderer.tileRepresentationCache.set(getCacheKey(source, tileCoord), {
        tile: {},
      })
    }
    /** Earlier frames of a pan; they set the direction, but queue nothing */
    for (const view of views) {
      renderer.updateLookAhead_({
        ...frameState,
        viewState: { ...viewState, ...view },
      })
    }
    layer.render(frameState)
    const getCached = () =>
      renderer.tileRepresentationCache
        .getKeys()
        .map((key) => key.split(',').pop())
    return {
      order,
      cached: getCached(),
      renderAgain: () => {
        layer.render(frameState)
        return getCached()
      },
    }
  }

  it('loads only the tiles in view by default', () => {
    expect(renderTiles({}).order).toEqual(['4/4'])
  })

  it.each([0, Math.PI, -Math.PI / 2])(
    'loads the tile in view, then its neighbors (rotation %d)',
    (rotation) => {
      const { order } = renderTiles({ lookAhead: 64, rotation })
      expect(order[0]).toBe('4/4')
      expect(order.slice(1).sort()).toEqual(
        ['3/3', '3/4', '3/5', '4/3', '4/5', '5/3', '5/4', '5/5'].sort(),
      )
    },
  )

  it.each([0, Math.PI])(
    'loads only the tiles ahead of a pan during a drag (rotation %d)',
    (rotation) => {
      const { order } = renderTiles({
        lookAhead: 64,
        rotation,
        viewHints: [0, 1],
        views: [{ center: [440, -450] }],
      })
      expect(order).toEqual(['4/4', '5/4'])
    },
  )

  it('starts with the tiles ahead of the last pan when at rest', () => {
    const { order } = renderTiles({
      lookAhead: 64,
      views: [{ center: [420, -450] }, { center: [450, -450] }],
    })
    expect(order.slice(0, 2)).toEqual(['4/4', '5/4'])
    expect(order).toHaveLength(9)
  })

  it('keeps the direction through a small move back, not a reversal', () => {
    const next = (...xs) =>
      renderTiles({
        lookAhead: 64,
        views: xs.map((x) => ({ center: [x, -450] })),
      }).order[1]
    expect(next(400, 453)).toBe('5/4')
    expect(next(400, 490)).toBe('3/4')
  })

  it.each([
    ['right', [440, -450], ['7/4', '8/4']],
    ['left', [460, -450], ['1/4', '0/4']],
    ['down', [450, -440], ['2/5', '3/5', '4/5', '5/5', '6/5']],
    ['up', [450, -460], ['2/3', '3/3', '4/3', '5/3', '6/3']],
  ])('loads the nearest tiles first on a pan %s', (_, center, ahead) => {
    /** Tiles 2/4 to 6/4 are in view; it looks ahead by the width or height */
    const { order } = renderTiles({
      size: [480, 80],
      lookAhead: 5 + ahead.length,
      views: [{ center }],
    })
    expect(order.slice(5)).toEqual(ahead)
  })

  it('loads no tiles around a level a zoom passes', () => {
    const { order } = renderTiles({
      lookAhead: 64,
      viewHints: [1, 0],
      views: [
        { center: [350, -450], resolution: 2 },
        { center: [450, -450], resolution: 2 },
      ],
    })
    expect(order).toEqual(['4/4'])
  })

  it('loads the tiles ahead of a pan in a tilted viewport', () => {
    const { order } = renderTiles({
      size: [60, 60],
      lookAhead: 64,
      rotation: Math.PI / 4,
      views: [{ center: [440, -450] }],
    })
    expect(order[0]).toBe('4/4')
    expect(order).toContain('6/4')
    const behind = order.indexOf('2/4')
    expect(behind === -1 || behind > order.indexOf('6/4')).toBe(true)
  })

  it('loads one tile around the viewport when tiles are not square', () => {
    const { order } = renderTiles({ lookAhead: 64, tileSize: [100, 20] })
    const rows = order.map((tile) => Number(tile.split('/')[1]))
    /** Rows 20 to 24 are in view */
    expect([Math.min(...rows), Math.max(...rows)]).toEqual([19, 25])
  })

  it('keeps the preloaded tiles at rest when the cache is too small', async () => {
    /** The preload runs in a timeout after each frame */
    const preloaded = () => new Promise((resolve) => setTimeout(resolve, 0))
    const { renderAgain } = renderTiles({
      lookAhead: 64,
      cacheSize: 2,
      resolutions: [4, 2, 1],
      preload: 1,
    })
    for (let frame = 0; frame < 3; ++frame) {
      await preloaded()
      expect(renderAgain()).toContain('1/2/2')
    }
  })

  it('neither queues nor caches tiles over the limit', () => {
    const { order, cached } = renderTiles({ lookAhead: 5 })
    expect(order).toHaveLength(5)
    expect(cached).toHaveLength(5)
  })

  it('loads no tiles around the viewport during an interaction', () => {
    const { order } = renderTiles({ lookAhead: 64, viewHints: [0, 1] })
    expect(order).toEqual(['4/4'])
  })

  it('uses at most half of the cache', () => {
    const { order } = renderTiles({ lookAhead: 64, cacheSize: 10 })
    expect(order).toHaveLength(5)
  })

  it('never evicts the tiles a frame needs, and evicts the others', () => {
    const { cached } = renderTiles({
      size: [280, 80],
      cacheSize: 2,
      unloaded: [
        [0, 0, 0],
        [0, 9, 9],
      ],
    })
    /** Tiles 3/4 to 5/4 are in view */
    expect(cached).toHaveLength(3)
    expect(cached).toContain('0/4/4')
    expect(cached).not.toContain('0/0/0')
  })

  it('evicts an unloaded tile of another level before those in view', () => {
    const { cached } = renderTiles({
      cacheSize: 1,
      resolutions: [2, 1],
      unloaded: [[0, 2, 2]],
    })
    expect(cached).toEqual(['1/4/4'])
  })
})

/** jsdom has none; an OpenLayers map creates one */
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('feature lookup', () => {
  it('skips a layer removed and disposed since the last frame', () => {
    const createLayer = () =>
      new VectorLayer({
        source: new VectorSource({ features: [new Feature(new Point([0, 0]))] }),
      })
    const removed = createLayer()
    const map = new OlMap({
      target: document.createElement('div'),
      layers: [createLayer(), removed],
      view: new View({ center: [0, 0], resolution: 1 }),
    })
    map.setSize([100, 100])
    /** As left by the last frame; jsdom draws none */
    map.frameState_ = {
      layerStatesArray: map.getLayerGroup().getLayerStatesArray(),
      viewState: map.getView().getState(),
      pixelToCoordinateTransform: createTransform(),
    }

    map.removeLayer(removed)
    removed.dispose()

    expect(() => map.getFeaturesAtPixel([50, 50])).not.toThrow()
    map.setTarget(undefined)
  })
})
