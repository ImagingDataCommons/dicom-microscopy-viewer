const testCase1 = require('../test/data/TCGA-LUAD_TCGA-05-4244-01Z-00-DX1.json')
const dmv = require('./dicom-microscopy-viewer.js')

jest.mock('ol/webgl/Helper', () => jest.fn(() => null), { virtual: true })

window.ResizeObserver =
  window.ResizeObserver ||
  jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
  }))

/** Pixel spacing in millimeter of a slide scanned at 40x */
const PIXEL_SPACING = 0.00025

/** Map of a viewer without the deprecation warning of getMap() */
const getInternalMap = (viewer) => viewer[Symbol.for('map')]

describe('magnification control', () => {
  const createViewer = (controls, pixelSpacing = PIXEL_SPACING) => {
    const metadata = JSON.parse(
      JSON.stringify(
        testCase1.images.find((image) =>
          image['00080008'].Value.includes('THUMBNAIL'),
        ),
      ),
    )
    const pixelMeasures = metadata['52009229'].Value[0]['00289110'].Value[0]
    pixelMeasures['00280030'].Value = [pixelSpacing, pixelSpacing]
    return new dmv.viewer.VolumeImageViewer({
      client: {},
      metadata: [new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata })],
      controls,
    })
  }

  const findControl = (viewer) =>
    getInternalMap(viewer)
      .getControls()
      .getArray()
      .find((control) => control.element.className === 'ol-magnification')

  /** jsdom doesn't draw frames, so render the control for a given resolution */
  const renderAt = (viewer, resolution) => {
    const projection = getInternalMap(viewer).getView().getProjection()
    const control = findControl(viewer)
    control.render({
      frameState: { viewState: { projection, resolution, center: [0, 0] } },
    })
    return control.element
  }

  it('is only added when requested', () => {
    expect(findControl(createViewer([]))).toBeUndefined()
    expect(findControl(createViewer(['magnification']))).toBeDefined()
  })

  it.each([
    [100, '0.4×'],
    [16, '2.5×'],
    [2, '20×'],
    [1, '40×'],
    [0.9999, '40×'],
    [0.5, '80× (digital zoom)'],
    [0.25, '160× (digital zoom)'],
  ])('shows resolution %d of a 40x scan as %s', (resolution, expected) => {
    const viewer = createViewer(['magnification'])
    expect(renderAt(viewer, resolution).textContent).toBe(expected)
  })

  it('considers the pixel spacing of the slide', () => {
    const viewer = createViewer(['magnification'], 0.0005)
    expect(renderAt(viewer, 1).textContent).toBe('20×')
    expect(renderAt(viewer, 0.5).textContent).toBe('40× (digital zoom)')
  })
})
