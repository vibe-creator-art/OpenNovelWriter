// The four-cardinal anchor strip (ports of extract_cardinal_anchors.py and
// compose_cardinal_anchor_strip.py). The strip is cut into four equal-width source slots, each
// checked for a visible pose and for pixels at the slot edge, then fitted into a cell. A hazy
// strip passes the native-alpha check but puts its haze on every slot edge, so all four slots
// fail and the strip is generated again, as upstream does.

import { CARDINAL_LABELS, CARDINAL_SOURCE_CHECK } from './constants.mjs'
import { fitToCell } from './extract.mjs'
import { alphaBBox, alphaComposite, blank, countAlpha, crop, edgeAlphaCount, pyRound } from './raster.mjs'

/** Check one source slot (or a whole single-pose repair image) and fit it into a cell. */
export async function anchorFromSource(source, label, geometry) {
    const usedPixels = countAlpha(source)
    const edgePixels = edgeAlphaCount(source, CARDINAL_SOURCE_CHECK.edgeMargin)
    const errors = []
    if (usedPixels < CARDINAL_SOURCE_CHECK.minUsedPixels) errors.push(`${label} is empty or too sparse (${usedPixels} pixels)`)
    if (edgePixels > CARDINAL_SOURCE_CHECK.edgePixelThreshold) {
        errors.push(`${label} has ${edgePixels} non-transparent pixels near its source slot edge`)
    }
    return { cell: await fitToCell(source, geometry), usedPixels, edgePixels, errors }
}

/** Cut a strip that passed the native-alpha check into its four cardinal anchors. */
export async function extractCardinalAnchors(strip, geometry) {
    const slotWidth = strip.width / CARDINAL_LABELS.length
    const anchors = []
    for (const [index, label] of CARDINAL_LABELS.entries()) {
        const left = pyRound(index * slotWidth)
        const right = pyRound((index + 1) * slotWidth)
        const anchor = await anchorFromSource(crop(strip, left, 0, right, strip.height), label, geometry)
        anchors.push({ direction: label, sourceBox: [left, 0, right, strip.height], ...anchor })
    }
    return anchors
}

/** The approved strip of four anchor cells in order 000, 090, 180, 270. */
export function composeAnchorStrip(cells, geometry) {
    const { cellWidth, cellHeight } = geometry
    const strip = blank(cellWidth * CARDINAL_LABELS.length, cellHeight)
    cells.forEach((cell, index) => {
        const label = CARDINAL_LABELS[index]
        if (cell.width !== cellWidth || cell.height !== cellHeight) {
            throw new Error(`cardinal ${label} is ${cell.width}x${cell.height}; expected ${cellWidth}x${cellHeight}`)
        }
        if (!alphaBBox(cell)) throw new Error(`approved cardinal reference is empty: ${label}`)
        alphaComposite(strip, cell, index * cellWidth, 0)
    })
    return strip
}
