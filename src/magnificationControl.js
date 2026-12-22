import Control from 'ol/control/Control'
import { getPointResolution } from 'ol/proj'

/**
 * Nominal magnification is conventionally derived from the pixel size: 40x for
 * 0.25 micrometer per pixel, so 10x for 1 micrometer per pixel. The objective of
 * a scanner may differ from this.
 * See https://dicom.nema.org/Dicom/DICOMWSI/
 */
const METERS_PER_PIXEL_AT_1X = 1e-5

/**
 * Control that displays the current magnification, and whether it exceeds the
 * resolution at which the slide was scanned ("digital zoom").
 *
 * The magnification is derived from the size of a screen pixel on the slide, so
 * it doesn't depend on the Objective Lens Power being present in the metadata.
 *
 * @private
 */
class _MagnificationControl extends Control {
  constructor() {
    const element = document.createElement('div')
    element.className = 'ol-magnification'
    element.style.pointerEvents = 'none'
    super({ element })
  }

  /**
   * Update the displayed magnification.
   *
   * @param {Object} mapEvent - Openlayers map event
   * @returns {void}
   */
  render({ frameState }) {
    if (!frameState) {
      return
    }
    const { projection, resolution, center } = frameState.viewState
    const magnification =
      METERS_PER_PIXEL_AT_1X /
      getPointResolution(projection, resolution, center, 'm')
    /**
     * At resolution 1, one pixel of the slide covers one screen pixel. Allow for
     * rounding, e.g. when navigating to a nominal magnification.
     */
    const isDigitalZoom = resolution < 0.99

    this.element.hidden = !Number.isFinite(magnification)
    this.element.textContent = `${Number(magnification.toPrecision(2))}×${
      isDigitalZoom ? ' (digital zoom)' : ''
    }`
  }
}

export default _MagnificationControl
