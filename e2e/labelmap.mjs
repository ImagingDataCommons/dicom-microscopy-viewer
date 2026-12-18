import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import { IDC_PROXY, studies } from './studies.mjs'

/**
 * Synthetic LABELMAP Segmentation (e2e/data/labelmap/generate.py) of the RMS
 * slide in studies.labelmap. IDC has no LABELMAP of a slide microscopy
 * image, so the suite serves this one from the IDC proxy URL as if it were
 * part of that study.
 */
const DATA_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  'data',
  'labelmap',
)

const metadata = JSON.parse(
  readFileSync(join(DATA_DIR, 'labelmap-seg.json'), 'utf8'),
)
const frames = gunzipSync(
  readFileSync(join(DATA_DIR, 'labelmap-seg-frames.bin.gz')),
)

function value(tag) {
  return String(metadata[tag]?.Value?.[0] ?? '')
}

export const labelmap = {
  ...studies.labelmap,
  series: value('0020000E'),
  instance: value('00080018'),
  /** Non-background segments, in Segment Number order */
  labels: ['NECROSIS', 'STROMA', 'ERMS', 'ARMS'],
}

const frameSize =
  Number(value('00280010')) *
  Number(value('00280011')) *
  (Number(value('00280100')) / 8)
const transferSyntax = value('00083002')
const seriesBase = `${IDC_PROXY}/studies/${labelmap.study}/series/${labelmap.series}`
const instanceBase = `${seriesBase}/instances/${labelmap.instance}`

/** Instance metadata with Pixel Data pointing at the frames resource */
const instanceMetadata = {
  ...metadata,
  '7FE00010': { vr: 'OB', BulkDataURI: `${instanceBase}/frames` },
}

/** Uncompressed frames, one part each, as a multipart/related response */
function frameResponse(route, frameNumbers) {
  const boundary = 'dmv-e2e-labelmap'
  const parts = frameNumbers.flatMap((frameNumber) => {
    const start = (frameNumber - 1) * frameSize
    return [
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Type: application/octet-stream; transfer-syntax=${transferSyntax}\r\n` +
          '\r\n',
      ),
      frames.subarray(start, start + frameSize),
      Buffer.from('\r\n'),
    ]
  })
  return route.fulfill({
    status: 200,
    headers: {
      'Content-Type': `multipart/related; type="application/octet-stream"; boundary=${boundary}`,
    },
    body: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]),
  })
}

/**
 * Answer metadata and frame requests for the LABELMAP series from the
 * fixture; every other request goes to IDC unchanged.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function serveLabelmap(page) {
  await page.route(
    (url) => url.href.startsWith(seriesBase),
    async (route) => {
      const url = new URL(route.request().url())
      const path = `${url.origin}${url.pathname}`
      /** One frame or a comma-separated list, as DICOMweb allows */
      const frame = path.match(/\/frames\/(\d+(?:,\d+)*)$/)
      if (frame !== null) {
        await frameResponse(route, frame[1].split(',').map(Number))
      } else if (path.endsWith('/metadata')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/dicom+json',
          body: JSON.stringify([instanceMetadata]),
        })
      } else {
        await route.fulfill({ status: 404 })
      }
    },
  )
}
