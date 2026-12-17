const testCase3 = require('../test/data/C3N-01016-22.json')
const dmv = require('./dicom-microscopy-viewer.js')

jest.mock('ol/webgl/Helper', () => jest.fn(() => null), { virtual: true })

window.ResizeObserver =
  window.ResizeObserver ||
  jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
  }))

const MAPPING_UID = '1.2.3'

/** DICOM JSON attributes of an item of Real World Value Mapping Sequence */
const MAPPING_ATTRIBUTES = {
  first: ['00409216', 'US'],
  last: ['00409211', 'US'],
  doubleFirst: ['00409214', 'FD'],
  doubleLast: ['00409213', 'FD'],
  intercept: ['00409224', 'FD'],
  slope: ['00409225', 'FD'],
}

const createMappingItem = (values, index) => {
  const item = {
    '00283003': { vr: 'LO', Value: ['Probability'] },
    '00409210': { vr: 'SH', Value: [`label-${index}`] },
    '00620021': { vr: 'UI', Value: [MAPPING_UID] },
  }
  for (const [name, value] of Object.entries(values)) {
    const [tag, vr] = MAPPING_ATTRIBUTES[name]
    item[tag] = { vr, Value: [value] }
  }
  return item
}

describe('real world value range of a parametric map', () => {
  let viewer

  beforeEach(() => {
    viewer = new dmv.viewer.VolumeImageViewer({
      client: {},
      metadata: testCase3.images.map(
        (metadata) =>
          new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata }),
      ),
    })
  })

  afterEach(() => {
    viewer.cleanup()
  })

  /** Add a parametric map whose only mapping has the given items */
  const addMapping = (items) => {
    const metadata = JSON.parse(JSON.stringify(testCase3.maps[0][0]))
    const [sharedItem] = metadata['52009229'].Value
    sharedItem['00409096'] = { vr: 'SQ', Value: items.map(createMappingItem) }
    viewer.addParameterMappings([new dmv.metadata.ParametricMap({ metadata })])
  }

  /** Bounds on both sides of the color bar in the legend */
  const getLegendRange = () => {
    viewer.showParameterMapping(MAPPING_UID)
    const colorBars = viewer.segmentOverlay
      .getElement()
      .querySelectorAll('canvas')
    expect(colorBars).toHaveLength(1)
    const [{ previousElementSibling, nextElementSibling }] = colorBars
    return [previousElementSibling.textContent, nextElementSibling.textContent]
  }

  it('applies slope and intercept to the first and last value', () => {
    addMapping([{ first: 10, last: 250, slope: 0.5, intercept: -20 }])
    expect(getLegendRange()).toEqual(['-15.00', '105.00'])
  })

  it('orders the bounds when the slope is negative', () => {
    addMapping([{ first: 10, last: 250, slope: -0.5, intercept: 20 }])
    expect(getLegendRange()).toEqual(['-105.00', '15.00'])
  })

  it('falls back to the double float first and last value', () => {
    addMapping([
      { doubleFirst: -1.25, doubleLast: 2.5, slope: 2, intercept: 0.5 },
    ])
    expect(getLegendRange()).toEqual(['-2.00', '5.50'])
  })

  it('prefers the integer over the double float values', () => {
    addMapping([
      {
        first: 0,
        last: 100,
        doubleFirst: -1.25,
        doubleLast: 2.5,
        slope: 1,
        intercept: 0,
      },
    ])
    expect(getLegendRange()).toEqual(['0.00', '100.00'])
  })

  it('covers the ranges of all items', () => {
    /** The lowest bound is in the second item, the highest in the third */
    addMapping([
      { first: 0, last: 10, slope: 1, intercept: 0 },
      { first: 11, last: 20, slope: -1, intercept: 5 },
      { doubleFirst: 1.5, doubleLast: 4.5, slope: 10, intercept: 0 },
      { first: 21, last: 30, slope: 1, intercept: 0 },
    ])
    expect(getLegendRange()).toEqual(['-15.00', '45.00'])
  })

  it('keeps the range of the first item when it is the widest', () => {
    addMapping([
      { first: 0, last: 100, slope: 1, intercept: -50 },
      { first: 101, last: 110, slope: 1, intercept: -100 },
      { first: 111, last: 120, slope: 1, intercept: -100 },
    ])
    expect(getLegendRange()).toEqual(['-50.00', '50.00'])
  })

  it.each([
    ['no first and last value', [{ slope: 1, intercept: 0 }]],
    ['no last value', [{ first: 0, slope: 1, intercept: 0 }]],
    ['no slope', [{ first: 0, last: 255, intercept: 0 }]],
    ['no intercept', [{ first: 0, last: 255, slope: 1 }]],
    [
      'one item without a range',
      [
        { first: 0, last: 10, slope: 1, intercept: 0 },
        { slope: 1, intercept: 0 },
      ],
    ],
  ])('throws when the mapping has %s', (_, items) => {
    expect(() => addMapping(items)).toThrow(
      'Could not determine range of real world values.',
    )
    expect(viewer.getAllParameterMappings()).toEqual([])
  })
})
