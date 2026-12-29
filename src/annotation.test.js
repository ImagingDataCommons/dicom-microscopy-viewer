import dcmjs from 'dcmjs'
import { _fetchGraphicData, _fetchMeasurements } from './annotation'

const { DicomDict } = dcmjs.data

function buildP10(annotationGroupItems) {
  const dicomDict = new DicomDict({
    '00020010': { vr: 'UI', Value: ['1.2.840.10008.1.2.1'] },
  })
  dicomDict.dict = {
    '006A0002': { vr: 'SQ', Value: annotationGroupItems },
  }
  return dicomDict.write()
}

function fetchFromP10(annotationGroupItems, annotationGroupIndex) {
  const client = {
    retrieveInstance: jest.fn(async () => buildP10(annotationGroupItems)),
  }
  return _fetchGraphicData({
    metadataItem: { AnnotationGroupUID: '1.2.3' },
    bulkdataItem: null,
    annotationGroupIndex,
    metadata: {},
    client,
  })
}

describe('_fetchGraphicData from the Part 10 instance', () => {
  it('reads OF point coordinates of a single-item sequence as Float32Array', async () => {
    const coordinates = new Float32Array([1.5, 2.5, 3.5, 4.5])
    const data = await fetchFromP10(
      [{ '00660016': { vr: 'OF', Value: [coordinates.buffer] } }],
      0,
    )
    expect(data).toBeInstanceOf(Float32Array)
    expect(Array.from(data)).toEqual([1.5, 2.5, 3.5, 4.5])
  })

  it('reads OD point coordinates as Float64Array', async () => {
    const coordinates = new Float64Array([0.25, 0.75])
    const data = await fetchFromP10(
      [{}, { '00660022': { vr: 'OD', Value: [coordinates.buffer] } }],
      1,
    )
    expect(data).toBeInstanceOf(Float64Array)
    expect(Array.from(data)).toEqual([0.25, 0.75])
  })

  it('throws when the annotation group is missing', async () => {
    await expect(fetchFromP10([], 0)).rejects.toThrow(
      'Could not find bulkdata of annotation group "1.2.3".',
    )
  })
})

describe('_fetchMeasurements', () => {
  it('reads values of a group without bulkdata from its metadata', async () => {
    const values = new Float32Array([10, 20])
    const name = { CodeValue: '42798000' }
    const unit = { CodeValue: 'um2' }
    const measurements = await _fetchMeasurements({
      metadataItem: {
        AnnotationGroupUID: '1.2.3',
        MeasurementsSequence: [
          {
            ConceptNameCodeSequence: [name],
            MeasurementUnitsCodeSequence: [unit],
            MeasurementValuesSequence: [{ FloatingPointValues: values }],
          },
        ],
      },
      bulkdataItem: undefined,
      client: {},
    })
    expect(measurements).toEqual([{ name, unit, values, indices: null }])
  })
})
