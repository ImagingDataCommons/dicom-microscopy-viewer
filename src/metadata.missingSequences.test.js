const dmv = require('./dicom-microscopy-viewer.js')
const { getFrameMapping } = require('./metadata.js')
const { getPixelSpacing } = require('./scoord3dUtils.js')

/** Not in jsdom; OpenLayers needs it for the overview map */
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Color image of a converter that writes no Optical Path or Shared Functional Groups Sequence */
function createInstance({ uid, size }) {
  const tiles = Math.ceil(size / 256)
  const positions = []
  for (let r = 0; r < tiles; r++) {
    for (let c = 0; c < tiles; c++) {
      positions.push({
        '0048021A': {
          vr: 'SQ',
          Value: [
            {
              '0048021E': { vr: 'SL', Value: [c * 256 + 1] },
              '0048021F': { vr: 'SL', Value: [r * 256 + 1] },
            },
          ],
        },
      })
    }
  }
  return {
    '00080008': {
      vr: 'CS',
      Value: ['ORIGINAL', 'PRIMARY', 'VOLUME', 'NONE'],
    },
    '00080016': { vr: 'UI', Value: ['1.2.840.10008.5.1.4.1.1.77.1.6'] },
    '00080018': { vr: 'UI', Value: [uid] },
    '00080060': { vr: 'CS', Value: ['SM'] },
    '0020000D': { vr: 'UI', Value: ['1.2.3'] },
    '0020000E': { vr: 'UI', Value: ['1.2.3.4'] },
    '00200052': { vr: 'UI', Value: ['1.2.3.5'] },
    '00209311': { vr: 'CS', Value: ['3D'] },
    '00280002': { vr: 'US', Value: [3] },
    '00280004': { vr: 'CS', Value: ['RGB'] },
    '00280008': { vr: 'IS', Value: [positions.length] },
    '00280010': { vr: 'US', Value: [256] },
    '00280011': { vr: 'US', Value: [256] },
    '00280030': { vr: 'DS', Value: [0.5 / size, 0.5 / size] },
    '00280100': { vr: 'US', Value: [8] },
    '00280103': { vr: 'US', Value: [0] },
    '00480006': { vr: 'UL', Value: [size] },
    '00480007': { vr: 'UL', Value: [size] },
    '00480008': {
      vr: 'SQ',
      Value: [
        {
          '0040072A': { vr: 'DS', Value: [0] },
          '0040073A': { vr: 'DS', Value: [0] },
        },
      ],
    },
    '00480102': { vr: 'DS', Value: [-1, 0, 0, 0, 1, 0] },
    52009230: { vr: 'SQ', Value: positions },
  }
}

/** Functional group element that names an optical path */
const namedPath = (identifier) => ({
  '00480207': {
    vr: 'SQ',
    Value: [{ '00480106': { vr: 'SH', Value: [identifier] } }],
  },
})

/** Monochrome image with two frames of different optical paths at one position */
function createTwoPathInstance() {
  const metadata = createInstance({ uid: '1.2.3.4.1', size: 256 })
  const [frame] = metadata['52009230'].Value
  metadata['00280002'].Value = [1]
  metadata['00280004'].Value = ['MONOCHROME2']
  metadata['00280008'].Value = [2]
  metadata['52009230'].Value = [
    { ...frame, ...namedPath('0') },
    { ...frame, ...namedPath('1') },
  ]
  return metadata
}

const createImage = (metadata) =>
  new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata })

describe('slide without Optical Path and Shared Functional Groups Sequence', () => {
  const instances = [
    createInstance({ uid: '1.2.3.4.1', size: 256 }),
    createInstance({ uid: '1.2.3.4.2', size: 512 }),
  ]

  it('opens in the viewer as one color optical path', () => {
    const viewer = new dmv.viewer.VolumeImageViewer({
      client: {},
      metadata: instances.map(
        (metadata) =>
          new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata }),
      ),
    })
    const opticalPaths = viewer.getAllOpticalPaths()
    expect(opticalPaths).toHaveLength(1)
    expect(opticalPaths[0].isMonochromatic).toBe(false)
    expect(opticalPaths[0].illuminationType.CodeMeaning).toBe('Unknown')
    expect(viewer.getPixelSpacing(1)).toEqual([0.5 / 512, 0.5 / 512])
  })

  it('maps each tile position to its frame', () => {
    const image = new dmv.metadata.VLWholeSlideMicroscopyImage({
      metadata: instances[1],
    })
    expect(getFrameMapping(image).frameMapping).toEqual({
      '1-1-1': '1.2.3.4.2/frames/1',
      '1-2-1': '1.2.3.4.2/frames/2',
      '2-1-1': '1.2.3.4.2/frames/3',
      '2-2-1': '1.2.3.4.2/frames/4',
    })
  })

  it('finds the tiles when the frames name a different optical path', () => {
    const metadata = createInstance({ uid: '1.2.3.4.1', size: 256 })
    metadata['00480105'] = {
      vr: 'SQ',
      Value: [{ '00480106': { vr: 'SH', Value: ['1'] } }],
    }
    Object.assign(metadata['52009230'].Value[0], namedPath('0'))
    expect(getFrameMapping(createImage(metadata)).frameMapping).toEqual({
      '1-1-1': '1.2.3.4.1/frames/1',
    })
  })

  it.each([
    ['is missing', undefined],
    ['lists only one of them', ['0']],
  ])('keeps frames of two optical paths apart when the sequence %s', (_, ids) => {
    const metadata = createTwoPathInstance()
    if (ids) {
      metadata['00480105'] = {
        vr: 'SQ',
        Value: ids.map((id) => ({ '00480106': { vr: 'SH', Value: [id] } })),
      }
    }
    const image = createImage(metadata)
    expect(getFrameMapping(image).frameMapping).toEqual({
      '1-1-0': '1.2.3.4.1/frames/1',
      '1-1-1': '1.2.3.4.1/frames/2',
    })
    expect(
      image.OpticalPathSequence.map((item) => item.OpticalPathIdentifier),
    ).toEqual(ids ?? ['0', '1'])
  })

  it('opens one channel per instance when the shared groups name the path', () => {
    const metadata = ['0', '1'].map((id) => {
      const instance = createInstance({ uid: `1.2.3.4.${id}`, size: 256 })
      instance['00280002'].Value = [1]
      instance['00280004'].Value = ['MONOCHROME2']
      instance['52009229'] = { vr: 'SQ', Value: [namedPath(id)] }
      return createImage(instance)
    })
    const viewer = new dmv.viewer.VolumeImageViewer({ client: {}, metadata })
    expect(
      viewer.getAllOpticalPaths().map((item) => item.identifier),
    ).toEqual(['0', '1'])
  })

  it('reads the top-level pixel spacing when the pixel measures have none', () => {
    const PixelMeasuresSequence = [{ SliceThickness: 1 }]
    const SharedFunctionalGroupsSequence = [{ PixelMeasuresSequence }]
    expect(
      getPixelSpacing({
        SharedFunctionalGroupsSequence,
        PixelSpacing: [0.1, 0.2],
      }),
    ).toEqual([0.1, 0.2])
    expect(() => getPixelSpacing({ SharedFunctionalGroupsSequence })).toThrow(
      'Could not find Pixel Spacing',
    )
  })
})
