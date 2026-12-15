import { CustomError, errorCodes, errorTypes } from '../customError'

/**
 * Plan the pyramid levels of a Viv multiscale image.
 *
 * Viv expects the levels from highest to lowest resolution, level k being
 * `ceil(size / 2^k)` of the highest resolution level, with one square tile
 * size for all levels; it derives the tile grid of each level from these
 * sizes. An image of one tile may have a non-square tile, whose longer side
 * becomes the tile size. DICOM pyramids often step by other factors (e.g. 4) or
 * round sizes down. Each planned level therefore has exactly the size Viv
 * expects and is read from the DICOM level of that size (within 1 pixel,
 * with the same tile size), or otherwise computed from the previous level.
 * Planning stops at the first level that fits in one tile, or after
 * `maxSyntheticLevels` consecutive computed levels, which bounds the number
 * of tiles a computed tile is made of (4 ^ maxSyntheticLevels).
 *
 * @param {Object[]} levels - Levels of a VolumeImageReader (highest resolution first)
 * @param {number} maxSyntheticLevels - Maximum number of consecutive synthetic levels
 * @returns {Object} `tileSize`, `isTruncated` (whether planning stopped
 * before reaching a single-tile level) and `levels`, highest resolution
 * first. Each level has `width`, `height` (as Viv expects them),
 * `pixelSpacing` (row and column spacing in millimeter) and either
 * `readerLevel`, `readerWidth` and `readerHeight` (the DICOM level and its
 * actual size) or `isSynthetic`.
 * @private
 */
const _planDyadicLevels = (levels, maxSyntheticLevels) => {
  const finest = levels[0]
  const tileSize = Math.max(finest.tileColumns, finest.tileRows)
  const isSingleTile =
    finest.totalPixelMatrixColumns <= finest.tileColumns &&
    finest.totalPixelMatrixRows <= finest.tileRows
  if (finest.tileRows !== finest.tileColumns && !isSingleTile) {
    throw new CustomError(
      errorTypes.VISUALIZATION,
      'Viv requires square tiles, but the tiles of the ' +
        `highest resolution level are ${finest.tileColumns} x ` +
        `${finest.tileRows} pixels.`,
      errorCodes.UNSUPPORTED_TILE_SIZE,
    )
  }
  const candidates = levels.filter(
    (level) =>
      level !== finest &&
      level.tileColumns === tileSize &&
      level.tileRows === tileSize,
  )
  const planned = [
    {
      readerLevel: finest.index,
      readerWidth: finest.totalPixelMatrixColumns,
      readerHeight: finest.totalPixelMatrixRows,
      width: finest.totalPixelMatrixColumns,
      height: finest.totalPixelMatrixRows,
      pixelSpacing: finest.pixelSpacing.slice(0),
    },
  ]
  let syntheticRun = 0
  let isTruncated = false
  for (;;) {
    const previous = planned[planned.length - 1]
    if (previous.width <= tileSize && previous.height <= tileSize) {
      break
    }
    const width = Math.ceil(previous.width / 2)
    const height = Math.ceil(previous.height / 2)
    const existing = candidates.find(
      (level) =>
        Math.abs(level.totalPixelMatrixColumns - width) <= 1 &&
        Math.abs(level.totalPixelMatrixRows - height) <= 1,
    )
    if (existing !== undefined) {
      planned.push({
        readerLevel: existing.index,
        readerWidth: existing.totalPixelMatrixColumns,
        readerHeight: existing.totalPixelMatrixRows,
        width,
        height,
        pixelSpacing: existing.pixelSpacing.slice(0),
      })
      syntheticRun = 0
      continue
    }
    if (syntheticRun >= maxSyntheticLevels) {
      isTruncated = true
      break
    }
    planned.push({
      isSynthetic: true,
      width,
      height,
      pixelSpacing: [
        (previous.pixelSpacing[0] * previous.height) / height,
        (previous.pixelSpacing[1] * previous.width) / width,
      ],
    })
    syntheticRun += 1
  }
  return { tileSize, isTruncated, levels: planned }
}

export { _planDyadicLevels }
