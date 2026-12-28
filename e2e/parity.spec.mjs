import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from '@playwright/test'

import {
  capture,
  compare,
  coverage,
  errors,
  openAnalysis,
  openViewer,
} from './helpers.mjs'
import { labelmap, serveLabelmap } from './labelmap.mjs'
import { studies } from './studies.mjs'

/**
 * Every derived data type drawn by this build (deck.gl) against the same
 * data drawn by the published release (`dmv-baseline`, master's OpenLayers
 * renderers), at the same views, with the slide hidden so only the
 * overlays are compared. Each view is opened on a fresh page, so a view
 * does not depend on the ones before it.
 *
 * - iou: overlap of the areas each build draws on (intersection over union)
 * - colorDifferent: share of the common area whose color differs by more
 *   than 40 levels, after allowing edges to move by a pixel
 *
 * Segmentations and parametric maps must match to within a few edge pixels.
 * Bulk annotations are outlines drawn by different line rasterizers
 * (OpenLayers' Canvas or WebGL strokes, deck.gl's PathLayer), so only their
 * overlap is checked.
 *
 * Set E2E_SHOTS to a folder to keep the screenshots.
 */
const RASTER = { minIou: 0.99, maxColorDifferent: 0.01 }
/** 0.746 on a GPU, whose antialiasing differs from software WebGL's */
const OUTLINES = { minIou: 0.7 }

const CASES = [
  {
    name: 'FRACTIONAL segmentation',
    data: studies.fractional,
    add: 'addSegmentation',
    views: [{ zoom: 1 }, { fx: 0.45, fy: 0.5, zoom: 4 }],
    expected: RASTER,
  },
  {
    name: 'BINARY segmentation',
    data: studies.binary,
    add: 'addSegmentation',
    views: [{ zoom: 1 }, { fx: 0.5, fy: 0.5, zoom: 3 }],
    expected: RASTER,
  },
  {
    name: 'BINARY tiled segmentation',
    data: studies.binaryTiled,
    add: 'addSegmentation',
    views: [{ zoom: 1 }, { fx: 0.5, fy: 0.5, zoom: 16 }],
    expected: RASTER,
  },
  {
    name: 'LABELMAP segmentation',
    data: labelmap,
    add: 'addSegmentation',
    route: serveLabelmap,
    /** All segments, the Background one included */
    views: [{ zoom: 1 }, { fx: 0.35, fy: 0.5, zoom: 3 }],
    expected: RASTER,
  },
  {
    name: 'parametric map',
    data: studies.parametricMap,
    add: 'addParametricMap',
    views: [{ zoom: 1 }, { fx: 0.5, fy: 0.5, zoom: 3 }],
    expected: RASTER,
  },
  {
    name: 'bulk annotations: rectangles',
    data: studies.boneMarrow,
    add: 'addAnnotations',
    /** One rectangle per group, around two cells */
    views: [
      { fx: 0.669, fy: 0.1915, zoom: 30 },
      { fx: 0.669, fy: 0.1915, zoom: 120 },
      { fx: 0.501, fy: 0.18, zoom: 120 },
    ],
    expected: OUTLINES,
  },
  {
    name: 'bulk annotations: 508k polygons',
    data: studies.nucleiAnn,
    add: 'addAnnotations',
    /**
     * Full resolution: further out, master clusters annotations and this
     * build draws their centroids (clustering was dropped)
     */
    views: [{ fx: 0.5, fy: 0.5, zoom: 64 }],
    expected: OUTLINES,
    slow: true,
  },
]

/** Show every item `add` returned, with its default style */
async function showAll(page, add, items) {
  await page.evaluate(
    ([kind, list]) => {
      const viewer = window.e2e.viewer
      for (const item of list) {
        if (kind === 'addSegmentation') {
          viewer.showSegment(item.uid)
        } else if (kind === 'addParametricMap') {
          viewer.showParameterMapping(item)
        } else {
          viewer.showAnnotationGroup(item.uid)
        }
      }
    },
    [add, items],
  )
}

/**
 * Open `data` in `build` at `view`, show all of it and capture it.
 *
 * @returns {Promise<{ shot: string, items: Object[], errors: string[] }>}
 */
async function render(browser, testCase, build, view) {
  const page = await browser.newPage()
  try {
    if (testCase.route != null) {
      await testCase.route(page)
    }
    await openViewer(page, { ...testCase.data, build })
    await page.evaluate((v) => window.e2e.setView(v), view)
    const items = await page.evaluate(
      ([add, series]) => window.e2e[add](series),
      [testCase.add, testCase.data.series],
    )
    await page.evaluate(() => window.e2e.hideSlide())
    await showAll(page, testCase.add, items)
    const shot = await capture(page, { quietMs: testCase.slow ? 3000 : 1500 })
    return { shot, items, errors: await errors(page) }
  } finally {
    await page.close()
  }
}

test.describe('deck.gl draws derived data as master did', () => {
  for (const testCase of CASES) {
    test(testCase.name, async ({ browser }, testInfo) => {
      if (testCase.slow) {
        test.setTimeout(600_000)
      }
      for (const [index, view] of testCase.views.entries()) {
        const baseline = await render(browser, testCase, 'baseline', view)
        const pr = await render(browser, testCase, 'pr', view)
        expect(pr.items.length).toBe(baseline.items.length)
        expect(pr.errors).toEqual([])

        const page = await browser.newPage()
        await openAnalysis(page)
        const drawn = await coverage(page, pr.shot)
        const baseDrawn = await coverage(page, baseline.shot)
        const result = await compare(page, baseline.shot, pr.shot)
        await page.close()

        const summary = {
          view,
          baselineDrawn: baseDrawn.drawn,
          drawn: drawn.drawn,
          ...result,
        }
        console.log(`${testCase.name}: ${JSON.stringify(summary)}`)
        testInfo.annotations.push({
          type: 'parity',
          description: JSON.stringify(summary),
        })
        await testInfo.attach(`baseline-${index}.png`, {
          body: Buffer.from(baseline.shot, 'base64'),
          contentType: 'image/png',
        })
        await testInfo.attach(`deckgl-${index}.png`, {
          body: Buffer.from(pr.shot, 'base64'),
          contentType: 'image/png',
        })
        if (process.env.E2E_SHOTS != null) {
          const name = testCase.name.replace(/\W+/g, '-')
          mkdirSync(process.env.E2E_SHOTS, { recursive: true })
          for (const [label, shot] of [
            ['baseline', baseline.shot],
            ['deckgl', pr.shot],
          ]) {
            writeFileSync(
              join(process.env.E2E_SHOTS, `${name}-${index}-${label}.png`),
              Buffer.from(shot, 'base64'),
            )
          }
        }

        expect(baseDrawn.drawn, 'master draws the overlay').toBeGreaterThan(0)
        expect(drawn.drawn, 'deck.gl draws the overlay').toBeGreaterThan(0)
        expect(result.iou, 'drawn areas overlap').toBeGreaterThanOrEqual(
          testCase.expected.minIou,
        )
        if (testCase.expected.maxColorDifferent != null) {
          expect(
            result.colorDifferent,
            'colors match where both draw',
          ).toBeLessThanOrEqual(testCase.expected.maxColorDifferent)
        }
      }
    })
  }
})
