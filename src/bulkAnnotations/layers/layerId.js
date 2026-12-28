/**
 * Id of a layer that may be filtered by a measurement.
 *
 * deck.gl matches layers by id between frames, and only sets up an extension
 * when a layer is created. A layer that gains `DataFilterExtension` under the
 * same id never gets the filter values, and draws nothing. With an id of its
 * own, the filtered layer is a new one.
 *
 * @param {string} id
 * @param {boolean} hasFilter
 * @returns {string}
 */
export function filterableLayerId(id, hasFilter) {
  return hasFilter ? `${id}-filtered` : id
}
