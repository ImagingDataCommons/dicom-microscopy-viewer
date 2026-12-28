import View from 'ol/View'

import { buildInverseTransform, buildTransform } from '../utils.js'
import {
  getEllipseFeature,
  getFeaturesFromBulkAnnotations,
  getPointFeature,
  getPolygonFeature,
  getRectangleFeature,
} from './utils.js'

/** One pixel is 1 mm, so slide coordinates are pixel coordinates minus 0.5 */
const geometry = {
  offset: [0, 0],
  orientation: [1, 0, 0, 0, 1, 0],
  spacing: [1, 1],
}
const affine = buildTransform(geometry)
const affineInverse = buildInverseTransform(geometry)

/** Map (column, row) positions to OpenLayers positions */
const toMap = (points) => points.map(([x, y]) => [x, -(y + 1), 0])

const createFeatures = ({
  graphicType,
  points,
  firstPoints,
  numberOfAnnotations = firstPoints?.length,
  featureFunction,
  isHighResolution = false,
  coordinateDimensionality = 2,
  annotationCoordinateType = '2D',
}) =>
  getFeaturesFromBulkAnnotations({
    graphicType,
    graphicData: new Float32Array(points.flat()),
    /** One-based positions of the first value of each annotation */
    graphicIndex:
      firstPoints == null
        ? null
        : new Int32Array(
            firstPoints.map((i) => i * coordinateDimensionality + 1),
          ),
    measurements: [],
    commonZCoordinate: Number.NaN,
    coordinateDimensionality,
    numberOfAnnotations,
    annotationGroupUID: '1.2.3',
    annotationGroup: {
      metadata: {
        AnnotationCoordinateType: annotationCoordinateType,
        ReferencedImageSequence: [{ ReferencedSOPInstanceUID: '1.2.4' }],
      },
    },
    pyramid: [{ SOPInstanceUID: '1.2.4' }],
    affine,
    affineInverse,
    view: new View({ center: [50, -50], resolution: 10 }),
    featureFunction,
    isHighResolution,
  })

const getCoordinates = (features) =>
  features.map((feature) => feature.getGeometry().getCoordinates())

describe('getPolygonFeature', () => {
  const first = [
    [10, 10],
    [20, 10],
    [20, 20],
  ]
  const second = [
    [40, 40],
    [60, 40],
    [60, 60],
    [40, 60],
  ]

  it('closes the ring of every polygon', () => {
    const features = createFeatures({
      graphicType: 'POLYGON',
      points: [...first, ...second],
      firstPoints: [0, 3],
      featureFunction: getPolygonFeature,
    })
    expect(getCoordinates(features)).toEqual([
      [toMap([...first, first[0]])],
      [toMap([...second, second[0]])],
    ])
  })

  it('closes the ring of a single polygon', () => {
    const features = createFeatures({
      graphicType: 'POLYGON',
      points: first,
      firstPoints: [0],
      featureFunction: getPolygonFeature,
    })
    expect(getCoordinates(features)).toEqual([[toMap([...first, first[0]])]])
  })

  it('keeps polylines open', () => {
    const features = createFeatures({
      graphicType: 'POLYLINE',
      points: [...first, ...second],
      firstPoints: [0, 3],
      featureFunction: getPolygonFeature,
    })
    expect(getCoordinates(features)).toEqual([toMap(first), toMap(second)])
  })

  it.each([
    ['first', 0],
    ['second', 1],
  ])('keeps the vertices when the %s one is on the image edge', (_, index) => {
    for (const edge of [
      [0, 15],
      [15, 0],
      [0, 0],
    ]) {
      const points = [...first]
      points[index] = edge
      const features = createFeatures({
        graphicType: 'POLYGON',
        points: [...points, ...second],
        firstPoints: [0, 3],
        featureFunction: getPolygonFeature,
        isHighResolution: true,
      })
      expect(getCoordinates(features)).toEqual([
        [toMap([...points, points[0]])],
        [toMap([...second, second[0]])],
      ])
    }
  })

  it('reads (x, y, z) vertices', () => {
    /** Slide coordinates are half a pixel less than pixel coordinates */
    const toSlide = (points) => points.map(([x, y]) => [x - 0.5, y - 0.5, 7])
    const features = createFeatures({
      graphicType: 'POLYLINE',
      points: [...toSlide(first), ...toSlide(second)],
      firstPoints: [0, 3],
      featureFunction: getPolygonFeature,
      coordinateDimensionality: 3,
      annotationCoordinateType: '3D',
    })
    expect(getCoordinates(features)).toEqual([toMap(first), toMap(second)])
  })

  it('leaves out vertices that are not numbers', () => {
    const features = createFeatures({
      graphicType: 'POLYLINE',
      points: [first[0], [Number.NaN, Number.NaN], first[1], first[2]],
      firstPoints: [0],
      featureFunction: getPolygonFeature,
    })
    expect(getCoordinates(features)).toEqual([toMap(first)])
  })
})

describe('getPointFeature', () => {
  it('uses the first point of each rectangle and ellipse', () => {
    const points = [
      [10, 10],
      [30, 10],
      [30, 20],
      [10, 20],
      [50, 50],
      [70, 50],
      [70, 60],
      [50, 60],
    ]
    for (const graphicType of ['RECTANGLE', 'ELLIPSE']) {
      const features = createFeatures({
        graphicType,
        points,
        numberOfAnnotations: 2,
        featureFunction: getPointFeature,
      })
      expect(getCoordinates(features)).toEqual(toMap([points[0], points[4]]))
    }
  })

  it('uses the first vertex of each polygon', () => {
    const points = [
      [10, 10],
      [20, 10],
      [20, 20],
      [40, 40],
      [60, 40],
      [60, 60],
    ]
    const features = createFeatures({
      graphicType: 'POLYGON',
      points,
      firstPoints: [0, 3],
      featureFunction: getPointFeature,
    })
    expect(getCoordinates(features)).toEqual(toMap([points[0], points[3]]))
  })

  it('uses every point of a point group', () => {
    const points = [
      [10, 10],
      [0, 20],
      [30, 0],
    ]
    const features = createFeatures({
      graphicType: 'POINT',
      points,
      numberOfAnnotations: 3,
      featureFunction: getPointFeature,
    })
    expect(getCoordinates(features)).toEqual(toMap(points))
  })
})

describe('getRectangleFeature and getEllipseFeature', () => {
  /** Corners of the rectangle, and endpoints of the axes of the ellipse */
  const corners = [
    [0, 10],
    [20, 10],
    [20, 30],
    [0, 30],
  ]
  const endpoints = [
    [0, 20],
    [20, 20],
    [10, 15],
    [10, 25],
  ]

  it.each([
    ['RECTANGLE', corners, getRectangleFeature],
    ['ELLIPSE', endpoints, getEllipseFeature],
  ])('shows a %s that starts on the image edge', (graphicType, points, fn) => {
    const features = createFeatures({
      graphicType,
      points,
      numberOfAnnotations: 1,
      featureFunction: fn,
      isHighResolution: true,
    })
    expect(features).toHaveLength(1)
  })
})
