const testCase1 = require('../test/data/TCGA-LUAD_TCGA-05-4244-01Z-00-DX1.json')
const testCase3 = require('../test/data/C3N-01016-22.json')
const dcmjs = require('dcmjs')
const dmv = require('./dicom-microscopy-viewer.js')

jest.mock('ol/webgl/Helper', () => jest.fn(() => null), { virtual: true })

window.ResizeObserver =
  window.ResizeObserver ||
  jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
  }))

/** Tags of the DICOM JSON attributes that the tests set */
const SEGMENTATION_TYPE = '00620001'
const SEGMENT_SEQUENCE = '00620002'
const SEGMENT_NUMBER = '00620004'
const TRACKING_UID = '00620021'
const ANNOTATION_GROUP_SEQUENCE = '006A0002'
const RECOMMENDED_DISPLAY_CIELAB_VALUE = '0062000D'

/** DICOM encodings of sRGB colors, with the D50 white point of PCS-Values */
const RED_CIELAB = [35579, 53663, 50858]
const RED_RGB = [255, 0, 0]
/** Not saturated in any channel, so another white point changes all three */
const BLUE_CIELAB = [28915, 35711, 17711]
const BLUE_RGB = [51, 102, 204]

/** Values that hold no color. `undefined` leaves the attribute out. */
const INVALID_CIELAB_VALUES = [
  ['is missing', undefined],
  ['has no value', []],
  ['has one component', [35579]],
  ['has two components', [35579, 53663]],
]

const clone = (value) => JSON.parse(JSON.stringify(value))

const setCIELab = (item, value) => {
  delete item[RECOMMENDED_DISPLAY_CIELAB_VALUE]
  if (value !== undefined) {
    item[RECOMMENDED_DISPLAY_CIELAB_VALUE] = { vr: 'US', Value: value }
  }
}

const createViewer = (images, options = {}) =>
  new dmv.viewer.VolumeImageViewer({
    client: {},
    metadata: images.map(
      (metadata) => new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata }),
    ),
    ...options,
  })

/** Make the conversion throw, and return the spy on the logged warnings */
const failConversion = () => {
  jest.spyOn(dcmjs.data.Colors, 'dicomlab2RGB').mockImplementation(() => {
    throw new Error('conversion failed')
  })
  return jest.spyOn(console, 'warn').mockImplementation(() => {})
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('display color of LABELMAP segments', () => {
  /**
   * Colors of segments with the given CIELab values, as the viewer draws them:
   * each palette is the background followed by the color of the segment
   */
  const getSegmentColors = (cielabValues) => {
    const metadata = clone(testCase3.segmentations[0][0])
    const [template] = metadata[SEGMENT_SEQUENCE].Value
    metadata[SEGMENTATION_TYPE].Value = ['LABELMAP']
    metadata[SEGMENT_SEQUENCE].Value = cielabValues.map((value, index) => {
      const item = clone(template)
      item[SEGMENT_NUMBER].Value = [index + 1]
      item[TRACKING_UID].Value = [`1.2.3.${index + 1}`]
      setCIELab(item, value)
      return item
    })
    const viewer = createViewer(testCase3.images)
    viewer.addSegments([new dmv.metadata.Segmentation({ metadata })])
    return cielabValues.map((_, index) => {
      const style = viewer.getSegmentStyle(`1.2.3.${index + 1}`)
      const [background, color] = style.paletteColorLookupTable.data
      expect(background).toEqual([0, 0, 0])
      return color
    })
  }

  it('converts RecommendedDisplayCIELabValue to RGB', () => {
    /** Blue first: the first fallback color is red as well */
    expect(getSegmentColors([BLUE_CIELAB, RED_CIELAB])).toEqual([
      BLUE_RGB,
      RED_RGB,
    ])
  })

  it.each(INVALID_CIELAB_VALUES)(
    'uses the next stable color when the value %s',
    (_, value) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      /** Segments with their own color do not use up a stable color */
      expect(getSegmentColors([value, BLUE_CIELAB, value])).toEqual([
        [255, 0, 0],
        BLUE_RGB,
        [0, 255, 0],
      ])
      expect(warn).not.toHaveBeenCalled()
    },
  )

  it('uses the next stable color when the conversion fails', () => {
    const warn = failConversion()
    expect(getSegmentColors([BLUE_CIELAB, BLUE_CIELAB])).toEqual([
      [255, 0, 0],
      [0, 255, 0],
    ])
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('display color of annotation groups', () => {
  const PRIMARY_COLOR = [1, 2, 3]

  const getAnnotationGroupColor = (cielabValue) => {
    const metadata = clone(testCase1.annotations[0])
    const [item] = metadata[ANNOTATION_GROUP_SEQUENCE].Value
    setCIELab(item, cielabValue)
    const viewer = createViewer(testCase1.images, {
      primaryColor: PRIMARY_COLOR,
    })
    viewer.addAnnotationGroups(
      new dmv.metadata.MicroscopyBulkSimpleAnnotations({ metadata }),
    )
    const [{ uid }] = viewer.getAllAnnotationGroups()
    return viewer.getAnnotationGroupStyle(uid).color
  }

  it.each([
    ['red', RED_CIELAB, RED_RGB],
    ['blue', BLUE_CIELAB, BLUE_RGB],
  ])('converts RecommendedDisplayCIELabValue of %s to RGB', (_, lab, rgb) => {
    expect(getAnnotationGroupColor(lab)).toEqual(rgb)
  })

  it.each(INVALID_CIELAB_VALUES)(
    'uses the primary color when the value %s',
    (_, value) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      expect(getAnnotationGroupColor(value)).toEqual(PRIMARY_COLOR)
      expect(warn).not.toHaveBeenCalled()
    },
  )

  it('uses the primary color when the conversion fails', () => {
    const warn = failConversion()
    expect(getAnnotationGroupColor(RED_CIELAB)).toEqual(PRIMARY_COLOR)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
