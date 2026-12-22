import 'ol/ol.css'
import dcmjs from 'dcmjs'
import { debounce, has } from 'lodash'
import Collection from 'ol/Collection'
import { Zoom, ZoomSlider } from 'ol/control'
import FullScreen from 'ol/control/FullScreen'
import MousePosition from 'ol/control/MousePosition'
import OverviewMap from 'ol/control/OverviewMap'
import ScaleLine from 'ol/control/ScaleLine'
import { createEmpty, extend, getCenter, getHeight, getWidth } from 'ol/extent'
import Feature from 'ol/Feature'
import OlPolygon, { fromExtent as polygonFromExtent } from 'ol/geom/Polygon'
import { defaults as defaultInteractions } from 'ol/interaction'
import DragPan from 'ol/interaction/DragPan'
import DragZoom from 'ol/interaction/DragZoom'
import Draw, { createBox } from 'ol/interaction/Draw'
import Modify from 'ol/interaction/Modify'
import Select from 'ol/interaction/Select'
import Snap from 'ol/interaction/Snap'
import Translate from 'ol/interaction/Translate'
import LayerGroup from 'ol/layer/Group'
import ImageLayer from 'ol/layer/Image'
import VectorLayer from 'ol/layer/Vector'
import TileLayer from 'ol/layer/WebGLTile'
import WebGLVector from 'ol/layer/WebGLVector'
import OlMap from 'ol/Map'
import { unByKey } from 'ol/Observable'
import Overlay from 'ol/Overlay'
import Projection from 'ol/proj/Projection'
import { toSize } from 'ol/size'
import Cluster from 'ol/source/Cluster'
import DataTileSource from 'ol/source/DataTile'
import Static from 'ol/source/ImageStatic'
import TileDebug from 'ol/source/TileDebug'
import VectorSource from 'ol/source/Vector'
import { default as VectorEventType } from 'ol/source/VectorEventType' // eslint-disable-line
import Circle from 'ol/style/Circle'
import Fill from 'ol/style/Fill'
import Icon from 'ol/style/Icon'
import Stroke from 'ol/style/Stroke'
import Style from 'ol/style/Style'
import TileState from 'ol/TileState'
import TileGrid from 'ol/tilegrid/TileGrid'
import View from 'ol/View'
import {
  _fetchGraphicData,
  _fetchGraphicIndex,
  // _fetchMeasurements,
  _getCommonZCoordinate,
  _getCoordinateDimensionality,
  AnnotationGroup,
} from './annotation.js'
import _AnnotationManager from './annotations/_AnnotationManager'
import getExtendedROI from './bulkAnnotations/getExtendedROI'
import {
  getEllipseFeature,
  getFeaturesFromBulkAnnotations,
  getPointFeature,
  getPolygonFeature,
  getRectangleFeature,
} from './bulkAnnotations/utils'
import { getClusterStyleFunc } from './clusterStyles.js'
import {
  buildPaletteColorLookupTable,
  ColormapNames,
  createColormap,
  createDistinctColormap,
  PaletteColorLookupTable,
} from './color.js'
import { CustomError, errorCodes, errorTypes } from './customError'
import Enums from './enums'
import publish from './eventPublisher'
import EVENT from './events'
import { applyViewerOptions, logger } from './logger.js'
import { _groupFramesPerMapping, ParameterMapping } from './mapping.js'
import { VLWholeSlideMicroscopyImage } from './metadata.js'
import Observable from './observable.js'
import {
  _areImagePyramidsEqual,
  _buildPerFrameImagePyramid,
  _buildSparseFramePlacements,
  _computeImagePyramid,
  _computePyramidTransforms,
  _computeSegmentBoundingBoxes,
  _createOpticalPath,
  _createPerFrameImageLoadFunction,
  _createTileLoadFunction,
  _fitImagePyramid,
  _getIccProfiles,
  _groupVolumeImages,
  _isEmptyLabelmapTile,
  _isSparseTileMissing,
  _overviewStampExtent,
  _perFrameRasterMaxResolution,
} from './pyramid.js'
import { ROI } from './roi.js'
import {
  _geometry2Scoord3d,
  _geometryCoordinates2scoord3dCoordinates,
  _getFeatureArea,
  _getFeatureLength,
  _scoord3d2Geometry,
  _scoord3dCoordinates2geometryCoordinates,
  getPixelSpacing,
} from './scoord3dUtils'
import { Segment } from './segment.js'
import {
  _convertAreaFromMm,
  _convertLengthFromMm,
  _generateUID,
  _getUnitSuffix,
  applyTransform,
  areCodedConceptsEqual,
  computeRotation,
  createWindow,
  detectDisplayColorSpace,
  doContentItemsMatch,
  getContentItemNameCodedConcept,
  rgb2hex,
} from './utils.js'
import webWorkerManager from './webWorker/webWorkerManager.js'

/**
 * Unsubscribe OpenLayers listener key(s). Safe with null / undefined.
 *
 * @param {import('ol/events').EventsKey|Array|undefined|null} keys
 * @returns {void}
 */
function unlistenKeys(keys) {
  if (keys == null) return
  const list = Array.isArray(keys) ? keys : [keys]
  for (const key of list) {
    if (key != null) unByKey(key)
  }
}

/**
 * Dispose all map layers to free up memory, then dispose the view once.
 *
 * @param {import('ol/Map').default|undefined|null} map
 * @returns {void}
 */
function disposeMapLayers(map) {
  if (map == null) return
  logger.info('dispose map layers...')
  const layers =
    typeof map.getAllLayers === 'function' ? [...map.getAllLayers()] : []
  for (const layer of layers) {
    disposeLayer(layer, true)
    map.removeLayer(layer)
  }
  const view = typeof map.getView === 'function' ? map.getView() : undefined
  if (view != null && typeof view.dispose === 'function') {
    view.dispose()
  }
}

/**
 * Dispose overview map layers to free up memory.
 */
function disposeOverviewMapLayers(map) {
  logger.info('dispose overview map layers...')
  const overviewMap = map?.getOverviewMap()
  if (overviewMap) {
    const overviewMapLayers = overviewMap.getLayers()
    if (overviewMapLayers) {
      overviewMapLayers.forEach((layer) => {
        disposeLayer(layer, true)
        overviewMap.removeLayer(layer)
      })
    }
  }
}

/**
 * Clear and dispose a tile/vector source after it is detached from a layer.
 *
 * @param {import('ol/source/Source').default|null|undefined} source
 */
export function disposeDetachedSource(source) {
  if (source == null) {
    return
  }
  try {
    if (typeof source.clear === 'function') {
      source.clear()
    }
  } catch {
    /** Source may already be clearing or disposed mid-load */
  }
  try {
    if (typeof source.dispose === 'function') {
      source.dispose()
    }
  } catch {
    /** Ignore double-dispose from OpenLayers */
  }
}

/**
 * A source like `source`, for the same tiles, loading them with `loader`.
 *
 * @param {import('ol/source/DataTile').default} source - Source to mirror
 * @param {Function} loader - Tile load function
 * @param {Function} [onTileLoadError] - Listener for tile load errors
 * @returns {import('ol/source/DataTile').default}
 */
function _createLikeDataTileSource(source, loader, onTileLoadError) {
  const replacement = new DataTileSource({
    tileGrid: source.getTileGrid(),
    projection: source.getProjection(),
    interpolate: source.getInterpolate(),
    wrapX: source.getWrapX(),
    transition: 0,
    bandCount: source.bandCount,
  })
  replacement.setLoader(loader)
  if (onTileLoadError) {
    replacement.on('tileloaderror', onTileLoadError)
  }
  return replacement
}

/**
 * Give an optical path a new tile source while the tiles it has drawn stay
 * on screen. Setting the source on its layer would drop them and leave the
 * viewport blank until the new tiles load. Instead the new source gets its
 * own layer directly above the current one; its tiles cover the old ones as
 * they arrive. The old layer loads no more tiles ahead, and is removed once a
 * frame draws all tiles in view from the new source, or the new layer is
 * hidden. The map's next `rendercomplete` removes it in any other case, such
 * as a tile that fails to load.
 *
 * @param {import('ol/Map').default} map - Map showing the layer
 * @param {Object} item - Optical path whose `layer` gets the source; needs
 *   `createLayer(source)` to build a layer like it
 * @param {import('ol/source/DataTile').default} source - New source
 * @param {function(): boolean} isCleanedUp - Whether the viewer was cleaned up
 */
export function _replaceSourceKeepingTiles(map, item, source, isCleanedUp) {
  const previousLayer = item.layer
  const previousSource = previousLayer.getSource()
  const layers = map?.getLayers()
  const index = layers ? layers.getArray().indexOf(previousLayer) : -1
  if (index === -1 || typeof item.createLayer !== 'function') {
    previousLayer.setSource(source)
    if (item.overviewLayer?.getSource() !== previousSource) {
      disposeDetachedSource(previousSource)
    }
    return
  }

  const layer = item.createLayer(source)
  layer.setVisible(previousLayer.getVisible())
  layer.setOpacity(previousLayer.getOpacity())
  layers.insertAt(index + 1, layer)
  item.layer = layer
  previousLayer.set('lookAhead', 0)

  const events = ['postrender', 'rendercomplete']
  const removePreviousLayer = (event) => {
    if (isCleanedUp()) {
      map.un(events, removePreviousLayer)
      return
    }
    if (
      event.type === 'postrender' &&
      layer.getVisible() &&
      !(layer.hasRenderer() && layer.getRenderer().renderComplete)
    ) {
      return
    }
    map.un(events, removePreviousLayer)
    layers.remove(previousLayer)
    previousLayer.dispose()
    /** The overview may still draw from the previous source */
    if (item.overviewLayer?.getSource() !== previousSource) {
      disposeDetachedSource(previousSource)
    }
  }
  map.on(events, removePreviousLayer)
  map.render()
}

/**
 * Dispose layer and its dependencies to free up memory.
 */
export function disposeLayer(layer, disposeSource = false) {
  logger.info('dispose layer:', layer)
  if (layer == null) {
    return
  }

  /** LayerGroup: dispose children first */
  if (typeof layer.getLayers === 'function') {
    layer
      .getLayers()
      .getArray()
      .forEach((child) => {
        disposeLayer(child, disposeSource)
      })
  }

  if (typeof layer.getSource !== 'function') {
    if (typeof layer.dispose === 'function') {
      layer.dispose()
    }
    return
  }

  const source = layer.getSource()
  if (disposeSource === true) {
    disposeDetachedSource(source)
  }

  try {
    layer.setSource(undefined)
  } catch {
    /** Renderer may still be reading the source this frame */
  }
  try {
    layer.dispose()
  } catch {
    /** Ignore double-dispose from OpenLayers */
  }
}

/**
 * Tile source for a segment overlay rendered as a WebGL tile layer.
 *
 * A single-level sparse SEG makes OpenLayers enqueue every grid cell in view
 * when zoomed out. Blank tiles for missing frames exceed the tile cache
 * (`tilesCacheSize`) and evict the real frames before they draw. Returning
 * null is OpenLayers' "no tile here" contract; levels that are not
 * TILED_SPARSE are unaffected.
 *
 * @param {Object} options
 * @param {import('ol/tilegrid/TileGrid').default} options.tileGrid
 * @param {import('ol/proj/Projection').default} options.projection
 * @param {boolean} options.interpolate
 * @param {Object} options.pyramid - Fitted pyramid used by the tile loader
 * @param {number} options.segmentNumber
 * @param {function(Object): void} [options.onTileLoadError]
 * @returns {import('ol/source/DataTile').default}
 */
function _createSegmentTileSource({
  tileGrid,
  projection,
  interpolate,
  pyramid,
  segmentNumber,
  onTileLoadError,
}) {
  const source = new DataTileSource({
    tileGrid,
    projection,
    wrapX: false,
    bandCount: 1,
    interpolate,
  })
  const getTile = source.getTile.bind(source)
  source.getTile = (z, x, y, ...rest) =>
    _isSparseTileMissing(pyramid, segmentNumber, z, x, y)
      ? null
      : getTile(z, x, y, ...rest)
  if (onTileLoadError) {
    source.on('tileloaderror', onTileLoadError)
  }
  return source
}

/**
 * Invalidate overview stamp styles after a palette or opacity change.
 *
 * @param {Object} segment
 */
function _refreshPerFrameOverview(segment) {
  const layer = segment?.overviewLayer
  if (layer && typeof layer.changed === 'function') {
    layer.changed()
  }
}

/**
 * Segment color for overview stamps. Layer-group opacity is applied by
 * OpenLayers, so it is not baked in here.
 *
 * @param {Object} segment
 * @returns {string}
 */
function _perFrameOverviewColor(segment) {
  const colormap = _getSegmentColormap(segment)
  const fg = colormap[Math.min(1, colormap.length - 1)] || [255, 255, 0, 1]
  const alpha = fg[3] ?? 1
  return `rgba(${fg[0]}, ${fg[1]}, ${fg[2]}, ${alpha})`
}

/**
 * Layer property marking per-frame SEG overview markers. They are not
 * annotations, so feature hit detection must skip them.
 */
const SEGMENT_OVERVIEW_LAYER = 'segmentOverview'

/**
 * Tiles the slide viewer's map may load at once. OpenLayers counts each
 * layer's tile, so with OpenLayers' default of 16 many shown segments fill the
 * slots with tiles that wait on the same shared LABELMAP frame, and only a few
 * frames are retrieved at a time.
 *
 * The limit is the map's, so it holds for every layer, the slide's own
 * included: up to this many frames of the slide may be requested at once.
 * Tile loaders do not abort, so after a fast pan or zoom more of those
 * requests finish for tiles no longer in view. Browsers still allow only six
 * HTTP/1.1 connections per host; over HTTP/2 the server sees them all.
 */
const MAX_TILES_LOADING = 64

/**
 * The slide's layers load tiles outside the viewport, those ahead of the last
 * pan first, so that a pan finds them ready. No such tile is requested while
 * this many tiles are pending, to keep the connections and decoders free for
 * the tiles in view.
 */
const LOOK_AHEAD_MAX_PENDING = 8

/**
 * Default limits of a layer's tile cache; the stricter one applies. The tiles
 * one frame needs always stay cached, so a large view can exceed the limit.
 */
const TILES_CACHE_MAX_COUNT = 1000
const TILES_CACHE_MAX_BYTES = 1024 ** 3

/**
 * A cached tile holds its decoded pixels and their texture: 3 + 4 bytes per
 * pixel for color, 4 + 4 for monochrome.
 */
const TILES_CACHE_BYTES_PER_PIXEL = 8

/**
 * Number of tiles to cache for a layer. By default fewer for large tiles, which
 * would otherwise take several gigabytes. The finest level decides: a coarse
 * one can be a single large frame, such as a thumbnail.
 *
 * @param {import('ol/tilegrid/TileGrid').default} tileGrid
 * @param {number} [tilesCacheSize] - Number the application set
 * @returns {number}
 */
export function _getTilesCacheSize(tileGrid, tilesCacheSize) {
  const [width, height] = toSize(tileGrid.getTileSize(tileGrid.getMaxZoom()))
  return (
    tilesCacheSize ??
    Math.min(
      TILES_CACHE_MAX_COUNT,
      Math.ceil(
        TILES_CACHE_MAX_BYTES / (width * height * TILES_CACHE_BYTES_PER_PIXEL),
      ),
    )
  )
}

/**
 * Whether a layer holds annotation features for click / hover handling.
 *
 * @param {import('ol/layer/Base').default} layer
 * @returns {boolean}
 */
function _isAnnotationFeatureLayer(layer) {
  return (
    (layer instanceof VectorLayer || layer instanceof WebGLVector) &&
    !layer.get(SEGMENT_OVERVIEW_LAYER)
  )
}

/**
 * Vector markers for sparse frames. ImageCanvas stamps went blank while
 * zooming because ImageLayer freezes during interaction and can keep an
 * empty canvas from the zoomed-in state. VectorLayer redraws continuously
 * (`updateWhileAnimating` / `updateWhileInteracting`).
 *
 * Stamps expand to a minimum screen size at overview, and hide near native
 * size so the ImageStatic mask can take over.
 *
 * @param {Object} segment
 * @returns {import('ol/layer/Vector').default}
 */
function _createPerFrameOverviewLayer(segment) {
  let styleColor
  let fill
  let stroke
  return new VectorLayer({
    source: new VectorSource({
      features: segment.overviewFeatures,
      wrapX: false,
    }),
    properties: { [SEGMENT_OVERVIEW_LAYER]: true },
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: (feature, resolution) => {
      if (!feature.get('hasLabel')) {
        return null
      }
      const stampExtent = _overviewStampExtent(
        feature.get('frameExtent'),
        resolution,
        feature.get('nativeSize'),
      )
      if (!stampExtent) {
        return null
      }
      const color = _perFrameOverviewColor(segment)
      if (color !== styleColor) {
        styleColor = color
        fill = new Fill({ color })
        stroke = new Stroke({ color, width: 1 })
      }
      return new Style({
        geometry: polygonFromExtent(stampExtent),
        fill,
        stroke,
      })
    },
  })
}

/**
 * Build the colormap array used for segment palette styling (index 0 includes
 * background opacity).
 *
 * @param {Object} segment
 * @returns {number[][]}
 */
function _getSegmentColormap(segment) {
  const backgroundOpacity = segment.defaultStyle?.backgroundOpacity ?? 0
  return [
    [...segment.style.paletteColorLookupTable.data[0], backgroundOpacity],
    ...segment.style.paletteColorLookupTable.data.slice(1),
  ]
}

/**
 * Apply palette style to a segment's render layers. Per-frame ImageStatic
 * overlays bake the palette into the image; WebGL tile layers use setStyle.
 *
 * @param {Object} segment
 * @param {Object} [paletteStyle] - WebGL palette style (ignored for ImageStatic)
 */
function _applySegmentPaletteToLayers(segment, paletteStyle) {
  if (segment.usePerFrameImages) {
    _refreshPerFrameSegmentImages(segment)
    _refreshPerFrameOverview(segment)
    return
  }
  if (paletteStyle) {
    segment.layer.setStyle(paletteStyle)
  }
}

/**
 * Rebuild ImageStatic sources so palette changes take effect.
 *
 * @param {Object} segment
 */
function _refreshPerFrameSegmentImages(segment) {
  if (!segment?.frameLayers?.length || !segment.frameLoaderParams?.length) {
    return
  }
  segment.frameLayers.forEach((layer, index) => {
    const params = segment.frameLoaderParams[index]
    if (!params?.imageLoadFunction) {
      return
    }
    const frameSource = new Static({
      imageExtent: params.imageExtent,
      projection: layer.getSource()?.getProjection?.() || undefined,
      imageLoadFunction: params.imageLoadFunction,
      interpolate: params.interpolate !== false,
      url: `seg-frame-${index}-${Date.now()}`,
    })
    layer.setSource(frameSource)
  })
}

/**
 * Show or hide a LABELMAP segment's overview marker for one frame, based on
 * whether the frame's samples contain the segment's label.
 *
 * @param {Object} segment
 * @param {number} index - Frame index in the segment's per-frame arrays
 * @param {Uint8Array|Uint16Array} data - Unmasked frame samples
 */
function _updateLabelmapOverviewFeature(segment, index, data) {
  const label = segment.frameLoaderParams[index].labelmapSegmentNumber
  if (label == null) {
    return
  }
  const hasLabel = data.includes(label)
  const feature = segment.overviewFeatures[index]
  if (feature.get('hasLabel') !== hasLabel) {
    feature.set('hasLabel', hasLabel)
  }
}

/**
 * Update LABELMAP overview markers from frames that are already cached, e.g.
 * frames loaded for another segment of the same SEG.
 *
 * @param {Object} segment
 */
function _syncLabelmapOverviewFeatures(segment) {
  segment.frameLoaderParams.forEach((params, index) => {
    if (params.labelmapSegmentNumber == null) {
      return
    }
    params.frameDataCache
      .get(params.framePath)
      ?.then((data) => {
        _updateLabelmapOverviewFeature(segment, index, data)
      })
      .catch(() => {
        /** The frame loader reports failed loads */
      })
  })
}

/**
 * Give every frame layer of a per-frame segment a source that loads its frame.
 *
 * @param {Object} segment
 * @param {Object} options
 * @param {HTMLElement} options.container - Target element for load events
 * @param {Object} options.projection
 * @param {boolean} options.interpolate
 */
function _installPerFrameSegmentLoaders(
  segment,
  { container, projection, interpolate },
) {
  segment.frameLoaderParams.forEach((loaderParams, index) => {
    const imageLoadFunction = _createPerFrameImageLoadFunction({
      targetElement: container,
      pyramid: loaderParams.pyramid,
      client: loaderParams.client,
      channel: loaderParams.channel,
      labelmapSegmentNumber: loaderParams.labelmapSegmentNumber,
      frameDataCache: loaderParams.frameDataCache,
      nativeSize: loaderParams.nativeSize,
      getPalette: () => ({
        colormap: _getSegmentColormap(segment),
        windowCenter: segment.style.windowCenter || 128,
        windowWidth: segment.style.windowWidth || 256,
      }),
      onFrameData: (data) => {
        _updateLabelmapOverviewFeature(segment, index, data)
      },
    })
    loaderParams.imageLoadFunction = imageLoadFunction
    loaderParams.interpolate = interpolate
    segment.frameLayers[index].setSource(
      new Static({
        imageExtent: loaderParams.imageExtent,
        projection,
        imageLoadFunction,
        interpolate,
        url: `seg-frame-${index}`,
      }),
    )
  })
  segment.hasLoader = true
}

function _getClient(clientMapping, sopClassUID) {
  if (clientMapping[sopClassUID] == null) {
    return clientMapping.default
  }
  return clientMapping[sopClassUID]
}

function _getInteractionBindingCondition(bindings) {
  const BUTTONS = {
    left: 1,
    middle: 4,
    right: 2,
  }

  const { mouseButtons, modifierKey } = bindings

  const _mouseButtonCondition = (event) => {
    /** No mouse button condition set. */
    if (!mouseButtons?.length) {
      return true
    }

    const button = event.pointerEvent
      ? event.pointerEvent.buttons
      : event.originalEvent.buttons

    return mouseButtons.some((mb) => BUTTONS[mb] === button)
  }

  const _modifierKeyCondition = (event) => {
    const pointerEvent = event.pointerEvent
      ? event.pointerEvent
      : event.originalEvent

    if (!modifierKey) {
      /**
       * No modifier key, don't pass if key pressed as other
       * tool may be using this tool.
       */
      return (
        !pointerEvent.altKey &&
        !pointerEvent.metaKey &&
        !pointerEvent.shiftKey &&
        !pointerEvent.ctrlKey
      )
    }

    switch (modifierKey) {
      case 'alt':
        return pointerEvent.altKey === true || pointerEvent.metaKey === true
      case 'shift':
        return pointerEvent.shiftKey === true
      case 'ctrl':
        return pointerEvent.ctrlKey === true
      default:
        /** Invalid modifier key set (ignore requirement as if key not pressed). */
        return (
          !pointerEvent.altKey &&
          !pointerEvent.metaKey &&
          !pointerEvent.shiftKey &&
          !pointerEvent.ctrlKey
        )
    }
  }

  return (event) => {
    return _mouseButtonCondition(event) && _modifierKeyCondition(event)
  }
}

/**
 * Get rotation of image relative to the slide coordinate system.
 *
 * Determines whether image needs to be rotated relative to slide
 * coordinate system based on direction cosines.
 * We want to rotate all images such that the X axis of the slide coordinate
 * system is the vertical axis (ordinate) of the viewport and the Y axis
 * of the slide coordinate system is the horizontal axis (abscissa) of the
 * viewport. Note that this is opposite to the Openlayers coordinate system.
 * There are only planar rotations, since the total pixel matrix is
 * parallel to the slide surface. Here, we further assume that rows and
 * columns of total pixel matrix are parallel to the borders of the slide,
 * i.e. the X and Y axes of the slide coordinate system.
 *
 * The row direction (left to right) of the Total Pixel Matrix
 * is defined by the first three Image Orientation Slide values.
 * The three values specify how the direction changes from the last pixel
 * to the first pixel in the row along each of the three axes of the
 * slide coordinate system (X, Y, Z), i.e. it express in which direction one
 * is moving in the slide coordinate system when the COLUMN index changes.
 * The column direction (top to bottom) of the Total Pixel Matrix
 * is defined by the second three Image Orientation Slide values.
 * The three values specify how the direction changes from the last pixel
 * to the first pixel in the column along each of the three axes of the
 * slide coordinate system (X, Y, Z), i.e. it express in which direction one
 * is moving in the slide coordinate system when the ROW index changes.
 *
 * @param {metadata.VLWholeSlideMicroscopyImage} metadata - Metadata of a DICOM
 * VL Whole Slide Microscopy Image instance
 *
 * @returns {number} Rotation in radians
 *
 * @private
 */
function _getRotation(metadata) {
  // Angle with respect to the reference orientation
  const angle = computeRotation({
    orientation: metadata.ImageOrientationSlide,
  })
  // We want the slide oriented horizontally with the label on the right side
  const correction = 90 * (Math.PI / 180)
  return angle + correction
}

/**
 * Map style options to OpenLayers style.
 *
 * @param {Object} styleOptions - Style options
 * @param {Object} styleOptions.stroke - Style options for the outline of the geometry
 * @param {number[]} styleOptions.stroke.color - RGBA color of the outline
 * @param {number} styleOptions.stroke.width - Width of the outline
 * @param {Object} styleOptions.fill - Style options for body the geometry
 * @param {number[]} styleOptions.fill.color - RGBA color of the body
 * @param {Object} styleOptions.image - Style options for image
 * @return {Style} OpenLayers style
 *
 * @private
 */
function _getOpenLayersStyle(styleOptions) {
  const style = new Style()

  if ('stroke' in styleOptions) {
    const strokeOptions = {
      color: styleOptions.stroke.color,
      width: styleOptions.stroke.width,
    }
    const stroke = new Stroke(strokeOptions)
    style.setStroke(stroke)
  }

  if ('fill' in styleOptions) {
    const fillOptions = {
      color: styleOptions.fill.color,
    }
    const fill = new Fill(fillOptions)
    style.setFill(fill)
  }

  if ('image' in styleOptions) {
    const { image } = styleOptions

    if (image.circle) {
      const options = {
        radius: image.circle.radius,
        stroke: new Stroke(image.circle.stroke),
        fill: new Fill(image.circle.fill),
      }
      const circle = new Circle(options)
      style.setImage(circle)
    }

    if (image.icon) {
      const icon = new Icon(image.icon)
      style.setImage(icon)
    }
  }

  return style
}

/**
 * Style function for the Draw interaction overlay. OpenLayers sketches use
 * Point (vertices), LineString, and Polygon features; a single Style object
 * often only paints one of those, so we mirror createEditingStyle() with the
 * caller's stroke / fill / vertex colors.
 *
 * @param {Object} styleOptions
 * @returns {function}
 *
 * @private
 */
function _getOpenLayersDrawStyle(styleOptions) {
  const strokeColor = styleOptions?.stroke?.color ?? '#3399CC'
  const strokeWidth = styleOptions?.stroke?.width ?? 2
  const fillColor = styleOptions?.fill?.color ?? [255, 255, 255, 0.2]
  const vertexRadius =
    styleOptions?.image?.circle?.radius ?? Math.max(5 - strokeWidth, 1)
  const vertexStroke = styleOptions?.image?.circle?.stroke ?? {
    color: strokeColor,
    width: strokeWidth,
  }
  const vertexFill = styleOptions?.image?.circle?.fill ?? {
    color: strokeColor,
  }

  const stroke = new Stroke({ color: strokeColor, width: strokeWidth })
  const fill = new Fill({ color: fillColor })
  const vertex = new Circle({
    radius: vertexRadius,
    stroke: new Stroke(vertexStroke),
    fill: new Fill(vertexFill),
  })

  const byType = {
    Point: [new Style({ image: vertex, zIndex: Infinity })],
    MultiPoint: [new Style({ image: vertex, zIndex: Infinity })],
    LineString: [new Style({ stroke })],
    MultiLineString: [new Style({ stroke })],
    Polygon: [new Style({ stroke, fill })],
    MultiPolygon: [new Style({ stroke, fill })],
    Circle: [new Style({ stroke, fill })],
    GeometryCollection: [
      new Style({ stroke, fill }),
      new Style({ image: vertex }),
    ],
  }

  return (feature) => {
    const type = feature.getGeometry()?.getType()
    return byType[type] ?? byType.Polygon
  }
}

/**
 * Add ROI properties to feature in a safe way
 *
 * @param {Object} feature - The feature instance that represents the ROI
 * @param {Object} properties -Valid ROI properties
 * @param {Object} properties.measurements - ROI measurements
 * @param {Object} properties.evaluations - ROI evaluations
 * @param {Object} properties.label - ROI label
 * @param {Object} properties.marker - ROI marker (this is used while we don't have presentation states)
 * @param {boolean} optSilent - Opt silent update
 *
 * @private
 */
function _addROIPropertiesToFeature(feature, properties, optSilent) {
  const { Label, Measurements, Evaluations, Marker } = Enums.InternalProperties

  if (properties[Label]) {
    feature.set(Label, properties[Label], optSilent)
  }

  if (properties[Measurements]) {
    feature.set(Measurements, properties[Measurements], optSilent)
  }

  if (properties[Evaluations]) {
    feature.set(Evaluations, properties[Evaluations], optSilent)
  }

  if (properties[Marker]) {
    feature.set(Marker, properties[Marker], optSilent)
  }
}

/**
 * Wire measurements and qualitative evaluations to generate content items
 * based on OpenLayers feature properties and geometry.
 *
 * @param {Object} map - The map instance
 * @param {Object} feature - The feature instance
 * @param {Object} pyramid - The pyramid metadata
 * @param {number[][]} affine - 3x3 affine transformation matrix
 * @returns {void}
 *
 * @private
 */
function _wireMeasurementsAndQualitativeEvaluationsEvents(
  map,
  feature,
  pyramid,
  affine,
  getMeasurementUnit,
) {
  /**
   * DRAW_START and addROI can both see the same feature; wire listeners once.
   */
  if (feature.get(Enums.InternalProperties.MeasurementsWired)) {
    _updateFeatureMeasurements(
      map,
      feature,
      pyramid,
      affine,
      getMeasurementUnit,
    )
    _updateFeatureEvaluations(feature)
    return
  }
  feature.set(Enums.InternalProperties.MeasurementsWired, true, true)

  /**
   * Update feature measurement properties first and then measurements
   */
  _updateFeatureMeasurements(map, feature, pyramid, affine, getMeasurementUnit)
  feature.on(Enums.FeatureEvents.CHANGE, (event) => {
    _updateFeatureMeasurements(
      map,
      event.target,
      pyramid,
      affine,
      getMeasurementUnit,
    )
  })

  /**
   * Update feature evaluations
   */
  _updateFeatureEvaluations(feature)
  feature.on(Enums.FeatureEvents.PROPERTY_CHANGE, (event) =>
    _updateFeatureEvaluations(event.target),
  )
}

/**
 * Update feature evaluations from its properties
 *
 * @param {Feature} feature
 * @returns {void}
 *
 * @private
 */
function _updateFeatureEvaluations(feature) {
  const evaluations = feature.get(Enums.InternalProperties.Evaluations) || []
  const label = feature.get(Enums.InternalProperties.Label)

  if (!label) return

  const evaluation = new dcmjs.sr.valueTypes.TextContentItem({
    name: new dcmjs.sr.coding.CodedConcept({
      value: '112039',
      meaning: 'Tracking Identifier',
      schemeDesignator: 'DCM',
    }),
    value: label,
    relationshipType: Enums.RelationshipTypes.HAS_OBS_CONTEXT,
  })

  const index = evaluations.findIndex((e) => doContentItemsMatch(e, evaluation))

  if (index > -1) {
    evaluations[index] = evaluation
  } else {
    evaluations.push(evaluation)
  }

  feature.set(Enums.InternalProperties.Evaluations, evaluations)
}

/**
 * Generate feature measurements from its measurement properties
 *
 * @param {Object} map - The map instance
 * @param {Object} feature - The feature instance
 * @param {Object} pyramid - The pyramid metadata
 * @returns {void}
 *
 * @private
 */
function _updateFeatureMeasurements(
  map,
  feature,
  pyramid,
  affine,
  getMeasurementUnit,
) {
  if (
    Enums.Markup.Measurement !== feature.get(Enums.InternalProperties.Markup)
  ) {
    return
  }

  const measurements = feature.get(Enums.InternalProperties.Measurements) || []
  const area = _getFeatureArea(feature, pyramid, affine)
  const length = _getFeatureLength(feature, pyramid, affine)

  if (area == null && length == null) {
    return
  }

  const unitSuffixToMeaningMap = {
    μm: 'micrometer',
    μm2: 'square micrometer',
    mm: 'millimeter',
    mm2: 'square millimeter',
    m: 'meters',
    m2: 'square meters',
    km: 'kilometers',
    km2: 'square kilometers',
  }

  let measurement
  const view = map.getView()
  const preferredUnit =
    typeof getMeasurementUnit === 'function'
      ? getMeasurementUnit()
      : getMeasurementUnit
  const unitSuffix = _getUnitSuffix(view, preferredUnit)

  if (area != null) {
    const unitCodedConceptValue = `${unitSuffix}2`
    const unitCodedConceptMeaning =
      unitSuffixToMeaningMap[unitCodedConceptValue] ??
      unitSuffixToMeaningMap[unitSuffix]
    measurement = new dcmjs.sr.valueTypes.NumContentItem({
      name: new dcmjs.sr.coding.CodedConcept({
        meaning: 'Area',
        value: '42798000',
        schemeDesignator: 'SCT',
      }),
      value: _convertAreaFromMm(area, unitSuffix),
      unit: new dcmjs.sr.coding.CodedConcept({
        value: unitCodedConceptValue,
        meaning: unitCodedConceptMeaning,
        schemeDesignator: 'SCT',
      }),
    })
  }

  if (length != null) {
    const unitCodedConceptValue = unitSuffix
    const unitCodedConceptMeaning = unitSuffixToMeaningMap[unitSuffix]
    measurement = new dcmjs.sr.valueTypes.NumContentItem({
      name: new dcmjs.sr.coding.CodedConcept({
        meaning: 'Length',
        value: '410668003',
        schemeDesignator: 'SCT',
      }),
      value: _convertLengthFromMm(length, unitSuffix),
      unit: new dcmjs.sr.coding.CodedConcept({
        value: unitCodedConceptValue,
        meaning: unitCodedConceptMeaning,
        schemeDesignator: 'SCT',
      }),
    })
  }

  if (measurement) {
    const index = measurements.findIndex((m) =>
      doContentItemsMatch(m, measurement),
    )

    if (index > -1) {
      measurements[index] = measurement
    } else {
      measurements.push(measurement)
    }

    feature.set(Enums.InternalProperties.Measurements, measurements)
  }
}

/**
 * Updates the style of a feature.
 *
 * @param {Object} styleOptions - Style options
 * @param {Object} styleOptions.stroke - Style options for the outline of the geometry
 * @param {number[]} styleOptions.stroke.color - RGBA color of the outline
 * @param {number} styleOptions.stroke.width - Width of the outline
 * @param {Object} styleOptions.fill - Style options for body the geometry
 * @param {number[]} styleOptions.fill.color - RGBA color of the body
 * @param {Object} styleOptions.image - Style options for image
 *
 * @private
 */
function _setFeatureStyle(feature, styleOptions) {
  if (styleOptions !== undefined) {
    const style = _getOpenLayersStyle(styleOptions)
    feature.setStyle(style)

    /**
     * styleOptions is used internally by internal styled components like markers.
     * This allows them to take priority over styling since OpenLayers swaps the styles
     * completely in case of a setStyle happens.
     */
    feature.set(Enums.InternalProperties.StyleOptions, styleOptions)
  }
}

/**
 * Build OpenLayers style expression for coloring a WebGL TileLayer.
 *
 * @param {Object} styleOptions - Style options
 * @param {number} styleOptions.windowCenter - Center of the window used for contrast stretching
 * @param {number} styleOptions.windowWidth - Width of the window used for contrast stretching
 * @param {number[][]} styleOptions.colormap - RGB color triplets
 *
 * @returns {Object} color style expression and corresponding variables
 *
 * @private
 */
function _getColorPaletteStyleForTileLayer({
  windowCenter,
  windowWidth,
  colormap,
}) {
  /*
   * The Palette Color Lookup Table applies to the index values in the range
   * [0, n] that are obtained by scaling stored pixel values between the lower
   * and upper value of interest (VOI) defined by the window center and width.
   */
  const minIndexValue = 0
  const maxIndexValue = colormap.length - 1
  const indexExpression = [
    'clamp',
    [
      '+',
      [
        '*',
        [
          '+',
          [
            '/',
            ['-', ['band', 1], ['-', ['var', 'windowCenter'], 0.5]],
            ['-', ['var', 'windowWidth'], 1],
          ],
          0.5,
        ],
        ['-', maxIndexValue, minIndexValue],
      ],
      minIndexValue,
    ],
    minIndexValue,
    maxIndexValue,
  ]

  const expression = ['palette', indexExpression, colormap]

  const variables = {
    windowCenter,
    windowWidth,
  }

  return { color: expression, variables }
}

/**
 * Build OpenLayers style expression for coloring a WebGL TileLayer.
 *
 * @param {Object} styleOptions - Style options
 * @param {number} styleOptions.windowCenter - Center of the window used for contrast stretching
 * @param {number} styleOptions.windowWidth - Width of the window used for contrast stretching
 * @param {number[][]} styleOptions.colormap - RGB color triplets
 *
 * @returns {Object} color style expression and corresponding variables
 *
 * @private
 */
function _getColorPaletteStyleForParametricMappingTileLayer({
  windowCenter,
  windowWidth,
  colormap,
}) {
  /*
   * The Palette Color Lookup Table applies to the index values in the range
   * [0, n] that are obtained by scaling stored pixel values between the lower
   * and upper value of interest (VOI) defined by the window center and width.
   */
  const minIndexValue = 0
  const maxIndexValue = colormap.length - 1

  // Calculate the actual data range
  const minDataValue = windowCenter - windowWidth / 2
  const maxDataValue = windowCenter + windowWidth / 2

  const indexExpression = [
    'clamp',
    [
      'round',
      [
        '+',
        [
          '*',
          [
            '/',
            ['-', ['band', 1], minDataValue],
            ['-', maxDataValue, minDataValue],
          ],
          maxIndexValue,
        ],
        minIndexValue,
      ],
    ],
    minIndexValue,
    maxIndexValue,
  ]

  const expression = ['palette', indexExpression, colormap]

  const variables = {
    windowCenter,
    windowWidth,
  }

  return { color: expression, variables }
}

/**
 * Build OpenLayers style expression for coloring a WebGL TileLayer.
 *
 * @param {Object} styleOptions - Style options
 * @param {number} styleOptions.windowCenter - Center of the window used for contrast stretching
 * @param {number} styleOptions.windowWidth - Width of the window used for contrast stretching
 * @param {number[]} styleOptions.color - RGB color triplet
 *
 * @returns {Object} color style expression and corresponding variables
 *
 * @private
 */
function _getColorInterpolationStyleForTileLayer({
  windowCenter,
  windowWidth,
  color,
}) {
  /*
   * If no Palette Color Lookup Table is available, don't create one
   * but let WebGL interpolate colors for improved performance.
   */
  const expression = [
    'interpolate',
    ['linear'],
    [
      '+',
      [
        '/',
        ['-', ['band', 1], ['var', 'windowCenter']],
        ['var', 'windowWidth'],
      ],
      0.5,
    ],
    0,
    [0, 0, 0, 1],
    1,
    ['color', ['var', 'red'], ['var', 'green'], ['var', 'blue'], 1],
  ]

  const variables = {
    red: color[0],
    green: color[1],
    blue: color[2],
    windowCenter,
    windowWidth,
  }

  return { color: expression, variables }
}

const _errorInterceptor = Symbol('errorInterceptor')
const _retrievedBulkdata = Symbol('retrievedBulkdata')
const _affine = Symbol.for('affine')
const _affineInverse = Symbol('affineInverse')
const _annotationManager = Symbol('annotationManager')
const _annotationGroups = Symbol('annotationGroups')
const _areIccProfilesFetched = Symbol('areIccProfilesFetched')
const _clients = Symbol('clients')
const _controls = Symbol('controls')
const _drawingLayer = Symbol('drawingLayer')
const _drawingSource = Symbol('drawingSource')
const _features = Symbol('features')
const _imageLayer = Symbol('imageLayer')
const _interactions = Symbol.for('interactions')
const _map = Symbol.for('map')
const _mappings = Symbol('mappings')
const _metadata = Symbol('metadata')
const _opticalPaths = Symbol('opticalPaths')
const _options = Symbol('options')
const _overlays = Symbol('overlays')
const _overviewMap = Symbol('overviewMap')
const _projection = Symbol('projection')
const _pyramid = Symbol('pyramid')
const _segments = Symbol('segments')
const _rotation = Symbol('rotation')
const _tileGrid = Symbol('tileGrid')
const _updateOverviewMapSize = Symbol('updateOverviewMapSize')
const _annotationOptions = Symbol('annotationOptions')
const _isICCProfilesEnabled = Symbol('isICCProfilesEnabled')
const _iccOutputType = Symbol('iccOutputType')
const _iccProfiles = Symbol('iccProfiles')
const _container = Symbol('container')
const _highResSources = Symbol('highResSources')
const _pointsSources = Symbol('pointsSources')
const _clustersSources = Symbol('clustersSources')
const _segmentationInterpolate = Symbol('segmentationInterpolate')
const _parametricMapInterpolate = Symbol('parametricMapInterpolate')
const _mapViewResolutions = Symbol('mapViewResolutions')
const _paletteDisplayGammaCorrectionEnabled = Symbol(
  'paletteDisplayGammaCorrectionEnabled',
)
const _derivedLegendCollapsed = Symbol('derivedLegendCollapsed')
const _unsubscribeDisplayColorSpace = Symbol('unsubscribeDisplayColorSpace')
/** Set when {@link VolumeImageViewer#cleanup} runs; guards in-flight async work */
const _isCleanedUp = Symbol('isCleanedUp')
/** Whether this instance currently holds a webWorkerManager.retain() */
const _workersRetained = Symbol('workersRetained')
/** OpenLayers keys from {@link VolumeImageViewer#_setupMapEventListeners} */
const _mapListenerKeys = Symbol('mapListenerKeys')
/** OpenLayers keys from {@link VolumeImageViewer#_setupDrawingSourceEventListeners} */
const _drawingSourceListenerKeys = Symbol('drawingSourceListenerKeys')
/** One-shot bulk-annotation singleclick handler key */
const _bulkAnnotationSelectKey = Symbol('bulkAnnotationSelectKey')
/** Bound `window.*` debug hooks installed by {@link VolumeImageViewer#render} */
const _windowDebugHooks = Symbol('windowDebugHooks')
/** Teardown for the overview collapse button DOM listener */
const _overviewCollapseCleanup = Symbol('overviewCollapseCleanup')
const _imageFilter = Symbol('imageFilter')
const _imageFilterElement = Symbol('imageFilterElement')
const _viewChangeFrame = Symbol('viewChangeFrame')

/** Last filter set on each canvas, since browsers may normalize style.filter */
const _canvasFilters = new WeakMap()

/**
 * Set the CSS filter of a canvas if it differs.
 *
 * A canvas is left alone until a filter is set, so that filters applications
 * set on the canvases themselves (e.g. Cornerstone3D on `.ol-layers canvas`)
 * are kept unless {@link viewer.VolumeImageViewer#setImageColorMatrix} is used.
 *
 * @param {HTMLCanvasElement} canvas - Canvas
 * @param {string} filter - CSS filter, empty for none
 * @private
 */
const _setCanvasFilter = (canvas, filter) => {
  if (canvas?.style == null) {
    return
  }
  const current = _canvasFilters.get(canvas)
  if (current === filter || (current === undefined && filter === '')) {
    return
  }
  /** Remember the value set, browsers may normalize style.filter */
  _canvasFilters.set(canvas, filter)
  canvas.style.filter = filter
}

const _svgNamespace = 'http://www.w3.org/2000/svg'
/** Makes the ids of the SVG filters of all viewers unique */
let _imageFilterCount = 0

/**
 * Hidden SVG element with a color matrix filter.
 *
 * @returns {SVGSVGElement} Element, whose filter has the id `dataset.filterId`
 * @private
 */
const _createColorMatrixFilterElement = () => {
  _imageFilterCount += 1
  const id = `dicom-microscopy-viewer-image-filter-${_imageFilterCount}`
  const svg = document.createElementNS(_svgNamespace, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  svg.dataset.filterId = id
  const filter = document.createElementNS(_svgNamespace, 'filter')
  filter.setAttribute('id', id)
  const colorMatrix = document.createElementNS(_svgNamespace, 'feColorMatrix')
  colorMatrix.setAttribute('type', 'matrix')
  filter.appendChild(colorMatrix)
  svg.appendChild(filter)
  return svg
}

/**
 * Whether a value is a pair of finite numbers, e.g. slide coordinates.
 *
 * @private
 */
const _isFinitePair = (value) =>
  Array.isArray(value) &&
  value.length >= 2 &&
  Number.isFinite(value[0]) &&
  Number.isFinite(value[1])

/**
 * Angle in the range (-π, π].
 *
 * @param {number} angle - Angle in radians
 * @returns {number} Equivalent angle
 * @private
 */
const _normalizeAngle = (angle) => {
  const normalized = Math.atan2(Math.sin(angle), Math.cos(angle))
  return normalized === -Math.PI ? Math.PI : normalized
}

/**
 * Interactive viewer for DICOM VL Whole Slide Microscopy Image instances
 * with Image Type VOLUME.
 *
 * @class
 * @memberof viewer
 */
class VolumeImageViewer {
  /**
   * Create a viewer instance for displaying VOLUME images.
   *
   * @param {Object} options
   * @param {metadata.VLWholeSlideMicroscopyImage[]} options.metadata -
   * Metadata of DICOM VL Whole Slide Microscopy Image instances that should be
   * diplayed.
   * @param {Object} [options.client] - A DICOMwebClient instance for search for
   * and retrieve data from an origin server over HTTP
   * @param {Object} [options.clientMapping] - Mapping of SOP Class UIDs to
   * DICOMwebClient instances to search for and retrieve data from different
   * origin servers, depending on the type of DICOM object. Using a mapping can
   * be usedful, for example, if images, image annotations, or image analysis
   * results are stored in different archives.
   * @param {boolean} [options.preload=false] - Whether the next coarser
   * resolution level should be preloaded; a positive number also turns it on
   * @param {string[]} [options.controls=[]] - Names of viewer control elements
   * that should be included in the viewport
   * @param {boolean} [options.debug=false] - Whether debug features should be
   * turned on (e.g., display of tile boundaries). When true, also enables
   * verbose library logging at DEBUG level unless `options.logger` is set.
   * @param {object} [options.logger] - Global logging override applied at
   * construction time (affects all viewers and workers). Host apps should
   * prefer {@link setLogLevel} at startup instead.
   * @param {string} [options.logger.level] - DEBUG, LOG, WARN, ERROR, or NONE
   * @param {number} [options.tilesCacheSize] - Number of tiles that each layer
   * should cache to avoid repeated retrieval from the DICOMweb server. By
   * default 1000, or fewer for large tiles so that a layer's cache takes about
   * 1 GiB (128 tiles of 1024 x 1024 pixels). A cache exceeds this number, set or
   * default, while the view and the tiles loaded ahead of it need more tiles
   * @param {number[]} [options.primaryColor=[255, 234, 0]] - Primary color of
   * the application
   * @param {number[]} [options.highlightColor=[140, 184, 198]] - Color that
   * should be used to highlight things that get selected by the user
   * @param {object} [options.annotationOptions] - Annotation options
   * @param {number} [options.annotationOptions.clusteringPixelSizeThreshold=0.001] -
   * Pixel size threshold in millimeters. When the current pixel size is smaller
   * than or equal to this threshold, clustering is disabled (high resolution mode).
   * Defaults to 0.001 (clustering enabled by default). Set to undefined to always
   * use the high-resolution layer (disable clustering).
   * @param {errorInterceptor} [options.errorInterceptor] - Callback for
   * intercepting errors
   * @param {number[]} [options.mapViewResolutions] Map's view list of
   * resolutions.
   * @param {boolean} [options.useTileGridResolutions=true] If false,
   * zoom will not be limited and the image will fit the viewport extent (no clipping).
   * Note: This option will be ignored if there are no thumbnail images available or its just one image.
   * If you set skipThumbnails to true, this option is not needed.
   * @param {boolean} [options.skipThumbnails=false] If true, thumbnail images will not be loaded as part of the pyramid.
   * @param {boolean} [options.paletteDisplayGammaCorrection=true] If true, palette
   * color lookup applies display gamma compensation (~sRGB). Set false for linear mapping.
   * @param {boolean} [options.showDerivedLegend=true] When false, skip the
   * in-viewport SEG/PM color legend overlay so hosts can render their own UI.
   */
  constructor(options) {
    this[_options] = options
    this[_imageFilter] = ''
    this[_retrievedBulkdata] = {}
    this[_annotationOptions] = {}
    this[_clients] = {}
    this[_errorInterceptor] = options.errorInterceptor || ((error) => error)
    this[_isICCProfilesEnabled] = true
    this[_iccOutputType] = new Observable('srgb')
    this[_container] = null
    this[_isCleanedUp] = false
    this[_clients] = {}
    this[_iccProfiles] = []
    this[_highResSources] = {}
    this[_pointsSources] = {}
    this[_clustersSources] = {}
    this[_segmentationInterpolate] = false
    this[_parametricMapInterpolate] = true
    this[_paletteDisplayGammaCorrectionEnabled] =
      options.paletteDisplayGammaCorrection !== false
    if (this[_options].showDerivedLegend == null) {
      this[_options].showDerivedLegend = true
    }
    this[_workersRetained] = false

    this._onBulkAnnotationsFeaturesLoadStart =
      this._onBulkAnnotationsFeaturesLoadStart.bind(this)
    this._onBulkAnnotationsFeaturesLoadEnd =
      this._onBulkAnnotationsFeaturesLoadEnd.bind(this)
    this._onBulkAnnotationsFeaturesLoadError =
      this._onBulkAnnotationsFeaturesLoadError.bind(this)

    this[_mapListenerKeys] = []
    this[_drawingSourceListenerKeys] = []
    this[_bulkAnnotationSelectKey] = undefined
    this[_windowDebugHooks] = undefined
    this[_overviewCollapseCleanup] = undefined

    this.segmentOverlay = new Overlay({
      element: document.createElement('div'),
      offset: [7, 5],
    })
    /** Collapsed state for the in-viewport fractional/mapping legend. */
    this[_derivedLegendCollapsed] = false

    if (this[_options].client) {
      this[_clients].default = this[_options].client
    } else {
      if (this[_options].clientMapping == null) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Either option "client" or option "clientMapping" must be provided .',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (!(typeof this[_options].clientMapping === 'object')) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Option "clientMapping" must be an object.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (this[_options].clientMapping.default == null) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Option "clientMapping" must contain "default" key.',
        )
        throw this[_options].errorInterceptor(error)
      }

      for (const key in this[_options].clientMapping) {
        this[_clients][key] = this[_options].clientMapping[key]
      }
    }

    if (this[_options].skipThumbnails == null) {
      this[_options].skipThumbnails = false
    }

    if (this[_options].annotationOptions) {
      this[_annotationOptions] = this[_options].annotationOptions
    }

    if (this[_annotationOptions].clusteringPixelSizeThreshold === undefined) {
      this[_annotationOptions].clusteringPixelSizeThreshold = 0.001
    }

    if (this[_options].errorInterceptor == null) {
      this[_options].errorInterceptor = (error) => error
    }

    if (this[_options].useTileGridResolutions == null) {
      this[_options].useTileGridResolutions = true
    }

    /**
     * Strict boolean semantics: only a literal `true` enables debug, so that
     * e.g. `debug: false` does not flip the global log level to DEBUG.
     */
    this[_options].debug = this[_options].debug === true

    applyViewerOptions(this[_options])

    /**
     * Only `true`, or a positive number of levels, turns preloading on, so
     * that `preload: false` keeps it off
     */
    const { preload } = this[_options]
    this[_options].preload =
      preload === true || (Number.isFinite(preload) && preload > 0)

    if (this[_options].controls == null) {
      this[_options].controls = []
    }
    this[_options].controls = new Set(this[_options].controls)

    if (this[_options].primaryColor == null) {
      this[_options].primaryColor = [255, 234, 0]
    }

    if (this[_options].highlightColor == null) {
      this[_options].highlightColor = [140, 184, 198]
    }

    // Collection of Openlayers "TileLayer" instances
    this[_segments] = {}
    this[_mappings] = {}
    this[_annotationGroups] = {}
    this[_areIccProfilesFetched] = false

    // Collection of Openlayers "Feature" instances
    this[_features] = new Collection([], { unique: true })

    // Add unique identifier to each created "Feature" instance
    this[_features].on('add', (e) => {
      // The ID may have already been set when drawn. However, features could
      // have also been added without a draw event.
      if (e.element.getId() === undefined) {
        e.element.setId(_generateUID())
      }

      this[_annotationManager].onAdd(e.element)
    })

    this[_features].on('remove', (e) => {
      this[_annotationManager].onRemove(e.element)
    })

    if (this[_options].metadata.constructor.name !== 'Array') {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Input metadata must be an array.',
      )
      throw this[_options].errorInterceptor(error)
    }

    if (this[_options].metadata.length === 0) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Input metadata array is empty.',
      )
      throw this[_options].errorInterceptor(error)
    }

    if (this[_options].metadata.some((item) => typeof item !== 'object')) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Input metadata must be an array of objects.',
      )
      throw this[_options].errorInterceptor(error)
    }

    const ImageFlavors = {
      VOLUME: 'VOLUME',
      LABEL: 'LABEL',
      OVERVIEW: 'OVERVIEW',
      THUMBNAIL: 'THUMBNAIL',
    }

    let groupedImages
    try {
      groupedImages = _groupVolumeImages({
        metadata: this[_options].metadata,
        skipThumbnails: this[_options].skipThumbnails,
      })
    } catch (error) {
      if (error instanceof CustomError) {
        throw this[_options].errorInterceptor(error)
      }
      throw error
    }
    const {
      colorImageInformation,
      colorOpticalPathIdentifiers,
      monochromeImageInformation,
      monochromeOpticalPathIdentifiers,
    } = groupedImages
    this[_metadata] = groupedImages.metadata
    const numChannels = monochromeOpticalPathIdentifiers.length

    /*
     * For blending we have to make some assumptions
     * 1) all channels should have the same origins, resolutions, grid sizes,
     *    tile sizes and pixel spacings (i.e. same TileGrid).
     *    These are arrays with number of element equal the number of pyramid
     *    levels. All channels shall have the same number of levels.
     * 2) given (1), we calculcate the tileGrid, projection and rotation objects
     *    using the metadata of the first channel and subsequently apply them to
     *    all the other channels.
     * 3) If the parameters in (1) are different, it means that we would have to
     *    perfom registration, which (at least for now) is out of scope.
     */
    if (numChannels > 0) {
      const opticalPathIdentifier = monochromeOpticalPathIdentifiers[0]
      const info = monochromeImageInformation[opticalPathIdentifier]
      this[_pyramid] = _computeImagePyramid({ metadata: info.metadata })
    } else {
      const opticalPathIdentifier = colorOpticalPathIdentifiers[0]
      const info = colorImageInformation[opticalPathIdentifier]
      this[_pyramid] = _computeImagePyramid({ metadata: info.metadata })
    }

    const transforms = _computePyramidTransforms(this[_pyramid])
    this[_affine] = transforms.affine
    this[_affineInverse] = transforms.affineInverse

    this[_rotation] = _getRotation(this[_pyramid].metadata[0])

    /*
     * Specify projection to prevent default automatic projection
     * with the default Mercator projection.
     */
    this[_projection] = new Projection({
      code: 'DICOM',
      units: 'm',
      global: true,
      extent: this[_pyramid].extent,
      getPointResolution: (pixelRes, _point) => {
        /*
         * DICOM Pixel Spacing has millimeter unit while the projection has
         * meter unit.
         */
        const spacing = getPixelSpacing(
          this[_pyramid].metadata[this[_pyramid].metadata.length - 1],
        )[0]
        return (pixelRes * spacing) / 10 ** 3
      },
    })

    /*
     * We need to specify the tile grid, since DICOM allows tiles to
     * have different sizes at each resolution level and a different zoom
     * factor between individual levels.
     */
    this[_tileGrid] = new TileGrid({
      extent: this[_pyramid].extent,
      origins: this[_pyramid].origins,
      resolutions: this[_pyramid].resolutions,
      sizes: this[_pyramid].gridSizes,
      tileSizes: this[_pyramid].tileSizes,
    })

    this[_mapViewResolutions] =
      this[_options].useTileGridResolutions === false ||
      this[_options].skipThumbnails === true
        ? undefined
        : this[_tileGrid].getResolutions()

    /**
     * If there are no thumbnail images, dont use any resolutions so we can create a thumbnail image by
     * loading the the tiles of the lowest resolution and show the entire extent.
     * Using resolutions will cause the viewer to clip the image to the extent of the viewport. This is
     * not what we want for a thumbnail image.
     */
    if (
      !this[_metadata].find(
        (image) => image.ImageType[2] === ImageFlavors.THUMBNAIL,
      ) &&
      this[_metadata].length > 1
    ) {
      this[_mapViewResolutions] = undefined
    }

    if (has(this[_options], 'mapViewResolutions')) {
      this[_mapViewResolutions] = this[_options].mapViewResolutions
    }

    const view = new View({
      center: getCenter(this[_pyramid].extent),
      projection: this[_projection],
      rotation: this[_rotation],
      constrainOnlyCenter: false,
      resolutions: this[_mapViewResolutions],
      smoothResolutionConstraint: true,
      showFullExtent: true,
      extent: this[_pyramid].extent,
    })

    this[_iccOutputType] = detectDisplayColorSpace()
    const layers = []
    const overviewLayers = []
    this[_opticalPaths] = {}
    if (numChannels > 0) {
      for (const opticalPathIdentifier in monochromeImageInformation) {
        const info = monochromeImageInformation[opticalPathIdentifier]
        const pyramid = _computeImagePyramid({ metadata: info.metadata })
        logger.info(`channel "${opticalPathIdentifier}"`, pyramid)
        const bitsAllocated = info.metadata[0].BitsAllocated
        const minStoredValue = 0
        const maxStoredValue = 2 ** bitsAllocated - 1

        let paletteColorLookupTable
        if (info.opticalPath.PaletteColorLookupTableSequence) {
          const item = info.opticalPath.PaletteColorLookupTableSequence[0]
          /*
           * TODO: If the LUT Data are large, the elements may be bulkdata and
           * then have to be retrieved separately. However, for optical paths
           * they are typically communicated as Segmented LUT Data and thus
           * relatively small.
           */
          paletteColorLookupTable = new PaletteColorLookupTable({
            uid: item.PaletteColorLookupTableUID,
            redDescriptor: item.RedPaletteColorLookupTableDescriptor,
            greenDescriptor: item.GreenPaletteColorLookupTableDescriptor,
            blueDescriptor: item.BluePaletteColorLookupTableDescriptor,
            redData: item.RedPaletteColorLookupTableData,
            greenData: item.GreenPaletteColorLookupTableData,
            blueData: item.BluePaletteColorLookupTableData,
            redSegmentedData: item.SegmentedRedPaletteColorLookupTableData,
            greenSegmentedData: item.SegmentedGreenPaletteColorLookupTableData,
            blueSegmentedData: item.SegmentedBluePaletteColorLookupTableData,
            applyDisplayGammaCorrection:
              this[_paletteDisplayGammaCorrectionEnabled],
          })
        }

        const defaultOpticalPathStyle = {
          opacity: 1,
          limitValues: [minStoredValue, maxStoredValue],
        }
        if (paletteColorLookupTable) {
          defaultOpticalPathStyle.paletteColorLookupTable =
            paletteColorLookupTable
        } else {
          defaultOpticalPathStyle.color = [255, 255, 255]
        }

        const opticalPath = {
          opticalPathIdentifier,
          opticalPath: _createOpticalPath({
            identifier: opticalPathIdentifier,
            opticalPathItem: info.opticalPath,
            pyramid,
            isMonochromatic: true,
          }),
          pyramid,
          style: { ...defaultOpticalPathStyle },
          defaultStyle: defaultOpticalPathStyle,
          bitsAllocated,
          minStoredValue,
          maxStoredValue,
          loaderParams: {
            pyramid,
            client: _getClient(
              this[_clients],
              Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
            ),
            channel: opticalPathIdentifier,
          },
          hasLoader: false,
        }

        const areImagePyramidsEqual = _areImagePyramidsEqual(
          opticalPath.pyramid,
          this[_pyramid],
        )
        if (!areImagePyramidsEqual) {
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `Pyramid of optical path "${opticalPathIdentifier}" ` +
              'is different from reference pyramid.',
            errorCodes.INCONSISTENT_PYRAMIDS,
          )
          throw this[_options].errorInterceptor(error)
        }

        const source = new DataTileSource({
          tileGrid: this[_tileGrid],
          projection: this[_projection],
          wrapX: false,
          transition: 0,
          bandCount: 1,
        })
        source.on('tileloaderror', (event) => {
          logger.error(
            `error loading tile of optical path "${opticalPathIdentifier}"`,
            event.tile?.error_?.message || event,
          )
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `error loading tile of optical path "${opticalPathIdentifier}": ${event.tile?.error_?.message || event.message}`,
          )
          this[_options].errorInterceptor(error)
        })

        const [windowCenter, windowWidth] = createWindow(
          opticalPath.style.limitValues[0],
          opticalPath.style.limitValues[1],
        )

        let layerStyle
        if (opticalPath.style.paletteColorLookupTable) {
          layerStyle = _getColorPaletteStyleForTileLayer({
            windowCenter,
            windowWidth,
            colormap: opticalPath.style.paletteColorLookupTable.data,
          })
        } else {
          layerStyle = _getColorInterpolationStyleForTileLayer({
            windowCenter,
            windowWidth,
            color: opticalPath.style.color,
          })
        }

        opticalPath.layer = new TileLayer({
          source,
          extent: pyramid.extent,
          preload: this[_options].preload ? 1 : 0,
          style: layerStyle,
          visible: false,
          useInterimTilesOnError: false,
          cacheSize: _getTilesCacheSize(
            this[_tileGrid],
            this[_options].tilesCacheSize,
          ),
          lookAhead: LOOK_AHEAD_MAX_PENDING,
        })
        opticalPath.layer.on('precompose', (event) => {
          const gl = event.context
          if ('drawingBufferColorSpace' in gl) {
            gl.drawingBufferColorSpace = this[_iccOutputType].getValue()
          }
          _setCanvasFilter(gl.canvas, this[_imageFilter])
          gl.enable(gl.BLEND)
          gl.blendEquation(gl.FUNC_ADD)
          gl.blendFunc(gl.SRC_COLOR, gl.ONE)
        })
        opticalPath.layer.on('error', (event) => {
          logger.error(
            `error rendering optical path "${opticalPathIdentifier}"`,
            event,
          )
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `error rendering optical path "${opticalPathIdentifier}": ${event.message}`,
          )
          this[_options].errorInterceptor(error)
        })
        opticalPath.overviewLayer = new TileLayer({
          source,
          extent: pyramid.extent,
          preload: 0,
          style: layerStyle,
          visible: false,
          useInterimTilesOnError: false,
        })
        opticalPath.overviewLayer.on('precompose', (event) => {
          const gl = event.context
          if ('drawingBufferColorSpace' in gl) {
            gl.drawingBufferColorSpace = this[_iccOutputType].getValue()
          }
          gl.enable(gl.BLEND)
          gl.blendEquation(gl.FUNC_ADD)
          gl.blendFunc(gl.SRC_COLOR, gl.ONE)
        })

        this[_opticalPaths][opticalPathIdentifier] = opticalPath
      }
    } else {
      const opticalPathIdentifier = colorOpticalPathIdentifiers[0]
      const info = colorImageInformation[opticalPathIdentifier]
      const pyramid = _computeImagePyramid({ metadata: info.metadata })
      const defaultOpticalPathStyle = { opacity: 1 }

      const opticalPath = {
        opticalPathIdentifier,
        opticalPath: _createOpticalPath({
          identifier: opticalPathIdentifier,
          opticalPathItem: info.opticalPath,
          pyramid,
          isMonochromatic: false,
        }),
        style: { ...defaultOpticalPathStyle },
        defaultStyle: defaultOpticalPathStyle,
        pyramid,
        bitsAllocated: 8,
        minStoredValue: 0,
        maxStoredValue: 255,
        loaderParams: {
          pyramid,
          client: _getClient(
            this[_clients],
            Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
          ),
          channel: opticalPathIdentifier,
        },
        hasLoader: false,
      }

      const source = new DataTileSource({
        tileGrid: this[_tileGrid],
        projection: this[_projection],
        wrapX: false,
        transition: 0,
        bandCount: 3,
      })
      opticalPath.onTileLoadError = (event) => {
        logger.error(
          `error loading tile of optical path "${opticalPathIdentifier}"`,
          event.tile?.error_?.message || event,
        )
        const error = new CustomError(
          errorTypes.VISUALIZATION,
          `error loading tile of optical path "${opticalPathIdentifier}": ${event.tile?.error_?.message || event.message}`,
        )
        this[_options].errorInterceptor(error)
      }
      source.on('tileloaderror', opticalPath.onTileLoadError)

      /** Also builds the layer that takes over when the source is replaced */
      opticalPath.createLayer = (layerSource) => {
        const layer = new TileLayer({
          source: layerSource,
          extent: this[_tileGrid].extent,
          preload: this[_options].preload ? 1 : 0,
          useInterimTilesOnError: false,
          cacheSize: _getTilesCacheSize(
            this[_tileGrid],
            this[_options].tilesCacheSize,
          ),
          lookAhead: LOOK_AHEAD_MAX_PENDING,
        })
        layer.on('precompose', (event) => {
          const gl = event.context
          if ('drawingBufferColorSpace' in gl) {
            gl.drawingBufferColorSpace = this[_iccOutputType].getValue()
          }
          _setCanvasFilter(gl.canvas, this[_imageFilter])
        })
        layer.on('error', (event) => {
          logger.error(
            `error rendering optical path "${opticalPathIdentifier}"`,
            event,
          )
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `error rendering optical path "${opticalPathIdentifier}": ${event.message}`,
          )
          this[_options].errorInterceptor(error)
        })
        return layer
      }
      opticalPath.layer = opticalPath.createLayer(source)
      opticalPath.overviewLayer = new TileLayer({
        source,
        extent: pyramid.extent,
        preload: 0,
        useInterimTilesOnError: false,
      })
      opticalPath.overviewLayer.on('precompose', (event) => {
        const gl = event.context
        if ('drawingBufferColorSpace' in gl) {
          gl.drawingBufferColorSpace = this[_iccOutputType].getValue()
        }
      })

      layers.push(opticalPath.layer)
      overviewLayers.push(opticalPath.overviewLayer)
      this[_opticalPaths][opticalPathIdentifier] = opticalPath
    }

    if (this[_options].debug) {
      const tileDebugSource = new TileDebug({
        projection: this[_projection],
        extent: this[_pyramid].extent,
        tileGrid: this[_tileGrid],
        wrapX: false,
        template: ' ',
      })
      const tileDebugLayer = new TileLayer({
        source: tileDebugSource,
        extent: this[_pyramid].extent,
        projection: this[_projection],
      })
      layers.push(tileDebugLayer)
    }

    const noThumbnails =
      !this[_metadata].find(
        (image) => image.ImageType[2] === ImageFlavors.THUMBNAIL,
      ) && this[_metadata].length > 1

    if (Math.max(...this[_pyramid].gridSizes[0]) <= 10 || noThumbnails) {
      const center = getCenter(this[_projection].getExtent())
      this[_overviewMap] = new OverviewMap({
        view: new View({
          projection: this[_projection],
          rotation: this[_rotation],
          constrainOnlyCenter: true,
          resolutions: [this[_tileGrid].getResolution(0)],
          extent: center.concat(center),
          showFullExtent: true,
        }),
        layers: overviewLayers,
        collapsed: false,
        collapsible: true,
        rotateWithView: true,
      })

      this[_updateOverviewMapSize] = () => {
        const degrees = (this[_rotation] / Math.PI) * 180
        const isRotated = !(
          Math.abs(degrees - 180) < 0.01 || Math.abs(degrees - 0) < 0.01
        )
        const viewport = this[_map].getViewport()
        const viewportHeight = viewport.clientHeight
        const viewportWidth = viewport.clientWidth
        /**
         * Size like OpenLayers' native OverviewMap: a fixed pixel contain box
         * (ol.css defaults to 150×150; custom example ~300px wide), not a large
         * viewport fraction. Preserve slide aspect, grow only to meet a small
         * min side, then hard-cap so large monitors / extreme aspects cannot
         * dominate the main image.
         *
         * Keep in sync with Slim `fitOverviewMapSize.ts`:
         * edgeInsetPx=8, topHeadroomPx=12, minOverviewSidePx=48,
         * preferredBoxPx=150, maxBoxPx=200, preferredFraction=0.25,
         * maxFraction=0.3.
         *
         * NOTE: Slim loads the published DMV min bundle via craco, so these
         * local changes do not affect Slim until this package is published and
         * bumped. Slim mirrors the same sizing in `fitOverviewMapSize`.
         */
        const edgeInsetPx = 8
        const topHeadroomPx = 12
        const minOverviewSidePx = 48
        const preferredBoxPx = 150
        const maxBoxPx = 200
        const preferredFraction = 0.25
        const maxFraction = 0.3
        const insetMaxHeight = Math.max(
          0,
          viewportHeight - edgeInsetPx - topHeadroomPx,
        )
        const insetMaxWidth = Math.max(0, viewportWidth - 2 * edgeInsetPx)
        const maxOverviewHeight = Math.min(
          insetMaxHeight,
          viewportHeight * maxFraction,
          maxBoxPx,
        )
        const maxOverviewWidth = Math.min(
          insetMaxWidth,
          viewportWidth * maxFraction,
          maxBoxPx,
        )
        const preferredMaxWidth = Math.min(
          maxOverviewWidth,
          viewportWidth * preferredFraction,
          preferredBoxPx,
        )
        const preferredMaxHeight = Math.min(
          maxOverviewHeight,
          viewportHeight * preferredFraction,
          preferredBoxPx,
        )
        const minOverviewWidth = Math.min(minOverviewSidePx, maxOverviewWidth)
        const minOverviewHeight = Math.min(minOverviewSidePx, maxOverviewHeight)
        const extent = this[_projection].getExtent()
        const extentWidth = getWidth(extent)
        const extentHeight = getHeight(extent)
        const aspect = isRotated
          ? extentHeight / extentWidth
          : extentWidth / extentHeight

        let height =
          preferredMaxWidth > 0 && preferredMaxHeight > 0 && aspect > 0
            ? Math.min(preferredMaxHeight, preferredMaxWidth / aspect)
            : 0
        let width = height * aspect

        if (height > 0 && width > 0) {
          const scaleUp = Math.max(
            1,
            minOverviewHeight / height,
            minOverviewWidth / width,
          )
          width *= scaleUp
          height *= scaleUp

          const scaleDown = Math.min(
            1,
            maxOverviewWidth / width,
            maxOverviewHeight / height,
          )
          width *= scaleDown
          height *= scaleDown
        }

        const center = getCenter(extent)
        const map = this[_overviewMap].getOverviewMap()
        const overviewElement = this[_overviewMap].element
        const overviewmapElement = Object.values(overviewElement.children).find(
          (c) => c.className === 'ol-overviewmap-map',
        )
        // TODO: color "ol-overviewmap-map-box" using primary color
        overviewmapElement.style.width = `${width}px`
        overviewmapElement.style.height = `${height}px`
        map.updateSize()
        /**
         * Prefer the post-layout map size (excludes border/padding) so the
         * locked resolution matches what OpenLayers will actually paint.
         * Falling back to the CSS height keeps behavior if size is not ready.
         */
        const mapSize = map.getSize()
        const viewHeight =
          mapSize != null && mapSize[1] > 0 ? mapSize[1] : height
        const viewResolution = isRotated
          ? extentWidth / viewHeight
          : extentHeight / viewHeight
        const overviewView = new View({
          projection: this[_projection],
          rotation: this[_rotation],
          constrainOnlyCenter: true,
          minResolution: viewResolution,
          maxResolution: viewResolution,
          extent: center.concat(center),
          showFullExtent: true,
        })
        map.setView(overviewView)
        this[_map].removeControl(this[_overviewMap])
        this[_map].addControl(this[_overviewMap])
      }
    } else {
      this[_overviewMap] = null
      this[_updateOverviewMapSize] = () => {}
    }

    this[_drawingSource] = new VectorSource({
      tileGrid: this[_tileGrid],
      projection: this[_projection],
      features: this[_features],
      wrapX: false,
    })

    this[_drawingLayer] = new VectorLayer({
      extent: this[_pyramid].extent,
      source: this[_drawingSource],
      projection: this[_projection],
      updateWhileAnimating: true,
      updateWhileInteracting: true,
    })

    layers.push(this[_drawingLayer])

    this[_map] = new OlMap({
      layers,
      view,
      controls: [],
      maxTilesLoading: MAX_TILES_LOADING,
      keyboardEventTarget: document,
      interactions: defaultInteractions({
        altShiftDragRotate: true,
        doubleClickZoom: false,
        mouseWheelZoom: true,
        keyboard: false,
        shiftDragZoom: true,
        dragPan: true,
        pinchRotate: true,
        pinchZoom: true,
      }),
    })

    view.fit(this[_projection].getExtent(), { size: this[_map].getSize() })

    /**
     * OpenLayer's map has default active interactions.
     * We need to reuse them here to avoid duplications.
     * Enabling or disabling interactions could cause side effects on
     * OverviewMap since it also uses the same interactions in the map
     * @private
     */
    this[_interactions] = {
      draw: undefined,
      select: undefined,
      translate: undefined,
      modify: undefined,
      snap: undefined,
      dragPan: this[_map]
        .getInteractions()
        .getArray()
        .find((i) => {
          return i instanceof DragPan
        }),
    }

    this[_controls] = {
      scale: new ScaleLine({
        units: 'metric',
        className: '',
      }),
    }

    if (this[_options].controls.has('fullscreen')) {
      this[_controls].fullscreen = new FullScreen()
    }

    if (this[_options].controls.has('zoom')) {
      this[_controls].zoom = new Zoom()
      this[_controls].zoomslider = new ZoomSlider()
    }

    if (this[_options].controls.has('overview')) {
      if (this[_overviewMap]) {
        this[_controls].overview = this[_overviewMap]
      }
    }

    if (this[_options].controls.has('position')) {
      this[_controls].position = new MousePosition({
        coordinateFormat: (imageCoordinates) => {
          const slideCoordinates = _geometryCoordinates2scoord3dCoordinates(
            imageCoordinates,
            this[_pyramid].metadata,
            this[_affine],
          )
          /*
           * This assumes that the image is aligned with the X and Y axes
           * of the slide (frame of reference).
           * If one would ever change the orientation (rotation), this may
           * need to be changed accordingly. The values would not become wrong,
           * but the X and Y axes of the slide would no longer align with the
           * vertical and horizontal axes of the viewport, respectively.
           */
          const x = slideCoordinates[0].toFixed(5)
          const y = slideCoordinates[1].toFixed(5)
          return `(${x}, ${y})`
        },
      })
    }

    for (const name in this[_controls]) {
      logger.info(`add control "${name}"`)
      this[_map].addControl(this[_controls][name])
    }

    this[_annotationManager] = new _AnnotationManager({
      map: this[_map],
      pyramid: this[_pyramid].metadata,
      affine: this[_affine],
      drawingSource: this[_drawingSource],
    })

    this[_overlays] = {}

    this._setupMapEventListeners()
    this._setupDrawingSourceEventListeners()
    this[_unsubscribeDisplayColorSpace] = this[_iccOutputType].subscribe(() => {
      // Target color space changed
      // Reconfigure the dataloaders if ICC profiles are enabled
      if (!this[_isICCProfilesEnabled]) {
        return
      }

      this.configureDataLoaders(this[_isICCProfilesEnabled])
    })

    /** Retain only after construction succeeds so failed `new` cannot leak the count */
    webWorkerManager.retain()
    this[_workersRetained] = true
  }

  /**
   * Gets the internal OpenLayers map object.
   *
   * @deprecated The map is an implementation detail and may change with
   * OpenLayers versions (or be replaced). Use
   * {@link viewer.VolumeImageViewer#getViewState},
   * {@link viewer.VolumeImageViewer#setViewState},
   * {@link viewer.VolumeImageViewer#fitBounds},
   * {@link viewer.VolumeImageViewer#setImageColorMatrix} and the
   * `VIEW_CHANGED` event instead.
   * @returns {Object} OpenLayers map
   */
  getMap() {
    return this[_map]
  }

  /**
   * Pixel spacing of the highest resolution level along the rows in
   * millimeter, as used for the point resolution of the map projection.
   *
   * @private
   */
  _getBasePixelSpacing() {
    const pixelSpacings = this[_pyramid].pixelSpacings
    return pixelSpacings[pixelSpacings.length - 1][0]
  }

  /**
   * Get the state of the view.
   *
   * Slide coordinates are rounded to 0.1 micrometer, like those of ROIs.
   *
   * The state only uses physical units, so that it means the same for every
   * slide and renderer: to compare it with a renderer that uses zoom levels
   * of a pixel matrix (e.g. deck.gl), use `log2(pixelSpacing / resolution)`.
   *
   * @returns {Object} View state: `center`, the slide coordinates (x, y) in
   * millimeter at the center of the viewport; `resolution`, the size of a
   * screen pixel in millimeter; and `rotation`, the clockwise rotation of the
   * image on screen in radians relative to the default orientation of the
   * slide (0 after {@link viewer.VolumeImageViewer#render}), in the range
   * (-π, π]
   */
  getViewState() {
    const view = this[_map].getView()
    const center = view.getCenter()
    const resolution = view.getResolution()
    return {
      center:
        center === undefined
          ? undefined
          : _geometryCoordinates2scoord3dCoordinates(
              center,
              this[_pyramid].metadata,
              this[_affine],
            ).slice(0, 2),
      resolution:
        resolution === undefined
          ? undefined
          : resolution * this._getBasePixelSpacing(),
      rotation: _normalizeAngle(view.getRotation() - this[_rotation]),
    }
  }

  /**
   * Change the view. Properties that are not given or that equal the current
   * ones keep their value, so `setViewState(getViewState())` changes nothing.
   * Call it after {@link viewer.VolumeImageViewer#render}, which fits the
   * whole slide into the viewport.
   *
   * @param {Object} viewState - View state, see
   * {@link viewer.VolumeImageViewer#getViewState}
   * @param {number[]} [viewState.center] - Slide coordinates (x, y) in
   * millimeter to show at the center of the viewport
   * @param {number} [viewState.resolution] - Size of a screen pixel in
   * millimeter
   * @param {number} [viewState.rotation] - Clockwise rotation of the image on
   * screen in radians relative to the default orientation of the slide. Like
   * interactive rotation, a rotation that turns the total pixel matrix to
   * within 5° of upright on screen snaps to upright.
   * @throws {TypeError} When a given property is not a finite number (or
   * pair of numbers), or for `zoom`, which the view state does not have
   * @throws {RangeError} When the resolution is not positive
   */
  setViewState({ center, resolution, rotation, ...rest } = {}) {
    if ('zoom' in rest) {
      throw new TypeError(
        'The view state has no "zoom"; use "resolution" (millimeter per ' +
          'screen pixel) or navigate({ level }).',
      )
    }
    if (center != null && !_isFinitePair(center)) {
      throw new TypeError('"center" must be slide coordinates [x, y].')
    }
    for (const [name, value] of [
      ['resolution', resolution],
      ['rotation', rotation],
    ]) {
      if (value != null && !Number.isFinite(value)) {
        throw new TypeError(`"${name}" must be a finite number.`)
      }
    }
    if (resolution != null && resolution <= 0) {
      throw new RangeError('"resolution" must be greater than 0.')
    }
    const view = this[_map].getView()
    const current = this.getViewState()
    const differs = (value, currentValue) =>
      currentValue === undefined ||
      Math.abs(value - currentValue) > 1e-9 * Math.max(1, Math.abs(value))
    if (
      center != null &&
      (current.center === undefined ||
        differs(center[0], current.center[0]) ||
        differs(center[1], current.center[1]))
    ) {
      view.setCenter(
        _scoord3dCoordinates2geometryCoordinates(
          [center[0], center[1], 0],
          this[_affineInverse],
        ).slice(0, 2),
      )
    }
    if (resolution != null && differs(resolution, current.resolution)) {
      view.setResolution(resolution / this._getBasePixelSpacing())
    }
    if (
      rotation != null &&
      differs(_normalizeAngle(rotation - current.rotation), 0)
    ) {
      view.setRotation(rotation + this[_rotation])
    }
  }

  /**
   * Change the view so that a region of the slide fills the viewport.
   *
   * @param {number[][]} bounds - Two opposite corners of the region in slide
   * coordinates (x, y) in millimeter
   * @param {Object} [options] - Options
   * @param {number[]} [options.padding=[0, 0, 0, 0]] - Padding around the
   * region in screen pixels (top, right, bottom, left)
   * @throws {TypeError} When the bounds are not two pairs of finite numbers
   */
  fitBounds(bounds, { padding = [0, 0, 0, 0] } = {}) {
    if (
      !Array.isArray(bounds) ||
      !_isFinitePair(bounds[0]) ||
      !_isFinitePair(bounds[1])
    ) {
      throw new TypeError(
        '"bounds" must be two corners [[x1, y1], [x2, y2]] in slide coordinates.',
      )
    }
    const [[x1, y1], [x2, y2]] = bounds
    const corners = [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ].map((corner) =>
      _scoord3dCoordinates2geometryCoordinates(
        [corner[0], corner[1], 0],
        this[_affineInverse],
      ).slice(0, 2),
    )
    const view = this[_map].getView()
    /** A polygon also fits exactly when the slide is not axis-aligned */
    view.fit(new OlPolygon([[...corners, corners[0]]]), {
      size: this[_map].getSize(),
      padding,
    })
  }

  /**
   * Transform the colors of the image in the viewport with a color matrix,
   * e.g. for brightness, contrast, windowing or white balance. ROIs,
   * annotations, segmentations, parameter mappings and the overview map are
   * not transformed.
   *
   * The matrix has 4 rows (red, green, blue, alpha) of 5 values, like an SVG
   * `feColorMatrix` of type "matrix": each output component is
   * `m[0] * R + m[1] * G + m[2] * B + m[3] * A + m[4]` with the components
   * in the range [0, 1], then clamped to that range. The identity is
   * `[1,0,0,0,0, 0,1,0,0,0, 0,0,1,0,0, 0,0,0,1,0]`. For example, the window
   * `[lower, upper]` of 8-bit values is
   * `s = 255 / (upper - lower)`, `o = -lower / (upper - lower)`:
   * `[s,0,0,0,o, 0,s,0,0,o, 0,0,s,0,o, 0,0,0,1,0]`.
   *
   * @param {number[]|null} matrix - 20 numbers, row by row; null or
   * undefined to remove the transformation
   * @param {Object} [options] - Options
   * @param {string} [options.colorSpace='srgb'] - Color space in which the
   * matrix is applied: "srgb" (the stored, gamma-encoded values) or
   * "linear-srgb"
   * @throws {TypeError} When the matrix is not 20 finite numbers
   * @throws {RangeError} When the color space is unknown
   */
  setImageColorMatrix(matrix, { colorSpace = 'srgb' } = {}) {
    if (matrix == null) {
      this[_imageFilter] = ''
      this[_imageFilterElement]?.remove()
      this[_imageFilterElement] = undefined
      this[_map].render()
      return
    }
    if (
      !Array.isArray(matrix) ||
      matrix.length !== 20 ||
      !matrix.every((value) => Number.isFinite(value))
    ) {
      throw new TypeError('The color matrix must be an array of 20 numbers.')
    }
    const colorInterpolationFilters = {
      srgb: 'sRGB',
      'linear-srgb': 'linearRGB',
    }[colorSpace]
    if (colorInterpolationFilters === undefined) {
      throw new RangeError(
        `Unknown color space "${colorSpace}"; use "srgb" or "linear-srgb".`,
      )
    }
    if (this[_imageFilterElement] === undefined) {
      this[_imageFilterElement] = _createColorMatrixFilterElement()
    }
    const svg = this[_imageFilterElement]
    const filter = svg.firstChild
    filter.setAttribute(
      'color-interpolation-filters',
      colorInterpolationFilters,
    )
    filter.firstChild.setAttribute('values', matrix.join(' '))
    /** The viewport element moves with the map to every new container */
    const viewport = this[_map].getViewport()
    if (svg.parentNode !== viewport) {
      viewport.appendChild(svg)
    }
    this[_imageFilter] = `url("#${svg.dataset.filterId}")`
    this[_map].render()
  }

  /**
   * Gets the affine transform
   */
  getAffine() {
    return this[_affine]
  }

  /**
   * Set up event listeners for the map.
   * @private
   */
  _setupMapEventListeners() {
    unlistenKeys(this[_mapListenerKeys])
    this[_mapListenerKeys] = []
    const track = (key) => {
      if (key != null) this[_mapListenerKeys].push(key)
    }

    /**
     * Handle the start of a movement event.
     * @private
     */
    track(
      this[_map].on('movestart', (event) => {
        publish(this[_map].getTargetElement(), EVENT.MOVE_STARTED, {
          event,
          viewState: this.getViewState(),
        })
      }),
    )

    /**
     * Handle the end of a movement event.
     * @private
     */
    track(
      this[_map].on('moveend', (event) => {
        publish(this[_map].getTargetElement(), EVENT.MOVE_ENDED, {
          event,
          viewState: this.getViewState(),
        })
      }),
    )

    /**
     * Report changes of the view at most once per animation frame.
     * @private
     */
    const publishViewChange = () => {
      if (this[_viewChangeFrame] !== undefined) {
        return
      }
      this[_viewChangeFrame] = requestAnimationFrame(() => {
        this[_viewChangeFrame] = undefined
        if (this[_isCleanedUp]) {
          return
        }
        publish(this[_map].getTargetElement(), EVENT.VIEW_CHANGED, {
          viewState: this.getViewState(),
        })
      })
    }
    track(
      this[_map]
        .getView()
        .on(
          ['change:center', 'change:resolution', 'change:rotation'],
          publishViewChange,
        ),
    )

    let clickEvent = null

    /**
     * Handle pointer movement events.
     * @private
     */
    track(
      this[_map].on('pointermove', (event) => {
        const features = this[_map].getFeaturesAtPixel(event.pixel, {
          hitTolerance: 1,
          layerFilter: _isAnnotationFeatureLayer,
        })

        const featuresWithROIs = []
        for (const feature of features) {
          if (feature !== null && feature.getId() !== undefined) {
            const correctFeature = feature.values_?.features?.[0] || feature
            if (correctFeature?.getId()) {
              const annotationGroupUID =
                correctFeature.get('annotationGroupUID')
              featuresWithROIs.push({
                feature: this._getROIFromFeature(
                  correctFeature,
                  this[_pyramid].metadata,
                  this[_affine],
                ),
                annotationGroupUID: annotationGroupUID || null,
              })
            }
          }
        }

        publish(this[_map].getTargetElement(), EVENT.POINTER_MOVE, {
          features: featuresWithROIs,
          clientX: event.originalEvent?.clientX,
          clientY: event.originalEvent?.clientY,
          coordinates:
            event.coordinate == null
              ? undefined
              : _geometryCoordinates2scoord3dCoordinates(
                  event.coordinate,
                  this[_pyramid].metadata,
                  this[_affine],
                ).slice(0, 2),
          /** Deprecated: the OpenLayers MapBrowserEvent */
          event,
        })
      }),
    )

    /**
     * Handle double-click events.
     * @private
     */
    track(
      this[_map].on('dblclick', (event) => {
        if (this[_interactions].draw !== undefined) {
          return
        }

        clickEvent = 'dblclick'
        this[_map].forEachFeatureAtPixel(
          event.pixel,
          (feature) => {
            if (feature !== null && feature.getId() !== undefined) {
              const correctFeature = feature.values_?.features?.[0] || feature
              if (correctFeature?.getId()) {
                const roi = this._getROIFromFeature(
                  correctFeature,
                  this[_pyramid].metadata,
                  this[_affine],
                )
                publish(this[_map].getTargetElement(), EVENT.ROI_SELECTED, roi)
                publish(
                  this[_map].getTargetElement(),
                  EVENT.ROI_DOUBLE_CLICKED,
                  roi,
                )
              }
              clickEvent = null
            }
          },
          {
            hitTolerance: 1,
            layerFilter: _isAnnotationFeatureLayer,
          },
        )
      }),
    )

    /**
     * Handle click events.
     * @private
     */
    track(
      this[_map].on('click', (event) => {
        if (clickEvent === 'dblclick') {
          event.preventDefault()
          event.stopPropagation()
          return
        }

        clickEvent = 'click'
        const features = this[_map].getFeaturesAtPixel(event.pixel, {
          layerFilter: (layer) => !layer.get(SEGMENT_OVERVIEW_LAYER),
        })
        const rois = features.map((feature) =>
          this._getROIFromFeature(
            feature,
            this[_pyramid].metadata,
            this[_affine],
          ),
        )

        publish(this[_map].getTargetElement(), EVENT.VIEWPORT_CLICKED, {
          rois,
        })

        this[_map].forEachFeatureAtPixel(
          event.pixel,
          (feature) => {
            if (feature !== null && feature.getId() !== undefined) {
              const correctFeature = feature.values_?.features?.[0] || feature
              if (correctFeature?.getId()) {
                publish(
                  this[_map].getTargetElement(),
                  EVENT.ROI_SELECTED,
                  this._getROIFromFeature(
                    correctFeature,
                    this[_pyramid].metadata,
                    this[_affine],
                  ),
                )
              }
              clickEvent = null
            }
          },
          {
            hitTolerance: 1,
            layerFilter: _isAnnotationFeatureLayer,
          },
        )
      }),
    )
  }

  /**
   * Set up event listeners for the drawing source.
   * @private
   */
  _setupDrawingSourceEventListeners() {
    unlistenKeys(this[_drawingSourceListenerKeys])
    this[_drawingSourceListenerKeys] = []
    const track = (key) => {
      if (key != null) this[_drawingSourceListenerKeys].push(key)
    }

    /**
     * Handle adding a feature to the drawing source.
     * @private
     */
    track(
      this[_drawingSource].on(VectorEventType.ADDFEATURE, (e) => {
        const container = this[_map].getTargetElement()
        if (!container) {
          return
        }
        publish(
          container,
          EVENT.ROI_ADDED,
          this._getROIFromFeature(
            e.feature,
            this[_pyramid].metadata,
            this[_affine],
          ),
        )
      }),
    )

    /**
     * Handle changes to a feature in the drawing source.
     * @private
     */
    track(
      this[_drawingSource].on(VectorEventType.CHANGEFEATURE, (e) => {
        const container = this[_map].getTargetElement()
        if (!container) {
          return
        }
        if (e.feature !== undefined && e.feature !== null) {
          const geometry = e.feature.getGeometry()
          const type = geometry.getType()
          /*
           * The first and last point of a polygon must be identical. The
           * last point is an implementation detail and is hidden from the
           * user in the graphical interface. However, we must update the
           * last point in case the first point has been modified by the
           * user.
           *
           * Note: the POLYGON GraphicType value for ANN specifies that the
           * first and last points are implicitly joined, so the first point
           * should not be repeated at the end (unlike other uses in other IODs).
           * Reference: https://github.com/ImagingDataCommons/slim/issues/298#issuecomment-2959241315
           */
          if (type === 'Polygon') {
            /*
             * Polygon in GeoJSON format contains an array of geometries,
             * where the first element represents the coordinates of the
             * outer ring and the second element represents the coordinates
             * of the inner ring (in our case the inner ring should not be
             * present).
             */
            const layout = geometry.getLayout()
            const coordinates = geometry.getCoordinates()
            const firstPoint = coordinates[0][0]
            const lastPoint = coordinates[0][coordinates[0].length - 1]
            if (
              firstPoint[0] !== lastPoint[0] ||
              firstPoint[1] !== lastPoint[1]
            ) {
              coordinates[0][coordinates[0].length - 1] = firstPoint
              geometry.setCoordinates(coordinates, layout)
              e.feature.setGeometry(geometry)
            }
          }
        }

        publish(
          container,
          EVENT.ROI_MODIFIED,
          this._getROIFromFeature(
            e.feature,
            this[_pyramid].metadata,
            this[_affine],
          ),
        )
      }),
    )

    /**
     * Remove a feature from the drawing source.
     * @private
     */
    track(
      this[_drawingSource].on(VectorEventType.REMOVEFEATURE, (e) => {
        const container = this[_map].getTargetElement()
        if (!container) {
          return
        }
        publish(
          container,
          EVENT.ROI_REMOVED,
          this._getROIFromFeature(
            e.feature,
            this[_pyramid].metadata,
            this[_affine],
          ),
        )
      }),
    )
  }

  /**
   * Set the style of an optical path.
   *
   * The style determine how grayscale stored values of a MONOCHROME2 image
   * will be transformed into pseudo-color display values.
   * Grayscale stored values are first transformed into normalized grayscale
   * display values, which are subsequently transformed into pseudo-color
   * values in RGB color space.
   *
   * The input to the first transformation are grayscale stored values in the
   * range defined by parameter "limitValues", which specify a window for
   * optimizing display value intensity and contrast. The resulting normalized
   * grayscale display values are then used as input to the second
   * transformation, which maps them to pseudo-color values ranging from black
   * color (R=0, G=0, B=0) to the color defined by parameter "color" using
   * linear interpolation. Alternatively, a palette color lookup table can be
   * provided to perform more sophisticated pseudo-coloring.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @param {Object} styleOptions
   * @param {number[]} [styleOptions.color] - RGB color triplet
   * @param {number[]} [styleOptions.paletteColorLookupTable] - palette color
   * lookup table
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.limitValues] - Upper and lower windowing
   * limits
   */
  setOpticalPathStyle(opticalPathIdentifier, styleOptions = {}) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot set optical path style. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    if (Object.entries(styleOptions).length === 0) {
      return
    }

    logger.info(
      `set style for optical path "${opticalPathIdentifier}"`,
      styleOptions,
    )
    if (styleOptions.opacity != null) {
      opticalPath.style.opacity = styleOptions.opacity
      opticalPath.layer.setOpacity(styleOptions.opacity)
      opticalPath.overviewLayer.setOpacity(styleOptions.opacity)
    }

    if (opticalPath.opticalPath.isMonochromatic) {
      if (styleOptions.limitValues != null) {
        opticalPath.style.limitValues = [
          Math.max(styleOptions.limitValues[0], opticalPath.minStoredValue),
          Math.min(styleOptions.limitValues[1], opticalPath.maxStoredValue),
        ]
      }
      const [windowCenter, windowWidth] = createWindow(
        opticalPath.style.limitValues[0],
        opticalPath.style.limitValues[1],
      )

      if (styleOptions.paletteColorLookupTable != null) {
        opticalPath.style.paletteColorLookupTable =
          styleOptions.paletteColorLookupTable
        const style = _getColorPaletteStyleForTileLayer({
          windowCenter,
          windowWidth,
          colormap: styleOptions.paletteColorLookupTable.data,
        })
        opticalPath.layer.setStyle(style)
        opticalPath.overviewLayer.setStyle(style)
      } else if (styleOptions.color != null) {
        opticalPath.style.color = styleOptions.color
        if (opticalPath.style.paletteColorLookupTable) {
          const style = _getColorInterpolationStyleForTileLayer({
            windowCenter,
            windowWidth,
            color: opticalPath.style.color,
          })
          opticalPath.style.paletteColorLookupTable = undefined
          opticalPath.layer.setStyle(style)
          opticalPath.overviewLayer.setStyle(style)
        } else {
          const styleVariables = {
            windowCenter,
            windowWidth,
            red: opticalPath.style.color[0],
            green: opticalPath.style.color[1],
            blue: opticalPath.style.color[2],
          }
          opticalPath.layer.updateStyleVariables(styleVariables)
          opticalPath.overviewLayer.updateStyleVariables(styleVariables)
        }
      } else {
        const styleVariables = { windowCenter, windowWidth }
        opticalPath.layer.updateStyleVariables(styleVariables)
        opticalPath.overviewLayer.updateStyleVariables(styleVariables)
      }
    }
  }

  /**
   * Determine whether an optical path is colorable.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @return {boolean} yes/no answer
   */
  isOpticalPathColorable(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath == null) {
      return false
    }
    return opticalPath.opticalPath.isColorable
  }

  /**
   * Determine whether an optical path is monochromatic.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @return {boolean} yes/no answer
   */
  isOpticalPathMonochromatic(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath == null) {
      return false
    }
    return opticalPath.opticalisMonochromatic
  }

  /**
   * Get the default style of an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @return {Object} Default style of optical path
   */
  getOpticalPathDefaultStyle(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath == null) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get default style of optical path. ' +
          `Could not find optical path "${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    if (opticalPath.opticalPath.isMonochromatic) {
      if (opticalPath.defaultStyle.paletteColorLookupTable) {
        return {
          paletteColorLookupTable:
            opticalPath.defaultStyle.paletteColorLookupTable,
          opacity: opticalPath.defaultStyle.opacity,
          limitValues: opticalPath.defaultStyle.limitValues,
        }
      }
      return {
        color: opticalPath.defaultStyle.color,
        opacity: opticalPath.defaultStyle.opacity,
        limitValues: opticalPath.defaultStyle.limitValues,
      }
    }

    return { opacity: opticalPath.defaultStyle.opacity }
  }

  /**
   * Get the style of an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @return {Object} Style of optical path
   */
  getOpticalPathStyle(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath == null) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get style of optical path. ' +
          `Could not find optical path "${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    if (opticalPath.opticalPath.isMonochromatic) {
      if (opticalPath.style.paletteColorLookupTable) {
        return {
          paletteColorLookupTable: opticalPath.style.paletteColorLookupTable,
          opacity: opticalPath.style.opacity,
          limitValues: opticalPath.style.limitValues,
        }
      }
      return {
        color: opticalPath.style.color,
        opacity: opticalPath.style.opacity,
        limitValues: opticalPath.style.limitValues,
      }
    }

    return { opacity: opticalPath.style.opacity }
  }

  /**
   * Get image metadata for an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @returns {metadata.VLWholeSlideMicroscopyImage[]} Slide microscopy image
   * metadata
   */
  getOpticalPathMetadata(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get image metadata optical path. ' +
          `Could not find optical path "${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    return opticalPath.pyramid.metadata
  }

  /**
   * Get all optical paths.
   *
   * Optical paths are returned in the order of their identifiers in the image
   * metadata, with integer-like identifiers first in ascending order.
   *
   * @return {opticalPath.OpticalPath[]}
   */
  getAllOpticalPaths() {
    const opticalPaths = []

    for (const opticalPathIdentifier in this[_opticalPaths]) {
      opticalPaths.push(this[_opticalPaths][opticalPathIdentifier].opticalPath)
    }

    return opticalPaths
  }

  /**
   * Activate an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   */
  activateOpticalPath(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot activate optical path. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    if (!this.isOpticalPathActive(opticalPathIdentifier)) {
      /*
       * Add layer to the bottom of the layer stack to ensure that vector
       * graphics are overlayed ontop of the raster graphics.
       */
      this[_map].getLayers().insertAt(0, opticalPath.layer)
      if (this[_overviewMap]) {
        this[_overviewMap]
          .getOverviewMap()
          .getLayers()
          .insertAt(0, opticalPath.overviewLayer)
      }
    }
  }

  /**
   * Deactivate an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   */
  deactivateOpticalPath(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot deactivate optical path. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    if (!this.isOpticalPathActive(opticalPathIdentifier)) {
      return
    }

    this[_map].removeLayer(opticalPath.layer)

    if (this[_overviewMap]) {
      this[_overviewMap].getOverviewMap().removeLayer(opticalPath.overviewLayer)
    }
  }

  /**
   * Determine whether an optical path is active.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @return {boolean} active
   */
  isOpticalPathActive(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath == null) {
      return false
    }

    const layers = this[_map].getLayers()
    const match = layers.getArray().find((layer) => {
      return layer.ol_uid === opticalPath.layer.ol_uid
    })

    if (this[_overviewMap] != null) {
      const overviewLayers = this[_overviewMap].getOverviewMap().getLayers()
      const overviewMatch = overviewLayers.getArray().find((layer) => {
        return layer.ol_uid === opticalPath.overviewLayer.ol_uid
      })
      return match != null || overviewMatch != null
    } else {
      return match != null
    }
  }

  /**
   * Get ICC output type.
   *
   * @returns {string} ICC output type
   */
  getICCOutputType() {
    return this[_iccOutputType].getValue()
  }

  /**
   * Get ICC profiles.
   *
   * @returns {any[]} ICC profiles
   */
  getICCProfiles() {
    return this[_iccProfiles] || []
  }

  /**
   * Whether ICC profiles are applied to the tiles. It changes only once a
   * toggle has swapped the tile loaders, so it keeps its value when a toggle
   * fails.
   *
   * @returns {boolean} True when ICC profiles are enabled
   */
  isICCProfilesEnabled() {
    return this[_isICCProfilesEnabled]
  }

  /**
   * Toggle ICC profiles.
   *
   * @returns {Promise<void>} Settles once the tile loaders were swapped (the
   * new tiles are drawn on the following renders); never rejects, failures
   * go to the error interceptor. Read the outcome with isICCProfilesEnabled()
   */
  toggleICCProfiles() {
    logger.debug('toggle ICC profiles:', this[_isICCProfilesEnabled])
    const enabled = !this[_isICCProfilesEnabled]
    return this.configureDataLoaders(enabled)
      .then(() => {
        /**
         * Set the target rather than flipping, so two toggles that overlap
         * cannot leave the flag opposite to the loaders
         */
        this[_isICCProfilesEnabled] = enabled
      })
      .catch((error) => {
        logger.error('Failed to toggle ICC profiles:', error)
        const customError = new CustomError(
          errorTypes.VISUALIZATION,
          'Failed to toggle ICC profiles',
        )
        this[_options].errorInterceptor(customError)
      })
  }

  async configureDataLoaders(iccProfilesEnabled) {
    const itemsRequiringDecodersAndTransformers = [
      ...Object.values(this[_opticalPaths]),
      ...Object.values(this[_segments]),
      ...Object.values(this[_mappings]),
    ]

    if (itemsRequiringDecodersAndTransformers.length === 0) {
      return
    }

    const client = _getClient(
      this[_clients],
      Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
    )

    const segments = new Set(Object.values(this[_segments]))
    /** Coalesce concurrent ICC fetches for the same pyramid series */
    const iccFetchBySeries = new Map()

    for (const item of itemsRequiringDecodersAndTransformers) {
      if (this[_isCleanedUp]) {
        return
      }
      /** Per-frame SEG images get their loaders in showSegment */
      if (item.usePerFrameImages) continue

      const metadata = item.pyramid.metadata
      const seriesKey = Array.isArray(metadata)
        ? metadata
            .map((m) => m?.SOPInstanceUID)
            .filter(Boolean)
            .join('|') || 'none'
        : 'none'
      if (!iccFetchBySeries.has(seriesKey)) {
        iccFetchBySeries.set(
          seriesKey,
          _getIccProfiles({
            metadata,
            client,
            onError: (error) => {
              logger.error('Failed to fetch ICC profiles:', error)
              const customError = new CustomError(
                errorTypes.VISUALIZATION,
                'Failed to fetch ICC profiles',
              )
              this[_options].errorInterceptor(customError)
            },
          }),
        )
      }
      const profiles = await iccFetchBySeries.get(seriesKey)
      if (this[_isCleanedUp]) {
        return
      }
      /**
       * Remember non-empty profiles for getICCProfiles / toggle. Loaders below
       * must use this item's own `profiles` so SEG/PM never inherit volume ICC.
       */
      if (profiles.length > 0) {
        this[_iccProfiles] = profiles
      }

      const source = item.layer.getSource()
      if (!source) {
        continue
      }

      const loaderConfig = {
        targetElement: this[_container],
      }

      if (iccProfilesEnabled && profiles.length > 0) {
        loaderConfig.iccProfiles = profiles
        loaderConfig.iccOutputType = this[_iccOutputType].getValue()
      }

      const loader = _createTileLoadFunction({
        ...loaderConfig,
        ...item.loaderParams,
      })

      const createReplacementSource = () => {
        const sourceOptions = {
          tileGrid: source.getTileGrid(),
          projection: source.getProjection(),
          interpolate: source.getInterpolate(),
        }
        const replacementSource = segments.has(item)
          ? _createSegmentTileSource({
              ...sourceOptions,
              pyramid: item.loaderParams.pyramid,
              segmentNumber: item.loaderParams.channel,
            })
          : new DataTileSource({
              ...sourceOptions,
              wrapX: source.getWrapX(),
              bandCount: source.bandCount,
            })

        replacementSource.setLoader(loader)
        if (item.onTileLoadError) {
          replacementSource.on('tileloaderror', item.onTileLoadError)
        }
        return replacementSource
      }

      const previousSource = source
      const previousOverviewSource = item.overviewLayer?.getSource?.()
      if (item.overviewLayer) {
        item.overviewLayer.setSource(createReplacementSource())
      }
      if (typeof item.createLayer === 'function') {
        /** Color images keep their drawn tiles until the new ones arrive */
        _replaceSourceKeepingTiles(
          this[_map],
          item,
          createReplacementSource(),
          () => this[_isCleanedUp],
        )
      } else {
        item.layer.setSource(createReplacementSource())
        disposeDetachedSource(previousSource)
      }
      if (previousOverviewSource !== previousSource) {
        disposeDetachedSource(previousOverviewSource)
      }
      item.hasLoader = true
    }

    if (!this[_isCleanedUp]) {
      this[_map]?.render()
    }
  }

  /**
   * Collect unique palette color lookup table instances used by the viewer.
   *
   * @returns {Set}
   * @private
   */
  _collectPaletteColorLookupTables() {
    const palettes = new Set()
    const collectFromStyle = (style) => {
      const lut = style?.paletteColorLookupTable
      if (
        lut != null &&
        typeof lut.setApplyDisplayGammaCorrection === 'function'
      ) {
        palettes.add(lut)
      }
    }
    Object.values(this[_opticalPaths]).forEach((opticalPath) => {
      collectFromStyle(opticalPath.style)
      collectFromStyle(opticalPath.defaultStyle)
    })
    Object.values(this[_segments]).forEach((segment) => {
      collectFromStyle(segment.style)
      collectFromStyle(segment.defaultStyle)
    })
    Object.values(this[_mappings]).forEach((mapping) => {
      collectFromStyle(mapping.style)
      collectFromStyle(mapping.defaultStyle)
    })
    return palettes
  }

  /**
   * Rebuild OpenLayers styles that depend on palette LUT `.data`.
   *
   * @private
   */
  _refreshPaletteDependentLayerStyles() {
    for (const opticalPathIdentifier in this[_opticalPaths]) {
      const opticalPath = this[_opticalPaths][opticalPathIdentifier]
      if (!opticalPath.opticalPath.isMonochromatic) {
        continue
      }
      if (!opticalPath.style.paletteColorLookupTable || !opticalPath.layer) {
        continue
      }
      const [windowCenter, windowWidth] = createWindow(
        opticalPath.style.limitValues[0],
        opticalPath.style.limitValues[1],
      )
      const layerStyle = _getColorPaletteStyleForTileLayer({
        windowCenter,
        windowWidth,
        colormap: opticalPath.style.paletteColorLookupTable.data,
      })
      opticalPath.layer.setStyle(layerStyle)
      opticalPath.overviewLayer.setStyle(layerStyle)
    }

    for (const segmentUID in this[_segments]) {
      const segment = this[_segments][segmentUID]
      if (!segment.style.paletteColorLookupTable || !segment.layer) {
        continue
      }
      const windowCenter = segment.style.windowCenter || 128
      const windowWidth = segment.style.windowWidth || 256
      const newStyle = _getColorPaletteStyleForTileLayer({
        windowCenter,
        windowWidth,
        colormap: _getSegmentColormap(segment),
      })
      _applySegmentPaletteToLayers(segment, newStyle)
    }

    for (const mappingUID in this[_mappings]) {
      const mapping = this[_mappings][mappingUID]
      if (!mapping.style.paletteColorLookupTable || !mapping.layer) {
        continue
      }
      const [palWindowCenter, palWindowWidth] = createWindow(
        mapping.style.limitValues[0],
        mapping.style.limitValues[1],
      )
      mapping.layer.setStyle(
        _getColorPaletteStyleForParametricMappingTileLayer({
          windowCenter: palWindowCenter,
          windowWidth: palWindowWidth,
          colormap: mapping.style.paletteColorLookupTable.data,
        }),
      )
    }

    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Enable or disable display gamma compensation for all palette color lookup
   * tables (optical paths, segments, parametric maps).
   *
   * @param {boolean} enabled - Whether to apply display gamma (~sRGB) pre-compensation
   * @returns {void}
   */
  setPaletteDisplayGammaCorrectionEnabled(enabled) {
    logger.info('setPaletteDisplayGammaCorrectionEnabled', enabled)
    if (enabled === this[_paletteDisplayGammaCorrectionEnabled]) {
      return
    }
    this[_paletteDisplayGammaCorrectionEnabled] = enabled
    this._collectPaletteColorLookupTables().forEach((lut) => {
      lut.setApplyDisplayGammaCorrection(enabled)
    })
    this._refreshPaletteDependentLayerStyles()
  }

  /**
   * @returns {boolean} Whether display gamma compensation is enabled for palettes
   */
  getPaletteDisplayGammaCorrectionEnabled() {
    return this[_paletteDisplayGammaCorrectionEnabled]
  }

  /**
   * Toggle segmentation interpolation.
   *
   * @returns {void}
   */
  toggleSegmentationInterpolation() {
    logger.debug(
      'toggle segmentation interpolation:',
      this[_segmentationInterpolate],
    )
    this[_segmentationInterpolate] = !this[_segmentationInterpolate]

    const interpolate = this[_segmentationInterpolate]
    const container = this[_map].getTargetElement() || this[_container]
    const segments = Object.values(this[_segments])

    /**
     * Rebuild every segment's sources/loaders with the new flag (visible or
     * not). Do not read layer.getSource() — a null source throws and aborts
     * the loop after the first segment. Mirror parametric-map toggle: new
     * TileGrid from pyramid, reinstall loaders, restore visibility.
     */
    segments.forEach((segment) => {
      const uid = segment.segment?.uid
      if (uid == null || segment.isAbsent) {
        return
      }
      const wasVisible = segment.layer.getVisible() === true
      try {
        if (segment.usePerFrameImages) {
          segment.frameLoaderParams.forEach((params) => {
            params.interpolate = interpolate
            params.imageLoadFunction = null
          })
          segment.hasLoader = false
          if (container) {
            _installPerFrameSegmentLoaders(segment, {
              container,
              projection: this[_projection],
              interpolate,
            })
          }
        } else {
          const pyramid = segment.loaderParams?.pyramid
          if (pyramid == null) {
            logger.warn(
              `skip interpolation toggle for segment "${uid}": no pyramid`,
            )
            return
          }
          const tileGrid = new TileGrid({
            extent: pyramid.extent,
            origins: pyramid.origins,
            resolutions: pyramid.resolutions,
            sizes: pyramid.gridSizes,
            tileSizes: pyramid.tileSizes,
          })
          const previousSegmentSource = segment.layer.getSource()
          segment.layer.setSource(
            _createSegmentTileSource({
              tileGrid,
              projection: this[_projection],
              interpolate,
              pyramid,
              segmentNumber: segment.loaderParams.channel,
              onTileLoadError: segment.onTileLoadError,
            }),
          )
          disposeDetachedSource(previousSegmentSource)
          segment.hasLoader = false
          if (container) {
            const loader = _createTileLoadFunction({
              targetElement: container,
              iccProfiles: [],
              ...segment.loaderParams,
            })
            const source = segment.layer.getSource()
            if (source) {
              source.setLoader(loader)
              segment.hasLoader = true
            }
          }
        }
        if (wasVisible) {
          this.showSegment(uid)
        } else {
          this.hideSegment(uid)
        }
        segment.layer.changed()
      } catch (error) {
        logger.error(
          `failed to toggle interpolation for segment "${uid}":`,
          error,
        )
      }
    })
    this[_map]?.render()
  }

  /**
   * Toggle parametric map interpolation.
   *
   * @returns {void}
   */
  toggleParametricMapInterpolation() {
    logger.debug(
      'toggle parametric map interpolation:',
      this[_parametricMapInterpolate],
    )
    this[_parametricMapInterpolate] = !this[_parametricMapInterpolate]

    const mappings = Object.values(this[_mappings])

    mappings.forEach((mapping) => {
      const tileGrid = new TileGrid({
        extent: mapping.loaderParams.pyramid.extent,
        origins: mapping.loaderParams.pyramid.origins,
        resolutions: mapping.loaderParams.pyramid.resolutions,
        sizes: mapping.loaderParams.pyramid.gridSizes,
        tileSizes: mapping.loaderParams.pyramid.tileSizes,
      })

      const previousMappingSource = mapping.layer.getSource()
      mapping.layer.setSource(
        new DataTileSource({
          tileGrid,
          projection: this[_projection],
          wrapX: false,
          bandCount: 1,
          interpolate: this[_parametricMapInterpolate],
        }),
      )
      disposeDetachedSource(previousMappingSource)
      mapping.hasLoader = false
      if (mapping.layer.getVisible() === true) {
        this.showParameterMapping(mapping.mapping.uid)
      } else {
        this.hideParameterMapping(mapping.mapping.uid)
      }
    })
  }

  /**
   * Show an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @param {Object} [styleOptions]
   * @param {number[]} [styleOptions.color] - RGB color triplet
   * @param {number[]} [styleOptions.paletteColorLookupTable] - palette color
   * lookup table
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.limitValues] - Upper and lower windowing
   * limits
   */
  showOpticalPath(opticalPathIdentifier, styleOptions = {}) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot show optical path. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    logger.info(`show optical path ${opticalPathIdentifier}`)
    this.activateOpticalPath(opticalPathIdentifier)

    const container = this[_map].getTargetElement()
    if (container && !opticalPath.hasLoader) {
      const metadata = opticalPath.pyramid.metadata
      const client = _getClient(
        this[_clients],
        Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
      )
      _getIccProfiles({
        metadata,
        client,
        onError: (error) => {
          logger.error('Failed to fetch ICC profiles:', error)
          const customError = new CustomError(
            errorTypes.VISUALIZATION,
            'Failed to fetch ICC profiles',
          )
          this[_options].errorInterceptor(customError)
        },
      }).then((profiles) => {
        if (this[_isCleanedUp]) {
          return
        }
        if (profiles.length > 0) {
          this[_iccProfiles] = profiles
        }
        const useIcc = this[_isICCProfilesEnabled] && profiles.length > 0
        const loader = _createTileLoadFunction({
          targetElement: container,
          iccProfiles: useIcc ? profiles : null,
          iccOutputType: useIcc ? this[_iccOutputType].getValue() : undefined,
          ...opticalPath.loaderParams,
        })
        const source = opticalPath.layer.getSource()
        if (!source) {
          return
        }
        source.setLoader(loader)
        opticalPath.hasLoader = true
      })
    }

    opticalPath.layer.setVisible(true)
    opticalPath.overviewLayer.setVisible(true)
    this.setOpticalPathStyle(opticalPathIdentifier, styleOptions)
  }

  /**
   * Hide an optical path.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   */
  hideOpticalPath(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot hide optical path. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    logger.info(`hide optical path ${opticalPathIdentifier}`)
    opticalPath.layer.setVisible(false)
    opticalPath.overviewLayer.setVisible(false)
  }

  /**
   * Determine if an optical path is visible.
   *
   * @param {string} opticalPathIdentifier - Optical Path Identifier
   * @returns {boolean}
   */
  isOpticalPathVisible(opticalPathIdentifier) {
    const opticalPath = this[_opticalPaths][opticalPathIdentifier]
    if (opticalPath === undefined) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot show optical path. Could not find optical path ' +
          `"${opticalPathIdentifier}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    return opticalPath.layer.getVisible()
  }

  /**
   * Resize the viewer to fit the viewport.
   *
   * @returns {void}
   */
  resize() {
    this[_map].updateSize()
    this[_updateOverviewMapSize]()
  }

  /**
   * Size of the viewport.
   *
   * @type {number[]}
   */
  get size() {
    return this[_map].getSize()
  }

  /**
   * Clean up memory by releasing allocated memory
   * to the map and its layers and clearing the viewport.
   */
  cleanup() {
    logger.info('cleanup memory')
    this[_isCleanedUp] = true
    /**
     * Detach both maps before disposing sources so an in-flight WebGL frame
     * cannot call `getRenderSource` on a layer whose source is already gone.
     * Overview shares the volume source, so it must be detached too.
     */
    if (typeof this[_map]?.setTarget === 'function') {
      this[_map].setTarget(null)
    }
    const overviewMap = this[_overviewMap]?.getOverviewMap?.()
    if (typeof overviewMap?.setTarget === 'function') {
      overviewMap.setTarget(null)
    }
    this[_iccOutputType]?.cleanup?.()
    this[_unsubscribeDisplayColorSpace]?.()
    this[_unsubscribeDisplayColorSpace] = undefined

    if (typeof this[_overviewCollapseCleanup] === 'function') {
      this[_overviewCollapseCleanup]()
      this[_overviewCollapseCleanup] = undefined
    }

    unlistenKeys(this[_mapListenerKeys])
    this[_mapListenerKeys] = []
    if (this[_viewChangeFrame] !== undefined) {
      cancelAnimationFrame(this[_viewChangeFrame])
      this[_viewChangeFrame] = undefined
    }
    unlistenKeys(this[_drawingSourceListenerKeys])
    this[_drawingSourceListenerKeys] = []
    unlistenKeys(this[_bulkAnnotationSelectKey])
    this[_bulkAnnotationSelectKey] = undefined

    Object.values(this[_annotationGroups] || {}).forEach((group) => {
      unlistenKeys(group.listenerKeys)
      group.listenerKeys = []
      if (typeof group.cancelDebouncedUpdate === 'function') {
        group.cancelDebouncedUpdate()
      }
    })

    if (typeof this[_annotationManager]?.destroy === 'function') {
      this[_annotationManager].destroy()
    }

    const hooks = this[_windowDebugHooks]
    if (hooks != null) {
      for (const [name, bound] of Object.entries(hooks)) {
        if (window[name] === bound) {
          delete window[name]
        }
      }
      this[_windowDebugHooks] = undefined
    }

    const itemsRequiringDisposal = [
      ...Object.values(this[_opticalPaths] || {}),
      ...Object.values(this[_segments] || {}),
      ...Object.values(this[_mappings] || {}),
      ...Object.values(this[_annotationGroups] || {}),
    ]

    logger.info('items requiring disposal:', itemsRequiringDisposal.length)

    itemsRequiringDisposal.forEach((item) => {
      if (item.layer) {
        disposeLayer(item.layer, true)
        this[_map]?.removeLayer(item.layer)
      }
      if (item.overviewLayer) {
        disposeLayer(item.overviewLayer, true)
        this[_overviewMap]?.getOverviewMap()?.removeLayer?.(item.overviewLayer)
      }
      if (item.overlay) {
        disposeLayer(item.overlay, true)
        this[_map]?.removeOverlay(item.overlay)
      }
      if (item.layers) {
        item.layers.forEach((layer) => {
          disposeLayer(layer, true)
          this[_map]?.removeLayer(layer)
        })
      }
    })
    this[_features]?.clear()

    disposeMapLayers(this[_map], true)
    disposeOverviewMapLayers(this[_overviewMap], true)
    if (typeof this[_map]?.setTarget === 'function') {
      this[_map].setTarget(null)
    }
    this[_container] = null
    this[_opticalPaths] = {}
    this[_segments] = {}
    this[_mappings] = {}
    this[_annotationGroups] = {}
    this[_pointsSources] = {}
    this[_highResSources] = {}
    this[_clustersSources] = {}
    this[_retrievedBulkdata] = {}
    this[_iccProfiles] = []
    if (this[_workersRetained]) {
      this[_workersRetained] = false
      webWorkerManager.release()
    }
  }

  /**
   * Render the images in the specified viewport container.
   *
   * @param {Object} options - Rendering options.
   * @param {(string|HTMLElement)} options.container - HTML Element in which the viewer should be injected.
   */
  render({ container }) {
    const previousHooks = this[_windowDebugHooks]
    if (previousHooks != null) {
      for (const [name, bound] of Object.entries(previousHooks)) {
        if (window[name] === bound) {
          delete window[name]
        }
      }
    }
    const hooks = {
      toggleICCProfiles: this.toggleICCProfiles.bind(this),
      getICCProfiles: this.getICCProfiles.bind(this),
      cleanup: this.cleanup.bind(this),
      zoomToROI: this.zoomToROI.bind(this),
      toggleSegmentationInterpolation:
        this.toggleSegmentationInterpolation.bind(this),
    }
    this[_windowDebugHooks] = hooks
    Object.assign(window, hooks)

    if (container == null) {
      logger.error('container must be provided for rendering images')
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'container must be provided for rendering images',
      )
      this[_options].errorInterceptor(error)
      return
    }

    this[_container] = container
    this[_isCleanedUp] = false

    const itemsRequiringDecodersAndTransformers = [
      ...Object.values(this[_opticalPaths]),
      ...Object.values(this[_segments]),
      ...Object.values(this[_mappings]),
    ]

    const styleControlElement = (element) => {
      element.style.backgroundColor = 'rgba(255,255,255,.75)'
      element.style.color = 'black'
      element.style.padding = '2px'
      element.style.margin = '1px'
    }

    /**
     * OpenLayers requests tiles as soon as `setTarget` runs. Install a loader
     * first (ICC applied below once profiles resolve) so the source is never
     * asked to load with `loader` unset.
     */
    for (const item of itemsRequiringDecodersAndTransformers) {
      if (item.usePerFrameImages) {
        if (!item.hasLoader && item.layer.getVisible()) {
          _installPerFrameSegmentLoaders(item, {
            container,
            projection: this[_projection],
            interpolate: this[_segmentationInterpolate],
          })
        }
        continue
      }
      const source = item.layer.getSource()
      if (!source) {
        continue
      }
      source.setLoader(
        _createTileLoadFunction({
          targetElement: container,
          iccProfiles: null,
          ...item.loaderParams,
        }),
      )
      item.hasLoader = true
      /**
       * Tiles requested before ICC profiles arrive are drawn without them,
       * even when they finish loading after; they are loaded again with them
       */
      source.once('tileloadstart', () => {
        item.hasUncorrectedTiles = true
      })
    }

    this[_map].setTarget(container)
    const view = this[_map].getView()
    const projection = view.getProjection()
    view.fit(projection.getExtent(), { size: this[_map].getSize() })
    this[_updateOverviewMapSize]()

    if (this[_controls].overview && this[_overviewMap]) {
      /** Style overview element (overriding Openlayers CSS "ol-overviewmap") */
      const overviewElement = this[_controls].overview.element
      const overviewChildren = overviewElement.children
      const overviewmapElement = Object.values(overviewChildren).find(
        (c) => c.className === 'ol-overviewmap-map',
      )
      const buttonElement = Object.values(overviewChildren).find(
        (c) => c.type === 'button',
      )
      if (buttonElement) {
        buttonElement.title = 'Overview'
        buttonElement.style.border = '0.25px solid black'
        buttonElement.style.backgroundColor = 'white'
        buttonElement.style.cursor = 'pointer'
        buttonElement.style.margin = '0'
        /**
         * When expanded, pin the collapse control over the map so it cannot
         * sit in normal flow and add dead space under the mini-map. Re-apply
         * after every collapse toggle (OL flips `ol-collapsed` on click).
         */
        const syncOverviewCollapseButton = () => {
          if (overviewElement.classList.contains('ol-collapsed')) {
            buttonElement.style.position = ''
            buttonElement.style.bottom = ''
            buttonElement.style.left = ''
          } else {
            buttonElement.style.position = 'absolute'
            buttonElement.style.bottom = '0'
            buttonElement.style.left = '0'
          }
        }
        syncOverviewCollapseButton()
        if (!buttonElement.dataset.slimOverviewCollapseBound) {
          buttonElement.dataset.slimOverviewCollapseBound = '1'
          const onOverviewCollapseClick = () => {
            requestAnimationFrame(syncOverviewCollapseButton)
          }
          buttonElement.addEventListener('click', onOverviewCollapseClick)
          this[_overviewCollapseCleanup] = () => {
            buttonElement.removeEventListener('click', onOverviewCollapseClick)
            delete buttonElement.dataset.slimOverviewCollapseBound
            this[_overviewCollapseCleanup] = undefined
          }
        }
        const spanElement = buttonElement.children[0]
        spanElement.style.color = 'black'
        spanElement.style.backgroundColor = 'white'
      }
      if (overviewmapElement) {
        styleControlElement(overviewmapElement)
        overviewmapElement.style.border = '1px solid black'
        overviewmapElement.style.color = 'black'
        /**
         * Keep the mini-map flush inside the control so left/bottom viewport
         * insets stay equal (margin/padding from styleControlElement would
         * otherwise add uneven dead space under the map).
         */
        overviewmapElement.style.margin = '0'
        overviewmapElement.style.padding = '0'
      }
      overviewElement.style.margin = '0'
      overviewElement.style.padding = '0'
      overviewElement.style.left = '8px'
      overviewElement.style.bottom = '8px'
      this[_updateOverviewMapSize]()
    }

    const client = _getClient(
      this[_clients],
      Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
    )
    /** Coalesce concurrent ICC fetches for the same pyramid series */
    const iccFetchBySeries = new Map()

    const attachItemLoader = async (item) => {
      try {
        if (item.usePerFrameImages) {
          /** Segments shown before render had no container to load into */
          if (!item.hasLoader && item.layer.getVisible()) {
            _installPerFrameSegmentLoaders(item, {
              container,
              projection: this[_projection],
              interpolate: this[_segmentationInterpolate],
            })
          }
          return
        }

        const metadata = item.pyramid.metadata
        const seriesKey = Array.isArray(metadata)
          ? metadata
              .map((m) => m?.SOPInstanceUID)
              .filter(Boolean)
              .join('|') || 'none'
          : 'none'
        if (!iccFetchBySeries.has(seriesKey)) {
          iccFetchBySeries.set(
            seriesKey,
            _getIccProfiles({
              metadata,
              client,
              onError: (error) => {
                logger.error('Failed to fetch ICC profiles:', error)
                const customError = new CustomError(
                  errorTypes.VISUALIZATION,
                  'Failed to fetch ICC profiles',
                )
                this[_options].errorInterceptor(customError)
              },
            }),
          )
        }
        const profiles = await iccFetchBySeries.get(seriesKey)
        if (this[_isCleanedUp]) {
          return
        }
        /**
         * Remember non-empty profiles for getICCProfiles / toggle. Loaders must
         * use this item's own `profiles` so SEG/PM never inherit volume ICC.
         */
        if (profiles.length > 0) {
          this[_iccProfiles] = profiles
        }

        const source = item.layer.getSource()
        if (!source) {
          return
        }

        const useIcc = this[_isICCProfilesEnabled] && profiles.length > 0
        const loader = _createTileLoadFunction({
          targetElement: container,
          iccProfiles: useIcc ? profiles : null,
          iccOutputType: useIcc ? this[_iccOutputType].getValue() : undefined,
          ...item.loaderParams,
        })
        source.setLoader(loader)
        item.hasLoader = true
        /**
         * Tiles requested without the profiles keep their colors until loaded
         * again; load the visible ones again now, keeping them on screen
         * meanwhile. Skipped when the profiles came before any request.
         */
        if (
          useIcc &&
          item.hasUncorrectedTiles &&
          typeof item.createLayer === 'function'
        ) {
          _replaceSourceKeepingTiles(
            this[_map],
            item,
            _createLikeDataTileSource(source, loader, item.onTileLoadError),
            () => this[_isCleanedUp],
          )
        }
        item.hasUncorrectedTiles = false
      } catch (error) {
        logger.error('Failed to configure tile loader during render:', error)
        const customError = new CustomError(
          errorTypes.VISUALIZATION,
          'Failed to configure tile loader during render',
        )
        this[_options].errorInterceptor(customError)
      }
    }

    /** Upgrade the sync no-ICC loaders once profiles are available. */
    itemsRequiringDecodersAndTransformers.forEach((item) => {
      void attachItemLoader(item)
    })

    // Style scale element (overriding Openlayers CSS "ol-scale-line")
    const scaleElement = this[_controls].scale.element
    scaleElement.style.position = 'absolute'
    /** Match overview edge inset (8px) — avoid em units that drift with font-size. */
    scaleElement.style.right = '8px'
    scaleElement.style.bottom = '8px'
    scaleElement.style.left = 'auto'
    scaleElement.style.borderRadius = '4px'
    styleControlElement(scaleElement)
    scaleElement.style.margin = '0'
    const scaleInnerElement = this[_controls].scale.innerElement_
    scaleInnerElement.style.color = 'black'
    scaleInnerElement.style.fontWeight = '600'
    scaleInnerElement.style.fontSize = '10px'
    scaleInnerElement.style.textAlign = 'center'
    scaleInnerElement.style.borderWidth = '1.5px'
    scaleInnerElement.style.borderStyle = 'solid'
    scaleInnerElement.style.borderTop = 'none'
    scaleInnerElement.style.borderRightColor = 'black'
    scaleInnerElement.style.borderLeftColor = 'black'
    scaleInnerElement.style.borderBottomColor = 'black'
    scaleInnerElement.style.margin = '0'
    scaleInnerElement.style.willChange = 'contents,width'

    // Style position element (overriding Openlayers CSS "ol-mouse-position")
    if (this[_controls].position != null) {
      const positionElement = this[_controls].position.element
      positionElement.style.position = 'absolute'
      positionElement.style.right = '8px'
      positionElement.style.top = '8px'
      positionElement.style.left = 'auto'
      positionElement.style.bottom = 'auto'
      positionElement.style.fontWeight = '600'
      positionElement.style.fontSize = '10px'
      positionElement.style.textAlign = 'center'
      positionElement.style.borderRadius = '4px'
      styleControlElement(positionElement)
      positionElement.style.margin = '0'
    }
  }

  /**
   * Number of zoom levels.
   *
   * @type number
   */
  get numLevels() {
    return this[_pyramid].pixelSpacings.length
  }

  /**
   * Frame of Reference UID.
   *
   * @type string
   */
  get frameOfReferenceUID() {
    return this[_pyramid].metadata[0].FrameOfReferenceUID
  }

  /**
   * Get the pixel spacing at a given zoom level.
   *
   * @param {Object} options - Options.
   * @param {number} options.level - Zoom level.
   * @returns {number[]} Spacing between the centers of two neighboring pixels
   */
  getPixelSpacing(level) {
    return this[_pyramid].pixelSpacings[level].slice(0)
  }

  /**
   * Physical offset of images.
   * Offset along the X and Y axes of the slide coordinate system in
   * millimeter unit.
   *
   * @type number[]
   */
  get physicalOffset() {
    const point = applyTransform({
      coordinate: [0, 0],
      affine: this[_affine],
    })
    return [point[0], point[1], 0]
  }

  /**
   * Physical size of images.
   * Length along the X and Y axes of the slide coordinate system in
   * millimeter unit.
   *
   * @type number[]
   */
  get physicalSize() {
    const offset = this.physicalOffset
    const metadata = this[_pyramid].metadata[this[_pyramid].metadata.length - 1]
    const point = applyTransform({
      coordinate: [
        metadata.TotalPixelMatrixColumns,
        metadata.TotalPixelMatrixRows,
      ],
      affine: this[_affine],
    })
    return [Math.abs(point[0] - offset[0]), Math.abs(point[1] - offset[1])]
  }

  /**
   * Bounding box that contains the images.
   *
   * @type number[][]
   */
  get boundingBox() {
    const startPoint = this.physicalOffset
    const metadata = this[_pyramid].metadata[this[_pyramid].metadata.length - 1]
    const endPoint = applyTransform({
      coordinate: [
        metadata.TotalPixelMatrixColumns,
        metadata.TotalPixelMatrixRows,
      ],
      affine: this[_affine],
    })
    const offset = [
      Math.min(startPoint[0], endPoint[0]),
      Math.min(startPoint[1], endPoint[1]),
    ]
    const size = this.physicalSize
    return [offset, size]
  }

  /**
   * Navigate the view to a spatial position and resolution.
   *
   * The view is animated to the resolution of the pyramid level, or to
   * `resolution` when given, whether or not the view is constrained to the
   * resolutions of the tile grid (`useTileGridResolutions`).
   *
   * @param {Object} options - Options.
   * @param {number} [options.level] - Index of a pyramid level (0 is the
   * coarsest level, as for {@link viewer.VolumeImageViewer#getPixelSpacing})
   * @param {number} [options.resolution] - Size of a screen pixel in
   * millimeter, as in {@link viewer.VolumeImageViewer#getViewState}; takes
   * precedence over `level`
   * @param {number[]} [options.position] - X, Y coordinates in slide
   * coordinate system.
   */
  navigate({ level, position, resolution } = {}) {
    if (
      level != null &&
      !(Number.isInteger(level) && level >= 0 && level < this.numLevels)
    ) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Argument "level" must be an integer from 0 to ${this.numLevels - 1}.`,
      )
      throw this[_options].errorInterceptor(error)
    }

    let coordinates
    if (position != null) {
      coordinates = _scoord3dCoordinates2geometryCoordinates(
        position,
        this[_affineInverse],
      ).slice(0, 2)
    }

    if (
      resolution != null &&
      !(Number.isFinite(resolution) && resolution > 0)
    ) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Argument "resolution" must be a number greater than 0.',
      )
      throw this[_options].errorInterceptor(error)
    }

    /**
     * Animate by resolution, not by zoom: OpenLayers zoom levels match the
     * pyramid levels only when the view uses the tile grid resolutions
     */
    let mapResolution
    if (resolution != null) {
      mapResolution = resolution / this._getBasePixelSpacing()
    } else if (level != null) {
      mapResolution = this[_pyramid].resolutions[level]
    }

    const view = this[_map].getView()
    view.animate({
      center: coordinates,
      ...(mapResolution !== undefined ? { resolution: mapResolution } : {}),
    })
  }

  /**
   * Activate the draw interaction for graphic annotation of regions of interest.
   *
   * @param {Object} options - Drawing options
   * @param {string} options.geometryType - Name of the geometry type (point, circle, box, polygon, freehandpolygon, line, freehandline)
   * @param {number} [options.maxPoints] - Maximum number of points for "line"
   * geometry
   * @param {number} [options.minPoints] - Mininum number of points for "line"
   * geometry
   * @param {Object} [options.styleOptions] - Style options
   * @param {Object} [styleOptions.stroke] - Style options for the contour of
   * the geometry
   * @param {number[]} styleOptions.stroke.color - RGBA color of the contour
   * @param {number} styleOptions.stroke.width - Width of the contour
   * @param {Object} [styleOptions.fill] - Style options for the body of the
   * geometry
   * @param {number[]} styleOptions.fill.color - RGBA color of the body
   */
  activateDrawInteraction(options) {
    this.deactivateDrawInteraction()
    logger.info('activate "draw" interaction')

    const geometryOptionsMapping = {
      point: {
        type: 'Point',
        geometryName: 'Point',
      },
      circle: {
        type: 'Circle',
        geometryName: 'Circle',
      },
      box: {
        type: 'Circle',
        geometryName: 'Box',
        geometryFunction: createBox(),
      },
      polygon: {
        type: 'Polygon',
        geometryName: 'Polygon',
        freehand: false,
      },
      freehandpolygon: {
        type: 'Polygon',
        geometryName: 'FreeHandPolygon',
        freehand: true,
      },
      line: {
        type: 'LineString',
        geometryName: 'Line',
        freehand: false,
        maxPoints: options.maxPoints,
        minPoints: options.minPoints,
      },
      freehandline: {
        type: 'LineString',
        geometryName: 'FreeHandLine',
        freehand: true,
      },
    }

    if (!('geometryType' in options)) {
      logger.error('geometry type must be specified for drawing interaction')
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'geometry type must be specified for drawing interaction',
      )
      throw this[_options].errorInterceptor(error)
    }

    if (!(options.geometryType in geometryOptionsMapping)) {
      logger.error(`unsupported geometry type "${options.geometryType}"`)
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `unsupported geometry type "${options.geometryType}"`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const internalDrawOptions = { source: this[_drawingSource] }
    const geometryDrawOptions = geometryOptionsMapping[options.geometryType]
    const builtInDrawOptions = {
      [Enums.InternalProperties.Marker]:
        options[Enums.InternalProperties.Marker],
      [Enums.InternalProperties.Markup]:
        options[Enums.InternalProperties.Markup],
      [Enums.InternalProperties.Label]: options[Enums.InternalProperties.Label],
    }
    const drawOptions = Object.assign(
      internalDrawOptions,
      geometryDrawOptions,
      builtInDrawOptions,
    )

    /**
     * OpenLayers Draw paints the in-progress sketch with `style`, not the
     * feature style set on drawstart. Without this the preview stays the
     * library default blue until DRAW_END.
     */
    const sketchStyleOptions =
      options[Enums.InternalProperties.StyleOptions] ?? options.styleOptions
    if (sketchStyleOptions !== undefined) {
      drawOptions.style = _getOpenLayersDrawStyle(sketchStyleOptions)
    }

    /**
     * This used to define which mouse buttons will fire the action.
     *
     * bindings: {
     *   mouseButtons can be 'left', 'right' and/or 'middle'. if absent, the action is bound to all mouse buttons.
     *   mouseButtons: ['left', 'right'],
     *   modifierKey can be 'shift', 'ctrl' or 'alt'. If not present, the action is bound to no modifier key.
     *   modifierKey: 'ctrl' // The modifier
     * },
     */
    if (options.bindings) {
      drawOptions.condition = _getInteractionBindingCondition(options.bindings)
    }

    this[_interactions].draw = new Draw(drawOptions)
    const container = this[_map].getTargetElement()

    this[_interactions].draw.on(Enums.InteractionEvents.DRAW_START, (event) => {
      event.feature.setProperties(builtInDrawOptions, true)
      event.feature.setId(_generateUID())

      /** Set external styles before calling internal annotation hooks */
      _setFeatureStyle(event.feature, sketchStyleOptions)

      this[_annotationManager].onDrawStart(event)

      _wireMeasurementsAndQualitativeEvaluationsEvents(
        this[_map],
        event.feature,
        this[_pyramid].metadata,
        this[_affine],
        () => this[_annotationManager].getMeasurementUnit(),
      )
    })

    this[_interactions].draw.on(Enums.InteractionEvents.DRAW_ABORT, (event) => {
      this[_annotationManager].onDrawAbort(event)
    })

    this[_interactions].draw.on(Enums.InteractionEvents.DRAW_END, (event) => {
      this[_annotationManager].onDrawEnd(event)
      publish(
        container,
        EVENT.ROI_DRAWN,
        this._getROIFromFeature(
          event.feature,
          this[_pyramid].metadata,
          this[_affine],
        ),
      )
    })

    this[_map].addInteraction(this[_interactions].draw)
  }

  /**
   * Deactivate draw interaction.
   */
  deactivateDrawInteraction() {
    logger.info('deactivate "draw" interaction')
    if (this[_interactions].draw !== undefined) {
      this[_map].removeInteraction(this[_interactions].draw)
      this[_interactions].draw = undefined
    }
  }

  /**
   * Whether draw interaction is active
   *
   * @type boolean
   */
  get isDrawInteractionActive() {
    return this[_interactions].draw !== undefined
  }

  /**
   * Whether drag pan interaction is active.
   *
   * @type boolean
   */
  get isDragPanInteractionActive() {
    return this[_interactions].dragPan !== undefined
  }

  /**
   * Whether drag zoom interaction is active.
   *
   * @type boolean
   */
  get isDragZoomInteractionActive() {
    return this[_interactions].dragZoom !== undefined
  }

  /**
   * Whether translate interaction is active.
   *
   * @type boolean
   */
  get isTranslateInteractionActive() {
    return this[_interactions].translate !== undefined
  }

  /**
   * Activate translate interaction.
   *
   * @param {Object} options - Translation options.
   */
  activateTranslateInteraction(options = {}) {
    this.deactivateTranslateInteraction()

    logger.info('activate "translate" interaction')

    const translateOptions = { layers: [this[_drawingLayer]] }

    /**
     * Get conditional mouse bindings
     * See "options.binding" comment in activateDrawInteraction() definition.
     */
    if (options.bindings) {
      translateOptions.condition = _getInteractionBindingCondition(
        options.bindings,
      )
    }

    this[_interactions].translate = new Translate(translateOptions)
    this[_map].addInteraction(this[_interactions].translate)
  }

  /**
   * Zoom the map view to the feature with the given ROI id.
   *
   * @param {string} uid - Unique identifier of the region of interest or annotation group UID
   */
  zoomToROI(uid) {
    const feature =
      this[_drawingSource].getFeatureById(uid) ||
      this[_highResSources]?.[uid]?.getFeatures()?.[0] ||
      this[_pointsSources]?.[uid]?.getFeatures()?.[0] ||
      this[_clustersSources]?.[uid]?.getFeatures()?.[0]
    if (!feature) {
      logger.warn(`Could not find a ROI with UID "${uid}" to zoom to.`)
      return
    }
    const geometry = feature.getGeometry()
    if (!geometry) {
      logger.warn(`Feature with UID "${uid}" has no geometry to zoom to.`)
      return
    }
    const view = this[_map].getView()
    // Expand the extent by a scale factor (e.g., 1.5x)
    const extent = geometry.getExtent()
    const center = getCenter(extent)
    const width = getWidth(extent)
    const height = getHeight(extent)
    const scale = 7
    const newWidth = width * scale
    const newHeight = height * scale
    const expandedExtent = [
      center[0] - newWidth / 2,
      center[1] - newHeight / 2,
      center[0] + newWidth / 2,
      center[1] + newHeight / 2,
    ]
    view.fit(expandedExtent, { duration: 500 })
  }

  /**
   * Extract and transform the region of interest (ROI).
   *
   * @param {Object} feature - Openlayers Feature
   * @param {Object[]} pyramid - Metadata for resolution levels of image pyramid
   * @param {number[][]} affine - 3x3 affine transformation matrix
   * @param {Object} context - Context
   * @returns {roi.ROI} Region of interest
   * @private
   */
  _getROIFromFeature(feature, pyramid, affine) {
    let scoord3d
    try {
      scoord3d = _geometry2Scoord3d(feature, pyramid, affine)
    } catch (error) {
      const uid = feature.getId()
      this.removeROI(uid)
      const roiError = new CustomError(
        errorTypes.VISUALIZATION,
        `Unable to get ROI: ${error.message}`,
      )
      throw this[_options].errorInterceptor(roiError || error)
    }

    const featureProperties = feature.getProperties()
    const properties = {
      measurements: featureProperties.measurements,
      evaluations: featureProperties.evaluations,
    }
    const uid = feature.getId()
    if (uid) {
      return new ROI({ scoord3d, properties, uid })
    }
  }

  /**
   * Toggle overview map.
   *
   * @returns {void}
   */
  toggleOverviewMap() {
    if (this[_overviewMap]) {
      const controls = this[_map].getControls()
      const overview = controls.getArray().find((c) => c === this[_overviewMap])
      if (overview) {
        this[_map].removeControl(this[_overviewMap])
        delete this[_controls].overview
      } else {
        this[_controls].overview = this[_overviewMap]
        this[_map].addControl(this[_overviewMap])
        const map = this[_overviewMap].getOverviewMap()
        const view = map.getView()
        const projection = view.getProjection()
        view.fit(projection.getExtent(), { size: map.getSize() })
      }
    }
  }

  /**
   * Deactivate translate interaction.
   *
   * @returns {void}
   */
  deactivateTranslateInteraction() {
    logger.info('deactivate "translate" interaction')
    if (this[_interactions].translate) {
      this[_map].removeInteraction(this[_interactions].translate)
      this[_interactions].translate = undefined
    }
  }

  /**
   * Activate drag zoom interaction.
   *
   * @param {Object} options - Options.
   */
  activateDragZoomInteraction(options = {}) {
    this.deactivateDragZoomInteraction()

    logger.info('activate "dragZoom" interaction')

    const dragZoomOptions = { layers: [this[_drawingLayer]] }

    /**
     * Get conditional mouse bindings
     * See "options.binding" comment in activateDrawInteraction() definition.
     */
    if (options.bindings) {
      dragZoomOptions.condition = _getInteractionBindingCondition(
        options.bindings,
      )
    }

    this[_interactions].dragZoom = new DragZoom(dragZoomOptions)
    this[_map].addInteraction(this[_interactions].dragZoom)
  }

  /**
   * Deactivate drag zoom interaction.
   */
  deactivateDragZoomInteraction() {
    logger.info('deactivate "dragZoom" interaction')
    if (this[_interactions].dragZoom) {
      this[_map].removeInteraction(this[_interactions].dragZoom)
      this[_interactions].dragZoom = undefined
    }
  }

  /**
   * Activate select interaction.
   *
   * @param {Object} options selection options.
   */
  activateSelectInteraction(options = {}) {
    this.deactivateSelectInteraction()

    logger.info('activate "select" interaction')

    const selectOptions = { layers: [this[_drawingLayer]] }

    /**
     * Get conditional mouse bindings
     * See "options.binding" comment in activateDrawInteraction() definition.
     */
    if (options.bindings) {
      selectOptions.condition = _getInteractionBindingCondition(
        options.bindings,
      )
    }

    this[_interactions].select = new Select(selectOptions)
    const container = this[_map].getTargetElement()

    this[_interactions].select.on('select', (e) => {
      if (e.selected[0]?.getId()) {
        publish(
          container,
          EVENT.ROI_SELECTED,
          this._getROIFromFeature(
            e.selected[0],
            this[_pyramid].metadata,
            this[_affine],
          ),
        )
      }
    })

    this[_map].addInteraction(this[_interactions].select)
  }

  /**
   * Deactivate select interaction.
   */
  deactivateSelectInteraction() {
    logger.info('deactivate "select" interaction')
    if (this[_interactions].select) {
      this[_map].removeInteraction(this[_interactions].select)
      this[_interactions].select = undefined
    }
  }

  /**
   * Clear all selections.
   */
  clearSelections() {
    this.deactivateSelectInteraction()
    this.activateSelectInteraction()
  }

  /**
   * Activate drag pan interaction.
   *
   * @param {Object} options - Options.
   */
  activateDragPanInteraction(options = {}) {
    this.deactivateDragPanInteraction()

    logger.info('activate "drag pan" interaction')

    const dragPanOptions = {
      features: this[_features],
    }

    /**
     * Get conditional mouse bindings
     * See "options.binding" comment in activateDrawInteraction() definition.
     */
    if (options.bindings) {
      dragPanOptions.condition = _getInteractionBindingCondition(
        options.bindings,
      )
    }

    this[_interactions].dragPan = new DragPan(dragPanOptions)
    this[_map].addInteraction(this[_interactions].dragPan)
  }

  /**
   * Deactivate drag pan interaction.
   */
  deactivateDragPanInteraction() {
    logger.info('deactivate "drag pan" interaction')
    if (this[_interactions].dragPan) {
      this[_map].removeInteraction(this[_interactions].dragPan)
      this[_interactions].dragPan = undefined
    }
  }

  /**
   * Activate snap interaction.
   *
   * @param {Object} options - Snap options.
   */
  activateSnapInteraction(_options = {}) {
    this.deactivateSnapInteraction()
    logger.info('activate "snap" interaction')
    this[_interactions].snap = new Snap({
      source: this[_drawingSource],
    })

    this[_map].addInteraction(this[_interactions].snap)
  }

  /**
   * Deactivate snap interaction.
   */
  deactivateSnapInteraction() {
    logger.info('deactivate "snap" interaction')
    if (this[_interactions].snap) {
      this[_map].removeInteraction(this[_interactions].snap)
      this[_interactions].snap = undefined
    }
  }

  /**
   * Whether select interaction is active.
   *
   * @type boolean
   */
  get isSelectInteractionActive() {
    return this[_interactions].select !== undefined
  }

  /**
   * Activate modify interaction.
   *
   * @param {Object} options - Modification options.
   */
  activateModifyInteraction(options = {}) {
    this.deactivateModifyInteraction()

    logger.info('activate "modify" interaction')

    const modifyOptions = {
      features: this[_features],
      insertVertexCondition: (_event) => true,
    }

    /**
     * Get conditional mouse bindings
     * See "options.binding" comment in activateDrawInteraction() definition.
     */
    if (options.bindings) {
      modifyOptions.condition = _getInteractionBindingCondition(
        options.bindings,
      )
    }

    this[_interactions].modify = new Modify(modifyOptions)
    const container = this[_map].getTargetElement()

    this[_interactions].modify.on(
      Enums.InteractionEvents.MODIFY_END,
      (event) => {
        const feature = event.features.item(0)
        _updateFeatureMeasurements(
          this[_map],
          feature,
          this[_pyramid].metadata,
          this[_affine],
          () => this[_annotationManager].getMeasurementUnit(),
        )
        this[_annotationManager].onUpdate(feature)
        publish(
          container,
          EVENT.ROI_MODIFIED,
          this._getROIFromFeature(
            feature,
            this[_pyramid].metadata,
            this[_affine],
          ),
        )
      },
    )

    this[_map].addInteraction(this[_interactions].modify)
  }

  /**
   * Deactivate modify interaction.
   */
  deactivateModifyInteraction() {
    logger.info('deactivate "modify" interaction')
    if (this[_interactions].modify) {
      this[_map].removeInteraction(this[_interactions].modify)
      this[_interactions].modify = undefined
    }
  }

  /**
   * Whether modify interaction is active.
   *
   * @type boolean
   */
  get isModifyInteractionActive() {
    return this[_interactions].modify !== undefined
  }

  /**
   * Get all annotated regions of interest.
   *
   * @returns {roi.ROI[]} Array of regions of interest.
   */
  getAllROIs() {
    const rois = []
    this[_features].forEach((item) => {
      rois.push(this.getROI(item.getId()))
    })
    return rois
  }

  collapseOverviewMap() {
    if (this[_overviewMap]) {
      this[_overviewMap].setCollapsed(true)
    }
  }

  expandOverviewMap() {
    if (this[_overviewMap]) {
      this[_overviewMap].setCollapsed(true)
    }
  }

  /**
   * Number of annotated regions of interest.
   *
   * @return {number}
   */
  get numberOfROIs() {
    return this[_features].getLength()
  }

  /**
   * Get an individual annotated region of interest.
   *
   * @param {string} uid - Unique identifier of the region of interest
   * @returns {roi.ROI} Region of interest.
   */
  getROI(uid) {
    const feature = this[_drawingSource].getFeatureById(uid)
    if (feature == null) {
      logger.warn(`Could not find a ROI with UID "${uid}".`)
      return
    }
    return this._getROIFromFeature(
      feature,
      this[_pyramid].metadata,
      this[_affine],
    )
  }

  /**
   * Add a measurement to a region of interest.
   *
   * @param {string} uid - Unique identifier of the region of interest
   * @param {Object} item - NUM content item representing a measurement
   */
  addROIMeasurement(uid, item) {
    const meaning = item.ConceptNameCodeSequence[0].CodeMeaning
    logger.info(`add measurement "${meaning}" to ROI ${uid}`)
    this[_features].forEach((feature) => {
      const id = feature.getId()
      if (id === uid) {
        const properties = feature.getProperties()
        if (!(Enums.InternalProperties.Measurements in properties)) {
          properties[Enums.InternalProperties.Measurements] = [item]
        } else {
          properties[Enums.InternalProperties.Measurements].push(item)
        }
        feature.setProperties(properties, true)
      }
    })
  }

  /**
   * Add a qualitative evaluation to a region of interest.
   *
   * @param {string} uid - Unique identifier of the region of interest
   * @param {Object} item - CODE content item representing a qualitative evaluation
   */
  addROIEvaluation(uid, item) {
    const meaning = item.ConceptNameCodeSequence[0].CodeMeaning
    logger.info(`add qualitative evaluation "${meaning}" to ROI ${uid}`)
    this[_features].forEach((feature) => {
      const id = feature.getId()
      if (id === uid) {
        const properties = feature.getProperties()
        if (!(Enums.InternalProperties.Evaluations in properties)) {
          properties[Enums.InternalProperties.Evaluations] = [item]
        } else {
          properties[Enums.InternalProperties.Evaluations].push(item)
        }
        feature.setProperties(properties, true)
      }
    })
  }

  /**
   * Pop the most recently annotated regions of interest.
   *
   * @returns {roi.ROI} Regions of interest.
   */
  popROI() {
    logger.info('pop ROI')
    const feature = this[_features].pop()
    return this._getROIFromFeature(
      feature,
      this[_pyramid].metadata,
      this[_affine],
    )
  }

  /**
   * Add a regions of interest.
   *
   * @param {roi.ROI} roi - Regions of interest
   * @param {Object} [styleOptions] - Style options
   * @param {Object} [styleOptions.stroke] - Style options for the contour of
   * the geometry
   * @param {number[]} styleOptions.stroke.color - RGBA color of the contour
   * @param {number} styleOptions.stroke.width - Width of the contour
   * @param {Object} [styleOptions.fill] - Style options for the body of the
   * geometry
   * @param {number[]} styleOptions.fill.color - RGBA color of the body
   */
  addROI(roi, styleOptions = {}) {
    logger.info(`add ROI "${roi.uid}"`)

    /** Drawn features are already on the source; restyle instead of duplicating. */
    for (let i = 0; i < this[_features].getLength(); i++) {
      const existing = this[_features].item(i)
      if (existing.getId() === roi.uid) {
        logger.warn(`ROI "${roi.uid}" not added because it already exists`)
        _addROIPropertiesToFeature(existing, roi.properties, true)
        _setFeatureStyle(existing, styleOptions)
        const isVisible = Object.keys(styleOptions).length !== 0
        this[_annotationManager].setMarkupVisibility(roi.uid, isVisible)
        return
      }
    }

    // TODO: Check for 3D coordinate dimentionality?
    const frameOfReferenceUID = this[_pyramid].metadata.FrameOfReferenceUID
    if (roi.frameOfReferenceUID !== frameOfReferenceUID) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Frame of Reference UID of ROI ${roi.uid} does not match ` +
          'Frame of Reference UID of source images.',
      )
      throw this[_options].errorInterceptor(error)
    }

    const geometry = _scoord3d2Geometry(roi.scoord3d, this[_affineInverse])
    const featureOptions = { geometry }

    const feature = new Feature(featureOptions)
    _addROIPropertiesToFeature(feature, roi.properties, true)
    feature.setId(roi.uid)

    _wireMeasurementsAndQualitativeEvaluationsEvents(
      this[_map],
      feature,
      this[_pyramid].metadata,
      this[_affine],
      () => this[_annotationManager].getMeasurementUnit(),
    )

    this[_features].push(feature)
    _setFeatureStyle(feature, styleOptions)
    const isVisible = Object.keys(styleOptions).length !== 0
    this[_annotationManager].setMarkupVisibility(roi.uid, isVisible)
  }

  /**
   * Preferred unit for measurement markup labels and ROI measurement content
   * items. Pass `µm` / `μm` / `mm`, or `undefined` / `null` / `''` to restore
   * automatic units from the view scale.
   *
   * @param {string|undefined|null} unit
   * @returns {void}
   */
  setMeasurementUnit(unit) {
    this[_annotationManager].setMeasurementUnit(unit)
  }

  /**
   * @returns {'μm'|'mm'|undefined}
   */
  getMeasurementUnit() {
    return this[_annotationManager].getMeasurementUnit()
  }

  /**
   * Color for measurement-value labels and the dotted link line to the ROI.
   * Pass a CSS color string or `[r,g,b]` / `[r,g,b,a]`. Empty / null clears
   * the preference so labels follow each ROI stroke color again.
   *
   * @param {string|number[]|undefined|null} color
   * @returns {void}
   */
  setMarkupLabelColor(color) {
    this[_annotationManager].setMarkupLabelColor(color)
  }

  /**
   * @returns {string|number[]|undefined}
   */
  getMarkupLabelColor() {
    return this[_annotationManager].getMarkupLabelColor()
  }

  /**
   * Font size (px) for measurement-value labels on the slide. Pass empty /
   * null / undefined to restore the library default.
   *
   * @param {number|string|undefined|null} size
   * @returns {void}
   */
  setMarkupLabelFontSize(size) {
    this[_annotationManager].setMarkupLabelFontSize(size)
  }

  /**
   * @returns {number|undefined}
   */
  getMarkupLabelFontSize() {
    return this[_annotationManager].getMarkupLabelFontSize()
  }

  /**
   * Update properties of a region of interest.
   *
   * @param {Object} roi - ROI to be updated
   * @param {string} roi.uid - Unique identifier of the region of interest
   * @param {Object} roi.properties - ROI properties
   * @param {Object} [roi.properties.measurements] - ROI measurements
   * @param {Object} [roi.properties.evaluations] - ROI evaluations
   * @param {Object} [roi.properties.label] - ROI label
   * @param {Object} [roi.properties.marker] - ROI marker
   */
  updateROI({ uid, properties = {} }) {
    if (!uid) return
    logger.info(`update ROI ${uid}`)
    const feature = this[_drawingSource].getFeatureById(uid)
    _addROIPropertiesToFeature(feature, properties)
    this[_annotationManager].onUpdate(feature)
  }

  /**
   * Get the style of a region of interest.
   *
   * @param {string} uid - Unique identifier of the regions of interest
   *
   * @returns {Object} - Style settings
   */
  getROIStyle(uid) {
    const feature = this[_features].getArray().find((feature) => {
      return feature.getId() === uid
    })

    if (feature == null) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Could not find a ROI with UID "${uid}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const style = feature.getStyle()
    const stroke = style.getStroke()
    const fill = style.getFill()
    return {
      stroke: {
        color: stroke.getColor(),
        width: stroke.getWidth(),
      },
      fill: {
        color: fill.getColor(),
      },
    }
  }

  /**
   * Set the style of a region of interest.
   *
   * @param {string} uid - Unique identifier of the regions of interest
   * @param {Object} styleOptions - Style options
   * @param {Object} [styleOptions.stroke] - Style options for the contour of
   * the geometry
   * @param {number[]} styleOptions.stroke.color - RGBA color of the contour
   * @param {number} styleOptions.stroke.width - Width of the contour
   * @param {Object} [styleOptions.fill] - Style options for the body of the
   * geometry
   * @param {number[]} styleOptions.fill.color - RGBA color of the body
   */
  setROIStyle(uid, styleOptions = {}) {
    this[_features].forEach((feature) => {
      const id = feature.getId()
      if (id === uid) {
        _setFeatureStyle(feature, styleOptions)
        const isVisible = Object.keys(styleOptions).length !== 0
        this[_annotationManager].setMarkupVisibility(id, isVisible)
      }
    })
  }

  /**
   * Add a new viewport overlay.
   *
   * @param {Object} options - Overlay options
   * @param {Object} options.element - The custom overlay HTML element
   * @param {number[]} options.coordinates - Offset of the overlay along the X and
   * Y axes of the slide coordinate system
   * @param {bool} [options.coordinates=false] - Whether the viewer should
   * automatically navigate to the element such that it is in focus and fully
   * visible
   * @param {string} [options.className] - Class to style the overlay container
   */
  addViewportOverlay({ element, coordinates, navigate, className }) {
    const offset = _scoord3dCoordinates2geometryCoordinates(
      coordinates,
      this[_affineInverse],
    )
    const overlay = new Overlay({
      element,
      className:
        className != null
          ? `ol-overlay-container ol-selectable ${className}`
          : 'ol-overlay-container ol-selectable',
      offset,
      autoPan: navigate != null ? navigate : false,
      stopEvent: false,
    })
    this[_overlays][element.id] = overlay
    this[_map].addOverlay(overlay)
  }

  /**
   * Remove an existing viewport overlay.
   *
   * @param {Object} options - Overlay options
   * @param {Object} options.element - The custom overlay HTML element
   */
  removeViewportOverlay({ element }) {
    const id = element.id
    if (id in this[_overlays]) {
      const overlay = this[_overlays][id]
      this[_map].removeOverlay(overlay)
      delete this[_overlays][id]
    }
  }

  /**
   * Remove an individual regions of interest.
   *
   * @param {string} uid - Unique identifier of the region of interest
   */
  removeROI(uid) {
    logger.info(`remove ROI ${uid}`)
    const feature = this[_drawingSource].getFeatureById(uid)

    if (feature) {
      this[_features].remove(feature)
      this[_annotationManager].onRemove(feature)
      return
    }

    /**
     * If failed to draw/cache feature in drawing source, call onFailure
     * to avoid trash of broken annotations
     */
    this[_annotationManager].onFailure(uid)
  }

  /**
   * Remove all annotated regions of interest.
   */
  removeAllROIs() {
    logger.info('remove all ROIs')
    this[_features].clear()
  }

  /**
   * Hide annotated regions of interest.
   */
  hideROIs() {
    logger.info('hide ROIs')
    this[_drawingLayer].setVisible(false)
    this[_annotationManager].setVisible(false)
  }

  /**
   * Show annotated regions of interest.
   */
  showROIs() {
    logger.info('show ROIs')
    this[_drawingLayer].setVisible(true)
    this[_annotationManager].setVisible(true)
  }

  /**
   * Whether annotated regions of interest are currently visible.
   *
   * @return {boolean}
   */
  get areROIsVisible() {
    return this[_drawingLayer].getVisible()
  }

  /**
   * Compute whether the current view is in high-resolution mode based on pixel size vs threshold.
   * When clusteringPixelSizeThreshold is undefined, returns true (always high-res, clustering disabled).
   * Validates resolutions, currentResolution, and pixelSpacings to avoid NaN/TypeError.
   *
   * @param {import('ol/View').default} view - OpenLayers map view
   * @returns {boolean} true if high-resolution layer should be shown
   * @private
   */
  _computeIsHighResolution(view) {
    const clusteringPixelSizeThreshold =
      this[_annotationOptions]?.clusteringPixelSizeThreshold
    if (clusteringPixelSizeThreshold === undefined) {
      return true
    }

    const currentResolution = view.getResolution()
    if (
      typeof currentResolution !== 'number' ||
      !Number.isFinite(currentResolution) ||
      currentResolution <= 0
    ) {
      return true
    }

    const resolutions = this[_tileGrid].getResolutions()
    if (!resolutions || resolutions.length === 0) {
      return true
    }

    let closestLevelIndex = 0
    if (resolutions.length >= 2) {
      let minDiff = Math.abs(resolutions[0] - currentResolution)
      for (let i = 1; i < resolutions.length; i++) {
        const diff = Math.abs(resolutions[i] - currentResolution)
        if (diff < minDiff) {
          minDiff = diff
          closestLevelIndex = i
        }
      }
    }

    const pixelSpacings = this[_pyramid].pixelSpacings
    const currentPixelSpacing = pixelSpacings?.[closestLevelIndex]
    if (!currentPixelSpacing || currentPixelSpacing.length < 2) {
      return true
    }

    const currentPixelSize = Math.min(
      currentPixelSpacing[0],
      currentPixelSpacing[1],
    )
    return currentPixelSize <= clusteringPixelSizeThreshold
  }

  /**
   * Handle the start of a bulk annotations features load event.
   * @private
   */
  _onBulkAnnotationsFeaturesLoadStart(event) {
    const container = this[_map].getTargetElement()
    publish(container, EVENT.LOADING_STARTED, event)
  }

  /**
   * Handle the end of a bulk annotations features load event.
   * @private
   */
  _onBulkAnnotationsFeaturesLoadEnd(event) {
    const container = this[_map].getTargetElement()
    publish(container, EVENT.LOADING_ENDED, event)
  }

  /**
   * Handle the error of a bulk annotations features load event.
   * @private
   */
  _onBulkAnnotationsFeaturesLoadError(event) {
    const container = this[_map].getTargetElement()
    const customError = new CustomError(
      errorTypes.VISUALIZATION,
      `Failed to load bulk annotations: ${event.type}`,
    )
    publish(container, EVENT.LOADING_ERROR, customError)
  }

  /**
   * Add annotation groups.
   *
   * @param {metadata.MicroscopyBulkSimpleAnnotations} metadata - Metadata of a
   * DICOM Microscopy Simple Bulk Annotations instance
   */
  addAnnotationGroups(metadata) {
    logger.info(
      'add annotation groups of Microscopy Bulk Simple Annotation instances ' +
        `of series "${metadata.SeriesInstanceUID}"`,
    )
    const defaultAnnotationGroupStyle = {
      opacity: 1.0,
      color: this[_options].primaryColor,
    }

    // Helper function to extract color from annotation group metadata
    const extractAnnotationGroupColor = (annotationGroupItem) => {
      if (
        annotationGroupItem.RecommendedDisplayCIELabValue &&
        Array.isArray(annotationGroupItem.RecommendedDisplayCIELabValue)
      ) {
        try {
          // Convert CIELab to RGB using dcmjs
          const labValues = annotationGroupItem.RecommendedDisplayCIELabValue
          if (labValues.length >= 3) {
            const rgb = dcmjs.data.Colors.dicomlab2RGB(labValues)
            // Convert from 0-1 range to 0-255 range and round to integers
            return [
              Math.max(0, Math.min(255, Math.round(rgb[0] * 255))),
              Math.max(0, Math.min(255, Math.round(rgb[1] * 255))),
              Math.max(0, Math.min(255, Math.round(rgb[2] * 255))),
            ]
          }
        } catch (error) {
          logger.warn(
            'Failed to convert CIELab to RGB for annotation group:',
            error,
          )
        }
      }
      return null
    }

    // We need to bind those variables to constants for the loader function
    const client = _getClient(
      this[_clients],
      Enums.SOPClassUIDs.VL_WHOLE_SLIDE_MICROSCOPY_IMAGE,
    )
    const pyramid = this[_pyramid].metadata
    const affineInverse = this[_affineInverse]
    const affine = this[_affine]
    const map = this[_map]
    const view = map.getView()
    const isHighResolution = () => this._computeIsHighResolution(view)

    /**
     * Groups of annotations sharing common characteristics, such as graphic type,
     * properties or measurements.
     */
    metadata.AnnotationGroupSequence.forEach((item) => {
      const annotationGroupUID = item.AnnotationGroupUID

      // Extract color from metadata if available
      const extractedColor = extractAnnotationGroupColor(item)
      const annotationGroupStyle = {
        opacity: defaultAnnotationGroupStyle.opacity,
        color: extractedColor || defaultAnnotationGroupStyle.color,
      }

      const annotationGroup = {
        annotationGroup: new AnnotationGroup({
          uid: annotationGroupUID,
          number: item.AnnotationGroupNumber,
          label: item.AnnotationGroupLabel,
          algorithmType: item.AnnotationGroupGenerationType,
          algorithmName: item.AnnotationGroupAlgorithmIdentificationSequence
            ? item.AnnotationGroupAlgorithmIdentificationSequence[0]
                .AlgorithmName
            : '',
          propertyCategory: item.AnnotationPropertyCategoryCodeSequence[0],
          propertyType: item.AnnotationPropertyTypeCodeSequence[0],
          studyInstanceUID: metadata.StudyInstanceUID,
          seriesInstanceUID: metadata.SeriesInstanceUID,
          sopInstanceUIDs: [metadata.SOPInstanceUID],
          referencedSeriesInstanceUID:
            metadata.ReferencedSeriesSequence[0].SeriesInstanceUID,
          referencedSOPInstanceUID:
            metadata.ReferencedImageSequence[0].ReferencedSOPInstanceUID,
        }),
        style: { ...annotationGroupStyle },
        defaultStyle: annotationGroupStyle,
        metadata,
        /** OpenLayers keys owned by this group (unsubscribed on remove/cleanup) */
        listenerKeys: [],
        cancelDebouncedUpdate: undefined,
      }

      if (this[_annotationGroups][annotationGroupUID]) {
        logger.info('annotation group already added', annotationGroupUID)
        return
      }

      const { bulkdataReferences } = annotationGroup.metadata

      // TODO: figure out how to use "loader" with bbox or tile "strategy"?
      const annotationGroupIndex = annotationGroup.annotationGroup.number - 1
      const metadataItem =
        annotationGroup.metadata.AnnotationGroupSequence[annotationGroupIndex]
      if (!metadataItem) {
        logger.warn(
          `skip annotation group "${annotationGroupUID}": invalid annotation group number or annotation group sequence`,
        )
        return
      }

      /**
       * Bulkdata may not be available, since it's possible that all information
       * has been included into the metadata by value as InlineBinary. It must
       * only be provided if information has been included by reference as
       * BulkDataURI.
       */
      let bulkdataItem
      if (bulkdataReferences.AnnotationGroupSequence != null) {
        bulkdataItem =
          bulkdataReferences.AnnotationGroupSequence[annotationGroupIndex]
      }

      /**
       * The number of Annotations in this Annotation Group.
       * Each point, open polyline or closed polygon, circle,
       * ellipse or rectangle is counted as one Annotation.
       */
      const numberOfAnnotations = Number(metadataItem.NumberOfAnnotations)

      /** Point, Open/Closed Polygon, Circle, Ellipse, etc. */
      const graphicType = metadataItem.GraphicType
      /** 2D or 3D dimentionality: (x, y) if value 2 and (x, y, z) if value 3. */
      const coordinateDimensionality = _getCoordinateDimensionality(
        metadataItem,
        annotationGroup.metadata.AnnotationCoordinateType,
      )

      const refImage = this[_pyramid].metadata[0]
      /** TODO: This should throw error? */
      if (
        coordinateDimensionality === '3D' &&
        refImage.FrameOfReferenceUID !== metadata.FrameOfReferenceUID
      ) {
        throw new Error(
          'Microscopy Bulk Simple Annotation instances must have the same ' +
            'Frame of Reference UID as the corresponding source images.',
        )
      }

      /** Required if all points are in the same Z plane. */
      const commonZCoordinate = _getCommonZCoordinate(metadataItem)
      let areAnnotationsLoaded = false

      const cacheBulkAnnotations = (id, data) => {
        this[_retrievedBulkdata][id] = data
      }
      const getCachedBulkAnnotations = (id) => this[_retrievedBulkdata][id]

      const errorInterceptor = this[_options].errorInterceptor

      const bulkAnnotationsLoader = function (
        featureFunction,
        success,
        failure,
      ) {
        logger.info('load bulk annotations layer')

        const processBulkAnnotations = (retrievedBulkdata) => {
          logger.info('process bulk annotations', retrievedBulkdata)
          areAnnotationsLoaded = true

          const [graphicData, graphicIndex, measurements] = retrievedBulkdata

          logger.debug('graphic data:', graphicData?.length)
          logger.debug('graphic index:', graphicIndex?.length)
          logger.debug('measurements:', measurements?.length)

          logger.info(
            'compute statistics for measurement values ' +
              `of annotation group "${annotationGroupUID}"`,
          )
          const properties = {}
          measurements.forEach((measurementItem, measurementIndex) => {
            /*
             * Ideally, we would compute quantiles, but that is an expensive
             * operation. For now, just compute mininum and maximum.
             */
            const min = measurementItem.values.reduce(
              (a, b) => Math.min(a, b),
              Infinity,
            )
            const max = measurementItem.values.reduce(
              (a, b) => Math.max(a, b),
              -Infinity,
            )
            const key = `measurementValue${measurementIndex.toString()}`
            properties[key] = { min, max }
          })
          this.setProperties(properties, true)

          const features = getFeaturesFromBulkAnnotations({
            graphicType,
            graphicData,
            graphicIndex,
            measurements,
            commonZCoordinate,
            coordinateDimensionality,
            numberOfAnnotations,
            annotationGroupUID,
            annotationGroup,
            metadataItem,
            pyramid,
            affine,
            affineInverse,
            view,
            featureFunction,
            isHighResolution: isHighResolution(),
          })

          logger.info(
            `add n=${features.length} annotations ` +
              `for annotation group "${annotationGroupUID}"`,
          )
          /**
           * High-res pan reloads call this again for the same source. Clear
           * first so features do not accumulate unboundedly.
           */
          this.clear()
          this.addFeatures(features)
          success(features)
          logger.info('number of annotations:', numberOfAnnotations)
        }

        const cachedBulkAnnotations =
          getCachedBulkAnnotations(annotationGroupUID)
        if (cachedBulkAnnotations) {
          try {
            logger.info('use cached bulk annotations')
            processBulkAnnotations(cachedBulkAnnotations)
          } catch (error) {
            logger.error('Failed to process cached bulk annotations', error)
            const customError = new CustomError(
              errorTypes.VISUALIZATION,
              `Failed to process cached bulk annotations: ${error.message}`,
            )
            errorInterceptor(customError)
            failure()
          }
        } else {
          const promises = [
            _fetchGraphicData({
              metadata,
              annotationGroupIndex,
              metadataItem,
              bulkdataItem,
              client,
            }),
            _fetchGraphicIndex({
              metadata,
              annotationGroupIndex,
              metadataItem,
              bulkdataItem,
              client,
            }),
            // TODO: Only fetch measurements if required
            // _fetchMeasurements({ metadata, annotationGroupIndex, metadataItem, bulkdataItem, client })
          ]
          Promise.allSettled(promises)
            .then((results) => {
              const errors = {
                0: 'Failed to retrieve point coordiante data of annotation group',
                1: 'Failed to retrieve point index list of annotation group',
                // 2: 'Failed to fetch measurements of annotation group'
              }
              const retrievedBulkdata = [[], [], []]
              let hasFailure = false
              results.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                  retrievedBulkdata[index] = result.value
                } else {
                  hasFailure = true
                  logger.error(errors[index], result.reason)
                  const customError = new CustomError(
                    errorTypes.VISUALIZATION,
                    `${errors[index]}: ${result.reason}`,
                  )
                  errorInterceptor(customError)
                }
              })
              if (hasFailure) {
                /**
                 * Once per load, however many retrievals failed: each call is
                 * a features load error event, and listeners pair them with
                 * the load's start
                 */
                failure()
                return
              }
              logger.info('retrieve and cache bulk annotations')
              cacheBulkAnnotations(annotationGroupUID, retrievedBulkdata)
              processBulkAnnotations(retrievedBulkdata)
            })
            .catch((error) => {
              logger.error(
                'Failed to retrieve and cache bulk annotations',
                error,
              )
              const customError = new CustomError(
                errorTypes.VISUALIZATION,
                `Failed to retrieve and cache bulk annotations: ${error.message}`,
              )
              errorInterceptor(customError)
              failure()
            })
        }
      }

      /**
       * The loader function used to load features, from a remote source for example.
       * The 'featuresloadend' and 'featuresloaderror' events will only fire if the success
       * and failure callbacks are used.
       * https://openlayers.org/en/latest/apidoc/module-ol_source_Vector-VectorSource.html
       *
       * In the loader function "this" is bound to the vector source.
       */
      function pointsLoader(
        _extent,
        _resolution,
        _projection,
        success,
        failure,
      ) {
        bulkAnnotationsLoader.call(this, getPointFeature, success, failure)
      }
      function polygonsLoader(
        _extent,
        _resolution,
        _projection,
        success,
        failure,
      ) {
        bulkAnnotationsLoader.call(this, getPolygonFeature, success, failure)
      }
      function rectanglesLoader(
        _extent,
        _resolution,
        _projection,
        success,
        failure,
      ) {
        bulkAnnotationsLoader.call(this, getRectangleFeature, success, failure)
      }
      function ellipseLoader(
        _extent,
        _resolution,
        _projection,
        success,
        failure,
      ) {
        bulkAnnotationsLoader.call(this, getEllipseFeature, success, failure)
      }

      const getGraphicTypeLoader = (graphicType) => {
        switch (graphicType) {
          case 'POINT':
            return pointsLoader
          case 'POLYGON':
          case 'POLYLINE':
            return polygonsLoader
          case 'RECTANGLE':
            return rectanglesLoader
          case 'ELLIPSE':
            return ellipseLoader
          default:
            logger.warn(`Unsupported graphic type "${graphicType}"`)
            return polygonsLoader
        }
      }

      const getHighResFeatureFunc = (graphicType) => {
        switch (graphicType) {
          case 'POINT':
            return getPointFeature
          case 'POLYGON':
          case 'POLYLINE':
            return getPolygonFeature
          case 'RECTANGLE':
            return getRectangleFeature
          case 'ELLIPSE':
            return getEllipseFeature
          default:
            logger.warn(`Unsupported graphic type "${graphicType}"`)
            return getPolygonFeature
        }
      }

      const highResLoader = getGraphicTypeLoader(graphicType)
      const highResFeatureFunc = getHighResFeatureFunc(graphicType)

      const pointsSource = new VectorSource({
        loader: pointsLoader,
        wrapX: false,
        rotateWithView: true,
        overlaps: false,
      })
      const highResSource = new VectorSource({
        loader: highResLoader,
        wrapX: false,
        rotateWithView: true,
        overlaps: false,
      })
      const clustersSource = new Cluster({
        distance: 100,
        minDistance: 0,
        source: pointsSource,
      })

      const trackGroupKey = (key) => {
        if (key != null) annotationGroup.listenerKeys.push(key)
      }
      trackGroupKey(
        pointsSource.on(
          'featuresloadstart',
          this._onBulkAnnotationsFeaturesLoadStart,
        ),
      )
      trackGroupKey(
        pointsSource.on(
          'featuresloadend',
          this._onBulkAnnotationsFeaturesLoadEnd,
        ),
      )
      trackGroupKey(
        pointsSource.on(
          'featuresloaderror',
          this._onBulkAnnotationsFeaturesLoadError,
        ),
      )
      trackGroupKey(
        highResSource.on(
          'featuresloadstart',
          this._onBulkAnnotationsFeaturesLoadStart,
        ),
      )
      trackGroupKey(
        highResSource.on(
          'featuresloadend',
          this._onBulkAnnotationsFeaturesLoadEnd,
        ),
      )
      trackGroupKey(
        highResSource.on(
          'featuresloaderror',
          this._onBulkAnnotationsFeaturesLoadError,
        ),
      )
      trackGroupKey(
        clustersSource.on(
          'featuresloadstart',
          this._onBulkAnnotationsFeaturesLoadStart,
        ),
      )
      trackGroupKey(
        clustersSource.on(
          'featuresloadend',
          this._onBulkAnnotationsFeaturesLoadEnd,
        ),
      )
      trackGroupKey(
        clustersSource.on(
          'featuresloaderror',
          this._onBulkAnnotationsFeaturesLoadError,
        ),
      )

      /**
       * Reload annotations when panning.
       * The annotations will be drawn inside the viewport area for better performance.
       */
      const debouncedUpdate = debounce(() => {
        logger.info('change:center event')
        const isVisible = annotationGroup.activeLayer().getVisible()
        if (
          isVisible &&
          graphicType !== 'POINT' &&
          areAnnotationsLoaded === true &&
          isHighResolution()
        ) {
          logger.info('load high resolution bulk annotations')
          bulkAnnotationsLoader.call(
            highResSource,
            highResFeatureFunc,
            this._onBulkAnnotationsFeaturesLoadEnd,
            this._onBulkAnnotationsFeaturesLoadError,
          )
        }
      }, 500)
      annotationGroup.cancelDebouncedUpdate = () => debouncedUpdate.cancel()
      trackGroupKey(view.on('change:center', debouncedUpdate))

      const getHighResLayer = ({
        pointsSource,
        highResSource,
        annotationGroup,
      }) => {
        return graphicType === 'POINT'
          ? new WebGLVector({
              source: pointsSource,
              style: this.getGraphicTypeLayerStyle(annotationGroup),
              disableHitDetection: true,
            })
          : new VectorLayer({
              source: highResSource,
              style: this.getGraphicTypeLayerStyle(annotationGroup),
              extent: this[_pyramid].extent,
            })
      }

      const highResLayer = getHighResLayer({
        pointsSource,
        highResSource,
        annotationGroup,
      })
      const lowResLayer =
        numberOfAnnotations > 1000
          ? new VectorLayer({
              source: clustersSource,
              style: getClusterStyleFunc(annotationGroup.style, clustersSource),
              extent: this[_pyramid].extent,
            })
          : getHighResLayer({ pointsSource, highResSource, annotationGroup })

      annotationGroup.layers = []
      annotationGroup.layers[0] = highResLayer
      annotationGroup.layers[1] = lowResLayer
      annotationGroup.activeLayer = () =>
        isHighResolution() || graphicType === 'POINT'
          ? annotationGroup.layers[0]
          : annotationGroup.layers[1]

      /** Switch low and high res layers when zoom changes */
      if (graphicType !== 'POINT') {
        trackGroupKey(
          this[_map].on('moveend', () => {
            logger.info('moveend event')
            const atLeastOneVisible = annotationGroup.layers.some(
              (l) => l.getVisible() === true,
            )
            if (atLeastOneVisible === true && areAnnotationsLoaded === true) {
              annotationGroup.layers[0].setVisible(isHighResolution() === true)
              annotationGroup.layers[1].setVisible(isHighResolution() === false)
            }
          }),
        )
      }

      /**
       * Zoom in inside clusters (low res layer) when clicking on them.
       */
      if (graphicType !== 'POINT') {
        const mapView = this[_map].getView()
        trackGroupKey(
          this[_map].on('click', (event) => {
            annotationGroup.layers[1]
              .getFeatures(event.pixel)
              .then((features) => {
                if (features.length > 0) {
                  const clusterMembers = features[0].get('features')
                  /** Calculate the extent of the cluster members */
                  if (clusterMembers && clusterMembers.length > 1) {
                    const extent = createEmpty()
                    clusterMembers.forEach((feature) => {
                      extend(extent, feature.getGeometry().getExtent())
                    })
                    /** Zoom to the extent of the cluster members */
                    mapView.fit(extent, {
                      duration: 500,
                      padding: [50, 50, 50, 50],
                    })
                  }
                }
              })
          }),
        )
      }

      annotationGroup.layers[0].setVisible(false)
      this[_map].addLayer(annotationGroup.layers[0])

      if (graphicType !== 'POINT') {
        annotationGroup.layers[1].setVisible(false)
        this[_map].addLayer(annotationGroup.layers[1])
      }

      this[_annotationGroups][annotationGroupUID] = annotationGroup

      this[_pointsSources][annotationGroupUID] = pointsSource
      this[_highResSources][annotationGroupUID] = highResSource
      this[_clustersSources][annotationGroupUID] = clustersSource
    })

    /**
     * Select an annotation when clicked. Registered once per viewer so repeated
     * addAnnotationGroups calls do not stack handlers.
     */
    if (this[_bulkAnnotationSelectKey] == null) {
      let selectedAnnotation = null
      this[_bulkAnnotationSelectKey] = this[_map].on('singleclick', (event) => {
        if (selectedAnnotation !== null) {
          selectedAnnotation.set('selected', 0)
          selectedAnnotation = null
        }

        const container = this[_map].getTargetElement()
        if (!container) {
          return
        }

        this[_map].forEachFeatureAtPixel(
          event.pixel,
          (feature) => {
            if (feature !== null && feature.getId() !== undefined) {
              feature.set('selected', 1)
              selectedAnnotation = feature
              const roi = this._getROIFromFeature(
                feature,
                this[_pyramid].metadata,
                this[_affine],
              )
              if (roi) {
                const annotationGroupUID = feature.get('annotationGroupUID')
                const group = this[_annotationGroups][annotationGroupUID]
                if (group?.metadata == null) {
                  return false
                }
                const extendedROI = getExtendedROI({
                  feature,
                  roi,
                  metadata: group.metadata,
                  annotationGroup: group,
                })
                publish(container, EVENT.ROI_SELECTED, extendedROI)
                return true
              }
            }
            return false
          },
          {
            hitTolerance: 1,
            layerFilter: _isAnnotationFeatureLayer,
          },
        )
      })
    }
  }

  /**
   * Returns the layer style for a given annotation group based on its graphic type.
   * @param {Object} annotationGroup - The annotation group object.
   * @returns {Object|Function} - The layer style object or an empty function.
   */
  getGraphicTypeLayerStyle(annotationGroup) {
    const { style } = annotationGroup
    const color = `rgba(${style.color[0]}, ${style.color[1]}, ${style.color[2]}, ${style.opacity})`

    const annotationGroupIndex = annotationGroup.annotationGroup.number - 1
    const metadataItem =
      annotationGroup.metadata.AnnotationGroupSequence[annotationGroupIndex]
    const graphicType = metadataItem.GraphicType

    if (graphicType === 'POINT') {
      const topLayerIndex = 0
      const topLayerPixelSpacing = this[_pyramid].pixelSpacings[topLayerIndex]
      const baseLayerIndex = this[_pyramid].metadata.length - 1
      const baseLayerPixelSpacing = this[_pyramid].pixelSpacings[baseLayerIndex]
      const diameter = 5 * 10 ** -3 /** micrometer */

      /*
       * TODO: Determine optimal sizes based on number of zoom levels and
       * number of objects, and zoom factor between levels.
       * Use style variable(s) that can subsequently be updated.
       */
      const pointsStyle = {
        'circle-radius': [
          'interpolate',
          ['exponential', 2],
          ['zoom'],
          1,
          Math.max(diameter / topLayerPixelSpacing[0], 2),
          this[_pyramid].resolutions.length,
          Math.min(diameter / baseLayerPixelSpacing[0], 20),
        ],
        'circle-displacement': [0, 0],
        'circle-opacity': annotationGroup.style.opacity,
        'circle-fill-color': [
          'match',
          ['get', 'hover'],
          1,
          rgb2hex(this[_options].highlightColor),
          rgb2hex(annotationGroup.style.color),
        ],
      }

      const name = annotationGroup.style.measurement
      if (name) {
        const measurementIndex =
          annotationGroup.groupItem.MeasurementsSequence.findIndex((item) => {
            return areCodedConceptsEqual(
              name,
              getContentItemNameCodedConcept(item),
            )
          })
        if (measurementIndex === -1) {
          throw new Error(
            'Cannot set style of annotation group. ' +
              `Could not find measurement "${name.CodeMeaning}" ` +
              `of annotation group "${metadataItem.AnnotationGroupUID}".`,
          )
        }
        const source = annotationGroup.layers[0].getSource()
        const properties = source.getProperties()
        const key = `measurementValue${measurementIndex.toString()}`

        if (properties[key]) {
          /*
           * Ideally, we would use a color palette to colorize objects.
           * However, it appears the "palette" expression is not yet supported for
           * styling PointLayer.
           *
           * Create a heat map effect: normalize property values to 0-1 range and
           * interpolate colors from white to annotation color.
           */
          Object.assign(pointsStyle, {
            'circle-fill-color': [
              'interpolate',
              ['linear'],
              [
                '+',
                [
                  '/',
                  [
                    '*',
                    ['-', ['get', key], properties[key].min],
                    ['-', properties[key].min, properties[key].max],
                  ],
                  ['-', properties[key].max, properties[key].min],
                ],
                properties[key].min,
              ],
              0,
              [255, 255, 255, 1],
              1,
              annotationGroup.style.color,
            ],
          })
        }
      }

      if (annotationGroup.style.color !== null) {
        Object.assign(pointsStyle, {
          'circle-fill-color': [
            'match',
            ['get', 'selected'],
            1,
            rgb2hex(this[_options].highlightColor),
            rgb2hex(annotationGroup.style.color),
          ],
        })
      }

      return pointsStyle
    }

    // For area-based annotations (POLYGON, RECTANGLE, ELLIPSE), add fill
    // When style.fill is true, use the annotation color with fillOpacity
    // Otherwise use transparent fill for hit detection only
    if (
      graphicType === 'POLYGON' ||
      graphicType === 'RECTANGLE' ||
      graphicType === 'ELLIPSE'
    ) {
      let fillColor = 'rgba(0, 0, 255, 0)' // transparent by default for hit detection
      if (style.fill === true) {
        const fillOpacity = Math.max(0, Math.min(1, style.fillOpacity ?? 0.5))
        fillColor = `rgba(${style.color[0]}, ${style.color[1]}, ${style.color[2]}, ${fillOpacity})`
      }
      return new Style({
        stroke: new Stroke({
          color,
          width: 2,
          opacity: style.opacity,
        }),
        fill: new Fill({ color: fillColor }),
      })
    }

    return new Style({
      stroke: new Stroke({
        color,
        width: 2,
        opacity: style.opacity,
      }),
    })
  }

  /**
   * Remove an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   */
  removeAnnotationGroup(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Cannot remove annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]

    logger.info(`remove annotation group ${annotationGroupUID}`)

    unlistenKeys(annotationGroup.listenerKeys)
    annotationGroup.listenerKeys = []
    if (typeof annotationGroup.cancelDebouncedUpdate === 'function') {
      annotationGroup.cancelDebouncedUpdate()
    }

    annotationGroup.layers.forEach((layer) => {
      this[_map].removeLayer(layer)
      disposeLayer(layer, true)
    })

    delete this[_retrievedBulkdata][annotationGroupUID]
    delete this[_annotationGroups][annotationGroupUID]
    delete this[_pointsSources][annotationGroupUID]
    delete this[_highResSources][annotationGroupUID]
    delete this[_clustersSources][annotationGroupUID]
  }

  /**
   * Remove all annotation groups.
   */
  removeAllAnnotationGroups() {
    Object.keys(this[_annotationGroups]).forEach((annotationGroupUID) => {
      this.removeAnnotationGroup(annotationGroupUID)
    })
  }

  /**
   * Show an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   * @param {Object} styleOptions
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.color] - RGB color triplet
   * @param {Object} [styleOptions.measurement] - Selected measurement
   */
  showAnnotationGroup(annotationGroupUID, styleOptions = {}) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Cannot show annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    logger.info(`show annotation group ${annotationGroupUID}`, annotationGroup)
    this.setAnnotationGroupStyle(annotationGroupUID, styleOptions)
    annotationGroup.activeLayer().setVisible(true)
  }

  /**
   * Hide an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   */
  hideAnnotationGroup(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Cannot hide annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    logger.info(`hide annotation group ${annotationGroupUID}`, annotationGroup)
    annotationGroup.activeLayer().setVisible(false)
  }

  /**
   * Is annotation group visible.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   */
  isAnnotationGroupVisible(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Cannot determine if annotation group is visible. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    return annotationGroup.activeLayer().getVisible()
  }

  /**
   * Update annotation options.
   *
   * @param {Object} options - Annotation options
   * @param {number} [options.clusteringPixelSizeThreshold] - Pixel size threshold
   * in millimeters. When the current pixel size is smaller than or equal to this
   * threshold, clustering is disabled (high resolution mode). Set to undefined
   * to always use high-resolution layer (disable clustering).
   * @returns {void}
   */
  setAnnotationOptions(options = {}) {
    if ('clusteringPixelSizeThreshold' in options) {
      if (options.clusteringPixelSizeThreshold !== undefined) {
        this[_annotationOptions].clusteringPixelSizeThreshold =
          options.clusteringPixelSizeThreshold
      } else {
        if (
          this[_annotationOptions].clusteringPixelSizeThreshold !== undefined
        ) {
          delete this[_annotationOptions].clusteringPixelSizeThreshold
        }
      }

      const view = this[_map].getView()

      /**
       * Update visibility for all annotation groups
       * Only update if the annotation group is currently visible to avoid triggering unnecessary loads
       */
      Object.values(this[_annotationGroups]).forEach((annotationGroup) => {
        const layers = annotationGroup.layers
        if (
          !layers ||
          layers.length < 2 ||
          layers[0] == null ||
          layers[1] == null
        ) {
          return
        }

        /** Check if annotation group is currently visible (at least one layer is visible) */
        const isCurrentlyVisible = layers.some(
          (layer) => layer && layer.getVisible() === true,
        )

        /**
         * Only update visibility if the annotation group is already visible
         * If it's not visible, just update the config and let moveend handler take care of it
         */
        if (isCurrentlyVisible) {
          /** When clustering is disabled (undefined), always use high-res layer; otherwise use shared helper */
          const shouldShowHighRes = this._computeIsHighResolution(view)

          /** Only update visibility if it's actually changing to avoid triggering unnecessary loads */
          const currentlyHighResVisible = layers[0].getVisible()
          if (currentlyHighResVisible !== shouldShowHighRes) {
            layers[0].setVisible(shouldShowHighRes)
            layers[1].setVisible(!shouldShowHighRes)
          }
        }
        // If annotation group is not visible, don't touch layers - just let the config update
        // The moveend handler will apply the correct layer when the group becomes visible
      })
    }
  }

  /**
   * Set style of an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   * @param {Object} styleOptions - Style options
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.color] - RGB color triplet
   * @param {Object|null} [styleOptions.measurement] - Selected measurement for
   * pseudo-coloring of annotations using measurement values; `null` stops
   * coloring by a measurement
   * @param {boolean} [styleOptions.fill] - Whether to fill polygon annotations
   * @param {number} [styleOptions.fillOpacity] - Opacity of fill (0-1)
   * @returns {void}
   */
  setAnnotationGroupStyle(annotationGroupUID, styleOptions = {}) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot set style of annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]

    logger.info(
      `set style for annotation group "${annotationGroupUID}"`,
      styleOptions,
    )

    /**
     * Reject a measurement the group does not have before changing anything,
     * so the style never refers to a measurement that cannot be drawn
     */
    if (styleOptions.measurement != null) {
      const measurements =
        annotationGroup.metadata.AnnotationGroupSequence.find((item) => {
          return item.AnnotationGroupUID === annotationGroupUID
        })?.MeasurementsSequence ?? []
      const isKnownMeasurement = measurements.some((item) => {
        return areCodedConceptsEqual(
          styleOptions.measurement,
          getContentItemNameCodedConcept(item),
        )
      })
      if (!isKnownMeasurement) {
        const error = new CustomError(
          errorTypes.VISUALIZATION,
          'Cannot set style of annotation group. ' +
            `Could not find measurement "${styleOptions.measurement.CodeMeaning}" ` +
            `of annotation group "${annotationGroupUID}".`,
        )
        throw this[_options].errorInterceptor(error) || error
      }
    }

    if (styleOptions.opacity != null) {
      annotationGroup.style.opacity = styleOptions.opacity
      annotationGroup.layers.forEach((layer) => {
        layer.setOpacity(styleOptions.opacity)
      })
    }

    if (styleOptions.color != null) {
      annotationGroup.style.color = styleOptions.color
    }

    /** `measurement: null` stops coloring the group by a measurement */
    if (styleOptions.measurement === null) {
      annotationGroup.style.measurement = undefined
    } else if (styleOptions.measurement != null) {
      annotationGroup.style.measurement = styleOptions.measurement
    }

    if (styleOptions.fill != null) {
      annotationGroup.style.fill = styleOptions.fill
    }

    if (styleOptions.fillOpacity != null) {
      annotationGroup.style.fillOpacity = Math.max(
        0,
        Math.min(1, styleOptions.fillOpacity),
      )
    }

    const annotationGroupIndex = annotationGroup.annotationGroup.number - 1
    const metadataItem =
      annotationGroup.metadata.AnnotationGroupSequence[annotationGroupIndex]
    const graphicType = metadataItem.GraphicType
    const numberOfAnnotations = Number(metadataItem.NumberOfAnnotations)
    const metadata = annotationGroup.metadata
    const groupItem = metadata.AnnotationGroupSequence.find((item) => {
      return item.AnnotationGroupUID === annotationGroupUID
    })

    if (groupItem == null) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot set style of annotation group. ' +
          `Could not find metadata of annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error) || error
    }

    annotationGroup.groupItem = groupItem
    annotationGroup.graphicType = graphicType
    annotationGroup.numberOfAnnotations = numberOfAnnotations

    if (annotationGroup.layers[0]) {
      annotationGroup.layers[0].setStyle(
        this.getGraphicTypeLayerStyle(annotationGroup),
      )
    }

    if (annotationGroup.graphicType !== 'POINT' && annotationGroup.layers[1]) {
      if (annotationGroup.numberOfAnnotations > 1000) {
        annotationGroup.layers[1].setStyle(
          getClusterStyleFunc(
            annotationGroup.style,
            annotationGroup.layers[1].getSource(),
          ),
        )
      } else {
        annotationGroup.layers[1].setStyle(
          this.getGraphicTypeLayerStyle(annotationGroup),
        )
      }
    }
  }

  /**
   * Get default style of an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   *
   * @returns {Object} - Default style settings
   */
  getAnnotationGroupDefaultStyle(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get default style of annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    return {
      opacity: annotationGroup.defaultStyle.opacity,
      color: annotationGroup.defaultStyle.color,
    }
  }

  /**
   * Get style of an annotation group.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation
   * group
   *
   * @returns {Object} - Style settings: `opacity`, `color` (RGB triplet) and
   * `measurement`, the coded concept of the measurement used for
   * pseudo-coloring, or `undefined` when the group is not colored by a
   * measurement
   */
  getAnnotationGroupStyle(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get style of annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    return {
      opacity: annotationGroup.style.opacity,
      color: annotationGroup.style.color,
      measurement: annotationGroup.style.measurement,
    }
  }

  /**
   * Get all annotation groups.
   *
   * @returns {annotation.AnnotationGroup[]}
   */
  getAllAnnotationGroups() {
    const groups = []
    for (const annotationGroupUID in this[_annotationGroups]) {
      groups.push(this[_annotationGroups][annotationGroupUID].annotationGroup)
    }
    return groups
  }

  /**
   * Get annotation group metadata.
   *
   * @param {string} annotationGroupUID - Unique identifier of an annotation group
   *
   * @returns {metadata.MicroscopyBulkSimpleAnnotations} - Metadata of DICOM
   * Microscopy Bulk Simple Annotations instance
   */
  getAnnotationGroupMetadata(annotationGroupUID) {
    if (!(annotationGroupUID in this[_annotationGroups])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get metadata of annotation group. ' +
          `Could not find annotation group "${annotationGroupUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const annotationGroup = this[_annotationGroups][annotationGroupUID]
    return annotationGroup.metadata
  }

  /**
   * Add segments.
   *
   * @param {metadata.Segmentation[]} metadata - Metadata of one or more DICOM Segmentation instances
   */
  addSegments(metadata) {
    if (metadata.length === 0) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Metadata of Segmentation instances needs to be provided to ' +
          'add segments.',
      )
      throw this[_options].errorInterceptor(error)
    }

    const refSegmentation = metadata[0]
    const refImage = this[_pyramid].metadata[0]
    metadata.forEach((instance) => {
      if (
        instance.TotalPixelMatrixColumns === undefined ||
        instance.TotalPixelMatrixRows === undefined
      ) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Segmentation instances must contain attributes ' +
            '"Total Pixel Matrix Rows" and "Total Pixel Matrix Columns".',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (refImage.FrameOfReferenceUID !== instance.FrameOfReferenceUID) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Segmentation instances must have the same Frame of Reference UID ' +
            'as the corresponding source images.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (
        refSegmentation.FrameOfReferenceUID !== instance.FrameOfReferenceUID
      ) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Segmentation instances must all have same Frame of Reference UID.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (refSegmentation.SeriesInstanceUID !== instance.SeriesInstanceUID) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Segmentation instances must all have same Series Instance UID.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (
        refSegmentation.SegmentSequence.length !==
        instance.SegmentSequence.length
      ) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Segmentation instances must all contain the same number of items ' +
            'in the Segment Sequence.',
        )
        throw this[_options].errorInterceptor(error)
      }
    })

    logger.info(
      'add segments of Segmentation instances of series ' +
        `"${refSegmentation.SeriesInstanceUID}"`,
    )

    const pyramid = _computeImagePyramid({ metadata })
    const [fittedPyramid, minZoomLevel, maxZoomLevel, hasMatchingLevels] =
      _fitImagePyramid(pyramid, this[_pyramid])

    /**
     * Calculate scale factor for coordinate transformation.
     * This is needed for TILED_SPARSE overlays at different resolutions.
     * Scale factor = SEG pixel spacing / Base pixel spacing
     */
    const refBaseLevel =
      this[_pyramid].metadata[this[_pyramid].metadata.length - 1]
    const segLevel = pyramid.metadata[pyramid.metadata.length - 1]
    const basePixelSpacing = getPixelSpacing(refBaseLevel)
    const segPixelSpacing = getPixelSpacing(segLevel)
    const coordinateScaleFactor = segPixelSpacing[0] / basePixelSpacing[0]

    /**
     * Fitted extent encodes the SEG origin in base pixels:
     *   [offsetX, -(offsetY + scaledHeight + 1), offsetX + scaledWidth, -(offsetY + 1)]
     */
    const fittedOriginOffset = [
      fittedPyramid.extent[0],
      -(fittedPyramid.extent[3] + 1),
    ]

    const tileGrid = new TileGrid({
      extent: fittedPyramid.extent,
      origins: fittedPyramid.origins,
      resolutions: fittedPyramid.resolutions,
      sizes: fittedPyramid.gridSizes,
      tileSizes: fittedPyramid.tileSizes,
    })
    let minStoredValue = 0
    let maxStoredValue = 255
    if (refSegmentation.SegmentationType === 'BINARY') {
      minStoredValue = 0
      maxStoredValue = 1
    }

    /**
     * LABELMAP segmentation encodes all segments in a single frame where pixel
     * values represent segment numbers. After pixel masking in the tile loader,
     * each segment's layer becomes binary (0 or 1).
     */
    const isLabelmap = refSegmentation.SegmentationType === 'LABELMAP'
    if (isLabelmap) {
      minStoredValue = 0
      maxStoredValue = 1
    }

    /**
     * Fractional segments are colorized with distinct, single-hue color maps
     * so that multiple overlays are easy to tell apart and to match against
     * the legend (see issue #240). Continue the hue sequence from any existing
     * segments that use distinct colormaps so newly added series do not reuse
     * hues.
     *
     * LABELMAP segments are treated like BINARY: they use explicit colors from
     * RecommendedDisplayCIELabValue when present, or a stable solid hue.
     */
    const isFractional = refSegmentation.SegmentationType === 'FRACTIONAL'
    const useDistinctColormap = isFractional
    let distinctColormapOrdinal = Object.values(this[_segments]).filter(
      (existing) => existing.segmentationType === 'FRACTIONAL',
    ).length

    /**
     * Stable hue palette for LABELMAP segments without
     * RecommendedDisplayCIELabValue. Cycles through distinct colors.
     */
    const stableSegmentColors = [
      [255, 0, 0], // Red
      [0, 255, 0], // Green
      [0, 0, 255], // Blue
      [255, 255, 0], // Yellow
      [255, 0, 255], // Magenta
      [0, 255, 255], // Cyan
      [255, 128, 0], // Orange
      [128, 0, 255], // Purple
    ]
    let stableColorIndex = Object.values(this[_segments]).filter(
      (existing) => existing.segmentationType === 'LABELMAP',
    ).length

    const segmentBoundingBoxes = _computeSegmentBoundingBoxes(
      pyramid,
      coordinateScaleFactor,
      fittedOriginOffset,
    )
    /** Where each segment has frames on any level, to limit its layer */
    const segmentLayerExtents = _computeSegmentBoundingBoxes(
      pyramid,
      coordinateScaleFactor,
      fittedOriginOffset,
      { allLevels: true },
    )
    const perFrameDataCache = new Map()
    /** Tiles of this LABELMAP instance, retrieved once for all its segments */
    const labelmapTileCache = isLabelmap ? new Map() : undefined

    refSegmentation.SegmentSequence.forEach((item, _index) => {
      const segmentNumber = Number(item.SegmentNumber)
      logger.info(`add segment #${segmentNumber}`)
      let segmentUID = _generateUID({
        value: refSegmentation.SOPInstanceUID + segmentNumber.toString(),
      })

      if (this[_segments][segmentUID]) {
        logger.info(`segment "${segmentUID}" already exists`)
        return
      }

      if (item.TrackingUID != null) {
        segmentUID = item.TrackingUID
      }

      /**
       * Determine colormap based on segmentation type:
       * - FRACTIONAL: distinct single-hue colormap (256 bins)
       * - BINARY: VIRIDIS gradient colormap (original behavior, Slim overrides)
       * - LABELMAP: simple 2-entry palette with explicit color
       */
      let colormap
      let segmentColor = null

      if (useDistinctColormap) {
        /** FRACTIONAL: use distinct colormap */
        colormap = createDistinctColormap({
          index: distinctColormapOrdinal++,
          bins: 2 ** 8,
        })
      } else if (isLabelmap) {
        /**
         * LABELMAP: use explicit color from RecommendedDisplayCIELabValue
         * if present, otherwise use stable solid color. Creates a simple
         * 2-entry palette since LABELMAP is masked to binary 0/1 values.
         */
        if (
          item.RecommendedDisplayCIELabValue &&
          Array.isArray(item.RecommendedDisplayCIELabValue) &&
          item.RecommendedDisplayCIELabValue.length >= 3
        ) {
          try {
            const labValues = item.RecommendedDisplayCIELabValue
            const rgb = dcmjs.data.Colors.dicomlab2RGB(labValues)
            segmentColor = [
              Math.max(0, Math.min(255, Math.round(rgb[0] * 255))),
              Math.max(0, Math.min(255, Math.round(rgb[1] * 255))),
              Math.max(0, Math.min(255, Math.round(rgb[2] * 255))),
            ]
          } catch (error) {
            logger.warn(
              `Failed to convert RecommendedDisplayCIELabValue for segment #${segmentNumber}:`,
              error,
            )
          }
        }

        /** Fallback to stable color if no DICOM color specified */
        if (!segmentColor) {
          segmentColor =
            stableSegmentColors[stableColorIndex++ % stableSegmentColors.length]
        }

        /** Create simple 2-entry palette: [background, segmentColor] */
        colormap = [[0, 0, 0], segmentColor]
      } else {
        /**
         * BINARY and unknown types: use VIRIDIS gradient colormap.
         * For BINARY, Slim typically overrides this with explicit colors.
         */
        colormap = createColormap({
          name: ColormapNames.VIRIDIS,
          bins: 2 ** 8,
        })
      }

      const defaultSegmentStyle = {
        opacity: 0.75,
        backgroundOpacity: 0,
        paletteColorLookupTable: buildPaletteColorLookupTable({
          data: colormap,
          firstValueMapped: 0,
          applyDisplayGammaCorrection:
            this[_paletteDisplayGammaCorrectionEnabled],
        }),
      }

      /**
       * A segment is absent when Segment Sequence declares it but the
       * pyramid has no frames for that channel (common for TILED_SPARSE
       * where some labels were never found in any patch).
       */
      const boundingBox =
        segmentBoundingBoxes.get(String(segmentNumber)) ?? null
      const isAbsent = boundingBox == null

      /**
       * Detect if this segment represents background:
       * 1. SegmentNumber matches PixelPaddingValue (0028,0120)
       * 2. Segmented Property Type Code is (DCM, 125040, "Background")
       */
      let isBackgroundSegment = false
      const pixelPaddingValue = refSegmentation.PixelPaddingValue
      if (pixelPaddingValue != null && segmentNumber === pixelPaddingValue) {
        isBackgroundSegment = true
      }
      const propertyType = item.SegmentedPropertyTypeCodeSequence?.[0]
      if (
        propertyType &&
        propertyType.CodingSchemeDesignator === 'DCM' &&
        propertyType.CodeValue === '125040'
      ) {
        isBackgroundSegment = true
      }

      const segment = {
        segment: new Segment({
          uid: segmentUID,
          number: segmentNumber,
          label: item.SegmentLabel,
          algorithmType: item.SegmentAlgorithmType,
          algorithmName: item.SegmentAlgorithmName || '',
          propertyCategory: item.SegmentedPropertyCategoryCodeSequence[0],
          propertyType: item.SegmentedPropertyTypeCodeSequence[0],
          studyInstanceUID: refSegmentation.StudyInstanceUID,
          seriesInstanceUID: refSegmentation.SeriesInstanceUID,
          sopInstanceUIDs: pyramid.metadata.map((element) => {
            return element.SOPInstanceUID
          }),
          isAbsent,
          isBackground: isBackgroundSegment,
        }),
        pyramid,
        style: { ...defaultSegmentStyle },
        defaultStyle: defaultSegmentStyle,
        minStoredValue,
        maxStoredValue,
        minZoomLevel,
        maxZoomLevel,
        loaderParams: {
          pyramid: fittedPyramid,
          client: _getClient(this[_clients], refSegmentation.SOPClassUID),
          channel: segmentNumber,
          /**
           * For LABELMAP, the tile loader needs to mask pixels after decoding
           * to create a binary layer where only pixels matching this segment
           * number are preserved.
           */
          labelmapSegmentNumber: isLabelmap ? segmentNumber : undefined,
          labelmapTileCache,
        },
        hasLoader: false,
        segmentationType: refSegmentation.SegmentationType,
        boundingBox,
        layerExtent: segmentLayerExtents.get(String(segmentNumber)) ?? null,
        isAbsent,
      }

      const [windowCenter, windowWidth] = createWindow(
        minStoredValue,
        maxStoredValue,
      )

      /**
       * Store window values in segment style so setSegmentStyle can use them
       * later when updating colors. This fixes the issue where color changes
       * would make LABELMAP/BINARY segments disappear due to incorrect
       * window defaults (128/256 instead of the actual 0/1 range).
       */
      segment.style.windowCenter = windowCenter
      segment.style.windowWidth = windowWidth

      const paletteStyle = _getColorPaletteStyleForTileLayer({
        windowCenter,
        windowWidth,
        colormap: _getSegmentColormap(segment),
      })

      const minResolution =
        this[_mapViewResolutions] === undefined || !hasMatchingLevels
          ? undefined
          : minZoomLevel > 0
            ? this[_pyramid].resolutions[minZoomLevel]
            : undefined

      /**
       * When fitted TILED_SPARSE frames have inconsistent sub-tile offsets,
       * a shared TileGrid cannot place them. One ImageStatic layer per frame
       * at the PlanePosition extent keeps alignment. Overview stamps cover
       * resolutions where that raster is skipped or samples to empty.
       */
      if (fittedPyramid.usePerFramePlacement) {
        const segMetadata =
          fittedPyramid.metadata[fittedPyramid.metadata.length - 1]
        const fitResolution =
          fittedPyramid.fitResolution ?? coordinateScaleFactor
        const placements = _buildSparseFramePlacements(
          segMetadata,
          fitResolution,
          fittedPyramid.pixelOriginOffset || [0, 0],
          segmentNumber,
        )

        const frameLayers = []
        const frameLoaderParams = []
        const overviewFeatures = []
        const frameMaxResolution = _perFrameRasterMaxResolution(fitResolution)

        placements.forEach((placement) => {
          const {
            pyramid: framePyramid,
            nativeSize,
            framePath,
          } = _buildPerFrameImagePyramid({
            placement,
            fitResolution,
            segmentation: segMetadata,
            channelId: segmentNumber,
          })
          const frameLayer = new ImageLayer({
            source: new Static({
              imageExtent: placement.extent,
              projection: this[_projection],
              interpolate: this[_segmentationInterpolate],
              imageLoadFunction: () => {},
              url: '',
            }),
            extent: placement.extent,
            maxResolution: frameMaxResolution,
            opacity: 1,
          })
          frameLayers.push(frameLayer)
          frameLoaderParams.push({
            pyramid: framePyramid,
            client: segment.loaderParams.client,
            channel: segmentNumber,
            labelmapSegmentNumber: segment.loaderParams.labelmapSegmentNumber,
            frameDataCache: perFrameDataCache,
            framePath,
            nativeSize,
            imageExtent: [...placement.extent],
            interpolate: this[_segmentationInterpolate],
            imageLoadFunction: null,
          })

          overviewFeatures.push(
            new Feature({
              geometry: polygonFromExtent(placement.extent),
              frameExtent: [...placement.extent],
              nativeSize: [...nativeSize],
              /**
               * LABELMAP frames are listed under every segment, so a marker
               * waits until the frame is loaded and known to hold the label.
               */
              hasLabel: !isLabelmap,
            }),
          )
        })

        /**
         * ImageStatic skips drawImage below 0.5 device px, and nearest-neighbor
         * sampling of a sparse mask is empty long before that. Vector stamps
         * redraw during zoom (unlike ImageCanvas) so mid-zoom stays visible.
         */
        segment.overviewFeatures = overviewFeatures
        const overviewLayer = _createPerFrameOverviewLayer(segment)

        segment.usePerFrameImages = true
        segment.frameLayers = frameLayers
        segment.frameLoaderParams = frameLoaderParams
        segment.overviewLayer = overviewLayer
        segment.layer = new LayerGroup({
          layers: [...frameLayers, overviewLayer],
          visible: false,
          /**
           * Start at the style's opacity, as getSegmentStyle reports it, so
           * a segment shown without style options is not drawn opaque.
           */
          opacity: segment.style.opacity,
        })
      } else {
        segment.onTileLoadError = (event) => {
          /**
           * A LABELMAP tile without this segment's pixels: an empty tile,
           * which OpenLayers neither draws nor stands in for
           */
          if (_isEmptyLabelmapTile(event.tile?.getError?.())) {
            event.tile.setState(TileState.EMPTY)
            return
          }
          logger.error(
            `error loading tile of segment "${segmentUID}"`,
            event.tile?.error_?.message || event,
          )
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `error loading tile of segment "${segmentUID}": ${event.tile?.error_?.message || event.message}`,
          )
          this[_options].errorInterceptor(error)
        }
        const source = _createSegmentTileSource({
          tileGrid,
          projection: this[_projection],
          /** Avoid interpolation for single resolution (avoid blocky pixels) */
          interpolate: this[_segmentationInterpolate],
          pyramid: fittedPyramid,
          segmentNumber,
          onTileLoadError: segment.onTileLoadError,
        })

        segment.layer = new TileLayer({
          source,
          /**
           * Only where the segment has frames on any level: a segment of one
           * region need not walk the slide's whole tile grid on every
           * render, and is skipped entirely when its region is out of view.
           * With many segments shown that walk dominated each frame.
           */
          extent: segment.layerExtent ?? this[_pyramid].extent,
          visible: false,
          /** Start at the style's opacity, as getSegmentStyle reports it */
          opacity: segment.style.opacity,
          preload: this[_options].preload ? 1 : 0,
          transition: 0,
          style: paletteStyle,
          useInterimTilesOnError: false,
          cacheSize: _getTilesCacheSize(
            tileGrid,
            this[_options].tilesCacheSize,
          ),
          /**
           * Only clamp overlay visibility to matching pyramid levels. For
           * non-matching (fitted) single-level SEGs, min/max zoom map to the
           * closest base index for click-to-zoom, but the overlay must stay
           * visible at all view resolutions.
           */
          minResolution,
        })
        segment.layer.on('error', (event) => {
          logger.error(`error rendering segment "${segmentUID}"`, event)
          const error = new CustomError(
            errorTypes.VISUALIZATION,
            `error rendering segment "${segmentUID}": ${event.message}`,
          )
          this[_options].errorInterceptor(error)
        })
      }

      this[_map].addLayer(segment.layer)
      this[_segments][segmentUID] = segment
    })
  }

  /**
   * Remove a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of a segment
   */
  removeSegment(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot remove segment. Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    this[_map].removeLayer(segment.layer)
    disposeLayer(segment.layer, true)
    delete this[_segments][segmentUID]

    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Remove all segments.
   */
  removeAllSegments() {
    Object.keys(this[_segments]).forEach((segmentUID) => {
      this.removeSegment(segmentUID)
    })
  }

  /**
   * Show a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of a segment
   * @param {Object} [styleOptions]
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {boolean} [shouldZoomIn=false] - Zoom to the segment (see `zoomToSegment`)
   */
  showSegment(segmentUID, styleOptions = {}, shouldZoomIn = false) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot show segment. Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    if (segment.isAbsent) {
      logger.warn(
        `Cannot show segment "${segmentUID}": segment is absent ` +
          '(no frame data).',
      )
      return
    }
    logger.info(`show segment ${segmentUID}`)

    const container = this[_map].getTargetElement() || this[_container]

    if (container && !segment.hasLoader) {
      try {
        if (segment.usePerFrameImages) {
          _installPerFrameSegmentLoaders(segment, {
            container,
            projection: this[_projection],
            interpolate: this[_segmentationInterpolate],
          })
        } else {
          const loader = _createTileLoadFunction({
            targetElement: container,
            iccProfiles: [],
            ...segment.loaderParams,
          })
          const source = segment.layer.getSource()
          if (source) {
            source.setLoader(loader)
            segment.hasLoader = true
          }
        }
      } catch (error) {
        logger.error(`Failed to set loader for segment "${segmentUID}":`, error)
      }
    }

    if (segment.usePerFrameImages) {
      _syncLabelmapOverviewFeatures(segment)
    }
    segment.layer.setVisible(true)
    this.setSegmentStyle(segmentUID, styleOptions)
    this._syncStackedDerivedLegendOverlays()

    if (!segment.hasLoader) {
      logger.debug(
        `Showing segment "${segmentUID}" - loader not set yet (container may not be available yet)`,
      )
      return
    }

    if (shouldZoomIn) {
      this.zoomToSegment(segmentUID)
    }
  }

  /**
   * Map a segment's preferred pyramid level to a view resolution.
   *
   * `minZoomLevel` / `maxZoomLevel` are indices into the base image pyramid
   * resolutions. With free zoom (no constrained view resolutions), those
   * indices are not OpenLayers zoom levels — callers must animate/fit by
   * resolution instead of `zoom` / `maxZoom`.
   *
   * @param {Object} segment - Internal segment record
   * @returns {number} Target map resolution (map units per pixel)
   * @private
   */
  _getSegmentTargetResolution(segment) {
    const resolutions = this[_pyramid].resolutions
    const index = segment.maxZoomLevel
    if (
      resolutions != null &&
      resolutions.length > 0 &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < resolutions.length
    ) {
      return resolutions[index]
    }
    return resolutions[resolutions.length - 1]
  }

  /**
   * Zoom to a segment's bounding box.
   *
   * For segments with compact bounding boxes, fits the view to show the
   * entire segment with some context. For segments with large bounding boxes
   * (e.g., TILED_SPARSE with scattered features), zooms to the segment's
   * preferred (fitted) resolution centered on the bounding box.
   *
   * `minZoomLevel` / `maxZoomLevel` come from `_fitImagePyramid`. When the
   * SEG has no matching base pyramid levels, those values are the closest
   * base zoom indices to the fitted resolution — not the full base range —
   * so click-to-zoom lands on the overlay's native scale (slim#371).
   *
   * @param {string} segmentUID - Unique tracking identifier of a segment
   */
  zoomToSegment(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      logger.warn(
        `Cannot zoom to segment. Could not find segment "${segmentUID}".`,
      )
      return
    }

    const segment = this[_segments][segmentUID]
    if (segment.isAbsent || segment.boundingBox == null) {
      logger.warn(
        `Cannot zoom to segment "${segmentUID}": segment is absent ` +
          '(no frame data / bounding box).',
      )
      return
    }

    const view = this[_map].getView()
    const extent = segment.boundingBox
    const center = getCenter(extent)
    const extentWidth = getWidth(extent)
    const extentHeight = getHeight(extent)

    if (
      !Number.isFinite(extentWidth) ||
      !Number.isFinite(extentHeight) ||
      extentWidth <= 0 ||
      extentHeight <= 0
    ) {
      logger.warn(
        `Cannot zoom to segment "${segmentUID}": invalid bounding box.`,
      )
      return
    }

    /**
     * Get the viewport size in map coordinates at the target resolution.
     * If the segment bounding box is extremely large relative to the viewport
     * (indicating scattered features like TILED_SPARSE nuclei spread across
     * a large region), zoom to the fitted resolution centered on the
     * segment rather than fitting the entire bounding box.
     *
     * We use a high threshold (10x) to avoid affecting normal segments like
     * tumor regions that may span several tiles but should still be shown
     * in full. Only truly scattered segments (e.g., nuclei across an entire
     * slide region) will trigger the centered zoom behavior.
     */
    const viewportSize = this[_map].getSize()
    if (!viewportSize) {
      logger.warn('Cannot get map size for zoom calculation')
      return
    }

    /**
     * Prefer the finest fitted pyramid resolution (not OL zoom index).
     * Free-zoom hosts (Slim) must animate/fit by resolution.
     */
    const targetResolution = this._getSegmentTargetResolution(segment)
    const viewportWidthAtTarget = viewportSize[0] * targetResolution
    const viewportHeightAtTarget = viewportSize[1] * targetResolution

    /**
     * Threshold of 10x viewport size - only extremely large/scattered
     * segments trigger centered zoom behavior. Normal segments (tumor
     * regions, lesions, etc.) will still fit their bounding box.
     */
    const scatterThreshold = 10
    const isScatteredSegment =
      extentWidth > viewportWidthAtTarget * scatterThreshold ||
      extentHeight > viewportHeightAtTarget * scatterThreshold

    if (isScatteredSegment) {
      /**
       * Bounding box is extremely large (scattered features across a wide
       * region), zoom to fitted resolution centered on the segment's bounding
       * box.
       */
      view.animate({
        center: center,
        resolution: targetResolution,
        duration: 500,
      })
    } else {
      /** Expand extent slightly for context (scale factor 1.5) */
      const scale = 1.5
      const expandedExtent = [
        center[0] - (extentWidth * scale) / 2,
        center[1] - (extentHeight * scale) / 2,
        center[0] + (extentWidth * scale) / 2,
        center[1] + (extentHeight * scale) / 2,
      ]

      view.fit(expandedExtent, {
        duration: 500,
        minResolution: targetResolution,
      })
    }
  }

  /**
   * Hide a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of a segment
   */
  hideSegment(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot hide segment. Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    logger.info(`hide segment ${segmentUID}`)
    segment.layer.setVisible(false)

    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Determine if segment is visible.
   *
   * @param {string} segmentUID - Unique tracking identifier of a segment
   * @returns {boolean}
   */
  isSegmentVisible(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot determine if segment is visible. ' +
          `Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    return segment.layer.getVisible()
  }

  /**
   * Single viewport overlay: all fractional segments and parametric maps as
   * rows in one column (property type Code Meaning / LUT label).
   *
   * The legend is hidden when no overlay is currently visible, and is
   * collapsible so it does not permanently obscure the image (slim#409).
   *
   * @private
   */
  _syncStackedDerivedLegendOverlays() {
    if (this[_options].showDerivedLegend === false) {
      if (this.segmentOverlay.getMap() != null) {
        this[_map].removeOverlay(this.segmentOverlay)
      }
      return
    }

    for (const uid in this[_segments]) {
      const rec = this[_segments][uid]
      if (rec.legendOverlay != null) {
        if (rec.legendOverlay.getMap() != null) {
          this[_map].removeOverlay(rec.legendOverlay)
        }
        rec.legendOverlay = null
      }
    }
    for (const muid in this[_mappings]) {
      const mapping = this[_mappings][muid]
      if (mapping.overlay != null && mapping.overlay.getMap() != null) {
        this[_map].removeOverlay(mapping.overlay)
      }
    }

    const root = this.segmentOverlay.getElement()
    root.innerHTML = ''
    root.style.display = 'flex'
    root.style.flexDirection = 'column'
    root.style.alignItems = 'stretch'
    root.style.gap = '8px'
    root.style.padding = '6px 8px'
    root.style.backgroundColor = 'rgba(255, 255, 255, 0.94)'
    root.style.borderRadius = '6px'
    root.style.margin = '1px'
    root.style.marginTop = '8px'
    root.style.marginLeft = '4px'
    root.style.boxShadow = '0 1px 4px rgba(0, 0, 0, 0.12)'

    /**
     * Collect fractional segments / parametric maps that have a palette so
     * the in-viewport legend doubles as a visibility control: hidden
     * overlays appear dimmed with an "off" toggle and can be re-enabled
     * without opening the host application's side panel (see issue #240).
     * The whole legend stays hidden until at least one of those overlays is
     * visible (see ImagingDataCommons/slim#409).
     */
    const rows = []
    let visibleCount = 0

    const segmentUids = Object.keys(this[_segments]).sort()
    for (let s = 0; s < segmentUids.length; s++) {
      const uid = segmentUids[s]
      const rec = this[_segments][uid]
      if (rec.segmentationType !== 'FRACTIONAL') {
        continue
      }
      const data = rec.style.paletteColorLookupTable?.data
      if (data == null || data.length === 0) {
        continue
      }
      const isVisible = rec.layer.getVisible()
      if (isVisible) {
        visibleCount += 1
      }
      const prop = rec.segment?.propertyType
      const title =
        prop?.CodeMeaning != null && String(prop.CodeMeaning).trim() !== ''
          ? prop.CodeMeaning
          : (rec.segment?.label ?? 'Fractional')

      rows.push({
        title,
        colors: data,
        minValue: rec.minStoredValue,
        maxValue: rec.maxStoredValue,
        useRealWorldValues: false,
        isVisible,
        kind: 'segment',
        uid,
      })
    }

    const mappingUids = Object.keys(this[_mappings]).sort()
    for (let m = 0; m < mappingUids.length; m++) {
      const muid = mappingUids[m]
      const mapping = this[_mappings][muid]
      const mapData = mapping.style.paletteColorLookupTable?.data
      if (mapData == null || mapData.length === 0) {
        continue
      }

      let minValue = mapping.minStoredValue
      let maxValue = mapping.maxStoredValue
      let useRealWorldValues = false
      if (mapping.realWorldValueRange) {
        minValue = mapping.realWorldValueRange[0]
        maxValue = mapping.realWorldValueRange[1]
        useRealWorldValues = true
      }
      const isVisible = mapping.layer.getVisible()
      if (isVisible) {
        visibleCount += 1
      }
      const mapTitle =
        mapping.mapping?.label != null &&
        String(mapping.mapping.label).trim() !== ''
          ? mapping.mapping.label
          : 'Parametric map'

      rows.push({
        title: mapTitle,
        colors: mapData,
        minValue,
        maxValue,
        useRealWorldValues,
        isVisible,
        kind: 'mapping',
        uid: muid,
      })
    }

    const parentEl = root.parentNode
    const hideLegend = () => {
      if (this.segmentOverlay.getMap() != null) {
        this[_map].removeOverlay(this.segmentOverlay)
      }
      if (parentEl != null) {
        parentEl.style.display = 'none'
      }
    }

    if (rows.length === 0 || visibleCount === 0) {
      hideLegend()
      return
    }

    const collapsed = this[_derivedLegendCollapsed] === true
    const header = document.createElement('button')
    header.type = 'button'
    header.style.display = 'flex'
    header.style.flexDirection = 'row'
    header.style.alignItems = 'center'
    header.style.justifyContent = 'space-between'
    header.style.gap = '10px'
    header.style.width = '100%'
    header.style.minHeight = '28px'
    header.style.padding = '4px 6px'
    header.style.margin = '0'
    header.style.border = '1px solid rgba(0, 0, 0, 0.12)'
    header.style.borderRadius = '4px'
    header.style.background = 'rgba(0, 0, 0, 0.04)'
    header.style.cursor = 'pointer'
    header.style.font = 'inherit'
    header.style.boxSizing = 'border-box'
    header.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
    header.title = collapsed ? 'Expand legend' : 'Collapse legend'
    header.setAttribute('aria-label', header.title)

    const headerLabel = document.createElement('span')
    headerLabel.textContent = collapsed
      ? `Legend (${visibleCount} visible)`
      : 'Legend'
    headerLabel.style.fontSize = '13px'
    headerLabel.style.fontWeight = '700'
    headerLabel.style.color = 'rgba(0, 0, 0, 0.85)'

    /**
     * Explicit collapse control: a padded chevron affordance so the control
     * remains obvious at viewport scale (slim#409 / PR feedback).
     */
    const chevron = document.createElement('span')
    chevron.textContent = collapsed ? '▸' : '▾'
    chevron.style.display = 'inline-flex'
    chevron.style.alignItems = 'center'
    chevron.style.justifyContent = 'center'
    chevron.style.minWidth = '22px'
    chevron.style.minHeight = '22px'
    chevron.style.fontSize = '16px'
    chevron.style.fontWeight = '700'
    chevron.style.color = 'rgba(0, 0, 0, 0.75)'
    chevron.style.lineHeight = '1'
    chevron.style.borderRadius = '3px'
    chevron.style.background = 'rgba(0, 0, 0, 0.06)'

    header.appendChild(headerLabel)
    header.appendChild(chevron)
    header.addEventListener('click', (event) => {
      event.stopPropagation()
      this[_derivedLegendCollapsed] = !this[_derivedLegendCollapsed]
      this._syncStackedDerivedLegendOverlays()
    })
    root.appendChild(header)

    if (!collapsed) {
      root.style.gap = '10px'
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        this._appendDerivedLegendRow(root, row.title, row.colors, {
          minValue: row.minValue,
          maxValue: row.maxValue,
          useRealWorldValues: row.useRealWorldValues,
          isVisible: row.isVisible,
          kind: row.kind,
          uid: row.uid,
        })
      }
    }

    if (parentEl != null) {
      parentEl.style.display = 'block'
      parentEl.style.paddingLeft = '5px'
    }
    this.segmentOverlay.setOffset([7, 5])
    if (this.segmentOverlay.getMap() == null) {
      this[_map].addOverlay(this.segmentOverlay)
    }
  }

  /**
   * One legend row [toggle] [min] [color bar] [max] [label] inside a column
   * panel. The leading toggle controls overlay visibility directly from the
   * viewport (see issue #240).
   *
   * @param {HTMLElement} column - Container the row is appended to
   * @param {string} title - Row label (property type / mapping label)
   * @param {number[][]} colors - RGB triplets for the color bar
   * @param {Object} options
   * @param {number} options.minValue - Lower bound shown left of the bar
   * @param {number} options.maxValue - Upper bound shown right of the bar
   * @param {boolean} [options.useRealWorldValues] - Format bounds as floats
   * @param {boolean} [options.isVisible] - Current visibility of the overlay
   * @param {('segment'|'mapping')} [options.kind] - Overlay kind for the toggle
   * @param {string} [options.uid] - Overlay UID for the toggle
   *
   * @private
   */
  _appendDerivedLegendRow(column, title, colors, options = {}) {
    if (colors == null || colors.length === 0) {
      return
    }

    const {
      minValue,
      maxValue,
      useRealWorldValues = false,
      isVisible = true,
      kind,
      uid,
    } = options

    const row = document.createElement('div')
    row.style.display = 'flex'
    row.style.flexDirection = 'row'
    row.style.alignItems = 'center'
    row.style.gap = '8px'
    row.style.width = '100%'

    if (kind != null && uid != null) {
      /**
       * Native checkbox so the control renders identically whether checked or
       * not (Unicode box glyphs differ in size / emoji presentation across
       * platforms and shift the row); it is also the correct semantics and is
       * keyboard accessible.
       */
      const toggle = document.createElement('input')
      toggle.type = 'checkbox'
      toggle.checked = isVisible
      toggle.title = isVisible ? 'Hide overlay' : 'Show overlay'
      toggle.setAttribute('aria-label', toggle.title)
      toggle.style.cursor = 'pointer'
      toggle.style.flex = '0 0 auto'
      toggle.style.width = '14px'
      toggle.style.height = '14px'
      toggle.style.margin = '0'
      /** Muted check color so it does not compete with the legend colors. */
      toggle.style.accentColor = '#8c8c8c'
      toggle.addEventListener('change', (event) => {
        event.stopPropagation()
        this._toggleDerivedOverlayVisibility(kind, uid)
      })
      row.appendChild(toggle)
    }

    /** Dim the legend content when the overlay is currently hidden. */
    const contentOpacity = isVisible ? '1' : '0.4'

    const minElement = document.createElement('div')
    if (useRealWorldValues) {
      minElement.textContent = minValue.toFixed(2)
    } else {
      minElement.textContent = minValue.toString()
    }
    minElement.style.fontSize = '10px'
    minElement.style.fontWeight = '600'
    minElement.style.color = 'rgba(0, 0, 0, 0.9)'
    minElement.style.whiteSpace = 'nowrap'
    minElement.style.opacity = contentOpacity

    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    const width = 200
    const height = 20
    context.canvas.width = width
    context.canvas.height = height
    canvas.style.opacity = contentOpacity

    for (let i = 0; i < colors.length; i++) {
      const color = colors[i]
      const r = color[0]
      const g = color[1]
      const b = color[2]
      context.fillStyle = `rgb(${r}, ${g}, ${b})`
      context.fillRect(
        (width / colors.length) * i,
        0,
        Math.ceil(width / colors.length),
        height,
      )
    }

    const maxElement = document.createElement('div')
    if (useRealWorldValues) {
      maxElement.textContent = maxValue.toFixed(2)
    } else {
      maxElement.textContent = maxValue.toString()
    }
    maxElement.style.fontSize = '10px'
    maxElement.style.fontWeight = '600'
    maxElement.style.color = 'rgba(0, 0, 0, 0.9)'
    maxElement.style.whiteSpace = 'nowrap'
    maxElement.style.opacity = contentOpacity

    const titleElement = document.createElement('div')
    titleElement.textContent = title
    titleElement.style.fontSize = '12px'
    titleElement.style.fontWeight = '600'
    titleElement.style.color = 'black'
    titleElement.style.whiteSpace = 'nowrap'
    titleElement.style.marginLeft = 'auto'
    titleElement.style.opacity = contentOpacity

    row.appendChild(minElement)
    row.appendChild(canvas)
    row.appendChild(maxElement)
    row.appendChild(titleElement)
    column.appendChild(row)
  }

  /**
   * Toggle the visibility of a fractional segment or parameter mapping from
   * the in-viewport legend, and notify host applications so any external UI
   * (e.g. a side panel) can stay in sync.
   *
   * @param {('segment'|'mapping')} kind - Overlay kind
   * @param {string} uid - Overlay UID
   *
   * @private
   */
  _toggleDerivedOverlayVisibility(kind, uid) {
    const targetElement = this[_map].getTargetElement()
    if (kind === 'segment') {
      if (!(uid in this[_segments])) {
        return
      }
      const willBeVisible = !this[_segments][uid].layer.getVisible()
      if (willBeVisible) {
        this.showSegment(uid)
      } else {
        this.hideSegment(uid)
      }
      if (targetElement != null) {
        publish(targetElement, EVENT.SEGMENT_VISIBILITY_CHANGED, {
          segmentUID: uid,
          isVisible: willBeVisible,
        })
      }
      return
    }
    if (kind === 'mapping') {
      if (!(uid in this[_mappings])) {
        return
      }
      const willBeVisible = !this[_mappings][uid].layer.getVisible()
      if (willBeVisible) {
        this.showParameterMapping(uid)
      } else {
        this.hideParameterMapping(uid)
      }
      if (targetElement != null) {
        publish(targetElement, EVENT.PARAMETER_MAPPING_VISIBILITY_CHANGED, {
          mappingUID: uid,
          isVisible: willBeVisible,
        })
      }
    }
  }

  /**
   * Refresh stacked per-segment / per-mapping legend overlays.
   */
  addSegmentOverlay() {
    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Set the style of a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of segment
   * @param {Object} styleOptions - Style options
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {color.PaletteColorLookupTable} [styleOptions.paletteColorLookupTable] - Palette color lookup table
   */
  setSegmentStyle(segmentUID, styleOptions = {}) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot set style of segment. ' +
          `Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    if (styleOptions.opacity != null) {
      segment.style.opacity = styleOptions.opacity
      segment.layer.setOpacity(styleOptions.opacity)
      _refreshPerFrameOverview(segment)
    }

    /** Update palette color lookup table if provided (including FRACTIONAL) */
    if (styleOptions.paletteColorLookupTable != null) {
      /** Calculate window center and width from segment's limit values or use defaults */
      const windowCenter = segment.style.windowCenter || 128
      const windowWidth = segment.style.windowWidth || 256

      /** Store window center and width in segment style for later use */
      segment.style.windowCenter = windowCenter
      segment.style.windowWidth = windowWidth

      let paletteColorLookupTable = styleOptions.paletteColorLookupTable

      /** If the palette is a plain object (not a PaletteColorLookupTable instance),
       * convert it to a proper PaletteColorLookupTable instance */
      if (!paletteColorLookupTable.data && paletteColorLookupTable.redData) {
        paletteColorLookupTable = new PaletteColorLookupTable({
          uid: paletteColorLookupTable.uid,
          redDescriptor: paletteColorLookupTable.redDescriptor,
          greenDescriptor: paletteColorLookupTable.greenDescriptor,
          blueDescriptor: paletteColorLookupTable.blueDescriptor,
          redData: paletteColorLookupTable.redData,
          greenData: paletteColorLookupTable.greenData,
          blueData: paletteColorLookupTable.blueData,
          applyDisplayGammaCorrection:
            this[_paletteDisplayGammaCorrectionEnabled],
        })
      }

      segment.style.paletteColorLookupTable = paletteColorLookupTable

      /** Ensure the palette color lookup table has data */
      if (!paletteColorLookupTable.data) {
        logger.warn(
          `Palette color lookup table for segment ${segmentUID} has no data. Ensure the palette contains valid data property. Skipping style update.`,
        )
        return
      }

      const newStyle = _getColorPaletteStyleForTileLayer({
        windowCenter,
        windowWidth,
        colormap: _getSegmentColormap(segment),
      })

      _applySegmentPaletteToLayers(segment, newStyle)
    }

    if (segment.segmentationType === 'FRACTIONAL') {
      this.addSegmentOverlay()
    }
  }

  /**
   * Get the default style of a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of segment
   *
   * @returns {Object} Default style settings
   */
  getSegmentDefaultStyle(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get default style of segment. ' +
          `Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    return {
      opacity: segment.defaultStyle.opacity,
      paletteColorLookupTable: segment.defaultStyle.paletteColorLookupTable,
    }
  }

  /**
   * Get the style of a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of segment
   *
   * @returns {Object} Style settings
   */
  getSegmentStyle(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get style of segment. ' +
          `Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    return {
      opacity: segment.style.opacity,
      paletteColorLookupTable: segment.style.paletteColorLookupTable,
    }
  }

  /**
   * Get image metadata for a segment.
   *
   * @param {string} segmentUID - Unique tracking identifier of segment
   *
   * @returns {metadata.Segmentation[]} Metadata of DICOM Segmentation instances
   */
  getSegmentMetadata(segmentUID) {
    if (!(segmentUID in this[_segments])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get image metadata of segment. ' +
          `Could not find segment "${segmentUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const segment = this[_segments][segmentUID]
    return segment.pyramid.metadata
  }

  /**
   * Get all segments.
   *
   * @return {segment.Segment[]}
   */
  getAllSegments() {
    const segments = []
    for (const segmentUID in this[_segments]) {
      segments.push(this[_segments][segmentUID].segment)
    }
    return segments
  }

  /**
   * Add parameter mappings.
   *
   * @param {metadata.ParametricMap[]} metadata - Metadata of one or more DICOM Parametric Map instances
   */
  addParameterMappings(metadata) {
    if (metadata.length === 0) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Metadata of Parametric Map instances needs to be provided to ' +
          'add mappings.',
      )
      throw this[_options].errorInterceptor(error)
    }

    const refImage = this[_pyramid].metadata[0]
    const refParametricMap = metadata[0]

    metadata.forEach((instance) => {
      if (
        instance.TotalPixelMatrixColumns === undefined ||
        instance.TotalPixelMatrixRows === undefined
      ) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Parametric Map instances must contain attributes ' +
            '"Total Pixel Matrix Rows" and "Total Pixel Matrix Columns".',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (refImage.FrameOfReferenceUID !== instance.FrameOfReferenceUID) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Parametric Map instances must have the same Frame of Reference UID ' +
            'as the corresponding source images.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (
        refParametricMap.FrameOfReferenceUID !== instance.FrameOfReferenceUID
      ) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Parametric Map instances must all have same Frame of Reference UID.',
        )
        throw this[_options].errorInterceptor(error)
      }

      if (refParametricMap.SeriesInstanceUID !== instance.SeriesInstanceUID) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Parametric Map instances must all have same Series Instance UID.',
        )
        throw this[_options].errorInterceptor(error)
      }
    })

    logger.info(
      'add mappings of Parametric Map instances of series ' +
        `"${refParametricMap.SeriesInstanceUID}"`,
    )

    const pyramid = _computeImagePyramid({ metadata })
    const [fittedPyramid, minZoomLevel, maxZoomLevel, hasMatchingLevels] =
      _fitImagePyramid(pyramid, this[_pyramid])

    const tileGrid = new TileGrid({
      extent: fittedPyramid.extent,
      origins: fittedPyramid.origins,
      resolutions: fittedPyramid.resolutions,
      sizes: fittedPyramid.gridSizes,
      tileSizes: fittedPyramid.tileSizes,
    })

    const refInstance = pyramid.metadata[0]
    const sharedFuncGroup = refInstance.SharedFunctionalGroupsSequence[0]
    const frameVOILUT = sharedFuncGroup.FrameVOILUTSequence[0]
    if (frameVOILUT === undefined) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'The Parametric Map image does not specify a shared frame ' +
          'Value of Interest (VOI) lookup table (LUT).',
      )
      throw this[_options].errorInterceptor(error)
    }

    const windowCenter = frameVOILUT.WindowCenter
    const windowWidth = frameVOILUT.WindowWidth

    const { mappingNumberToDescriptions } = _groupFramesPerMapping(refInstance)

    let index = 0
    for (const mappingNumber in mappingNumberToDescriptions) {
      const mappingDescriptions = mappingNumberToDescriptions[mappingNumber]
      const refItem = mappingDescriptions[0]
      const mappingLabel = refItem.LUTLabel
      const mappingExplanation = refItem.LUTExplanation
      let mappingUID = _generateUID({
        value: refInstance.SOPInstanceUID + mappingLabel,
      })
      if (refItem.TrackingUID != null) {
        mappingUID = refItem.TrackingUID
      }

      const range = [NaN, NaN]
      mappingDescriptions.forEach((item, i) => {
        if (item.TrackingUID != null) {
          if (item.TrackingUID !== mappingUID) {
            const error = new CustomError(
              errorTypes.ENCODINGANDDECODING,
              `Item #${i + 1} of Real World Value Mapping Sequence ` +
                `of frame #${index + 1} has unexpected Tracking UID. ` +
                'All items must have the same unique identifier value.',
            )
            throw this[_options].errorInterceptor(error)
          }
        }

        let firstValueMapped = item.RealWorldValueFirstValueMapped
        let lastValueMapped = item.RealWorldValueLastValueMapped

        if (firstValueMapped === undefined && lastValueMapped === undefined) {
          firstValueMapped = item.DoubleFloatRealWorldValueFirstValueMapped
          lastValueMapped = item.DoubleFloatRealWorldValueLastValueMapped
        }

        const intercept = item.RealWorldValueIntercept
        const slope = item.RealWorldValueSlope
        const bound1 = firstValueMapped * slope + intercept
        const bound2 = lastValueMapped * slope + intercept
        const lowerBound = Math.min(bound1, bound2)
        const upperBound = Math.max(bound1, bound2)

        if (i === 0) {
          range[0] = lowerBound
          range[1] = upperBound
        } else {
          range[0] = Math.min(range[0], lowerBound)
          range[1] = Math.max(range[1], upperBound)
        }
      })

      // Store real world value range for legend display
      if (Number.isNaN(range[0]) || Number.isNaN(range[1])) {
        const error = new CustomError(
          errorTypes.ENCODINGANDDECODING,
          'Could not determine range of real world values.',
        )
        throw this[_options].errorInterceptor(error)
      }

      let colormap
      const isFloatPixelData = refInstance.BitsAllocated > 16
      let minStoredValue = 0
      let maxStoredValue = 2 ** refInstance.BitsAllocated - 1

      if (isFloatPixelData) {
        minStoredValue = -(2 ** refInstance.BitsAllocated - 1) / 2
        maxStoredValue = (2 ** refInstance.BitsAllocated - 1) / 2
      }

      if (refInstance.PixelPresentation === 'MONOCHROME') {
        colormap = createColormap({
          name: ColormapNames.MAGMA,
          bins: 2 ** 8,
        })
      } else {
        if (range[0] < 0 && range[1] > 0) {
          colormap = createColormap({
            name: ColormapNames.BLUE_RED,
            bins: 2 ** 8,
          })
        } else {
          colormap = createColormap({
            name: ColormapNames.HOT,
            bins: 2 ** 8,
          })
        }
      }

      const defaultMappingStyle = {
        opacity: 1.0,
        limitValues: [
          Math.ceil(windowCenter - windowWidth / 2),
          Math.floor(windowCenter + windowWidth / 2),
        ],
        paletteColorLookupTable: buildPaletteColorLookupTable({
          data: colormap,
          firstValueMapped: 0,
          applyDisplayGammaCorrection:
            this[_paletteDisplayGammaCorrectionEnabled],
        }),
      }

      const mapping = {
        mapping: new ParameterMapping({
          uid: mappingUID,
          number: mappingNumber,
          label: mappingLabel,
          description: mappingExplanation,
          studyInstanceUID: refInstance.StudyInstanceUID,
          seriesInstanceUID: refInstance.SeriesInstanceUID,
          sopInstanceUIDs: pyramid.metadata.map((element) => {
            return element.SOPInstanceUID
          }),
        }),
        pyramid,
        style: { ...defaultMappingStyle },
        defaultStyle: defaultMappingStyle,
        minStoredValue,
        maxStoredValue,
        realWorldValueRange: range, // Store real world value range for legend
        minZoomLevel,
        maxZoomLevel,
        hasMatchingLevels,
        loaderParams: {
          pyramid: fittedPyramid,
          client: _getClient(this[_clients], Enums.SOPClassUIDs.PARAMETRIC_MAP),
          channel: mappingNumber,
        },
        hasLoader: false,
      }

      const source = new DataTileSource({
        tileGrid,
        projection: this[_projection],
        wrapX: false,
        bandCount: 1,
        interpolate: this[_parametricMapInterpolate],
      })
      mapping.onTileLoadError = (event) => {
        logger.error(
          `error loading tile of mapping "${mappingUID}"`,
          event.tile?.error_?.message || event,
        )
        const error = new CustomError(
          errorTypes.VISUALIZATION,
          `error loading tile of mapping "${mappingUID}": ${event.tile?.error_?.message || event.message}`,
        )
        this[_options].errorInterceptor(error)
      }
      source.on('tileloaderror', mapping.onTileLoadError)

      mapping.layer = new TileLayer({
        source,
        extent: this[_pyramid].extent,
        projection: this[_projection],
        visible: false,
        opacity: 1,
        preload: this[_options].preload ? 1 : 0,
        transition: 0,
        style: _getColorPaletteStyleForParametricMappingTileLayer({
          windowCenter,
          windowWidth,
          colormap: mapping.style.paletteColorLookupTable.data,
        }),
      })
      mapping.layer.on('error', (event) => {
        logger.error(`error rendering mapping "${mappingUID}"`, event)
        const error = new CustomError(
          errorTypes.VISUALIZATION,
          `error rendering mapping "${mappingUID}": ${event.message}`,
        )
        this[_options].errorInterceptor(error)
      })
      this[_map].addLayer(mapping.layer)

      this[_mappings][mappingUID] = mapping

      index += 1
    }
  }

  /**
   * Remove a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of a mapping
   */
  removeParameterMapping(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot remove mapping. Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    this[_map].removeLayer(mapping.layer)
    disposeLayer(mapping.layer, true)
    delete this[_mappings][mappingUID]
    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Remove all parameter mappings.
   */
  removeAllParameterMappings() {
    Object.keys(this[_mappings]).forEach((mappingUID) => {
      this.removeParameterMapping(mappingUID)
    })
  }

  /**
   * Show a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of a mapping
   * @param {Object} [styleOptions]
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.limitValues] - Upper and lower windowing
   */
  showParameterMapping(mappingUID, styleOptions = {}) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot show mapping. Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    logger.info(`show mapping ${mappingUID}`)

    const container = this[_map].getTargetElement()
    if (container && !mapping.hasLoader) {
      const loader = _createTileLoadFunction({
        targetElement: container,
        iccProfiles: [],
        ...mapping.loaderParams,
      })
      const source = mapping.layer.getSource()
      source.setLoader(loader)
    }

    const view = this[_map].getView()
    /**
     * Prefer pyramid resolution over OL zoom index. With free zoom (Slim),
     * view zoom ≠ pyramid level; after non-matching fit, min/max collapse to
     * the closest base index and animate({ zoom }) would jump incorrectly.
     */
    const resolutions = this[_pyramid].resolutions
    const minIndex = mapping.minZoomLevel
    const maxIndex = mapping.maxZoomLevel
    /**
     * Without matching levels the range collapses to one closest index, so
     * this check would move the view on every show. Keep the view as is.
     */
    if (
      mapping.hasMatchingLevels &&
      resolutions != null &&
      resolutions.length > 0 &&
      Number.isInteger(minIndex) &&
      Number.isInteger(maxIndex) &&
      minIndex >= 0 &&
      maxIndex < resolutions.length
    ) {
      const coarsestResolution = resolutions[minIndex]
      const finestResolution = resolutions[maxIndex]
      const currentResolution = view.getResolution()
      if (
        currentResolution == null ||
        currentResolution > coarsestResolution * 1.01 ||
        currentResolution < finestResolution * 0.99
      ) {
        view.animate({ resolution: coarsestResolution })
      }
    }

    mapping.layer.setVisible(true)
    this.setParameterMappingStyle(mappingUID, styleOptions)
    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Hide a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of a mapping
   */
  hideParameterMapping(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        `Cannot hide mapping. Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    logger.info(`hide mapping ${mappingUID}`)
    mapping.layer.setVisible(false)
    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Determine if parameter mapping is visible.
   *
   * @param {string} mappingUID - Unique tracking identifier of a mapping
   * @returns {boolean}
   */
  isParameterMappingVisible(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.ENCODINGANDDECODING,
        'Cannot determine if mapping is visible. ' +
          `Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    return mapping.layer.getVisible()
  }

  /**
   * Set the style of a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of mapping
   * @param {Object} styleOptions
   * @param {number} [styleOptions.opacity] - Opacity
   * @param {number[]} [styleOptions.limitValues] - Upper and lower windowing
   */
  setParameterMappingStyle(mappingUID, styleOptions = {}) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot set style of mapping. ' +
          `Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]

    if (styleOptions.opacity != null) {
      mapping.style.opacity = styleOptions.opacity
      mapping.layer.setOpacity(styleOptions.opacity)
    }

    const styleVariables = {}
    if (styleOptions.limitValues != null) {
      mapping.style.limitValues = [
        Math.max(styleOptions.limitValues[0], mapping.minStoredValue),
        Math.min(styleOptions.limitValues[1], mapping.maxStoredValue),
      ]
      const [windowCenter, windowWidth] = createWindow(
        mapping.style.limitValues[0],
        mapping.style.limitValues[1],
      )
      styleVariables.windowCenter = windowCenter
      styleVariables.windowWidth = windowWidth
      mapping.layer.updateStyleVariables(styleVariables)
    }

    if (
      styleOptions.paletteColorLookupTable != null &&
      styleOptions.paletteColorLookupTable.data != null
    ) {
      mapping.style.paletteColorLookupTable =
        styleOptions.paletteColorLookupTable
      const [palWindowCenter, palWindowWidth] = createWindow(
        mapping.style.limitValues[0],
        mapping.style.limitValues[1],
      )
      mapping.layer.setStyle(
        _getColorPaletteStyleForParametricMappingTileLayer({
          windowCenter: palWindowCenter,
          windowWidth: palWindowWidth,
          colormap: mapping.style.paletteColorLookupTable.data,
        }),
      )
    }

    this._syncStackedDerivedLegendOverlays()
  }

  /**
   * Get the default style of a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of mapping
   * @returns {Object} Default style Options
   */
  getParameterMappingDefaultStyle(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get default style of mapping. ' +
          `Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    return {
      opacity: mapping.defaultStyle.opacity,
      limitValues: mapping.defaultStyle.limitValues,
      paletteColorLookupTable: mapping.defaultStyle.paletteColorLookupTable,
    }
  }

  /**
   * Get the style of a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of mapping
   * @returns {Object} Style Options
   */
  getParameterMappingStyle(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get style of mapping. ' +
          `Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    return {
      opacity: mapping.style.opacity,
      limitValues: mapping.style.limitValues,
      paletteColorLookupTable: mapping.style.paletteColorLookupTable,
    }
  }

  /**
   * Get image metadata for a parameter mapping.
   *
   * @param {string} mappingUID - Unique tracking identifier of mapping
   *
   * @returns {metadata.ParametricMap[]} Metadata of DICOM Parametric Map
   * instances
   */
  getParameterMappingMetadata(mappingUID) {
    if (!(mappingUID in this[_mappings])) {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Cannot get image metadata of mapping. ' +
          `Could not find mapping "${mappingUID}".`,
      )
      throw this[_options].errorInterceptor(error)
    }

    const mapping = this[_mappings][mappingUID]
    return mapping.pyramid.metadata
  }

  /**
   * Get all parameter mappings.
   *
   * @return {mapping.ParameterMapping[]}
   */
  getAllParameterMappings() {
    const mappings = []
    for (const mappingUID in this[_mappings]) {
      mappings.push(this[_mappings][mappingUID].mapping)
    }
    return mappings
  }
}

/**
 * Static viewer for DICOM VL Whole Slide Microscopy Image instances
 * with Image Type other than VOLUME.
 *
 * @class
 * @abstract
 * @private
 */
class _NonVolumeImageViewer {
  /**
   * @param {Object} options
   * @param {Object} options.client - A DICOMwebClient instance for interacting
   * with an origin server over HTTP.
   * @param {metadata.VLWholeSlideMicroscopyImage[]} options.metadata -
   * Metadata of DICOM VL Whole Slide Microscopy Image instances
   * @param {string} options.orientation - Orientation of the slide (vertical:
   * label on top, or horizontal: label on right side).
   * @param {number} [options.resizeFactor=1] - To which extent image should be
   * reduced in size (fraction).
   * @param {boolean} [options.includeIccProfile=false] - Whether ICC Profile
   * should be included for correction of image colors.
   * @param {boolean} [options.disableInteractions=false] - Whether interactions
   * should be disabled e.g. zooming, panning, etc.
   */
  constructor(options) {
    this[_errorInterceptor] = options.errorInterceptor || ((error) => error)
    this[_mapListenerKeys] = []

    if (options.disableInteractions === undefined) {
      options.disableInteractions = false
    }

    // We also accept metadata in raw JSON format for backwards compatibility
    if (options.metadata.SOPClassUID != null) {
      this[_metadata] = options.metadata
    } else {
      this[_metadata] = options.metadata.map((instance) => {
        return new VLWholeSlideMicroscopyImage({ metadata: instance })
      })
    }

    const imageFlavor = this[_metadata].ImageType[2]
    if (imageFlavor === 'VOLUME') {
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'Viewer cannot render images of type VOLUME.',
      )
      throw this[_errorInterceptor](error)
    }

    const resizeFactor = options.resizeFactor ? options.resizeFactor : 1
    /**
     * DICOMweb `viewport` (e.g. Google Healthcare) requires integer pixel sizes.
     * Round after scaling so fractional resizeFactor values do not 400.
     */
    const height = Math.max(
      1,
      Math.round(this[_metadata].TotalPixelMatrixRows * resizeFactor),
    )
    const width = Math.max(
      1,
      Math.round(this[_metadata].TotalPixelMatrixColumns * resizeFactor),
    )
    const extent = [
      0, // min X
      -(height + 1), // min Y
      width, // max X
      -1, // max Y
    ]

    const imageLoadFunction = (image, _src) => {
      logger.info(`load ${imageFlavor} image`)
      const mediaType = 'image/png'
      const queryParams = {}

      if (resizeFactor !== 1) {
        queryParams.viewport = [width, height].join(',')
      }

      // We make this optional because ICC Profiles can be large and
      // their inclusion can result in significant overhead.
      if (options.includeIccProfile) {
        queryParams.iccprofile = 'yes'
      }

      const retrieveOptions = {
        studyInstanceUID: this[_metadata].StudyInstanceUID,
        seriesInstanceUID: this[_metadata].SeriesInstanceUID,
        sopInstanceUID: this[_metadata].SOPInstanceUID,
        mediaTypes: [{ mediaType }],
        queryParams,
      }

      options.client
        .retrieveInstanceRendered(retrieveOptions)
        .then((thumbnail) => {
          let thumbnailData = thumbnail
          if (Array.isArray(thumbnail)) {
            thumbnailData = thumbnail[0]
          }
          // eslint-disable-next-line no-undef
          const blob = new Blob([thumbnailData], { type: mediaType })
          image.getImage().src = window.URL.createObjectURL(blob)
          image.getImage().onload = () => {
            window.URL.revokeObjectURL(image.getImage().src)
          }
        })
    }

    const projection = new Projection({
      code: 'DICOM',
      units: 'metric',
      extent,
      getPointResolution: (pixelRes, _point) => {
        /*
         * DICOM Pixel Spacing has millimeter unit while the projection has
         * meter unit.
         */
        const mmSpacing = getPixelSpacing(this[_metadata])[0]
        const spacing = mmSpacing / resizeFactor / 10 ** 3
        return pixelRes * spacing
      },
    })

    const source = new Static({
      imageExtent: extent,
      projection,
      imageLoadFunction,
      url: '', // will be set by imageLoadFunction()
    })

    this[_imageLayer] = new ImageLayer({ source })

    // The default rotation is 'horizontal' with the slide label on the right
    let rotation = _getRotation(this[_metadata])
    if (options.orientation === 'vertical') {
      // Rotate counterclockwise by 90 degrees to have slide label at the top
      rotation -= 90 * (Math.PI / 180)
    }

    const view = new View({
      center: getCenter(extent),
      rotation,
      projection,
      extent,
      smoothExtentConstraint: true,
      smoothResolutionConstraint: true,
      showFullExtent: true,
    })

    // Creates the map with the defined layers and view and renders it.
    this[_map] = new OlMap({
      layers: [this[_imageLayer]],
      view,
      controls: [],
      interactions: options.disableInteractions ? [] : undefined,
      keyboardEventTarget: document,
    })

    const track = (key) => {
      if (key != null) this[_mapListenerKeys].push(key)
    }
    track(
      this[_map].on('movestart', (event) => {
        publish(this[_map].getTargetElement(), EVENT.MOVE_STARTED, { event })
      }),
    )
    track(
      this[_map].on('moveend', (event) => {
        publish(this[_map].getTargetElement(), EVENT.MOVE_ENDED, { event })
      }),
    )

    view.fit(projection.getExtent(), { size: this[_map].getSize() })
  }

  /**
   * Clean up.
   *
   * Release allocated memory and clear the viewport.
   */
  cleanup() {
    unlistenKeys(this[_mapListenerKeys])
    this[_mapListenerKeys] = []
    disposeMapLayers(this[_map])
    if (typeof this[_map]?.setTarget === 'function') {
      this[_map].setTarget(null)
    }
  }

  /**
   * Render the image in the specified viewport container.
   *
   * @param {Object} options - Rendering options.
   * @param {(string|HTMLElement)} options.container - HTML Element in which the viewer should be injected.
   */
  render({ container }) {
    if (container == null) {
      logger.error('container must be provided for rendering images')
      const error = new CustomError(
        errorTypes.VISUALIZATION,
        'container must be provided for rendering images',
      )
      this[_errorInterceptor](error)
      return
    }

    this[_map].setTarget(container)
    const view = this[_map].getView()
    const projection = view.getProjection()
    view.fit(projection.getExtent(), { size: this[_map].getSize() })

    this[_map].getInteractions().forEach((interaction) => {
      this[_map].removeInteraction(interaction)
    })
  }

  /**
   * DICOM metadata for the displayed VL Whole Slide Microscopy Image instance.
   *
   * @type {VLWholeSlideMicroscopyImage}
   */
  get imageMetadata() {
    return this[_metadata]
  }

  /**
   * Frame of Reference UID.
   *
   * @type string
   */
  get frameOfReferenceUID() {
    return this[_metadata].FrameOfReferenceUID
  }

  /**
   * Resize the viewer to fit the viewport.
   *
   * @returns {void}
   */
  resize() {
    this[_map].updateSize()
    if (this[_overviewMap]) {
      this[_overviewMap].getOverviewMap().updateSize()
    }
  }

  /**
   * Size of the viewport.
   *
   * @type number[]
   */
  get size() {
    return this[_map].getSize()
  }
}

/**
 * Static viewer for DICOM VL Whole Slide Microscopy Image instances
 * with Image Type OVERVIEW.
 *
 * @class
 * @memberof viewer
 */
class OverviewImageViewer extends _NonVolumeImageViewer {
  /**
   * @param {Object} options
   * @param {Object} options.client - A DICOMwebClient instance for interacting
   * with an origin server over HTTP.
   * @param {metadata.VLWholeSlideMicroscopyImage[]} options.metadata -
   * Metadata of DICOM VL Whole Slide Microscopy Image instances
   * @param {string} [options.orientation='horizontal'] - Orientation of the
   * slide (vertical: label on top, or horizontal: label on right side).
   * @param {number} [options.resizeFactor=1] - To which extent image should be
   * reduced in size (fraction).
   * @param {boolean} [options.includeIccProfile=false] - Whether ICC Profile
   * should be included for correction of image colors.
   * @param {boolean} [options.disableInteractions=false] - Whether interactions
   * should be disabled e.g. zooming, panning, etc.
   */
  constructor(options) {
    if (options.orientation === undefined) {
      options.orientation = 'horizontal'
    }

    if (options.disableInteractions === undefined) {
      options.disableInteractions = false
    }

    super(options)

    this[_errorInterceptor] = options.errorInterceptor || ((error) => error)
  }
}

/**
 * Static viewer for DICOM VL Whole Slide Microscopy Image instances
 * with Image Type LABEL.
 *
 * @class
 * @memberof viewer
 */
class LabelImageViewer extends _NonVolumeImageViewer {
  /**
   * @param {Object} options - Options
   * @param {Object} options.client - A DICOMwebClient instance for interacting with an origin server over HTTP
   * @param {metadata.VLWholeSlideMicroscopyImage[]} options.metadata -
   * Metadata of DICOM VL Whole Slide Microscopy Image instances
   * @param {string} [options.orientation='vertical'] - Orientation of the
   * slide (vertical: label on top, or horizontal: label on right side)
   * @param {number} [options.resizeFactor=1] - To which extent image should be
   * reduced in size (fraction)
   * @param {boolean} [options.includeIccProfile=false] - Whether ICC Profile
   * should be included for correction of image colors
   */
  constructor(options) {
    if (options.orientation === undefined) {
      options.orientation = 'vertical'
    }

    super(options)

    this[_errorInterceptor] = options.errorInterceptor || ((error) => error)
  }
}

export { LabelImageViewer, OverviewImageViewer, VolumeImageViewer }
