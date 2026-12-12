// Compose the 9-row atlas from cell frames (port of compose_atlas.py) and validate an atlas
// (port of validate_atlas.py). Sizes come from the atlas scale: 1x cells are 192x208.

import {
    ATLAS_ROW_FRAMES,
    ATLAS_ROW_NAMES,
    COLUMNS,
    EXTENDED_ROW_COUNT,
    NEAR_OPAQUE_THRESHOLD,
    NEUTRAL_CELL,
    petGeometry,
    ROWS,
    STANDARD_ROW_COUNT,
} from './constants.mjs'
import { alphaComposite, blank, clearTransparentRgb } from './raster.mjs'

/** Place each state's cell frames in its row; rows without frames stay empty. */
export function composeAtlas(framesByState, geometry) {
    const { cellWidth, cellHeight } = geometry
    const atlas = blank(geometry.atlasWidth, geometry.atlasHeight(STANDARD_ROW_COUNT))
    for (const { state, row, frames: count } of ROWS) {
        const frames = framesByState.get(state) ?? []
        for (let column = 0; column < Math.min(count, frames.length); column += 1) {
            const frame = frames[column]
            alphaComposite(
                atlas,
                frame,
                column * cellWidth + Math.floor((cellWidth - frame.width) / 2),
                row * cellHeight + Math.floor((cellHeight - frame.height) / 2)
            )
        }
    }
    return clearTransparentRgb(atlas)
}

/** Atlas scale from its width, or null when the width is not 1536 x scale. */
export function atlasScale(width) {
    for (const scale of [1, 2]) if (width === petGeometry(scale).atlasWidth) return scale
    return null
}

function expectedSizeText(geometry, rows) {
    const sizes = rows.map((count) => `${geometry.atlasWidth}x${geometry.atlasHeight(count)}`)
    return rows.length === 1 && rows[0] === EXTENDED_ROW_COUNT ? `${sizes[0]} for a v2 pet` : sizes.join(' or ')
}

/**
 * Validate a decoded atlas. `format` and `hasAlpha` describe the file it came from; `scale`
 * fixes the cell size; `rows` lists the accepted row counts (upstream's --require-v2 is
 * `rows: [11]`). `skippedRows` are left out of the per-cell checks (rows whose frames already
 * failed).
 */
export function validateAtlas(image, { format, hasAlpha, scale, rows = [STANDARD_ROW_COUNT, EXTENDED_ROW_COUNT], skippedRows = new Set() }) {
    const geometry = petGeometry(scale)
    const { cellWidth, cellHeight } = geometry
    const errors = []
    const warnings = []
    const cells = []
    const summary = { width: image.width, height: image.height, scale, format: format ?? null }

    const rowCount = image.height / cellHeight
    if (image.width !== geometry.atlasWidth || !rows.includes(rowCount)) {
        errors.push(`expected ${expectedSizeText(geometry, rows)}, got ${image.width}x${image.height}`)
        return { ok: false, ...summary, columns: COLUMNS, rows: null, spriteVersionNumber: null, transparentRgbResiduePixels: null, errors, warnings, cells }
    }
    if (format !== 'png' && format !== 'webp') errors.push(`expected PNG or WebP, got ${String(format).toUpperCase()}`)
    if (!hasAlpha) errors.push('atlas does not have an encoded alpha channel')

    const { width, height, data } = image
    const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
    if (corners.some(([x, y]) => data[(y * width + x) * 4 + 3] !== 0)) {
        errors.push('atlas background must be transparent at all four corners')
    }

    const counts = new Int32Array(rowCount * COLUMNS)
    let alphaCount = 0
    let residue = 0
    for (let y = 0; y < height; y += 1) {
        const rowOffset = Math.floor(y / cellHeight) * COLUMNS
        for (let x = 0; x < width; x += 1) {
            const index = (y * width + x) * 4
            if (data[index + 3] !== 0) {
                counts[rowOffset + Math.floor(x / cellWidth)] += 1
                alphaCount += 1
            } else if (data[index] || data[index + 1] || data[index + 2]) {
                residue += 1
            }
        }
    }

    const extended = rowCount === EXTENDED_ROW_COUNT
    const nearOpaque = new Map()
    for (let row = 0; row < rowCount; row += 1) {
        const state = ATLAS_ROW_NAMES[row]
        for (let column = 0; column < COLUMNS; column += 1) {
            const nontransparent = counts[row * COLUMNS + column]
            const used = column < ATLAS_ROW_FRAMES[row] || (extended && row === NEUTRAL_CELL.row && column === NEUTRAL_CELL.column)
            cells.push({ state, row, column, used, nontransparentPixels: nontransparent })
            if (skippedRows.has(row)) continue
            if (used && nontransparent < geometry.atlasMinUsedPixels) {
                errors.push(`${state} row ${row} column ${column} is empty or too sparse (${nontransparent} pixels)`)
            }
            if (used && nontransparent > cellWidth * cellHeight * NEAR_OPAQUE_THRESHOLD) {
                const label = `${state} row ${row}`
                nearOpaque.set(label, [...(nearOpaque.get(label) ?? []), column])
            }
            if (!used && nontransparent !== 0) {
                errors.push(`${state} row ${row} unused column ${column} is not transparent (${nontransparent} pixels)`)
            }
        }
    }
    for (const [label, columns] of nearOpaque) {
        errors.push(`${label} has ${columns.length} nearly opaque used cells; this usually means the sprite has a non-transparent background`)
    }
    if (alphaCount === width * height) errors.push('atlas is fully opaque; custom pets require a transparent sprite background')
    if (residue) errors.push(`atlas has ${residue} fully transparent pixels with non-zero RGB residue`)

    return {
        ok: errors.length === 0,
        ...summary,
        columns: COLUMNS,
        rows: rowCount,
        spriteVersionNumber: extended ? 2 : 1,
        transparentRgbResiduePixels: residue,
        errors,
        warnings,
        cells,
    }
}
