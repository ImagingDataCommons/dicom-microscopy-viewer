import { expect } from '@playwright/test'

import {
  capture,
  compare,
  coverage,
  errors,
  openAnalysis,
  openViewer,
} from './helpers.mjs'

/**
 * Open `scene.data` on a fresh page, add it, run `scene.act` and capture it
 * with the slide hidden.
 *
 * @param {import('@playwright/test').Browser} browser
 * @param {Object} scene
 * @param {Object} scene.data - Study, slide and series
 * @param {'addSegmentation'|'addParametricMap'|'addAnnotations'} scene.add
 * @param {Object} scene.view
 * @param {function(Page): Promise} [scene.route] - Serve synthetic data
 * @param {function(Array): *} [scene.act] - Run in the page with the added
 *   items, once the viewer shows the view; shows every item when omitted
 * @param {*} [scene.arg] - Second argument of `act`
 * @param {Object} viewerOptions - `build` and `renderer` of `openViewer`
 * @returns {Promise<{shot: string, result: *, errors: string[]}>}
 */
export async function drawScene(browser, scene, viewerOptions) {
  const page = await browser.newPage()
  try {
    await scene.route?.(page)
    await openViewer(page, { ...scene.data, ...viewerOptions })
    await page.evaluate((view) => window.e2e.setView(view), scene.view)
    await page.evaluate(() => window.e2e.hideSlide())
    await page.evaluate(
      async ([add, series]) => {
        window.e2e.items = await window.e2e[add](series)
      },
      [scene.add, scene.data.series],
    )
    const result = await page.evaluate(
      ([source, arg]) => {
        if (source == null) {
          window.e2e.showAll()
          return undefined
        }
        /** The function's source: Playwright cannot pass it as an argument */
        return new Function(`return (${source})`)()(window.e2e.items, arg)
      },
      [scene.act?.toString(), scene.arg],
    )
    const shot = await capture(page)
    return { shot, result, errors: await errors(page) }
  } finally {
    await page.close()
  }
}

/** Compare two screenshots, attaching both to the test */
export async function compareShots(browser, testInfo, name, a, b) {
  const page = await browser.newPage()
  try {
    await openAnalysis(page)
    const summary = {
      drawnA: (await coverage(page, a)).drawn,
      drawnB: (await coverage(page, b)).drawn,
      ...(await compare(page, a, b)),
    }
    console.log(`${name}: ${JSON.stringify(summary)}`)
    for (const [label, shot] of [
      ['expected', a],
      ['deckgl', b],
    ]) {
      await testInfo.attach(`${name}-${label}.png`, {
        body: Buffer.from(shot, 'base64'),
        contentType: 'image/png',
      })
    }
    return summary
  } finally {
    await page.close()
  }
}

/**
 * Check that this build draws a scene as the published release does.
 *
 * @param {Object} expected - `minIou` and `maxColorDifferent`
 */
export async function expectParity(
  browser,
  testInfo,
  name,
  scene,
  { minIou = 0.99, maxColorDifferent = 0.01 } = {},
) {
  const baseline = await drawScene(browser, scene, { build: 'baseline' })
  const pr = await drawScene(browser, scene, { build: 'pr' })
  const summary = await compareShots(
    browser,
    testInfo,
    name,
    baseline.shot,
    pr.shot,
  )
  expect(pr.errors).toEqual([])
  expect(summary.drawnA, 'the release draws the overlay').toBeGreaterThan(0)
  expect(summary.iou, 'drawn areas overlap').toBeGreaterThanOrEqual(minIou)
  expect(
    summary.colorDifferent,
    'colors match where both draw',
  ).toBeLessThanOrEqual(maxColorDifferent)
  return { baseline, pr, summary }
}
