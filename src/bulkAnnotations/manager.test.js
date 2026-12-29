jest.mock('./data/index.js', () => ({
  computeMeasurementRange: jest.fn(),
  expandMeasurementToPerVertex: jest.fn(),
  fetchGraphicDataForGroup: jest.fn(),
  fetchGraphicIndexForGroup: jest.fn(),
  fetchMeasurementsForGroup: jest.fn(),
  validateGraphicIndex: jest.fn(() => ({ ok: true })),
}))
jest.mock('./geometry/index.js', () => ({
  affineForReferencedPyramidLevel: jest.fn(() => [1, 0, 0, 0, 1, 0]),
  decodeGraphicGroup: jest.fn(() => ({
    graphicType: 'POINT',
    numberOfAnnotations: 1,
    positions: new Float32Array([1, -1]),
    startIndices: new Uint32Array([0, 1]),
    centroids: new Float32Array([1, -1]),
    bboxes: new Float32Array([1, -1, 1, -1]),
  })),
}))

import { CustomError } from '../customError.js'
import * as data from './data/index.js'
import { BulkAnnotationManager } from './manager.js'

const FRAME_OF_REFERENCE = '1.2.3'

function annotationMetadata({
  coordinateType = '2D',
  frameOfReference = FRAME_OF_REFERENCE,
} = {}) {
  return {
    StudyInstanceUID: '1',
    SeriesInstanceUID: '2',
    SOPInstanceUID: '3',
    FrameOfReferenceUID: frameOfReference,
    AnnotationCoordinateType: coordinateType,
    AnnotationGroupSequence: [
      {
        AnnotationGroupUID: '4',
        AnnotationGroupNumber: 1,
        AnnotationGroupLabel: 'Nuclei',
        AnnotationGroupGenerationType: 'AUTOMATIC',
        NumberOfAnnotations: 1,
        GraphicType: 'POINT',
      },
    ],
    bulkdataReferences: {},
  }
}

function createManager(options = {}) {
  const sharedOverlay = {
    ensureReady: jest.fn(() => Promise.resolve(true)),
    deck: {},
    olLayer: { changed: jest.fn() },
    addLayerSource: jest.fn(),
    removeLayerSource: jest.fn(),
    onDeviceInitialized: jest.fn(),
  }
  const map = {
    on: jest.fn(),
    un: jest.fn(),
    render: jest.fn(),
    getView: () => ({ getResolution: () => 1 }),
  }
  const manager = new BulkAnnotationManager({
    getDeckOverlay: () => sharedOverlay,
    getMap: () => map,
    getPyramid: () => ({
      metadata: [{ FrameOfReferenceUID: FRAME_OF_REFERENCE }],
    }),
    getAffineInverse: () => null,
    getClient: () => ({}),
    getContainer: () => null,
    ...options,
  })
  jest.spyOn(manager, '_rebuildLayersForGroup').mockImplementation(() => {})
  return { manager, sharedOverlay }
}

/** Let queued promise callbacks run */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('BulkAnnotationManager', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    data.fetchGraphicIndexForGroup.mockResolvedValue(null)
    data.fetchGraphicDataForGroup.mockResolvedValue(new Float32Array([1, 1]))
  })

  it('retrieves the data of a group shown twice only once', async () => {
    const { manager } = createManager()
    manager.addAnnotationGroups(annotationMetadata())
    manager.showAnnotationGroup('4')
    manager.showAnnotationGroup('4', { opacity: 0.5 })
    await settle()
    await settle()
    expect(data.fetchGraphicDataForGroup).toHaveBeenCalledTimes(1)
    expect(manager.getGroupRecord('4').hydrated).toBe(true)
  })

  it('reports a failed retrieval through the error interceptor', async () => {
    const errorInterceptor = jest.fn((error) => error)
    const { manager } = createManager({ errorInterceptor })
    data.fetchGraphicDataForGroup.mockRejectedValue(new Error('HTTP 500'))
    manager.addAnnotationGroups(annotationMetadata())
    manager.showAnnotationGroup('4')
    await settle()
    await settle()
    expect(errorInterceptor).toHaveBeenCalledTimes(1)
    const [error] = errorInterceptor.mock.calls[0]
    expect(error).toBeInstanceOf(CustomError)
    expect(error.message).toContain('HTTP 500')
  })

  it('draws groups shown before the overlay could be created', async () => {
    const { manager, sharedOverlay } = createManager()
    sharedOverlay.ensureReady.mockResolvedValueOnce(false)
    sharedOverlay._noTarget = true
    manager.addAnnotationGroups(annotationMetadata())
    manager.showAnnotationGroup('4')
    await settle()
    await settle()
    expect(sharedOverlay.addLayerSource).not.toHaveBeenCalled()
    manager._rebuildLayersForGroup.mockClear()

    sharedOverlay._noTarget = false
    manager.retryOverlay()
    await settle()
    await settle()
    expect(sharedOverlay.addLayerSource).toHaveBeenCalledWith(
      'bulk-annotations',
      expect.anything(),
    )
    expect(manager._rebuildLayersForGroup).toHaveBeenCalled()
    /** The data retrieved before is drawn, not retrieved again */
    expect(data.fetchGraphicDataForGroup).toHaveBeenCalledTimes(1)
  })

  describe('paths further out than the finest levels', () => {
    /** `tiles` spatial tiles in a row, each with one path of `vertices` */
    function group(tiles, vertices) {
      const keys = Array.from({ length: tiles }, (_, i) => `${i}:0`)
      return {
        decoded: {
          startIndices: Uint32Array.from(
            { length: tiles + 1 },
            (_, i) => i * vertices,
          ),
        },
        spatial: {
          tileBounds: new Map(keys.map((key, i) => [key, [i, 0, i + 1, 1]])),
          tileAnnotationIndices: new Map(
            keys.map((key, i) => [key, Uint32Array.of(i)]),
          ),
        },
      }
    }
    const everything = [0, 0, 1000, 1]

    it('are drawn while the annotations in view fit', () => {
      const { manager } = createManager()
      const fits = (g, extent, budget = Infinity) =>
        manager._viewPathsFit(g, extent, budget)
      expect(fits(group(10, 50_000), everything)).toBe(true)
      expect(fits(group(10, 50_001), everything)).toBe(false)
      /** Only the tiles in view count */
      expect(fits(group(10, 100_000), [0.5, 0, 3.5, 1])).toBe(true)
      expect(fits(group(65, 5), everything)).toBe(false)
    })

    it('stay within the budget of a software renderer', () => {
      const { manager } = createManager()
      const g = group(10, 30_000)
      expect(manager._viewPathsFit(g, everything, Infinity)).toBe(true)
      expect(manager._viewPathsFit(g, everything, 200_000)).toBe(false)
    })

    it('are not drawn without a view or spatial tiles', () => {
      const { manager } = createManager()
      expect(manager._viewPathsFit(group(1, 5), undefined, Infinity)).toBe(
        false,
      )
      expect(manager._viewPathsFit({ spatial: null }, everything, 1)).toBe(
        false,
      )
    })
  })
})
