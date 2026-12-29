import { expect, test } from '@playwright/test'

import { capture, coverage, errors, openViewer } from './helpers.mjs'
import { labelmap, serveLabelmap } from './labelmap.mjs'
import { compareShots, drawScene, expectParity } from './parity.mjs'
import { studies } from './studies.mjs'
import {
  LABELMAP16_VIEW,
  labelmap16,
  largeAnnotation,
  SPARSE_VIEW,
  serveSynthetic,
  sparseBinary,
  sparseFractional,
  sparseLabelmap,
} from './synthetic.mjs'

/**
 * Segmentations and parametric maps beyond the default drawing of one IDC
 * series each (parity.spec.mjs): frames placed one by one, 16-bit labels,
 * interpolation, styles, the OpenLayers renderers this build keeps, and the
 * order overlays are drawn in.
 */

const FRACTIONAL = {
  data: studies.fractional,
  add: 'addSegmentation',
  view: { fx: 0.45, fy: 0.5, zoom: 4 },
}
const BINARY = {
  data: studies.binary,
  add: 'addSegmentation',
  view: { fx: 0.5, fy: 0.5, zoom: 3 },
}
const LABELMAP = {
  data: labelmap,
  add: 'addSegmentation',
  route: serveLabelmap,
  view: { fx: 0.35, fy: 0.5, zoom: 3 },
}
const PARAMETRIC_MAP = {
  data: studies.parametricMap,
  add: 'addParametricMap',
  view: { fx: 0.5, fy: 0.5, zoom: 3 },
}
const synthetic = (data, view) => ({
  data,
  add: 'addSegmentation',
  route: (page) => serveSynthetic(page, data),
  view,
})

test.describe('frames at arbitrary positions, as master drew them', () => {
  for (const [name, data] of [
    ['BINARY', sparseBinary],
    ['FRACTIONAL', sparseFractional],
    ['LABELMAP', sparseLabelmap],
  ]) {
    test(`${name} frames`, async ({ browser }, testInfo) => {
      await expectParity(
        browser,
        testInfo,
        `sparse-${name}`,
        synthetic(data, SPARSE_VIEW),
      )
    })

    test(`${name} stamps at whole slide`, async ({ browser }, testInfo) => {
      /** Labels of a LABELMAP frame are known once it was loaded */
      const scene = {
        ...synthetic(data, SPARSE_VIEW),
        act: async () => {
          window.e2e.showAll()
          await window.e2e.settle()
          window.e2e.setView({ fx: 0.41, fy: 0.43, zoom: 1 })
        },
      }
      const { summary } = await expectParity(
        browser,
        testInfo,
        `sparse-${name}-stamps`,
        scene,
        {
          minIou: 0.8,
          /**
           * The release stamps BINARY frames in the first color of the
           * segment's palette, not in the color its frames are drawn in
           */
          maxColorDifferent: name === 'BINARY' ? 1 : 0.05,
        },
      )
      expect(summary.drawnB).toBeGreaterThan(0)
    })
  }

  test('BINARY stamps have the color of the frames', async ({ page }) => {
    await serveSynthetic(page, sparseBinary)
    await openViewer(page, sparseBinary)
    await page.evaluate(() => window.e2e.hideSlide())
    await page.evaluate((view) => window.e2e.setView(view), SPARSE_VIEW)
    await page.evaluate(async (series) => {
      await window.e2e.addSegmentation(series)
      window.e2e.showAll()
    }, sparseBinary.series)
    const frames = await coverage(page, await capture(page))
    await page.evaluate(() => window.e2e.setView({ fx: 0.41, fy: 0.43 }))
    const stamps = await coverage(page, await capture(page))
    stamps.meanColor.forEach((channel, i) => {
      expect(Math.abs(channel - frames.meanColor[i])).toBeLessThan(25)
    })
  })
})

test('draws 16-bit labels as master did', async ({ browser }, testInfo) => {
  await expectParity(
    browser,
    testInfo,
    'labelmap16',
    synthetic(labelmap16, LABELMAP16_VIEW),
  )
})

test.describe('interpolated, as master drew it', () => {
  for (const [name, scene, toggle] of [
    ['FRACTIONAL', FRACTIONAL, 'toggleSegmentationInterpolation'],
    ['BINARY', BINARY, 'toggleSegmentationInterpolation'],
    /** The inner corner of an L, a texel 9 pixels wide */
    [
      'LABELMAP',
      synthetic(sparseLabelmap, { fx: 0.3427, fy: 0.3565, zoom: 40 }),
      'toggleSegmentationInterpolation',
    ],
    ['parametric map', PARAMETRIC_MAP, 'toggleParametricMapInterpolation'],
  ]) {
    test(name, async ({ browser }, testInfo) => {
      const { pr } = await expectParity(
        browser,
        testInfo,
        `interpolated-${name}`,
        {
          ...scene,
          act: (_items, method) => {
            window.e2e.showAll()
            window.e2e.viewer[method]()
          },
          arg: toggle,
        },
        { minIou: 0.98, maxColorDifferent: 0.02 },
      )
      /** And it is not what is drawn without it */
      const plain = await drawScene(browser, scene, { build: 'pr' })
      expect(pr.shot === plain.shot).toBe(false)
    })
  }
})

test.describe('the OpenLayers renderers draw the same', () => {
  for (const [name, scene] of [
    ['FRACTIONAL', FRACTIONAL],
    ['BINARY', BINARY],
    ['LABELMAP', LABELMAP],
    ['sparse BINARY', synthetic(sparseBinary, SPARSE_VIEW)],
    ['parametric map', PARAMETRIC_MAP],
  ]) {
    test(name, async ({ browser }, testInfo) => {
      const usesDeck = () => {
        window.e2e.showAll()
        return window.e2e.viewer._labelmapDeckLayers != null
      }
      const [openlayers, deck] = [
        await drawScene(
          browser,
          { ...scene, act: usesDeck },
          { renderer: 'openlayers' },
        ),
        await drawScene(browser, { ...scene, act: usesDeck }, {}),
      ]
      expect(openlayers.result).toBe(false)
      expect(deck.result).toBe(true)
      expect(openlayers.errors).toEqual([])
      const summary = await compareShots(
        browser,
        testInfo,
        `renderers-${name}`,
        openlayers.shot,
        deck.shot,
      )
      expect(summary.drawnA).toBeGreaterThan(0)
      expect(summary.iou).toBeGreaterThanOrEqual(0.99)
      expect(summary.colorDifferent).toBeLessThanOrEqual(0.01)
    })
  }
})

test.describe('styles, as master drew them', () => {
  /** A palette from blue to yellow, built with the public API */
  const usePalette = (items, kind) => {
    const viewer = window.e2e.viewer
    const ramp = (at) =>
      new Uint16Array(Array.from({ length: 256 }, (_, i) => at(i) * 257))
    const palette =
      new window.dicomMicroscopyViewer.color.PaletteColorLookupTable({
        uid: '2.25.1',
        redDescriptor: [256, 0, 16],
        greenDescriptor: [256, 0, 16],
        blueDescriptor: [256, 0, 16],
        redData: ramp((i) => i),
        greenData: ramp((i) => i),
        blueData: ramp((i) => 255 - i),
      })
    window.e2e.showAll()
    for (const item of items) {
      if (kind === 'mapping') {
        viewer.setParameterMappingStyle(item, {
          paletteColorLookupTable: palette,
          opacity: 0.6,
        })
      } else {
        viewer.setSegmentStyle(item.uid, {
          paletteColorLookupTable: palette,
          opacity: 0.6,
        })
      }
    }
  }
  for (const [name, scene, kind] of [
    ['FRACTIONAL', FRACTIONAL, 'segment'],
    ['BINARY', BINARY, 'segment'],
    ['LABELMAP', LABELMAP, 'segment'],
    ['parametric map', PARAMETRIC_MAP, 'mapping'],
  ]) {
    test(`${name} palette and opacity`, async ({ browser }, testInfo) => {
      const { pr } = await expectParity(browser, testInfo, `palette-${name}`, {
        ...scene,
        act: usePalette,
        arg: kind,
      })
      const plain = await drawScene(browser, scene, { build: 'pr' })
      expect(pr.shot === plain.shot).toBe(false)
    })
  }

  test('display gamma correction', async ({ browser }, testInfo) => {
    await expectParity(browser, testInfo, 'gamma', {
      ...FRACTIONAL,
      act: () => {
        const viewer = window.e2e.viewer
        window.e2e.showAll()
        viewer.setPaletteDisplayGammaCorrectionEnabled(
          !viewer.getPaletteDisplayGammaCorrectionEnabled(),
        )
      },
    })
  })

  test('a rotated view', async ({ browser }, testInfo) => {
    await expectParity(
      browser,
      testInfo,
      'rotated',
      {
        ...LABELMAP,
        act: () => {
          window.e2e.showAll()
          window.e2e.viewer.getMap().getView().setRotation(0.5)
        },
      },
      { minIou: 0.98, maxColorDifferent: 0.02 },
    )
  })
})

test('windows a parametric map by its limit values', async ({ page }) => {
  await openViewer(page, PARAMETRIC_MAP.data)
  await page.evaluate((view) => window.e2e.setView(view), PARAMETRIC_MAP.view)
  await page.evaluate(() => window.e2e.hideSlide())
  const [uid] = await page.evaluate(
    (series) => window.e2e.addParametricMap(series),
    PARAMETRIC_MAP.data.series,
  )
  /** Values at the ends of the window take the ends of a gray palette */
  const [low, high] = await page.evaluate((mapping) => {
    const viewer = window.e2e.viewer
    const ramp = new Uint16Array(
      Array.from({ length: 256 }, (_, i) => (55 + (i * 200) / 255) * 257),
    )
    viewer.showParameterMapping(mapping)
    viewer.setParameterMappingStyle(mapping, {
      paletteColorLookupTable:
        new window.dicomMicroscopyViewer.color.PaletteColorLookupTable({
          uid: '2.25.2',
          redDescriptor: [256, 0, 16],
          greenDescriptor: [256, 0, 16],
          blueDescriptor: [256, 0, 16],
          redData: ramp,
          greenData: ramp,
          blueData: ramp,
        }),
    })
    return viewer.getParameterMappingDefaultStyle(mapping).limitValues
  }, uid)
  const brightnessWithin = async (limitValues) => {
    await page.evaluate(
      ([mapping, limits]) =>
        window.e2e.viewer.setParameterMappingStyle(mapping, {
          limitValues: limits,
        }),
      [uid, limitValues],
    )
    const { meanColor } = await coverage(page, await capture(page))
    return meanColor[0]
  }
  const width = high - low
  const full = await brightnessWithin([low, high])
  const bright = await brightnessWithin([low, low + width / 10])
  const dark = await brightnessWithin([high - width / 10, high])
  expect(bright).toBeGreaterThan(full)
  expect(dark).toBeLessThan(full)
  expect(await errors(page)).toEqual([])
})

test('draws annotations over segmentations, whatever is shown last', async ({
  page,
}) => {
  /** Unlike the color of any segment */
  const color = [255, 128, 0]
  await serveLabelmap(page)
  await serveSynthetic(page, largeAnnotation)
  await openViewer(page, labelmap)
  await page.evaluate(() => window.e2e.hideSlide())
  await page.evaluate(() => window.e2e.setView())
  await page.evaluate(
    async ([series, uid, style]) => {
      await window.e2e.addAnnotations(series)
      window.e2e.viewer.showAnnotationGroup(uid, style)
    },
    [
      largeAnnotation.series,
      largeAnnotation.uid,
      { color, filled: true, fillOpacity: 1 },
    ],
  )
  const alone = await coverage(page, await capture(page), {
    color,
    tolerance: 8,
  })
  const area = alone.drawn * alone.matching
  expect(area).toBeGreaterThan(0.09)

  await page.evaluate(async (series) => {
    for (const segment of await window.e2e.addSegmentation(series)) {
      window.e2e.viewer.showSegment(segment.uid)
      window.e2e.viewer.setSegmentStyle(segment.uid, { opacity: 1 })
    }
  }, labelmap.series)
  const both = await coverage(page, await capture(page), {
    color,
    tolerance: 8,
  })
  expect(both.drawn).toBeGreaterThan(0.9)
  expect(both.drawn * both.matching).toBeCloseTo(area, 2)
  expect(await errors(page)).toEqual([])
})
