import { expect, test } from '@playwright/test'

import { capture, coverage, errors, openViewer } from './helpers.mjs'
import { expectParity } from './parity.mjs'
import {
  ANNOTATIONS_CENTER,
  ANNOTATIONS_VIEW,
  AREA,
  annotations,
  annotations3D,
  GROUPS,
  manyAnnotations,
  scatteredAnnotations,
  serveSynthetic,
  toSlide,
} from './synthetic.mjs'

/**
 * Bulk annotations of every graphic type (synthetic.mjs), drawn and picked
 * by deck.gl: against the published release where it draws the same, and
 * through the public viewer API and its events for the rest.
 */

/** Open a synthetic series and show its groups, the slide hidden */
async function open(page, data, { build, record = [], show = true } = {}) {
  await serveSynthetic(page, data)
  await openViewer(page, { ...data, build })
  await page.evaluate((view) => window.e2e.setView(view), ANNOTATIONS_VIEW)
  await page.evaluate(() => window.e2e.hideSlide())
  await page.evaluate((names) => {
    for (const name of names) window.e2e.record(name)
  }, record)
  await page.evaluate(
    (series) => window.e2e.addAnnotations(series),
    data.series,
  )
  if (show) {
    await page.evaluate(() => window.e2e.showAll())
    await page.evaluate(() => window.e2e.settle())
  }
}

async function measure(page, options) {
  return coverage(page, await capture(page), options)
}

const recorded = (page, name) =>
  page.evaluate((key) => window.e2e.recorded[key], name)

const screen = (page, position) =>
  page.evaluate((p) => window.e2e.toScreen(p), position)

/** Share of `b`'s drawn area that `a` also draws on */
const covered = ({ iou, drawnA, drawnB }) =>
  (iou * (drawnA + drawnB)) / (1 + iou) / drawnB

test.describe('draws each graphic type as master did', () => {
  for (const [name, data] of [
    ['pixel coordinates', annotations],
    ['slide coordinates', annotations3D],
  ]) {
    for (const [type, group] of Object.entries(GROUPS)) {
      test(`${type} in ${name}`, async ({ browser }, testInfo) => {
        const { summary } = await expectParity(
          browser,
          testInfo,
          `${type}-${name}`,
          {
            data,
            add: 'addAnnotations',
            route: (page) => serveSynthetic(page, data),
            view: ANNOTATIONS_VIEW,
            act: (_items, uid) => window.e2e.viewer.showAnnotationGroup(uid),
            arg: group.uid,
          },
          /**
           * Outlines come from different line rasterizers. Points are of a
           * physical size here and of a zoom-dependent one in the release.
           * The release closes polylines, which are open in the file.
           */
          {
            minIou: type === 'POINT' || type === 'POLYLINE' ? 0.45 : 0.8,
            maxColorDifferent: 1,
          },
        )
        if (type === 'POINT' || type === 'POLYLINE') {
          /** Nothing is drawn where the release draws nothing */
          expect(covered(summary)).toBeGreaterThan(0.7)
        }
      })
    }
  }
})

test.describe('picking', () => {
  const EVENTS = [
    'ROI_SELECTED',
    'VIEWPORT_CLICKED',
    'POINTER_MOVE',
    'ROI_DOUBLE_CLICKED',
  ]

  for (const [type, group] of Object.entries(GROUPS)) {
    test(`clicks and hovers a ${type}`, async ({ page }) => {
      await open(page, annotations, { record: EVENTS })
      const { x, y } = await screen(page, group.at)

      await page.mouse.move(x, y)
      await expect
        .poll(async () => (await recorded(page, 'POINTER_MOVE')).at(-1))
        .toMatchObject({
          features: [{ annotationGroupUID: group.uid }],
        })

      await page.mouse.click(x, y)
      await expect
        .poll(async () => (await recorded(page, 'ROI_SELECTED')).length)
        .toBe(1)
      const [roi] = await recorded(page, 'ROI_SELECTED')
      expect(roi.uid).toBe(`${group.uid}-${group.hit}`)
      expect(roi.evaluations).toEqual(['Anatomical Structure', 'Nucleus'])
      expect(roi.measurements).toEqual(
        group.areas == null
          ? []
          : [{ name: AREA.CodeMeaning, value: group.areas[group.hit] }],
      )

      /** The ROI is where the file puts it, in slide coordinates (mm) */
      const points =
        type === 'POINT' ? [roi.graphicData] : Array.from(roi.graphicData)
      if (type !== 'ELLIPSE') {
        group.shapes[group.hit].forEach((vertex, i) => {
          const [sx, sy] = toSlide(vertex)
          expect(points[i][0]).toBeCloseTo(sx, 3)
          expect(points[i][1]).toBeCloseTo(sy, 3)
        })
      }

      const clicked = await recorded(page, 'VIEWPORT_CLICKED')
      expect(clicked).toHaveLength(1)
      expect(clicked[0].rois.map((item) => item.uid)).toEqual([roi.uid])
      expect(await errors(page)).toEqual([])
    })
  }

  test('reports nothing between annotations or on hidden groups', async ({
    page,
  }) => {
    await open(page, annotations, { record: EVENTS })
    const between = await screen(page, [
      ANNOTATIONS_CENTER[0] - 420,
      ANNOTATIONS_CENTER[1] - 420,
    ])
    await page.mouse.click(between.x, between.y)
    await expect
      .poll(async () => await recorded(page, 'VIEWPORT_CLICKED'))
      .toEqual([{ rois: [] }])

    const { uid, at } = GROUPS.RECTANGLE
    await page.evaluate(
      (group) => window.e2e.viewer.hideAnnotationGroup(group),
      uid,
    )
    const hidden = await screen(page, at)
    await page.mouse.click(hidden.x, hidden.y)
    await expect
      .poll(async () => await recorded(page, 'VIEWPORT_CLICKED'))
      .toEqual([{ rois: [] }, { rois: [] }])
    expect(await recorded(page, 'ROI_SELECTED')).toEqual([])
  })

  test('double click selects, and clicks still work after it', async ({
    page,
  }) => {
    await open(page, annotations, { record: EVENTS })
    const { uid, hit, at } = GROUPS.RECTANGLE
    const { x, y } = await screen(page, at)
    await page.mouse.dblclick(x, y)
    await expect
      .poll(async () =>
        (await recorded(page, 'ROI_DOUBLE_CLICKED')).map((roi) => roi.uid),
      )
      .toEqual([`${uid}-${hit}`])

    /** Past the zoom animation; then also after one on the bare slide */
    await page.evaluate(() => window.e2e.settle())
    const bare = await screen(page, [at[0] + 160, at[1]])
    await page.mouse.dblclick(bare.x, bare.y)
    await page.evaluate(() => window.e2e.settle())
    const before = (await recorded(page, 'ROI_SELECTED')).length
    const again = await screen(page, at)
    await page.mouse.click(again.x, again.y)
    await expect
      .poll(async () => (await recorded(page, 'ROI_SELECTED')).length)
      .toBe(before + 1)
  })
})

test.describe('measurements', () => {
  for (const [name, { uid, areas }, style] of [
    ['outlines', GROUPS.RECTANGLE, {}],
    ['fills', GROUPS.RECTANGLE, { filled: true, fillOpacity: 1 }],
    ['points', GROUPS.POINT, {}],
  ]) {
    test(`gives the range, and draws the ${name} within the limits`, async ({
      page,
    }) => {
      await open(page, annotations, { show: false })
      await page.evaluate(
        ([group, options]) =>
          window.e2e.viewer.showAnnotationGroup(group, options),
        [uid, style],
      )
      /** Drawn once without a filter, which is then added */
      const all = await measure(page)
      expect(all.drawn).toBeGreaterThan(0)
      await expect
        .poll(() =>
          page.evaluate(
            ([group, measurement]) =>
              window.e2e.viewer.getAnnotationGroupMeasurementRange(
                group,
                measurement,
              ),
            [uid, AREA],
          ),
        )
        .toEqual({ min: Math.min(...areas), max: Math.max(...areas) })

      const limit = (limitValues) =>
        page.evaluate(
          ([group, options]) =>
            window.e2e.viewer.setAnnotationGroupStyle(group, options),
          [uid, { measurement: AREA, limitValues }],
        )
      await limit([5, 55])
      expect((await measure(page)).drawn).toBeCloseTo(all.drawn, 4)
      /** One annotation, then none */
      await limit([35, 45])
      const share = (await measure(page)).drawn / all.drawn
      expect(Math.abs(share - 1 / areas.length)).toBeLessThan(0.1)
      await limit([100, 200])
      expect((await measure(page)).drawn).toBe(0)

      await page.evaluate(
        (group) =>
          window.e2e.viewer.setAnnotationGroupStyle(group, {
            measurement: undefined,
          }),
        uid,
      )
      expect((await measure(page)).drawn).toBeCloseTo(all.drawn, 4)
      expect(await errors(page)).toEqual([])
    })
  }
})

test.describe('large groups', () => {
  const { uid } = manyAnnotations
  const act = (page, name, ...args) =>
    page.evaluate(
      ([method, rest]) => window.e2e.viewer[method](...rest),
      [name, [uid, ...args]],
    )

  /** Layers of the group that deck.gl holds, i.e. their GPU buffers */
  const deckLayers = (page) =>
    page.evaluate(
      () =>
        window.e2e.viewer
          ._getDeckOverlay()
          .deck.layerManager.getLayers()
          .filter((layer) => layer.id.startsWith('bulk-')).length,
    )

  const layerIds = (page) =>
    page.evaluate(() =>
      window.e2e.viewer
        ._getDeckOverlay()
        .deck.layerManager.getLayers()
        .map((layer) => layer.id),
    )
  const drawsCentroids = async (page) =>
    (await layerIds(page)).some((id) => id.endsWith('-centers'))
  const setZoom = (page, zoom) =>
    page.evaluate((view) => window.e2e.setView(view), {
      ...ANNOTATIONS_VIEW,
      zoom,
    })

  test('draws centroids far out and outlines close up', async ({ page }) => {
    await open(page, scatteredAnnotations)
    const close = await measure(page)
    expect(close.drawn).toBeGreaterThan(0)
    expect(await drawsCentroids(page)).toBe(false)

    await setZoom(page, 1)
    expect((await measure(page)).drawn).toBeGreaterThan(0)
    expect(await drawsCentroids(page)).toBe(true)

    await setZoom(page, ANNOTATIONS_VIEW.zoom)
    expect((await measure(page)).drawn).toBeCloseTo(close.drawn, 3)
    expect(await errors(page)).toEqual([])
  })

  test('keeps outlines and fill further out while they fit', async ({
    page,
  }) => {
    await open(page, manyAnnotations)
    await act(page, 'setAnnotationGroupStyle', {
      color: [0, 0, 255],
      filled: true,
      fillOpacity: 1,
    })
    for (const zoom of [32, 16, 8]) {
      await setZoom(page, zoom)
      await expect
        .poll(
          async () =>
            (await layerIds(page)).some((id) => id.includes('-fill-')),
          { message: `fill at zoom ${zoom}`, timeout: 60_000 },
        )
        .toBe(true)
      expect(await drawsCentroids(page)).toBe(false)
      expect((await measure(page)).drawn).toBeGreaterThan(0)
    }
    expect(await errors(page)).toEqual([])
  })

  test('fills all of a group, at its opacity, and empties it again', async ({
    page,
  }) => {
    await open(page, manyAnnotations)
    const outlines = await measure(page)
    const color = [0, 0, 255]
    await act(page, 'setAnnotationGroupStyle', {
      color,
      filled: true,
      fillOpacity: 1,
    })
    /** 30 of every 40 pixels both ways, and the strokes: over 56% */
    await expect
      .poll(async () => (await measure(page)).drawn, { timeout: 60_000 })
      .toBeGreaterThan(0.56)
    const solid = await measure(page, { color })
    expect(solid.matching).toBeGreaterThan(0.6)

    await act(page, 'setAnnotationGroupStyle', { fillOpacity: 0.3 })
    const faint = await measure(page)
    expect(faint.meanColor[2]).toBeLessThan(solid.meanColor[2] * 0.8)

    await act(page, 'setAnnotationGroupStyle', { filled: false })
    expect((await measure(page)).drawn).toBeCloseTo(outlines.drawn, 2)
    expect(await errors(page)).toEqual([])
  })

  test('frees its layers when hidden or removed', async ({ page }) => {
    await open(page, manyAnnotations)
    expect(await deckLayers(page)).toBeGreaterThan(0)
    await act(page, 'hideAnnotationGroup')
    expect((await measure(page)).drawn).toBe(0)
    expect(await deckLayers(page)).toBe(0)

    await act(page, 'showAnnotationGroup')
    expect((await measure(page)).drawn).toBeGreaterThan(0)
    await act(page, 'removeAnnotationGroup')
    expect((await measure(page)).drawn).toBe(0)
    expect(await deckLayers(page)).toBe(0)
    expect(await errors(page)).toEqual([])
  })

  test('reports each step of loading in order', async ({ page }) => {
    await open(page, manyAnnotations, {
      record: [
        'LOADING_STARTED',
        'ANNOTATION_GROUP_LOADING_PROGRESS',
        'LOADING_ENDED',
      ],
    })
    const progress = await recorded(page, 'ANNOTATION_GROUP_LOADING_PROGRESS')
    expect(progress.every((item) => item.annotationGroupUID === uid)).toBe(true)
    const phases = progress.map((item) => item.phase)
    expect([...new Set(phases)]).toEqual(['index', 'data', 'decoding'])
    const loaded = progress.filter((item) => item.phase === 'data').at(-1)
    /** 6,000 squares of 4 vertices of 2 floats */
    expect(loaded.loadedBytes).toBe(6000 * 4 * 2 * 4)
    expect(await recorded(page, 'LOADING_STARTED')).toHaveLength(1)
    expect(await recorded(page, 'LOADING_ENDED')).toHaveLength(1)
  })
})

test('zooms to the first annotation of a group', async ({ page }) => {
  await open(page, annotations)
  const { uid, shapes } = GROUPS.POLYGON
  await page.evaluate((group) => window.e2e.viewer.zoomToROI(group), uid)
  await page.evaluate(() => window.e2e.settle())
  const [center, resolution] = await page.evaluate(() => {
    const view = window.e2e.viewer.getMap().getView()
    return [view.getCenter(), view.getResolution()]
  })
  const columns = shapes[0].map(([column]) => column)
  const rows = shapes[0].map(([, row]) => row)
  const middle = (list) => (Math.min(...list) + Math.max(...list)) / 2
  expect(center[0]).toBeCloseTo(middle(columns), 0)
  expect(center[1]).toBeCloseTo(-(middle(rows) + 1), 0)
  /** Seven times its extent fits the 1024 x 768 page */
  const width = Math.max(...columns) - Math.min(...columns)
  const height = Math.max(...rows) - Math.min(...rows)
  const expected = Math.max((7 * width) / 1024, (7 * height) / 768)
  expect(resolution).toBeCloseTo(expected, 1)
})

test('draws and picks in a rotated view', async ({ browser }, testInfo) => {
  /** Only shapes the release draws like this build */
  const uids = [GROUPS.RECTANGLE.uid, GROUPS.ELLIPSE.uid, GROUPS.POLYGON.uid]
  await expectParity(
    browser,
    testInfo,
    'rotated',
    {
      data: annotations,
      add: 'addAnnotations',
      route: (page) => serveSynthetic(page, annotations),
      view: ANNOTATIONS_VIEW,
      act: (_items, list) => {
        window.e2e.viewer.getMap().getView().setRotation(0.5)
        for (const uid of list) window.e2e.viewer.showAnnotationGroup(uid)
      },
      arg: uids,
    },
    { minIou: 0.7, maxColorDifferent: 1 },
  )

  const page = await browser.newPage()
  await open(page, annotations, { record: ['ROI_SELECTED'] })
  await page.evaluate(() =>
    window.e2e.viewer.getMap().getView().setRotation(0.5),
  )
  await page.evaluate(() => window.e2e.settle())
  const { x, y } = await screen(page, GROUPS.RECTANGLE.at)
  await page.mouse.click(x, y)
  await expect
    .poll(async () =>
      (await recorded(page, 'ROI_SELECTED')).map((roi) => roi.uid),
    )
    .toEqual([`${GROUPS.RECTANGLE.uid}-${GROUPS.RECTANGLE.hit}`])
  await page.close()
})

test('cleanup removes the deck.gl canvas', async ({ page }) => {
  await open(page, annotations)
  const canvases = () =>
    page.evaluate(() => document.querySelectorAll('canvas').length)
  expect(await canvases()).toBeGreaterThan(0)
  await page.evaluate(() => {
    window.e2e.deck = window.e2e.viewer._getDeckOverlay().deck
    window.e2e.viewer.cleanup()
  })
  await expect.poll(canvases).toBe(0)
  expect(await page.evaluate(() => window.e2e.deck.layerManager)).toBeNull()
  expect(await errors(page)).toEqual([])
})

test('loads deck.gl from the library path when it is not next to the script', async ({
  page,
}) => {
  const requested = []
  /** The library's files, codecs included, under another path */
  await page.route('**/library/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1)
    return route.fulfill({
      path: `dist/dynamic-import/${file}`,
      contentType: file.endsWith('.wasm')
        ? 'application/wasm'
        : 'text/javascript',
    })
  })
  await page.route('**/*.worker.min.js', (route) => {
    const { pathname } = new URL(route.request().url())
    const file = pathname.split('/').at(-1)
    if (!/deck|luma|bulk/i.test(file)) {
      return route.fallback()
    }
    requested.push(pathname)
    return pathname.startsWith('/library/')
      ? route.fallback()
      : route.fulfill({ status: 404, body: '' })
  })
  await serveSynthetic(page, annotations)
  await openViewer(page, { ...annotations, lib: '/library/' })
  await page.evaluate((view) => window.e2e.setView(view), ANNOTATIONS_VIEW)
  await page.evaluate(() => window.e2e.hideSlide())
  await page.evaluate(
    (series) => window.e2e.addAnnotations(series),
    annotations.series,
  )
  await page.evaluate(() => window.e2e.showAll())
  expect((await measure(page)).drawn).toBeGreaterThan(0)
  expect(requested.some((path) => path.startsWith('/dist/'))).toBe(true)
  expect(requested.some((path) => path.startsWith('/library/'))).toBe(true)
})
