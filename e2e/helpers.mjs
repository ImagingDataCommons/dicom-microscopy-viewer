import { expect } from '@playwright/test'

/**
 * Open the harness on a slide and wait for the viewer.
 *
 * @param {import('@playwright/test').Page} page
 * @param {Object} options
 * @param {string} options.study
 * @param {string} options.slide
 * @param {'pr'|'bundle'|'baseline'} [options.build]
 * @param {'default'|'openlayers'} [options.renderer]
 * @param {boolean} [options.deferRender] - Leave `viewer.render()` to the
 *   spec (`window.e2e.render()`)
 * @param {string} [options.lib] - Where the host says the library's files are
 */
export async function openViewer(
  page,
  {
    study,
    slide,
    build = 'pr',
    renderer = 'default',
    deferRender = false,
    lib,
  },
) {
  const query = new URLSearchParams({ study, slide, build, renderer })
  if (lib != null) {
    query.set('lib', lib)
  }
  if (deferRender) {
    query.set('deferRender', '1')
  }
  await page.goto(`/e2e/harness/index.html?${query}`)
  await page.waitForFunction(
    () => window.e2e?.state === 'ready' || window.e2e?.state === 'error',
    null,
    { timeout: 60_000 },
  )
  const error = await page.evaluate(() => window.e2e.error)
  expect(error, 'viewer failed to open').toBeNull()
}

/**
 * Open the harness without a viewer, to analyze screenshots in.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openAnalysis(page) {
  await page.goto('/e2e/harness/index.html?analysis=1')
  await page.waitForFunction(() => window.e2e?.state === 'analysis')
}

/**
 * Wait until the viewer has loaded what it shows, then return a screenshot
 * of the page as base64 PNG.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function capture(page, settleOptions = {}) {
  await page.evaluate((options) => window.e2e.settle(options), settleOptions)
  const png = await page.screenshot({ animations: 'disabled' })
  return png.toString('base64')
}

/**
 * Share of drawn pixels of a screenshot taken in `page`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} png - base64 PNG
 */
export function coverage(page, png, options) {
  return page.evaluate(
    ([image, opts]) => window.e2e.coverage(image, opts),
    [png, options],
  )
}

/**
 * Compare two screenshots in `page`.
 *
 * @param {import('@playwright/test').Page} page
 */
export function compare(page, pngA, pngB, options) {
  return page.evaluate(
    ([a, b, opts]) => window.e2e.compare(a, b, opts),
    [pngA, pngB, options],
  )
}

/**
 * Errors the viewer reported (errorInterceptor) and uncaught page errors.
 *
 * @param {import('@playwright/test').Page} page
 */
export function errors(page) {
  return page.evaluate(() => [...window.e2e.errors, ...window.e2e.pageErrors])
}
