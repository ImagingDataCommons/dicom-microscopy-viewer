/**
 * Host page for the e2e suite. It loads one build of the library, opens a
 * slide from a DICOMweb server and exposes `window.e2e`, which the specs
 * drive through the public viewer API.
 *
 * URL parameters:
 * - build: `pr` (this branch's dist/dynamic-import, default), `bundle`
 *   (this branch's UMD bundle) or `baseline` (the published release in
 *   node_modules/dmv-baseline, i.e. master's renderers)
 * - renderer: `openlayers` draws segmentations and parametric maps with
 *   OpenLayers in a build that would use deck.gl
 * - server, study, slide: the slide to open
 * - lib: where the host says the library's files are, instead of the build's
 *   folder
 * - deferRender=1: create the viewer but leave `render()` to the spec
 * - analysis=1: no viewer, only the screenshot analysis (`coverage`,
 *   `compare`)
 */
const BUILDS = {
  pr: { lib: '/dist/dynamic-import/', script: 'dicomMicroscopyViewer.min.js' },
  bundle: { lib: '/dist/', script: 'dicomMicroscopyViewer.bundle.min.js' },
  baseline: {
    lib: '/node_modules/dmv-baseline/dist/dynamic-import/',
    script: 'dicomMicroscopyViewer.min.js',
  },
}

const IDC_PROXY =
  'https://proxy.imaging.datacommons.cancer.gov/current/viewer-only-no-downloads-see-tinyurl-dot-com-slash-3j3d9jyp/dicomWeb'

const params = new URLSearchParams(window.location.search)
const config = {
  build: params.get('build') || 'pr',
  renderer: params.get('renderer') || 'default',
  server: params.get('server') || IDC_PROXY,
  study: params.get('study'),
  slide: params.get('slide'),
}

const e2e = {
  config,
  state: 'loading',
  error: null,
  errors: [],
  pageErrors: [],
  framesStarted: 0,
  framesEnded: 0,
  loadsStarted: 0,
  loadsEnded: 0,
  lastActivityAt: performance.now(),
}
window.e2e = e2e

window.addEventListener('error', (event) => {
  e2e.pageErrors.push(String(event.error?.stack || event.message))
})
window.addEventListener('unhandledrejection', (event) => {
  e2e.pageErrors.push(String(event.reason?.stack || event.reason))
})

/** `?analysis=1` only offers the screenshot analysis, without a viewer */
if (params.get('analysis') === '1') {
  e2e.state = 'analysis'
} else {
  const build = BUILDS[config.build]
  window.PUBLIC_URL = '/'
  window.PUBLIC_LIB_URL = params.get('lib') || build.lib
  const script = document.createElement('script')
  script.src = build.lib + build.script
  script.onload = () => {
    start().catch((error) => {
      e2e.state = 'error'
      e2e.error = String(error?.stack || error)
    })
  }
  script.onerror = () => {
    e2e.state = 'error'
    e2e.error = `failed to load ${script.src}`
  }
  document.head.appendChild(script)
}

async function start() {
  const dmv = window.dicomMicroscopyViewer
  const EVENTS = dmv.events.EVENTS
  const activity = () => {
    e2e.lastActivityAt = performance.now()
  }
  document.addEventListener(EVENTS.FRAME_LOADING_STARTED, () => {
    e2e.framesStarted += 1
    activity()
  })
  document.addEventListener(EVENTS.FRAME_LOADING_ENDED, () => {
    e2e.framesEnded += 1
    activity()
  })
  /**
   * Bulk annotation loads: one per group in this build, which ends a failed
   * one with LOADING_ENDED too; one per OpenLayers features load in the
   * baseline, which ends a failed one with LOADING_ERROR only
   */
  document.addEventListener(EVENTS.LOADING_STARTED, () => {
    e2e.loadsStarted += 1
    activity()
  })
  const endTypes =
    config.build === 'baseline'
      ? [EVENTS.LOADING_ENDED, EVENTS.LOADING_ERROR]
      : [EVENTS.LOADING_ENDED]
  for (const type of endTypes) {
    document.addEventListener(type, () => {
      e2e.loadsEnded += 1
      activity()
    })
  }

  const client = new window.DICOMwebClient.api.DICOMwebClient({
    url: config.server,
  })
  e2e.client = client

  const metadata = await client.retrieveSeriesMetadata({
    studyInstanceUID: config.study,
    seriesInstanceUID: config.slide,
  })
  const volumeImages = metadata
    .map((m) => new dmv.metadata.VLWholeSlideMicroscopyImage({ metadata: m }))
    .filter((image) => ['VOLUME', 'THUMBNAIL'].includes(image.ImageType[2]))
  if (volumeImages.length === 0) {
    throw new Error('series has no VOLUME or THUMBNAIL images')
  }

  const options = {
    client,
    metadata: volumeImages,
    controls: [],
    errorInterceptor: (error) => {
      e2e.errors.push(String(error?.message || error))
      return error
    },
  }
  if (config.build === 'baseline') {
    /**
     * The baseline clusters bulk annotations below 1 µm per pixel; this build
     * dropped clustering. Draw every annotation, as this build does.
     */
    options.annotationOptions = { clusteringPixelSizeThreshold: 1 }
  }
  if (config.renderer === 'openlayers') {
    options.segmentationRenderer = 'openlayers'
    options.labelmapRenderer = 'openlayers'
    options.parametricMapRenderer = 'openlayers'
  }
  const viewer = new dmv.viewer.VolumeImageViewer(options)
  e2e.viewer = viewer
  /** `deferRender=1` leaves rendering to `e2e.render()` */
  e2e.render = () => {
    viewer.render({ container: document.getElementById('viewport') })
  }
  if (params.get('deferRender') !== '1') {
    e2e.render()
  }
  e2e.state = 'ready'
}

async function retrieveSeries(seriesInstanceUID) {
  return e2e.client.retrieveSeriesMetadata({
    studyInstanceUID: config.study,
    seriesInstanceUID,
  })
}

/**
 * Add the segments of a SEG series; resolves with them in Segment Number
 * order.
 */
e2e.addSegmentation = async (seriesInstanceUID) => {
  const dmv = window.dicomMicroscopyViewer
  const metadata = await retrieveSeries(seriesInstanceUID)
  e2e.viewer.addSegments(
    metadata.map((m) => new dmv.metadata.Segmentation({ metadata: m })),
  )
  return e2e.viewer
    .getAllSegments()
    .map((segment) => ({ uid: segment.uid, label: segment.label }))
}

/** Add the mappings of a parametric map series; resolves with their UIDs */
e2e.addParametricMap = async (seriesInstanceUID) => {
  const dmv = window.dicomMicroscopyViewer
  const metadata = await retrieveSeries(seriesInstanceUID)
  e2e.viewer.addParameterMappings(
    metadata.map((m) => new dmv.metadata.ParametricMap({ metadata: m })),
  )
  return e2e.viewer.getAllParameterMappings().map((mapping) => mapping.uid)
}

/** Add the groups of an ANN series; resolves with their UIDs and labels */
e2e.addAnnotations = async (seriesInstanceUID) => {
  const dmv = window.dicomMicroscopyViewer
  const metadata = await retrieveSeries(seriesInstanceUID)
  for (const m of metadata) {
    e2e.viewer.addAnnotationGroups(
      new dmv.metadata.MicroscopyBulkSimpleAnnotations({ metadata: m }),
    )
  }
  return e2e.viewer
    .getAllAnnotationGroups()
    .map((group) => ({ uid: group.uid, label: group.label }))
}

/** Hide the slide, leaving only the overlays on a black background */
e2e.hideSlide = () => {
  for (const path of e2e.viewer.getAllOpticalPaths()) {
    e2e.viewer.hideOpticalPath(path.identifier)
  }
}

/** Show every item of every derived data type, with its default style */
e2e.showAll = () => {
  const viewer = e2e.viewer
  for (const segment of viewer.getAllSegments()) {
    viewer.showSegment(segment.uid)
  }
  for (const mapping of viewer.getAllParameterMappings()) {
    viewer.showParameterMapping(mapping.uid)
  }
  for (const group of viewer.getAllAnnotationGroups()) {
    viewer.showAnnotationGroup(group.uid)
  }
}

/**
 * Record the details of a viewer event in `e2e.recorded[name]`. ROIs are summarized, as they do not serialize.
 */
e2e.recorded = {}
e2e.record = (name) => {
  const summarize = (roi) => ({
    uid: roi.uid,
    graphicType: roi.scoord3d.graphicType,
    graphicData: roi.scoord3d.graphicData,
    evaluations: roi.evaluations.map(
      (item) => item.ConceptCodeSequence[0].CodeMeaning,
    ),
    measurements: roi.measurements.map((item) => ({
      name: item.ConceptNameCodeSequence[0].CodeMeaning,
      value: Number(item.MeasuredValueSequence[0].NumericValue),
    })),
  })
  e2e.recorded[name] = []
  const type = window.dicomMicroscopyViewer.events.EVENTS[name]
  document.addEventListener(type, (event) => {
    const payload = event.detail?.payload
    e2e.recorded[name].push(
      payload?.scoord3d != null
        ? summarize(payload)
        : payload?.rois != null
          ? { rois: payload.rois.map(summarize) }
          : payload?.features != null
            ? {
                features: payload.features.map((item) => ({
                  annotationGroupUID: item.annotationGroupUID,
                  roi: summarize(item.feature),
                })),
              }
            : JSON.parse(JSON.stringify(payload ?? null)),
    )
  })
}

/** Position in the page of a (column, row) of the full resolution image */
e2e.toScreen = ([column, row]) => {
  const map = e2e.viewer.getMap()
  const [x, y] = map.getPixelFromCoordinate([column, -(row + 1)])
  const box = map.getTargetElement().getBoundingClientRect()
  return { x: box.left + x, y: box.top + y }
}

/**
 * Center the view on a fraction of the slide's extent (0, 0 top left) at
 * `zoom` times the resolution that fits the whole slide.
 */
e2e.setView = ({ fx = 0.5, fy = 0.5, zoom = 1 } = {}) => {
  const map = e2e.viewer.getMap()
  const view = map.getView()
  const extent = view.getProjection().getExtent()
  const size = map.getSize()
  const fitResolution = Math.max(
    (extent[2] - extent[0]) / size[0],
    (extent[3] - extent[1]) / size[1],
  )
  view.setRotation(0)
  view.setCenter([
    extent[0] + fx * (extent[2] - extent[0]),
    extent[3] - fy * (extent[3] - extent[1]),
  ])
  view.setResolution(fitResolution / zoom)
}

/** Tiles of the deck.gl derived-data layers still loading or queued */
function deckTilesPending() {
  const layers = e2e.viewer._labelmapDeckLayers
  if (layers == null) {
    return 0
  }
  return layers.loading + layers.queue.length
}

/**
 * Resolve once nothing has loaded for `quietMs` and nothing is pending,
 * then draw a frame synchronously.
 */
e2e.settle = async ({ quietMs = 1500, timeoutMs = 120_000 } = {}) => {
  const startedAt = performance.now()
  const map = e2e.viewer.getMap()
  for (;;) {
    map.render()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const pending =
      e2e.framesStarted - e2e.framesEnded > 0 ||
      e2e.loadsStarted - e2e.loadsEnded > 0 ||
      deckTilesPending() > 0 ||
      map.getView().getAnimating()
    if (pending) {
      e2e.lastActivityAt = performance.now()
    } else if (performance.now() - e2e.lastActivityAt >= quietMs) {
      break
    }
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error('viewer did not settle')
    }
  }
  map.renderSync()
  await new Promise((resolve) => requestAnimationFrame(() => resolve()))
  await new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** RGBA pixels of a PNG given as base64 */
async function decodePng(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: 'image/png' }),
  )
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0)
  return context.getImageData(0, 0, bitmap.width, bitmap.height)
}

/** Whether a pixel is drawn on, i.e. not the black background */
const BACKGROUND_LEVEL = 24
function isDrawn(data, i) {
  return (
    data[i] > BACKGROUND_LEVEL ||
    data[i + 1] > BACKGROUND_LEVEL ||
    data[i + 2] > BACKGROUND_LEVEL
  )
}

/**
 * Share of drawn pixels of a screenshot, their mean color, and the share
 * close to `color` (RGB) when given.
 */
e2e.coverage = async (base64, { color, tolerance = 48 } = {}) => {
  const { data, width, height } = await decodePng(base64)
  let drawn = 0
  let matching = 0
  const sum = [0, 0, 0]
  for (let i = 0; i < data.length; i += 4) {
    if (!isDrawn(data, i)) {
      continue
    }
    drawn += 1
    sum[0] += data[i]
    sum[1] += data[i + 1]
    sum[2] += data[i + 2]
    if (
      color != null &&
      Math.abs(data[i] - color[0]) <= tolerance &&
      Math.abs(data[i + 1] - color[1]) <= tolerance &&
      Math.abs(data[i + 2] - color[2]) <= tolerance
    ) {
      matching += 1
    }
  }
  return {
    drawn: drawn / (width * height),
    meanColor: drawn > 0 ? sum.map((s) => Math.round(s / drawn)) : null,
    matching: drawn > 0 ? matching / drawn : 0,
  }
}

/**
 * Compare two screenshots of the overlays: overlap of their drawn areas
 * (intersection over union), and how far apart the colors are where both
 * drew. `blur` compares each pixel with the closest of its neighbors within
 * that radius, which absorbs edges shifted by a pixel.
 */
e2e.compare = async (baseA, baseB, { threshold = 40, blur = 1 } = {}) => {
  const a = await decodePng(baseA)
  const b = await decodePng(baseB)
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error('screenshots differ in size')
  }
  const { width, height } = a
  let union = 0
  let intersection = 0
  let both = 0
  let colorDifferent = 0
  let diffSum = 0
  let pixelsDifferent = 0
  const near = (img, x, y, i) => {
    let best = Number.POSITIVE_INFINITY
    for (let dy = -blur; dy <= blur; dy++) {
      for (let dx = -blur; dx <= blur; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          continue
        }
        const j = (ny * width + nx) * 4
        const d = Math.max(
          Math.abs(img.data[j] - a.data[i]),
          Math.abs(img.data[j + 1] - a.data[i + 1]),
          Math.abs(img.data[j + 2] - a.data[i + 2]),
        )
        if (d < best) {
          best = d
        }
      }
    }
    return best
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const drawnA = isDrawn(a.data, i)
      const drawnB = isDrawn(b.data, i)
      if (drawnA || drawnB) {
        union += 1
      }
      if (drawnA && drawnB) {
        intersection += 1
      }
      const d = drawnA || drawnB ? near(b, x, y, i) : 0
      if (d > threshold) {
        pixelsDifferent += 1
      }
      if (drawnA && drawnB) {
        both += 1
        diffSum += d
        if (d > threshold) {
          colorDifferent += 1
        }
      }
    }
  }
  return {
    iou: union > 0 ? intersection / union : 1,
    meanColorDifference: both > 0 ? diffSum / both : 0,
    colorDifferent: both > 0 ? colorDifferent / both : 0,
    pixelsDifferent: pixelsDifferent / (width * height),
  }
}
