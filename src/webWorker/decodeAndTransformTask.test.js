import decodeAndTransformTask from './decodeAndTransformTask.js'
import ColorTransformer from './transformers/transformerICC.js'

jest.mock('../logger.js', () => ({
  logger: { debug: jest.fn(), warn: jest.fn() },
}))
jest.mock('./transformers/transformerICC.js', () => ({
  __esModule: true,
  default: jest.fn(),
}))
/** The tests do not use these decoders, whose codecs Jest cannot load */
jest.mock('./decoders/decoderHTJ2K.js', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('./decoders/decoderJPEG2000.js', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('./decoders/decoderJPEGLS.js', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('./decoders/decoderJPEGXL.js', () => ({
  __esModule: true,
  default: jest.fn(),
}))

const mockDecodeJPEG = jest.fn()
jest.mock('./decoders/decoderJPEGBaseline8Bit.js', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    decode: (...args) => mockDecodeJPEG(...args),
  })),
}))

const COLUMNS = 2
const ROWS = 2
const SAMPLES_PER_PIXEL = 3
const LENGTH = COLUMNS * ROWS * SAMPLES_PER_PIXEL

/** Start of a JPEG file, enough to select the JPEG decoder */
const JPEG_FRAME = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]

/** Run the task, and resolve with the arguments of the callback it called */
const run = (data) =>
  new Promise((resolve) => {
    decodeAndTransformTask._handler(
      {
        data: {
          bitsAllocated: 8,
          columns: COLUMNS,
          rows: ROWS,
          samplesPerPixel: SAMPLES_PER_PIXEL,
          pixelRepresentation: 0,
          frame: new Uint8Array(LENGTH).fill(1).buffer,
          ...data,
        },
      },
      (result) => resolve({ frame: [...new Uint8Array(result.frameData)] }),
      (error) => resolve({ error }),
    )
  })

/** Task data of a color image of a slide with the given images */
const createICCData = (sopInstanceUIDs, options = {}) => ({
  sopInstanceUID: sopInstanceUIDs[0],
  metadata: sopInstanceUIDs.map((SOPInstanceUID) => ({ SOPInstanceUID })),
  iccProfiles: sopInstanceUIDs.map(() => new Uint8Array([1])),
  ...options,
})

describe('decodeAndTransformTask', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    /** Frames show which transformer made them: 11 for the first, 12, ... */
    let count = 0
    ColorTransformer.mockImplementation(() => {
      count += 1
      const value = 10 + count
      return {
        transform: jest.fn(async (_sopInstanceUID, frame) =>
          new Uint8Array(frame.length).fill(value),
        ),
      }
    })
  })

  describe('ICC color transformer', () => {
    const filled = (value) => new Array(LENGTH).fill(value)

    it('is reused for the frames of a slide', async () => {
      const data = createICCData(['1.1', '1.2'])
      expect(await run(data)).toEqual({ frame: filled(11) })
      expect(await run({ ...data, sopInstanceUID: '1.2' })).toEqual({
        frame: filled(11),
      })
      expect(ColorTransformer).toHaveBeenCalledTimes(1)
    })

    it('is rebuilt for a slide with other images', async () => {
      const first = createICCData(['2.1', '2.2'])
      const second = createICCData(['2.1', '3.2'])
      expect(await run(first)).toEqual({ frame: filled(11) })
      expect(await run(second)).toEqual({ frame: filled(12) })
      expect(ColorTransformer).toHaveBeenCalledTimes(2)
      expect(ColorTransformer).toHaveBeenLastCalledWith(
        second.metadata,
        second.iccProfiles,
        'srgb',
      )
    })

    it('is rebuilt for another output type', async () => {
      const data = createICCData(['4.1'])
      await run(data)
      await run({ ...data, iccOutputType: 'display-p3' })
      expect(ColorTransformer).toHaveBeenCalledTimes(2)
      expect(ColorTransformer).toHaveBeenLastCalledWith(
        data.metadata,
        data.iccProfiles,
        'display-p3',
      )
    })

    it.each([
      ['undefined', undefined],
      ['null', null],
      ['empty', []],
    ])('is not used when the ICC profiles are %s', async (_, iccProfiles) => {
      const data = createICCData(['5.1'], { iccProfiles })
      expect(await run(data)).toEqual({ frame: filled(1) })
      expect(ColorTransformer).not.toHaveBeenCalled()
    })

    it('returns the decoded frame when the transformation fails', async () => {
      ColorTransformer.mockImplementation(() => ({
        transform: jest.fn().mockRejectedValue(new Error('no profile')),
      }))
      expect(await run(createICCData(['6.1']))).toEqual({ frame: filled(1) })
    })
  })

  describe('decode failure', () => {
    const frame = new Uint8Array(JPEG_FRAME).buffer

    it('reports an error of the decoder', async () => {
      mockDecodeJPEG.mockRejectedValue(new Error('corrupt data'))
      const { error } = await run({ frame })
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toMatch(/Failed to decode frame.*corrupt data/)
    })

    it('reports a frame that does not match the metadata', async () => {
      mockDecodeJPEG.mockResolvedValue({
        frameBuffer: new Uint8Array(LENGTH),
        frameInfo: {
          bitsPerSample: 8,
          height: ROWS + 1,
          width: COLUMNS,
          componentCount: SAMPLES_PER_PIXEL,
        },
      })
      const { error } = await run({ frame })
      expect(error.message).toMatch(/expected Rows: 3 instead of 2/)
    })
  })
})
