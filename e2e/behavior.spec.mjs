import { expect, test } from '@playwright/test'

import { capture, coverage, errors, openViewer } from './helpers.mjs'
import { labelmap, serveLabelmap } from './labelmap.mjs'
import { studies } from './studies.mjs'

/**
 * What a host does with derived data drawn by deck.gl, through the public
 * viewer API: show, hide, restyle, remove and add again, errors, and order
 * of calls. The slide is hidden so only the overlays are measured.
 */

/** Share of the page drawn on, after the viewer settled */
async function measure(page, options) {
  return coverage(page, await capture(page), options)
}

/** Sum of a mean color's channels: lower when drawn more transparent */
function brightness(result) {
  return result.meanColor == null
    ? 0
    : result.meanColor.reduce((a, b) => a + b, 0)
}

const RASTER_TYPES = [
  {
    name: 'FRACTIONAL segmentation',
    data: studies.fractional,
    view: { fx: 0.45, fy: 0.5, zoom: 4 },
  },
  {
    name: 'BINARY tiled segmentation',
    data: studies.binaryTiled,
    view: { fx: 0.5, fy: 0.5, zoom: 16 },
  },
  {
    name: 'LABELMAP segmentation',
    data: labelmap,
    route: serveLabelmap,
    view: { fx: 0.35, fy: 0.5, zoom: 3 },
  },
  {
    name: 'parametric map',
    data: studies.parametricMap,
    view: { fx: 0.5, fy: 0.5, zoom: 3 },
    parametric: true,
  },
]

/**
 * Viewer calls for one raster type, run in the page: add, show, hide, set
 * the opacity of and remove all of its items.
 */
function rasterApi(page, type) {
  const call = (action, arg) =>
    page.evaluate(
      async ([parametric, series, what, value]) => {
        const v = window.e2e.viewer
        const uids = parametric
          ? v.getAllParameterMappings().map((m) => m.uid)
          : v.getAllSegments().map((s) => s.uid)
        if (what === 'add') {
          return parametric
            ? window.e2e.addParametricMap(series)
            : window.e2e.addSegmentation(series)
        }
        for (const uid of uids) {
          if (what === 'show') {
            parametric ? v.showParameterMapping(uid) : v.showSegment(uid)
          } else if (what === 'hide') {
            parametric ? v.hideParameterMapping(uid) : v.hideSegment(uid)
          } else if (what === 'opacity') {
            parametric
              ? v.setParameterMappingStyle(uid, { opacity: value })
              : v.setSegmentStyle(uid, { opacity: value })
          } else if (what === 'remove') {
            parametric ? v.removeParameterMapping(uid) : v.removeSegment(uid)
          }
        }
        return uids.length
      },
      [type.parametric === true, type.data.series, action, arg],
    )
  return {
    add: () => call('add'),
    show: () => call('show'),
    hide: () => call('hide'),
    opacity: (value) => call('opacity', value),
    remove: () => call('remove'),
  }
}

/** deck.gl instances and tile textures the viewer holds */
function deckResources(page) {
  return page.evaluate(() => {
    const layers = window.e2e.viewer._labelmapDeckLayers
    return {
      instances: layers?.instances.size ?? 0,
      textures: layers?.textures.size ?? 0,
    }
  })
}

for (const type of RASTER_TYPES) {
  test.describe(type.name, () => {
    test('shows, hides, restyles, removes and adds it again', async ({
      page,
    }) => {
      if (type.route != null) {
        await type.route(page)
      }
      await openViewer(page, type.data)
      await page.evaluate(() => window.e2e.hideSlide())
      await page.evaluate((v) => window.e2e.setView(v), type.view)
      const api = rasterApi(page, type)
      expect((await api.add()).length).toBeGreaterThan(0)

      await api.show()
      const shown = await measure(page)
      expect(shown.drawn).toBeGreaterThan(0)
      expect(await deckResources(page)).toMatchObject({
        instances: expect.any(Number),
      })
      expect((await deckResources(page)).instances).toBeGreaterThan(0)

      await api.opacity(0.4)
      const faded = await measure(page)
      expect(brightness(faded)).toBeLessThan(brightness(shown) * 0.8)

      await api.opacity(1)
      await api.hide()
      expect((await measure(page)).drawn).toBe(0)

      await api.show()
      expect((await measure(page)).drawn).toBeCloseTo(shown.drawn, 2)

      /** Removing frees the deck.gl instances and their textures */
      await api.remove()
      expect((await measure(page)).drawn).toBe(0)
      expect(await deckResources(page)).toEqual({ instances: 0, textures: 0 })

      await api.add()
      await api.show()
      const again = await measure(page)
      expect(again.drawn).toBeCloseTo(shown.drawn, 2)
      expect(await errors(page)).toEqual([])
    })
  })
}

test('draws segments shown before the viewer is rendered', async ({ page }) => {
  await openViewer(page, { ...studies.fractional, deferRender: true })
  await page.evaluate(async (series) => {
    const segments = await window.e2e.addSegmentation(series)
    for (const segment of segments) {
      window.e2e.viewer.showSegment(segment.uid)
    }
    window.e2e.render()
    window.e2e.hideSlide()
  }, studies.fractional.series)
  await page.evaluate(() => window.e2e.setView({ fx: 0.45, fy: 0.5, zoom: 4 }))
  expect((await measure(page)).drawn).toBeGreaterThan(0.1)
  expect(await errors(page)).toEqual([])
})

test('reports a segmentation tile that failed to load', async ({ page }) => {
  await page.route(
    (url) =>
      url.href.includes(studies.binaryTiled.series) &&
      url.pathname.includes('/frames/'),
    (route) => route.fulfill({ status: 500, body: 'unavailable' }),
  )
  await openViewer(page, studies.binaryTiled)
  await page.evaluate(() => window.e2e.hideSlide())
  await page.evaluate(() => window.e2e.setView({ fx: 0.5, fy: 0.5, zoom: 16 }))
  await page.evaluate(async (series) => {
    for (const segment of await window.e2e.addSegmentation(series)) {
      window.e2e.viewer.showSegment(segment.uid)
    }
  }, studies.binaryTiled.series)
  await capture(page)
  const reported = await page.evaluate(() => window.e2e.errors)
  expect(reported.length).toBeGreaterThan(0)
  expect(reported[0]).toContain('segmentation')
})

test('draws a parametric map with a collapsed window as a step', async ({
  page,
}) => {
  await openViewer(page, studies.parametricMap)
  await page.evaluate(() => window.e2e.hideSlide())
  await page.evaluate(() => window.e2e.setView({ fx: 0.5, fy: 0.5, zoom: 3 }))
  const [uid] = await page.evaluate(
    (series) => window.e2e.addParametricMap(series),
    studies.parametricMap.series,
  )
  await page.evaluate((mapping) => {
    const v = window.e2e.viewer
    v.showParameterMapping(mapping)
    const [low, high] = v.getParameterMappingDefaultStyle(mapping).limitValues
    const middle = (low + high) / 2
    v.setParameterMappingStyle(mapping, { limitValues: [middle, middle] })
  }, uid)
  const first = await measure(page)
  const second = await measure(page)
  expect(first.drawn).toBeGreaterThan(0)
  /** Drawn the same twice: no undefined values in the shader */
  expect(second).toEqual(first)
  expect(await errors(page)).toEqual([])
})

test.describe('bulk annotations', () => {
  const data = studies.boneMarrow
  /** Around the rectangles of two groups */
  const view = { fx: 0.669, fy: 0.1915, zoom: 120 }

  async function open(page, options = {}) {
    await openViewer(page, { ...data, ...options })
    if (!options.deferRender) {
      await page.evaluate(() => window.e2e.hideSlide())
      await page.evaluate((v) => window.e2e.setView(v), view)
    }
    return page.evaluate(
      (series) => window.e2e.addAnnotations(series),
      data.series,
    )
  }

  test('shows, hides, recolors and removes groups', async ({ page }) => {
    const groups = await open(page)
    expect(groups.length).toBe(5)
    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.showAnnotationGroup(g.uid)
    }, groups)
    const shown = await measure(page)
    expect(shown.drawn).toBeGreaterThan(0)

    await page.evaluate((list) => {
      for (const g of list) {
        window.e2e.viewer.setAnnotationGroupStyle(g.uid, { color: [255, 0, 0] })
      }
    }, groups)
    const red = await measure(page)
    /** Antialiased outlines: red dominates their mean color */
    expect(red.meanColor[0]).toBeGreaterThan(2 * red.meanColor[1])
    expect(red.meanColor[0]).toBeGreaterThan(2 * red.meanColor[2])

    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.hideAnnotationGroup(g.uid)
    }, groups)
    expect((await measure(page)).drawn).toBe(0)

    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.showAnnotationGroup(g.uid)
    }, groups)
    expect((await measure(page)).drawn).toBeGreaterThan(0)

    await page.evaluate(() => window.e2e.viewer.removeAllAnnotationGroups())
    expect((await measure(page)).drawn).toBe(0)
    expect(await errors(page)).toEqual([])
  })

  test('keeps drawing groups after the view moves', async ({ page }) => {
    const groups = await open(page)
    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.showAnnotationGroup(g.uid)
    }, groups)
    expect((await measure(page)).drawn).toBeGreaterThan(0)
    await page.evaluate(() =>
      window.e2e.setView({ fx: 0.501, fy: 0.18, zoom: 120 }),
    )
    expect((await measure(page)).drawn).toBeGreaterThan(0)
  })

  test('draws groups shown before the viewer is rendered', async ({ page }) => {
    const groups = await open(page, { deferRender: true })
    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.showAnnotationGroup(g.uid)
      window.e2e.render()
      window.e2e.hideSlide()
    }, groups)
    await page.evaluate((v) => window.e2e.setView(v), view)
    /** deck.gl itself may still be loading, which nothing reports */
    await expect
      .poll(async () => (await measure(page)).drawn)
      .toBeGreaterThan(0)
  })

  test('draws filled groups from the UMD bundle', async ({ page }) => {
    /**
     * The bundle asks for its worker as dataLoader.worker.min.js but is
     * built with dataLoader.worker.bundle.min.js (as in the baseline)
     */
    await page.route('**/dist/dataLoader.worker.min.js', (route) =>
      route.fulfill({
        path: 'dist/dataLoader.worker.bundle.min.js',
        contentType: 'text/javascript',
      }),
    )
    const groups = await open(page, { build: 'bundle' })
    await page.evaluate((list) => {
      for (const g of list) window.e2e.viewer.showAnnotationGroup(g.uid)
    }, groups)
    const outlines = await measure(page)
    expect(outlines.drawn).toBeGreaterThan(0)
    await page.evaluate((list) => {
      for (const g of list) {
        window.e2e.viewer.setAnnotationGroupStyle(g.uid, {
          filled: true,
          fillOpacity: 0.5,
        })
      }
    }, groups)
    const filled = await measure(page)
    /** Filled rectangles cover more than their outlines */
    expect(filled.drawn).toBeGreaterThan(1.5 * outlines.drawn)
    /**
     * The bundle's worker fails to start as a module worker (its UMD
     * wrapper has no global object there), also in the baseline; that is
     * not what this test is about
     */
    const reported = (await errors(page)).filter(
      (error) => !error.includes("setting 'dicomMicroscopyViewer'"),
    )
    expect(reported).toEqual([])
  })
})

test.describe('bulk annotations retrieved from bulk data', () => {
  const data = studies.nucleiAnn
  /** Bulk data of the annotations (not of the slide, e.g. ICC profiles) */
  const isBulkData = (url) =>
    url.includes(data.series) && url.includes('/bulkdata')

  async function open(page) {
    await openViewer(page, data)
    await page.evaluate(() => window.e2e.hideSlide())
    return page.evaluate(
      (series) => window.e2e.addAnnotations(series),
      data.series,
    )
  }

  test('reports a group whose data failed to load', async ({ page }) => {
    await page.route(
      (url) => isBulkData(url.href),
      (route) => route.fulfill({ status: 500, body: 'unavailable' }),
    )
    const [group] = await open(page)
    await page.evaluate(
      (uid) => window.e2e.viewer.showAnnotationGroup(uid),
      group.uid,
    )
    await capture(page)
    const reported = await page.evaluate(() => window.e2e.errors)
    expect(reported.join('\n')).toContain(group.uid)
  })

  test('retrieves the data of a group shown twice once', async ({ page }) => {
    test.slow()
    const requests = []
    page.on('request', async (request) => {
      if (isBulkData(request.url())) {
        const range = (await request.allHeaders()).range ?? ''
        requests.push(`${request.url()} ${range}`)
      }
    })
    const [group] = await open(page)
    await page.evaluate((uid) => {
      window.e2e.viewer.showAnnotationGroup(uid)
      window.e2e.viewer.showAnnotationGroup(uid, { opacity: 0.5 })
    }, group.uid)
    await page.evaluate(() =>
      window.e2e.setView({ fx: 0.5, fy: 0.5, zoom: 64 }),
    )
    expect((await measure(page)).drawn).toBeGreaterThan(0.05)
    expect(requests.length).toBeGreaterThan(0)
    /** One request per byte range, none of them twice */
    expect(new Set(requests).size).toBe(requests.length)
    /** 177 MB in 64 MiB ranges, not one request per MiB */
    expect(requests.length).toBeLessThan(10)
  })
})
