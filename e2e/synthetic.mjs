/**
 * Synthetic derived series, built here and served into the slide of
 * studies.labelmap as if IDC held them. They cover what no public IDC
 * series does: every graphic type of bulk annotations with measurements,
 * segmentations whose frames sit at arbitrary positions, and 16-bit labels.
 *
 * Every item is asymmetric or placed off center, so an axis swapped or a
 * position mirrored by a renderer is caught.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { IDC_PROXY, studies } from './studies.mjs'

const slide = studies.labelmap

/** The full resolution level of the slide, which the series reference */
const BASE = {
  instance: '1.3.6.1.4.1.5962.99.1.3501356587.1328342165.1687128569387.9.0',
  columns: 107567,
  rows: 85943,
  spacing: 0.0002526,
}

/** A smaller VOLUME level of the slide, in 240 x 240 tiles */
const LEVEL = { columns: 3361, rows: 2685, spacing: 0.008084327343053 }

/** Equipment, specimen and slide attributes of a SEG of this slide */
const template = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      'data',
      'labelmap',
      'labelmap-seg.json',
    ),
    'utf8',
  ),
)

const value = (vr, ...values) => ({ vr, Value: values })
const code = (codeValue, scheme, meaning) => ({
  vr: 'SQ',
  Value: [
    {
      '00080100': value('SH', codeValue),
      '00080102': value('SH', scheme),
      '00080104': value('LO', meaning),
    },
  ],
})
const bytes = (array) =>
  Buffer.from(array.buffer, array.byteOffset, array.byteLength)
const inline = (vr, array) => ({
  vr,
  InlineBinary: bytes(array).toString('base64'),
})

const seriesUrl = (series) =>
  `${IDC_PROXY}/studies/${slide.study}/series/${series}`
const instanceUrl = (series) => `${seriesUrl(series)}/instances/${series}.1`

function multipart(route, parts, transferSyntax) {
  const boundary = 'dmv-e2e-synthetic'
  const syntax =
    transferSyntax == null ? '' : `; transfer-syntax=${transferSyntax}`
  return route.fulfill({
    status: 200,
    headers: {
      'Content-Type': `multipart/related; type="application/octet-stream"; boundary=${boundary}`,
    },
    body: Buffer.concat([
      ...parts.flatMap((part) => [
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/octet-stream${syntax}\r\n\r\n`,
        ),
        part,
        Buffer.from('\r\n'),
      ]),
      Buffer.from(`--${boundary}--\r\n`),
    ]),
  })
}

/**
 * Answer the requests for a synthetic series; everything else goes to IDC.
 *
 * @param {import('@playwright/test').Page} page
 * @param {Object} data - One of the series below
 */
export async function serveSynthetic(page, data) {
  const base = seriesUrl(data.series)
  await page.route(
    (url) => url.href.startsWith(base),
    async (route) => {
      const { pathname } = new URL(route.request().url())
      const frames = pathname.match(/\/frames\/(\d+(?:,\d+)*)$/)
      const bulk = pathname.match(/\/bulkdata\/(\w+)$/)
      if (pathname.endsWith('/metadata')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/dicom+json',
          body: JSON.stringify([data.metadata]),
        })
      } else if (frames != null) {
        await multipart(
          route,
          frames[1].split(',').map((n) => data.frames[Number(n) - 1]),
          '1.2.840.10008.1.2.1',
        )
      } else if (bulk != null) {
        await multipart(route, [data.bulk[bulk[1]]])
      } else {
        await route.fulfill({ status: 404 })
      }
    },
  )
}

/** ---- Bulk annotations ---- */

/** Where the annotations are, in pixels of the full resolution level */
export const ANNOTATIONS_CENTER = [50_000, 40_000]

/** View of all groups of `annotations`, about 1.6 pixels per screen pixel */
export const ANNOTATIONS_VIEW = {
  fx: ANNOTATIONS_CENTER[0] / BASE.columns,
  fy: ANNOTATIONS_CENTER[1] / BASE.rows,
  zoom: 64,
}

const [CX, CY] = ANNOTATIONS_CENTER

/** Corners of a rectangle, clockwise from the top left */
const rectangle = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
]

/**
 * One group per graphic type. `at` is a point (column, row) that hits the
 * annotation of index `hit`.
 */
export const GROUPS = {
  RECTANGLE: {
    uid: '2.25.311830398573532846355960215441962915101',
    shapes: [0, 1, 2, 3].map((i) =>
      rectangle(CX - 700 + i * 350, CY - 450, 200, 100 + 20 * i),
    ),
    /** One value per annotation */
    areas: [10, 20, 30, 40],
    hit: 2,
    at: [CX + 100, CY - 380],
  },
  ELLIPSE: {
    uid: '2.25.311830398573532846355960215441962915102',
    /** End points of the major, then of the minor axis */
    shapes: [
      [
        [CX - 700, CY - 100],
        [CX - 400, CY - 100],
        [CX - 550, CY - 170],
        [CX - 550, CY - 30],
      ],
      [
        [CX - 200, CY - 200],
        [CX, CY],
        [CX - 60, CY - 140],
        [CX - 140, CY - 60],
      ],
    ],
    hit: 0,
    at: [CX - 550, CY - 100],
  },
  POINT: {
    uid: '2.25.311830398573532846355960215441962915103',
    shapes: [0, 1, 2, 3, 4].map((i) => [
      [CX + 150 + i * 110, CY - 100 + i * 20],
    ]),
    areas: [10, 20, 30, 40, 50],
    hit: 3,
    at: [CX + 480, CY - 40],
  },
  POLYLINE: {
    uid: '2.25.311830398573532846355960215441962915104',
    shapes: [
      [
        [CX - 700, CY + 120],
        [CX - 500, CY + 220],
        [CX - 300, CY + 120],
      ],
      [
        [CX - 100, CY + 120],
        [CX + 100, CY + 220],
      ],
    ],
    hit: 0,
    at: [CX - 600, CY + 170],
  },
  POLYGON: {
    uid: '2.25.311830398573532846355960215441962915105',
    /** Double Point Coordinates Data */
    double: true,
    shapes: [
      [
        [CX - 700, CY + 300],
        [CX - 450, CY + 330],
        [CX - 500, CY + 480],
        [CX - 650, CY + 420],
      ],
      [
        [CX, CY + 300],
        [CX + 250, CY + 300],
        [CX + 120, CY + 480],
      ],
    ],
    hit: 1,
    at: [CX + 120, CY + 380],
  },
}

export const AREA = {
  CodeValue: '42798000',
  CodingSchemeDesignator: 'SCT',
  CodeMeaning: 'Area',
}

/** Slide coordinates (mm) of a pixel of the full resolution level */
export function toSlide([column, row]) {
  const origin = template['00480008'].Value[0]
  /** Image Orientation (Slide) is 0, -1, 0, -1, 0, 0 */
  return [
    origin['0040072A'].Value[0] - (row - 0.5) * BASE.spacing,
    origin['0040073A'].Value[0] - (column - 0.5) * BASE.spacing,
  ]
}

function groupItem(number, graphicType, group, bulk, url, is3D) {
  const { shapes } = group
  const point = is3D ? (p) => [...toSlide(p), 0] : (p) => p
  const flat = shapes.flatMap((shape) => shape.flatMap(point))
  const coordinates = group.double
    ? new Float64Array(flat)
    : new Float32Array(flat)
  const item = {
    '0040A180': value('US', number),
    '006A0003': value('UI', group.uid),
    '006A0005': value('LO', graphicType.toLowerCase()),
    '006A0007': value('CS', 'MANUAL'),
    '006A0009': code('91723000', 'SCT', 'Anatomical Structure'),
    '006A000A': code('84640000', 'SCT', 'Nucleus'),
    '006A000C': value('UL', shapes.length),
    '006A000D': value('CS', 'YES'),
    '00700023': value('CS', graphicType),
  }
  const [tag, vr] = group.double ? ['00660022', 'OD'] : ['00660016', 'OF']
  if (bulk == null) {
    item[tag] = inline(vr, coordinates)
  } else {
    bulk[tag] = bytes(coordinates)
    item[tag] = { vr, BulkDataURI: `${url}/bulkdata/${tag}` }
  }
  if (graphicType === 'POLYGON' || graphicType === 'POLYLINE') {
    let next = 1
    const starts = shapes.map((shape) => {
      const start = next
      next += shape.length * (is3D ? 3 : 2)
      return start
    })
    const list = new Int32Array(starts)
    if (bulk == null) {
      item['00660040'] = inline('OL', list)
    } else {
      bulk['00660040'] = bytes(list)
      item['00660040'] = { vr: 'OL', BulkDataURI: `${url}/bulkdata/00660040` }
    }
  }
  if (group.areas != null) {
    item['00660121'] = {
      vr: 'SQ',
      Value: [
        {
          '0040A043': code(
            AREA.CodeValue,
            AREA.CodingSchemeDesignator,
            AREA.CodeMeaning,
          ),
          '004008EA': code('um2', 'UCUM', 'square micrometer'),
          '00660132': {
            vr: 'SQ',
            Value: [
              { '00660125': inline('OF', new Float32Array(group.areas)) },
            ],
          },
        },
      ],
    }
  }
  return item
}

/** Attributes the series shares with the template, for another instance */
function instance(series, sopClass, modality) {
  const metadata = {}
  for (const [tag, element] of Object.entries(template)) {
    /** Patient, study, frame of reference and slide attributes */
    if (/^(0010|0020|0040|0008)/.test(tag)) {
      metadata[tag] = element
    }
  }
  return {
    ...metadata,
    '00080016': value('UI', sopClass),
    '00080018': value('UI', `${series}.1`),
    '00080060': value('CS', modality),
    '0020000E': value('UI', series),
  }
}

function annotationSeries(
  series,
  groups,
  { asBulkData = false, is3D = false },
) {
  const bulk = asBulkData ? {} : null
  const url = instanceUrl(series)
  return {
    ...slide,
    series,
    bulk,
    metadata: {
      ...instance(series, '1.2.840.10008.5.1.4.1.1.91.1', 'ANN'),
      '00081140': {
        vr: 'SQ',
        Value: [
          {
            '00081150': value('UI', '1.2.840.10008.5.1.4.1.1.77.1.6'),
            '00081155': value('UI', BASE.instance),
          },
        ],
      },
      '006A0001': value('CS', is3D ? '3D' : '2D'),
      '006A0002': {
        vr: 'SQ',
        Value: groups.map(([type, group], i) =>
          groupItem(i + 1, type, group, bulk, url, is3D),
        ),
      },
    },
  }
}

/** Five groups, one per graphic type, in pixels of the full resolution */
export const annotations = annotationSeries(
  '2.25.311830398573532846355960215441962915001',
  Object.entries(GROUPS),
  {},
)

/** The same groups in slide coordinates (x, y, z in mm) */
export const annotations3D = annotationSeries(
  '2.25.311830398573532846355960215441962915002',
  Object.entries(GROUPS).map(([type, group]) => [
    type,
    { ...group, double: true },
  ]),
  { is3D: true },
)

const MANY_COLUMNS = 100

/** 6,000 squares of 30 pixels, `pitch` apart, as bulk data */
function squares(series, uid, pitch) {
  const rows = 6000 / MANY_COLUMNS
  return {
    ...annotationSeries(
      series,
      [
        [
          'POLYGON',
          {
            uid,
            shapes: Array.from({ length: 6000 }, (_, i) =>
              rectangle(
                CX + ((i % MANY_COLUMNS) - MANY_COLUMNS / 2) * pitch,
                CY + (Math.floor(i / MANY_COLUMNS) - rows / 2) * pitch,
                30,
                30,
              ),
            ),
          },
        ],
      ],
      { asBulkData: true },
    ),
    uid,
  }
}

/** Enough annotations for the progressive fill of large groups */
export const manyAnnotations = squares(
  '2.25.311830398573532846355960215441962915003',
  '2.25.311830398573532846355960215441962915106',
  40,
)

/** As many over half of the slide: too spread out for paths at whole slide */
export const scatteredAnnotations = squares(
  '2.25.311830398573532846355960215441962915005',
  '2.25.311830398573532846355960215441962915108',
  500,
)

/** One square of 30,000 pixels, visible at whole slide */
export const largeAnnotation = {
  ...annotationSeries(
    '2.25.311830398573532846355960215441962915004',
    [
      [
        'RECTANGLE',
        {
          uid: '2.25.311830398573532846355960215441962915107',
          shapes: [rectangle(CX - 15_000, CY - 15_000, 30_000, 30_000)],
        },
      ],
    ],
    {},
  ),
  uid: '2.25.311830398573532846355960215441962915107',
}

/** ---- Segmentations ---- */

const TILE = 240

/**
 * @param {Object} options
 * @param {string} options.series
 * @param {'BINARY'|'FRACTIONAL'|'LABELMAP'} options.type
 * @param {number} options.spacing - mm per pixel
 * @param {number} options.columns - Of the total pixel matrix
 * @param {number} options.rows
 * @param {number} options.size - Rows and columns of a frame
 * @param {number[]} options.segments - Segment numbers
 * @param {Array<{column: number, row: number, segment: number, pixels: (Uint8Array|Uint16Array)}>} options.frames
 * @param {number} [options.bits=8] - Bits Allocated
 */
function segmentation({
  series,
  type,
  spacing,
  columns,
  rows,
  size,
  segments,
  frames,
  bits = 8,
}) {
  const url = instanceUrl(series)
  const [segmentTemplate] = template['00620002'].Value.slice(1)
  return {
    ...slide,
    series,
    frames: frames.map((frame) => bytes(frame.pixels)),
    metadata: {
      ...template,
      ...instance(series, template['00080016'].Value[0], 'SEG'),
      ...(type === 'LABELMAP'
        ? {}
        : { '00080016': value('UI', '1.2.840.10008.5.1.4.1.1.66.4') }),
      '00209311': value('CS', 'TILED_SPARSE'),
      '00280008': value('IS', frames.length),
      '00280010': value('US', size),
      '00280011': value('US', size),
      '00280100': value('US', bits),
      '00280101': value('US', bits),
      '00280102': value('US', bits - 1),
      '00480006': value('UL', columns),
      '00480007': value('UL', rows),
      '00620001': value('CS', type),
      ...(type === 'FRACTIONAL'
        ? {
            '00620010': value('CS', 'PROBABILITY'),
            '0062000E': value('US', 255),
          }
        : {}),
      '00620002': {
        vr: 'SQ',
        Value: segments.map((number) => ({
          ...segmentTemplate,
          '00620004': value('US', number),
          '00620005': value('LO', `Segment ${number}`),
        })),
      },
      52009229: {
        vr: 'SQ',
        Value: [
          {
            '00289110': {
              vr: 'SQ',
              Value: [
                {
                  '00180050': value('DS', 0),
                  '00280030': value('DS', spacing, spacing),
                },
              ],
            },
          },
        ],
      },
      52009230: {
        vr: 'SQ',
        Value: frames.map((frame) => ({
          '0048021A': {
            vr: 'SQ',
            Value: [
              {
                '0048021E': value('SL', frame.column),
                '0048021F': value('SL', frame.row),
                '0040072A': value('DS', 0),
                '0040073A': value('DS', 0),
                '0040074A': value('DS', 0),
              },
            ],
          },
          ...(type === 'LABELMAP'
            ? {}
            : {
                '0062000A': {
                  vr: 'SQ',
                  Value: [{ '0062000B': value('US', frame.segment) }],
                },
              }),
        })),
      },
      '7FE00010': { vr: 'OB', BulkDataURI: `${url}/frames` },
    },
  }
}

/** Values of a frame, `at(x, y)` for each pixel */
function pixels(size, at, Type = Uint8Array) {
  const array = new Type(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      array[y * size + x] = at(x, y)
    }
  }
  return array
}

/** One bit per pixel, least significant bit first */
function packBits(array) {
  const packed = new Uint8Array(Math.ceil(array.length / 8))
  array.forEach((bit, i) => {
    if (bit !== 0) {
      packed[i >> 3] |= 1 << (i & 7)
    }
  })
  return packed
}

/** An L, so mirrored or transposed frames differ */
const isL = (size) => (x, y) => x < size * 0.4 || y > size * 0.7

/**
 * Frames at positions no shared tile grid holds, at a pixel spacing no
 * level of the slide has: each is placed on its own.
 */
const SPARSE = { spacing: 0.006, columns: 4528, rows: 3618, size: 128 }
const SPARSE_POSITIONS = [
  { column: 1501, row: 1201 },
  { column: 1777, row: 1290 },
  { column: 2050, row: 1533 },
  { column: 1613, row: 1702 },
]

/** View holding every sparse frame, larger than a stamp */
export const SPARSE_VIEW = { fx: 0.41, fy: 0.43, zoom: 5 }

export const sparseBinary = segmentation({
  ...SPARSE,
  series: '2.25.311830398573532846355960215441962916001',
  type: 'BINARY',
  bits: 1,
  segments: [1, 2],
  frames: SPARSE_POSITIONS.map((position, i) => ({
    ...position,
    segment: (i % 2) + 1,
    pixels: packBits(pixels(SPARSE.size, (x, y) => +isL(SPARSE.size)(x, y))),
  })),
})

export const sparseFractional = segmentation({
  ...SPARSE,
  series: '2.25.311830398573532846355960215441962916002',
  type: 'FRACTIONAL',
  segments: [1],
  frames: SPARSE_POSITIONS.map((position) => ({
    ...position,
    segment: 1,
    /** A ramp over the L */
    pixels: pixels(SPARSE.size, (x, y) =>
      isL(SPARSE.size)(x, y) ? 100 + x : 0,
    ),
  })),
})

export const sparseLabelmap = segmentation({
  ...SPARSE,
  series: '2.25.311830398573532846355960215441962916003',
  type: 'LABELMAP',
  segments: [1, 2],
  frames: SPARSE_POSITIONS.map((position, i) => ({
    ...position,
    /** Label 1 over label 2, one of them alone in some frames */
    pixels: pixels(SPARSE.size, (x, y) =>
      isL(SPARSE.size)(x, y) ? (i === 0 ? 1 : i === 1 ? 2 : y < 64 ? 1 : 2) : 0,
    ),
  })),
})

/** Labels above 255, in some tiles of a level of the slide */
export const labelmap16 = segmentation({
  ...LEVEL,
  size: TILE,
  series: '2.25.311830398573532846355960215441962916004',
  type: 'LABELMAP',
  bits: 16,
  segments: [1, 257, 300],
  frames: [
    [5, 4],
    [6, 4],
    [6, 5],
    [8, 6],
  ].map(([column, row]) => ({
    column: column * TILE + 1,
    row: row * TILE + 1,
    pixels: pixels(
      TILE,
      (x, y) => (isL(TILE)(x, y) ? (y < 80 ? 1 : y < 160 ? 257 : 300) : 0),
      Uint16Array,
    ),
  })),
})

/** View of the tiles of `labelmap16` */
export const LABELMAP16_VIEW = { fx: 0.5, fy: 0.5, zoom: 2.5 }
