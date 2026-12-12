// Per-row checks on extracted frames before the atlas is composed (port of inspect_frames.py,
// run the way upstream runs it: --require-components, plus --allow-stable-slots for rows
// deliberately extracted with stable-slots). Cell-pixel thresholds come from the run's geometry.

import { INSPECT_RATIOS } from './constants.mjs'
import { alphaBBox, countAlpha, edgeAlphaCount, pyFixed } from './raster.mjs'

function median(values) {
    const sorted = [...values].sort((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const frameLabel = (index) => String(index).padStart(2, '0')

/**
 * Inspect one row. `method` is the extraction method actually used. Returns errors, warnings
 * and per-frame measurements.
 */
export function inspectRow({ state, frames, expected, method, allowStableSlots = false, geometry }) {
    const errors = []
    const warnings = []
    const details = []
    const areas = []
    const { cellWidth, cellHeight, edgeMargin, edgePixelThreshold, frameMinUsedPixels } = geometry

    if (frames.length !== expected) errors.push(`expected ${expected} frame files for ${state}, found ${frames.length}`)

    if (method && method !== 'components') {
        if (method === 'stable-slots' && allowStableSlots) {
            warnings.push(`${state} used extraction method stable-slots; confirm motion playback remains stable and unclipped`)
        } else {
            errors.push(`${state} used extraction method ${method}; regenerate the row or inspect slot slicing`)
        }
    }

    frames.slice(0, expected).forEach((frame, index) => {
        const nontransparent = countAlpha(frame)
        const edgePixels = edgeAlphaCount(frame, edgeMargin)
        details.push({ index, width: frame.width, height: frame.height, nontransparentPixels: nontransparent, bbox: alphaBBox(frame), edgePixels })
        areas.push(nontransparent)

        const label = frameLabel(index)
        if (frame.width !== cellWidth || frame.height !== cellHeight) {
            errors.push(`${state} frame ${label} is ${frame.width}x${frame.height}; expected ${cellWidth}x${cellHeight}`)
        }
        if (nontransparent < frameMinUsedPixels) {
            errors.push(`${state} frame ${label} is empty or too sparse (${nontransparent} pixels)`)
        }
        if (edgePixels > edgePixelThreshold) {
            warnings.push(`${state} frame ${label} has ${edgePixels} non-transparent pixels near the cell edge`)
        }
    })

    if (areas.length > 0) {
        const rowMedian = median(areas)
        areas.slice(0, expected).forEach((area, index) => {
            if (rowMedian > 0 && area < rowMedian * INSPECT_RATIOS.smallOutlierRatio) {
                warnings.push(`${state} frame ${frameLabel(index)} is much smaller than the row median (${area} vs ${pyFixed(rowMedian, 0)})`)
            }
            if (rowMedian > 0 && area > rowMedian * INSPECT_RATIOS.largeOutlierRatio) {
                warnings.push(`${state} frame ${frameLabel(index)} is much larger than the row median (${area} vs ${pyFixed(rowMedian, 0)})`)
            }
        })
    }

    return { errors, warnings, frames: details }
}
