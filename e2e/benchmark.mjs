/**
 * Draw cost of each derived data type, deck.gl against OpenLayers.
 *
 * Usage: node e2e/benchmark.mjs [case ...]   (after `pnpm run build`)
 * Env: RUNS (default 3), DPR (default 2), OUT (JSON results file)
 *
 * Segmentations and parametric maps are drawn by this build twice, with
 * deck.gl (default) and with `segmentationRenderer`/`parametricMapRenderer`
 * set to 'openlayers'. Bulk annotations have no OpenLayers path left in
 * this build, so they are drawn by the last release (`dmv-baseline`), with
 * clustering off so both builds draw every polygon.
 *
 * For each, on a fresh browser using the GPU: open the slide with the slide
 * itself hidden, show all of the data and measure
 * - load: from show to everything in view drawn (network included)
 * - renderMs: CPU time of a synchronous map render along a pan path over
 *   tiles already loaded (median, p95)
 * - fps: frames per second of a 3 s pan animation, frame rate uncapped
 * - peakHeapMB: highest JS heap while loading and drawing (sampled every
 *   250 ms)
 * - gpuMB: footprint of the GPU process (macOS `footprint`, else omitted)
 */
import { execFileSync, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from '@playwright/test'

import { labelmap, serveLabelmap } from './labelmap.mjs'
import { studies } from './studies.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.E2E_PORT ?? 3201)
const RUNS = Number(process.env.RUNS ?? 3)
const DPR = Number(process.env.DPR ?? 2)

const SEG = [
  { label: 'deck.gl', build: 'pr', renderer: 'default' },
  { label: 'OpenLayers', build: 'pr', renderer: 'openlayers' },
]
const ANN = [
  { label: 'deck.gl', build: 'pr', renderer: 'default' },
  { label: 'OpenLayers (0.52.2)', build: 'baseline', renderer: 'default' },
]

const CASES = {
  fractional: {
    name: 'FRACTIONAL SEG (1 frame)',
    data: studies.fractional,
    add: 'addSegmentation',
    view: { fx: 0.45, fy: 0.5, zoom: 4 },
    variants: SEG,
  },
  binary: {
    name: 'BINARY SEG (1 frame)',
    data: studies.binary,
    add: 'addSegmentation',
    view: { fx: 0.5, fy: 0.5, zoom: 3 },
    variants: SEG,
  },
  binaryTiled: {
    name: 'BINARY SEG (6,713 tiles)',
    data: studies.binaryTiled,
    add: 'addSegmentation',
    view: { fx: 0.5, fy: 0.5, zoom: 16 },
    variants: SEG,
  },
  binaryLarge: {
    name: 'BINARY SEG (162,825 tiles)',
    data: studies.binaryLarge,
    add: 'addSegmentation',
    view: { fx: 0.5, fy: 0.5, zoom: 8 },
    variants: SEG,
  },
  labelmap: {
    name: 'LABELMAP SEG (5 segments)',
    data: labelmap,
    add: 'addSegmentation',
    route: serveLabelmap,
    view: { fx: 0.5, fy: 0.5, zoom: 2 },
    variants: SEG,
  },
  parametricMap: {
    name: 'Parametric map',
    data: studies.parametricMap,
    add: 'addParametricMap',
    view: { fx: 0.5, fy: 0.5, zoom: 3 },
    variants: SEG,
  },
  rectangles: {
    name: 'ANN rectangles (5 groups)',
    data: studies.boneMarrow,
    add: 'addAnnotations',
    view: { fx: 0.669, fy: 0.1915, zoom: 120 },
    variants: ANN,
  },
  polygons: {
    name: 'ANN polygons (507,871)',
    data: studies.nucleiAnn,
    add: 'addAnnotations',
    view: { fx: 0.5, fy: 0.5, zoom: 64 },
    variants: ANN,
    quietMs: 3000,
  },
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

/** Footprint of the browser's GPU process in MB, macOS only */
async function gpuFootprint(browser) {
  if (process.platform !== 'darwin') {
    return null
  }
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const gpu = processInfo.find((info) => info.type === 'GPU')
  if (gpu == null) {
    return null
  }
  const output = execFileSync('footprint', ['-p', String(gpu.id)]).toString()
  const match = output.match(/phys_footprint:\s+([\d.]+)\s*([KMG]B)/)
  if (match == null) {
    return null
  }
  const scale = { KB: 1 / 1024, MB: 1, GB: 1024 }[match[2]]
  return Number(match[1]) * scale
}

async function measureOnce(testCase, variant) {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: DPR,
    })
    if (testCase.route != null) {
      await testCase.route(page)
    }
    const query = new URLSearchParams({
      ...testCase.data,
      build: variant.build,
      renderer: variant.renderer,
    })
    query.delete('series')
    await page.goto(`http://127.0.0.1:${PORT}/e2e/harness/index.html?${query}`)
    await page.waitForFunction(() => window.e2e?.state === 'ready', null, {
      timeout: 60_000,
    })
    const gpuName = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      const info = gl?.getExtension('WEBGL_debug_renderer_info')
      return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown'
    })
    await page.evaluate((v) => {
      window.e2e.hideSlide()
      window.e2e.setView(v)
    }, testCase.view)
    await page.evaluate(() => window.e2e.settle())

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    let peakHeap = 0
    const sampleHeap = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics')
      const heap = metrics.find((m) => m.name === 'JSHeapUsedSize').value
      peakHeap = Math.max(peakHeap, heap)
    }
    const sampler = setInterval(() => {
      sampleHeap().catch(() => {})
    }, 250)

    const items = await page.evaluate(
      ([add, series]) => window.e2e[add](series),
      [testCase.add, testCase.data.series],
    )
    const loadMs = await page.evaluate(
      async ([add, list, quietMs]) => {
        const v = window.e2e.viewer
        const started = performance.now()
        for (const item of list) {
          if (add === 'addSegmentation') v.showSegment(item.uid)
          else if (add === 'addParametricMap') v.showParameterMapping(item)
          else v.showAnnotationGroup(item.uid)
        }
        await window.e2e.settle({ quietMs, timeoutMs: 600_000 })
        return performance.now() - started - quietMs
      },
      [testCase.add, items, testCase.quietMs ?? 1500],
    )

    /** A pan path of 12 views around the view, a quarter screen away */
    const result = await page.evaluate(async () => {
      const map = window.e2e.viewer.getMap()
      const mapView = map.getView()
      const center = mapView.getCenter()
      const resolution = mapView.getResolution()
      const [width, height] = map.getSize()
      const at = (angle, radius) => [
        center[0] + Math.cos(angle) * radius * width * resolution,
        center[1] + Math.sin(angle) * radius * height * resolution,
      ]
      const path = Array.from({ length: 12 }, (_, i) =>
        at((i / 12) * 2 * Math.PI, 0.25),
      )
      /** Load the tiles of the whole path first */
      for (const point of path) {
        mapView.setCenter(point)
        await window.e2e.settle({ quietMs: 800 })
      }
      const renderMs = []
      for (let round = 0; round < 5; round++) {
        for (const point of path) {
          mapView.setCenter(point)
          const started = performance.now()
          map.renderSync()
          renderMs.push(performance.now() - started)
        }
      }
      /** Pan animation, one view change per frame */
      const intervals = []
      await new Promise((resolve) => {
        const started = performance.now()
        let last = started
        const step = (now) => {
          intervals.push(now - last)
          last = now
          const t = (now - started) / 1000
          mapView.setCenter(at(t * 2 * Math.PI * 0.5, 0.25))
          if (now - started < 3000) {
            requestAnimationFrame(step)
          } else {
            resolve()
          }
        }
        requestAnimationFrame(step)
      })
      mapView.setCenter(center)
      return {
        renderMs,
        fps: (intervals.length - 1) / 3,
        frameP95: intervals.slice(1).sort((a, b) => a - b)[
          Math.floor((intervals.length - 2) * 0.95)
        ],
      }
    })

    clearInterval(sampler)
    await sampleHeap()
    const errors = await page.evaluate(() => [
      ...window.e2e.errors,
      ...window.e2e.pageErrors,
    ])
    return {
      gpuName,
      loadMs,
      renderMedianMs: median(result.renderMs),
      renderP95Ms: percentile(result.renderMs, 0.95),
      fps: result.fps,
      frameP95Ms: result.frameP95,
      peakHeapMB: peakHeap / 1024 / 1024,
      gpuMB: await gpuFootprint(browser),
      errors,
    }
  } finally {
    await browser.close()
  }
}

const server = spawn(process.execPath, [join(ROOT, 'e2e/server.mjs'), PORT], {
  stdio: 'ignore',
})
await new Promise((resolve) => setTimeout(resolve, 500))

const selected = process.argv.slice(2)
const results = []
try {
  for (const [key, testCase] of Object.entries(CASES)) {
    if (selected.length > 0 && !selected.includes(key)) {
      continue
    }
    for (const variant of testCase.variants) {
      const runs = []
      for (let run = 0; run < RUNS; run++) {
        const result = await measureOnce(testCase, variant)
        console.log(key, variant.label, run, JSON.stringify(result))
        runs.push(result)
      }
      const summary = { case: testCase.name, renderer: variant.label }
      for (const field of [
        'loadMs',
        'renderMedianMs',
        'renderP95Ms',
        'fps',
        'frameP95Ms',
        'peakHeapMB',
        'gpuMB',
      ]) {
        const values = runs.map((r) => r[field]).filter((x) => x != null)
        summary[field] = values.length > 0 ? median(values) : null
      }
      summary.gpu = runs[0].gpuName
      summary.errors = runs.flatMap((r) => r.errors)
      results.push(summary)
    }
  }
} finally {
  server.kill()
}

const fixed = (value, digits = 1) =>
  value == null ? 'n/a' : value.toFixed(digits)
console.log('')
console.log(
  '| Data | Renderer | Load (s) | Render median / p95 (ms) | Pan fps | Peak JS heap (MB) | GPU process (MB) |',
)
console.log('| --- | --- | --: | --: | --: | --: | --: |')
for (const r of results) {
  console.log(
    `| ${r.case} | ${r.renderer} | ${fixed(r.loadMs / 1000)} | ${fixed(r.renderMedianMs, 2)} / ${fixed(r.renderP95Ms, 2)} | ${fixed(r.fps, 0)} | ${fixed(r.peakHeapMB, 0)} | ${fixed(r.gpuMB, 0)} |`,
  )
}
if (process.env.OUT != null) {
  writeFileSync(process.env.OUT, JSON.stringify(results, null, 2))
}
