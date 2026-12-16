const testCase1 = require('../test/data/TCGA-LUAD_TCGA-05-4244-01Z-00-DX1.json')
const OverviewMap = require('ol/control/OverviewMap').default
const dmv = require('./dicom-microscopy-viewer.js')

jest.mock('ol/webgl/Helper', () => jest.fn(() => null), { virtual: true })

window.ResizeObserver =
  window.ResizeObserver ||
  jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
  }))

/** Values of Image Orientation Slide, named after the rotation on screen */
const ORIENTATIONS = {
  0: [0, 1, 0, 1, 0, 0],
  90: [1, 0, 0, 0, 1, 0],
  180: [0, -1, 0, -1, 0, 0],
  270: [-1, 0, 0, 0, -1, 0],
}

const LARGE_VIEWPORT = [1000, 800]

/** Map of a viewer without the deprecation warning of getMap() */
const getInternalMap = (viewer) => viewer[Symbol.for('map')]

describe('overview map size', () => {
  let viewer
  let container

  /** Render a slide of one frame with the given size in pixels */
  const renderSlide = ([columns, rows], rotation = 180) => {
    const metadata = JSON.parse(
      JSON.stringify(
        testCase1.images.find((image) =>
          image['00080008'].Value.includes('THUMBNAIL'),
        ),
      ),
    )
    metadata['00480006'].Value = [columns]
    metadata['00480007'].Value = [rows]
    metadata['00280011'].Value = [columns]
    metadata['00280010'].Value = [rows]
    metadata['00480102'].Value = ORIENTATIONS[rotation]
    viewer = new dmv.viewer.VolumeImageViewer({
      client: { retrieveBulkData: () => Promise.resolve([]) },
      metadata: [new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata })],
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    viewer.render({ container })
    /** jsdom has no WebGL, so frames are not drawn */
    getInternalMap(viewer).renderFrame_ = () => {}
  }

  /** jsdom has no layout, so give the viewport a size */
  const resizeViewport = ([width, height]) => {
    const viewport = container.querySelector('.ol-viewport')
    for (const [name, value] of [
      ['clientWidth', width],
      ['clientHeight', height],
    ]) {
      Object.defineProperty(viewport, name, { configurable: true, value })
    }
    viewer.resize()
  }

  const getOverviewSize = () => {
    const { width, height } = container.querySelector(
      '.ol-overviewmap-map',
    ).style
    return [Number.parseFloat(width), Number.parseFloat(height)]
  }

  const getOverviewView = () =>
    getInternalMap(viewer)
      .getControls()
      .getArray()
      .find((control) => control instanceof OverviewMap)
      .getOverviewMap()
      .getView()

  const expectOverviewSize = ([width, height]) => {
    const size = getOverviewSize()
    expect(size[0]).toBeCloseTo(width, 6)
    expect(size[1]).toBeCloseTo(height, 6)
  }

  afterEach(() => {
    viewer.cleanup()
    container.remove()
  })

  it.each([
    ['a landscape slide', [800, 400], [150, 75]],
    ['a portrait slide', [400, 800], [75, 150]],
    ['a square slide', [600, 600], [150, 150]],
  ])('fits %s into a box of 150 px', (_, slide, expected) => {
    renderSlide(slide)
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize(expected)
  })

  it('does not grow with a large viewport', () => {
    renderSlide([800, 400])
    resizeViewport([3840, 2160])
    expectOverviewSize([150, 75])
  })

  it.each([
    ['wide', [1600, 400], [192, 48]],
    ['tall', [400, 1600], [48, 192]],
  ])('enlarges a %s slide to a shorter side of 48 px', (_, slide, expected) => {
    renderSlide(slide)
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize(expected)
  })

  it.each([
    ['wide', [4000, 400], [200, 20]],
    ['tall', [400, 4000], [20, 200]],
  ])('limits a very %s slide to 200 px', (_, slide, expected) => {
    /** The limit wins over the shorter side of 48 px */
    renderSlide(slide)
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize(expected)
  })

  it.each([
    ['a quarter of the height', [1000, 400], [600, 600], [100, 100]],
    ['a quarter of the width', [400, 1000], [600, 600], [100, 100]],
    /** 48 px high would be 96 px wide, more than 30% of the viewport */
    ['at most 30% of the width', [300, 200], [800, 400], [90, 45]],
    ['at most 30% of the height', [200, 300], [400, 800], [45, 90]],
    /** The controls need 20 px of the height and 16 px of the width */
    ['the height next to the controls', [1000, 24], [800, 400], [8, 4]],
    ['the width next to the controls', [20, 1000], [400, 800], [4, 8]],
    ['nothing, without space next to the controls,', [16, 20], [800, 400], [0, 0]],
  ])('uses %s of a small viewport', (_, viewport, slide, expected) => {
    renderSlide(slide)
    resizeViewport(viewport)
    expectOverviewSize(expected)
  })

  it('follows the viewport when it is resized', () => {
    renderSlide([800, 400])
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize([150, 75])
    resizeViewport([300, 200])
    expectOverviewSize([90, 45])
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize([150, 75])
  })

  it.each([
    [0, [150, 75]],
    [90, [75, 150]],
    [180, [150, 75]],
    [270, [75, 150]],
  ])('shows all of a slide rotated by %i degrees', (rotation, expected) => {
    renderSlide([800, 400], rotation)
    resizeViewport(LARGE_VIEWPORT)
    expectOverviewSize(expected)
    /** The longer side of the slide spans the longer side of the overview */
    expect(getOverviewView().getResolution()).toBeCloseTo(800 / 150, 6)
    const degrees = (getOverviewView().getRotation() * 180) / Math.PI
    expect((degrees + 360) % 360).toBeCloseTo(rotation, 6)
  })
})
