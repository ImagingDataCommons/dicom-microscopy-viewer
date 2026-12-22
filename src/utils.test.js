const utils = require('./utils')

const computeRotationParams = [
  {
    inputs: {
      orientation: [0, 1, 0, 1, 0, 0],
      inDegrees: true
    },
    expectedOutput: -90
  },
  {
    inputs: {
      orientation: [0, -1, 0, -1, 0, 0],
      inDegrees: true
    },
    expectedOutput: 90
  },
  {
    inputs: {
      orientation: [1, 0, 0, 0, -1, 0],
      inDegrees: true
    },
    expectedOutput: -0
  },
  {
    inputs: {
      orientation: [-1, 0, 0, 0, 1, 0],
      inDegrees: true
    },
    expectedOutput: -180
  }
]

const mapPixelCoordToSlideCoordParams = [
  {
    inputs: {
      point: [0.0, 0.0],
      offset: [0.0, 0.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [-0.5, -0.5]
  },
  {
    inputs: {
      point: [0.0, 0.0],
      offset: [1.0, 1.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [0.5, 0.5]
  },
  {
    inputs: {
      point: [1.0, 1.0],
      offset: [1.0, 1.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [1.5, 1.5]
  },
  {
    inputs: {
      point: [1.0, 1.0],
      offset: [10.0, 60.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [0.5, 0.5]
    },
    expectedOutput: [10.25, 60.25]
  },
  {
    inputs: {
      point: [5.0, 2.0],
      offset: [10.0, 60.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [13.0, 62.25]
  },
  {
    inputs: {
      point: [5.0, 2.0],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [7.0, 57.75]
  },
  {
    inputs: {
      point: [2.0, 2.0],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [7.0, 59.25]
  },
  {
    inputs: {
      point: [2.0, 4.0],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [3.0, 59.25]
  },
  {
    inputs: {
      point: [5.0, 2.0],
      offset: [10.0, 60.0],
      orientation: [1.0, 0.0, 0.0, 0.0, -1.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [12.25, 57.0]
  },
  {
    inputs: {
      point: [5.0, 4.0],
      offset: [10.0, 60.0],
      orientation: [1.0, 0.0, 0.0, 0.0, -1.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [12.25, 53.0]
  }
]

const mapSlideCoordToPixelCoordParams = [
  {
    inputs: {
      point: [0.0, 0.0],
      offset: [0.0, 0.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [0.5, 0.5]
  },
  {
    inputs: {
      point: [0.0, 0.0],
      offset: [0.0, 0.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [0.5, 0.5]
  },
  {
    inputs: {
      point: [1.0, 1.0],
      offset: [1.0, 1.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [0.5, 0.5]
  },
  {
    inputs: {
      point: [1.0, 1.0],
      offset: [1.0, 1.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [0.5, 0.5]
  },
  {
    inputs: {
      point: [2.0, 2.0],
      offset: [1.0, 1.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [1.0, 1.0]
    },
    expectedOutput: [1.5, 1.5]
  },
  {
    inputs: {
      point: [10.5, 60.5],
      offset: [10.0, 60.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [0.5, 0.5]
    },
    expectedOutput: [1.5, 1.5]
  },
  {
    inputs: {
      point: [14.0, 62.5],
      offset: [10.0, 60.0],
      orientation: [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [5.5, 2.5]
  },
  {
    inputs: {
      point: [6.0, 57.5],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [5.5, 2.5]
  },
  {
    inputs: {
      point: [6.0, 59.0],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [2.5, 2.5]
  },
  {
    inputs: {
      point: [2.0, 59.0],
      offset: [10.0, 60.0],
      orientation: [0.0, -1.0, 0.0, -1.0, 0.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [2.5, 4.5]
  },
  {
    inputs: {
      point: [12.5, 56.0],
      offset: [10.0, 60.0],
      orientation: [1.0, 0.0, 0.0, 0.0, -1.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [5.5, 2.5]
  },
  {
    inputs: {
      point: [12.5, 52.0],
      offset: [10.0, 60.0],
      orientation: [1.0, 0.0, 0.0, 0.0, -1.0, 0.0],
      spacing: [2.0, 0.5]
    },
    expectedOutput: [5.5, 4.5]
  }
]

describe('utils.computeRotation', () => {
  computeRotationParams.forEach(params => {
    it('should compute correct rotation angle', () => {
      const output = utils.computeRotation(params.inputs)
      expect(output).toEqual(params.expectedOutput)
    })
  })
})

describe('utils.mapPixelCoordToSlideCoord', () => {
  mapPixelCoordToSlideCoordParams.forEach(params => {
    it('should map pixel point to slide point', () => {
      const output = utils.mapPixelCoordToSlideCoord(params.inputs)
      expect(output).toEqual(params.expectedOutput)
    })
  })
})

describe('utils.mapSlideCoordToPixelCoord', () => {
  mapSlideCoordToPixelCoordParams.forEach(params => {
    it('should map slide point to pixel point', () => {
      const output = utils.mapSlideCoordToPixelCoord(params.inputs)
      expect(output).toEqual(params.expectedOutput)
    })
  })
})

describe('test detectDisplayColorSpace function', () => {

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should detect display-p3 color space when supported', () => {
    // Mock matchMedia to return true for p3 and false for srgb
    window.matchMedia = jest.fn((query) => ({
      matches: query === '(color-gamut: p3)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))

    expect(utils.detectDisplayColorSpace().getValue()).toEqual('display-p3')
  })

  it('should not report a change for the color space detected at start', async () => {
    window.matchMedia = jest.fn((query) => ({
      matches: query === '(color-gamut: p3)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
    const onChange = jest.fn()

    utils.detectDisplayColorSpace().subscribe(onChange)
    await Promise.resolve()

    expect(onChange).not.toHaveBeenCalled()
  })

  it('should fall back to srgb when p3 is not supported', () => {
    // Mock matchMedia to return false for p3
    window.matchMedia = jest.fn((query) => ({
      matches: query === '(color-gamut: srgb)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))

    expect(utils.detectDisplayColorSpace().getValue()).toEqual('srgb')
  })

  it('should default to srgb when window.matchMedia is not available', () => {
    // Mock matchMedia to be undefined
    window.matchMedia = undefined

    expect(utils.detectDisplayColorSpace().getValue()).toEqual('srgb')
  })

  it('should notify subscribers when the display color space changes', async () => {
    let p3ChangeListener
    const p3MediaQuery = {
      matches: false,
      addEventListener: jest.fn((event, listener) => {
        p3ChangeListener = listener
      }),
    }
    window.matchMedia = jest.fn((query) =>
      query === '(color-gamut: p3)'
        ? p3MediaQuery
        : { matches: true, addEventListener: jest.fn() },
    )

    const colorSpace = utils.detectDisplayColorSpace()
    const subscriber = jest.fn()
    colorSpace.subscribe(subscriber)

    p3MediaQuery.matches = true
    p3ChangeListener()
    await Promise.resolve()

    expect(subscriber).toHaveBeenCalledWith('display-p3', 'srgb')
    expect(colorSpace.getValue()).toEqual('display-p3')
  })

  it('normalizes preferred measurement units', () => {
    expect(utils._normalizeMeasurementUnit('µm')).toBe('μm')
    expect(utils._normalizeMeasurementUnit('μm')).toBe('μm')
    expect(utils._normalizeMeasurementUnit('um')).toBe('μm')
    expect(utils._normalizeMeasurementUnit('mm')).toBe('mm')
    expect(utils._normalizeMeasurementUnit('')).toBeUndefined()
    expect(utils._normalizeMeasurementUnit('inch')).toBeUndefined()
  })

  it('converts millimeter lengths and areas into preferred units', () => {
    expect(utils._convertLengthFromMm(1, 'μm')).toBe(1000)
    expect(utils._convertLengthFromMm(1, 'mm')).toBe(1)
    expect(utils._convertAreaFromMm(1, 'μm')).toBe(1e6)
    expect(utils._convertAreaFromMm(1, 'mm')).toBe(1)
  })

  it('formats OpenLayers colors as CSS for markup text', () => {
    expect(utils._toCssColor([31, 90, 209])).toBe('rgba(31, 90, 209, 1)')
    expect(utils._toCssColor([255, 0, 0, 0.5])).toBe('rgba(255, 0, 0, 0.5)')
    expect(utils._toCssColor('#abc')).toBe('#abc')
  })

})


describe('_generateUID', () => {
  it('derives the same UID from a value as uuid 9 did', () => {
    /** Value computed with uuid 9.0.1, before the update to 11 */
    expect(utils._generateUID({ value: 'slide-1' })).toBe(
      '2.25.101781898141842757058472636462185024182',
    )
  })

  it('creates a new UID under the 2.25 root without a value', () => {
    const first = utils._generateUID()
    const second = utils._generateUID()
    expect(first).toMatch(/^2\.25\.\d+$/)
    expect(second).not.toBe(first)
  })
})
