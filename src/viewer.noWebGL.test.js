const testCase1 = require('../test/data/TCGA-LUAD_TCGA-05-4244-01Z-00-DX1.json')
const dmv = require('./dicom-microscopy-viewer.js')

window.ResizeObserver =
  window.ResizeObserver ||
  jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
  }))

/** jsdom has no WebGL */
it('renders a color slide without WebGL', () => {
  const viewer = new dmv.viewer.VolumeImageViewer({
    client: {},
    metadata: testCase1.images.map(
      (metadata) => new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata }),
    ),
  })
  const map = viewer.getMap()
  map.setTarget(document.createElement('div'))
  map.setSize([600, 400])
  const onRendered = jest.fn()
  map.on('postrender', onRendered)

  map.renderSync()

  expect(onRendered).toHaveBeenCalled()
})
