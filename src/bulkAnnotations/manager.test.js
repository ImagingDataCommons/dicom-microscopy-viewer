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
})
