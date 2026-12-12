// Look-direction review aids: the labelled direction sheet (port of make_direction_qa_sheet.py)
// and the adjacent-pair continuity measurement (port of measure_direction_continuity.py).
// Sheet tiles are 1x cells (192x208) for every atlas scale; 2x cells are shrunk to fit, and the
// zoomed head crops are taken from the full-resolution cell.

import { drawText } from './bitmap-font.mjs'
import { BASE_CELL_HEIGHT, BASE_CELL_WIDTH, COLUMNS, COMPONENT_ALPHA, CONTINUITY_RATIOS, LOOK_DIRECTIONS, LOOK_LABELS, NEUTRAL_CELL, STANDARD_ROW_COUNT } from './constants.mjs'
import { alphaBBox, alphaComposite, blank, crop, filled, pyFixed, resizeLanczos, thumbnailSize } from './raster.mjs'
import { atlasCell } from './register.mjs'

const LABEL_HEIGHT = 26
/**
 * Labels use the 5x7 font at twice its size, so they stay legible after a vision model
 * downsizes the sheet, with 1-pixel letter gaps so "112.5 down-right" fits its 192-pixel tile.
 */
const TEXT_SCALE = 2
const TEXT_GAP = 1
const TILE_BACKGROUND = [242, 242, 242]
const BLACK = [0, 0, 0]
const WHITE = [255, 255, 255]

/** The 16 look cells of an 11-row atlas, in direction order. */
export function lookCells(atlas, geometry) {
    return LOOK_LABELS.map((_, index) => atlasCell(atlas, STANDARD_ROW_COUNT + Math.floor(index / COLUMNS), index % COLUMNS, geometry))
}

export const neutralCell = (atlas, geometry) => atlasCell(atlas, NEUTRAL_CELL.row, NEUTRAL_CELL.column, geometry)

async function displayCell(cell) {
    return resizeLanczos(cell, BASE_CELL_WIDTH, BASE_CELL_HEIGHT)
}

/** The upper 52% of the sprite plus padding, fitted into a 1x tile. */
async function focusedHeadCell(cell, geometry) {
    const focused = blank(BASE_CELL_WIDTH, BASE_CELL_HEIGHT)
    const bbox = alphaBBox(cell)
    if (!bbox) return focused
    const [left, top, right, bottom] = bbox
    const padding = geometry.focusPadding
    const focusBottom = top + Math.max(1, Math.floor((bottom - top) * 0.52))
    let head = crop(
        cell,
        Math.max(0, left - padding),
        Math.max(0, top - padding),
        Math.min(geometry.cellWidth, right + padding),
        Math.min(geometry.cellHeight, focusBottom + padding)
    )
    const size = thumbnailSize(head.width, head.height, BASE_CELL_WIDTH, BASE_CELL_HEIGHT)
    if (size) head = await resizeLanczos(head, ...size)
    alphaComposite(focused, head, Math.floor((BASE_CELL_WIDTH - head.width) / 2), Math.floor((BASE_CELL_HEIGHT - head.height) / 2))
    return focused
}

function pasteLabeledTile(sheet, tile, label, column, row) {
    const x = column * BASE_CELL_WIDTH
    const y = row * (BASE_CELL_HEIGHT + LABEL_HEIGHT)
    alphaComposite(sheet, filled(BASE_CELL_WIDTH, BASE_CELL_HEIGHT, TILE_BACKGROUND), x, y + LABEL_HEIGHT)
    alphaComposite(sheet, tile, x, y + LABEL_HEIGHT)
    drawText(sheet, label, x + 6, y + 6, BLACK, TEXT_SCALE, TEXT_GAP)
}

/**
 * Neutral frame on the first row, then rows of eight labelled look cells, then the same cells
 * zoomed on the head. `cells` are the look cells in direction order starting at `offset` (0
 * for the whole loop). Zoom tiles are labelled `zoom <degrees>` (upstream adds the expected
 * direction, which does not fit at the larger text size). Returns an opaque RGBA raster.
 */
export async function makeDirectionQaSheet(neutral, cells, geometry, offset = 0) {
    const cellRows = Math.ceil(cells.length / COLUMNS)
    const sheet = filled(COLUMNS * BASE_CELL_WIDTH, (1 + 2 * cellRows) * (BASE_CELL_HEIGHT + LABEL_HEIGHT), WHITE)
    pasteLabeledTile(sheet, await displayCell(neutral), 'neutral', 0, 0)
    for (const [index, cell] of cells.entries()) {
        const { label, expected } = LOOK_DIRECTIONS[offset + index]
        const column = index % COLUMNS
        const row = Math.floor(index / COLUMNS)
        pasteLabeledTile(sheet, await displayCell(cell), `${label} ${expected}`, column, 1 + row)
        pasteLabeledTile(sheet, await focusedHeadCell(cell, geometry), `zoom ${label}`, column, 1 + cellRows + row)
    }
    return sheet
}

function nontransparentPixels(image) {
    let count = 0
    for (let index = 3; index < image.data.length; index += 4) if (image.data[index] > COMPONENT_ALPHA) count += 1
    return count
}

/** Pixels whose alpha differs by more than 16 (ImageChops.difference, then the alpha > 16 count). */
function alphaDiffPixels(first, second) {
    let count = 0
    for (let index = 3; index < first.data.length; index += 4) if (Math.abs(first.data[index] - second.data[index]) > COMPONENT_ALPHA) count += 1
    return count
}

function bboxCenter(bbox) {
    if (!bbox) return null
    const [left, top, right, bottom] = bbox
    return [(left + right) / 2, (top + bottom) / 2]
}

function transparentHoleRows(cell, geometry) {
    const { width, height, data } = cell
    const visible = (x, y) => data[(y * width + x) * 4 + 3] > COMPONENT_ALPHA
    const extent = (y) => {
        let min = -1
        let max = -1
        for (let x = 0; x < width; x += 1) {
            if (!visible(x, y)) continue
            if (min < 0) min = x
            max = x
        }
        return min < 0 ? null : [min, max]
    }
    const holes = []
    for (let y = 1; y < height - 1; y += 1) {
        const previous = extent(y - 1)
        const next = extent(y + 1)
        if (!previous || !next) continue
        const left = Math.max(previous[0], next[0])
        const right = Math.min(previous[1], next[1])
        if (right <= left) continue
        const span = right - left + 1
        let transparent = 0
        for (let x = left; x <= right; x += 1) if (!visible(x, y)) transparent += 1
        if (span >= geometry.holeMinSpan && transparent > Math.max(geometry.holeMinTransparent, Math.floor(span * 0.25))) {
            holes.push({ row: y, transparentPixels: transparent, spanPixels: span })
        }
    }
    return holes
}

function median(values) {
    if (values.length === 0) return 0
    const sorted = [...values].sort((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Adjacent-pair metrics around the 16-direction loop; warnings are review evidence, never failures. */
export function measureDirectionContinuity(atlas, geometry) {
    const cells = lookCells(atlas, geometry)
    const pairs = LOOK_LABELS.map((label, index) => {
        const nextIndex = (index + 1) % LOOK_LABELS.length
        const first = cells[index]
        const second = cells[nextIndex]
        const firstCenter = bboxCenter(alphaBBox(first))
        const secondCenter = bboxCenter(alphaBBox(second))
        const firstPixels = nontransparentPixels(first)
        const secondPixels = nontransparentPixels(second)
        const dx = firstCenter && secondCenter ? firstCenter[0] - secondCenter[0] : 0
        const dy = firstCenter && secondCenter ? firstCenter[1] - secondCenter[1] : 0
        return {
            from: label,
            to: LOOK_LABELS[nextIndex],
            firstPixels,
            secondPixels,
            diffPixels: alphaDiffPixels(first, second),
            centerDelta: firstCenter && secondCenter ? Math.sqrt(dx * dx + dy * dy) : null,
            areaRatio: firstPixels && secondPixels ? Math.max(firstPixels, secondPixels) / Math.min(firstPixels, secondPixels) : null,
        }
    })

    const diffs = pairs.map((pair) => pair.diffPixels)
    const warnings = []
    const alphaHoles = []
    LOOK_LABELS.forEach((label, index) => {
        const holes = transparentHoleRows(cells[index], geometry)
        if (holes.length === 0) return
        alphaHoles.push({ direction: label, holes })
        const preview = holes.slice(0, 4).map((hole) => `y=${hole.row}`).join(', ')
        const suffix = holes.length <= 4 ? '' : `, +${holes.length - 4} more`
        warnings.push(`${label} has transparent interior hole rows (${preview}${suffix})`)
    })
    pairs.forEach((pair, index) => {
        const label = `${pair.from}->${pair.to}`
        const neighbor = (diffs[(index - 1 + diffs.length) % diffs.length] + diffs[(index + 1) % diffs.length]) / 2
        if (neighbor && pair.diffPixels > neighbor * CONTINUITY_RATIOS.diffOutlierRatio) {
            warnings.push(`${label} diff is a local outlier (${pyFixed(pair.diffPixels, 0)} pixels vs neighbor average ${pyFixed(neighbor, 0)})`)
        }
        if (pair.centerDelta !== null && pair.centerDelta > geometry.centerDeltaWarning) {
            warnings.push(`${label} center shift is high (${pyFixed(pair.centerDelta, 1)}px)`)
        }
        if (pair.areaRatio !== null && pair.areaRatio > CONTINUITY_RATIOS.areaRatioWarning) {
            warnings.push(`${label} sprite area ratio is high (${pyFixed(pair.areaRatio, 2)})`)
        }
    })

    return { ok: true, reviewRequired: warnings.length > 0, medianDiffPixels: median(diffs), warnings, alphaHoles, pairs }
}
