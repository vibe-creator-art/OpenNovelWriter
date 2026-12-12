// Deterministic registration of the look rows and assembly of the 11-row atlas (port of
// assemble_extended_atlas.py).
//
// A generated look row is cut into its eight ordered pose groups (the same component grouping
// as frame extraction). One shared scale is computed from the neutral frame's body height and
// lower-body anchor and from every pose's extents around that anchor, so each original crop is
// resized exactly once and asymmetric poses stay inside the cell. Row 9 fixes the scale; row 10
// reuses it. After registration no visible pixel may sit at the final cell edge.

import { COLUMNS, COMPONENT_ALPHA, EXTENDED_ROW_COUNT, LOOK_LABELS, NEUTRAL_CELL, STANDARD_ROW_COUNT } from './constants.mjs'
import { componentFrameGroups, componentGroupImage, connectedComponents } from './extract.mjs'
import { alphaBBox, alphaComposite, blank, clearTransparentRgb, crop, edgeAlphaCount, paste, pyRound, resizeLanczos } from './raster.mjs'

/** Drop components (alpha > 16, 4-connected) under `minPixels`, keeping every component of the largest size. */
export function removeSmallDetachedComponents(image, minPixels) {
    const { labels, components } = connectedComponents(image)
    const output = { width: image.width, height: image.height, data: Uint8Array.from(image.data) }
    if (components.length === 0) return output
    const largest = components.reduce((max, component) => Math.max(max, component.area), 0)
    const removed = new Uint8Array(components.length)
    let any = false
    for (const component of components) {
        if (component.area === largest || component.area >= minPixels) continue
        removed[component.id] = 1
        any = true
    }
    if (!any) return output
    for (let index = 0; index < labels.length; index += 1) {
        if (labels[index] >= 0 && removed[labels[index]]) output.data.fill(0, index * 4, index * 4 + 4)
    }
    return output
}

/**
 * The assembler's fit_to_cell for the neutral frame: shrink into the padded cell, centre, then
 * drop small detached bits. The frame is an extracted cell already, so it is never enlarged.
 */
export async function fitNeutralToCell(image, geometry) {
    const { cellWidth, cellHeight, fitPadding } = geometry
    const target = blank(cellWidth, cellHeight)
    const bbox = alphaBBox(image)
    if (!bbox) return target
    let sprite = crop(image, ...bbox)
    const scale = Math.min((cellWidth - fitPadding) / sprite.width, (cellHeight - fitPadding) / sprite.height, 1)
    if (scale !== 1) {
        sprite = await resizeLanczos(sprite, Math.max(1, pyRound(sprite.width * scale)), Math.max(1, pyRound(sprite.height * scale)))
    }
    alphaComposite(target, sprite, Math.floor((cellWidth - sprite.width) / 2), Math.floor((cellHeight - sprite.height) / 2))
    return removeSmallDetachedComponents(target, geometry.minDetachedComponentPixels)
}

/** Body height, lower-body anchor x (mean x of the lowest 28%) and bottom of the alpha > 16 pixels, or null. */
export function cellGeometry(cell) {
    const { width, height, data } = cell
    let top = -1
    let bottom = -1
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (data[(y * width + x) * 4 + 3] <= COMPONENT_ALPHA) continue
            if (top < 0) top = y
            bottom = y + 1
        }
    }
    if (top < 0) return null
    const threshold = top + (bottom - top) * 0.72
    const centerX = (fromY) => {
        let sum = 0
        let count = 0
        for (let y = fromY; y < bottom; y += 1) {
            for (let x = 0; x < width; x += 1) {
                if (data[(y * width + x) * 4 + 3] <= COMPONENT_ALPHA) continue
                sum += x
                count += 1
            }
        }
        return count > 0 ? sum / count : null
    }
    // A sprite only a few pixels tall can have no pixel in the lower band; then all pixels count.
    const lowerCenterX = centerX(Math.ceil(threshold)) ?? centerX(top)
    return { height: bottom - top, lowerCenterX, bottom }
}

/**
 * One scale for every original pose crop: fit the neutral body height, the padded cell, and every
 * pose's extents around the lower-body anchor; never past `maxSourceScale`.
 */
export function normalizationScale(cells, target, geometry) {
    const { cellWidth, cellHeight, fitPadding, registrationMargin: margin, maxSourceScale } = geometry
    const geometries = cells.map(cellGeometry)
    if (geometries.some((entry) => entry === null)) throw new Error('look direction cells must contain visible pixels')
    const boxes = cells.map(alphaBBox)
    const maxHeight = Math.max(...geometries.map((entry) => entry.height))
    const maxWidth = Math.max(...boxes.map(([left, , right]) => right - left))
    const limits = [target.height / maxHeight, (cellWidth - fitPadding) / maxWidth, (cellHeight - fitPadding) / maxHeight, maxSourceScale]
    geometries.forEach((entry, index) => {
        const [left, , right] = boxes[index]
        const leftExtent = entry.lowerCenterX - left
        const rightExtent = right - left - leftExtent
        if (leftExtent > 0) limits.push((target.lowerCenterX - margin) / leftExtent)
        if (rightExtent > 0) limits.push((cellWidth - margin - target.lowerCenterX) / rightExtent)
        limits.push((target.bottom - margin) / entry.height)
    })
    return Math.min(...limits)
}

/** Resize one pose crop once by `scale` and set it on the target anchor and baseline. */
export async function normalizeCellToGeometry(cell, target, scale, geometry) {
    const bbox = alphaBBox(cell)
    if (!bbox) return cell
    const source = cellGeometry(cell)
    if (!source || source.height <= 0) return cell
    const [left] = bbox
    let sprite = crop(cell, ...bbox)
    const scaledWidth = Math.max(1, pyRound(sprite.width * scale))
    const scaledHeight = Math.max(1, pyRound(sprite.height * scale))
    sprite = await resizeLanczos(sprite, scaledWidth, scaledHeight)
    const targetLeft = pyRound(target.lowerCenterX - (source.lowerCenterX - left) * scale)
    const targetTop = target.bottom - scaledHeight
    const output = blank(geometry.cellWidth, geometry.cellHeight)
    alphaComposite(output, sprite, targetLeft, targetTop)
    return removeSmallDetachedComponents(output, geometry.minDetachedComponentPixels)
}

export async function normalizeCells(cells, neutral, scale, geometry) {
    const target = cellGeometry(neutral)
    if (!target) throw new Error('neutral reference cell must contain visible pixels')
    const shared = scale ?? normalizationScale(cells, target, geometry)
    const normalized = []
    for (const cell of cells) normalized.push(await normalizeCellToGeometry(cell, target, shared, geometry))
    return { cells: normalized, scale: shared }
}

/** Edge errors for registered cells; `offset` is the index of the first cell's direction. */
export function normalizedCellEdgeErrors(cells, offset, geometry) {
    const errors = []
    cells.forEach((cell, index) => {
        const edgePixels = edgeAlphaCount(cell, geometry.edgeMargin)
        if (edgePixels > geometry.edgePixelThreshold) {
            errors.push(
                `look direction ${LOOK_LABELS[offset + index]} has ${edgePixels} non-transparent pixels near ` +
                'its final cell edge after deterministic registration; resynthesize the complete source row'
            )
        }
    })
    return errors
}

/** The eight ordered pose groups of a look row, as padded crops of the original; null when there are not eight. */
export function extractRowStripCells(strip) {
    const components = connectedComponents(strip)
    const groups = componentFrameGroups(components, COLUMNS)
    if (!groups) return null
    return groups.map((group) => componentGroupImage(strip, components.labels, group))
}

export const poseGroupError = (name) =>
    `could not identify ${COLUMNS} ordered pose groups in ${name}; resynthesize the complete source row with separated poses`

export function atlasCell(atlas, row, column, geometry) {
    const { cellWidth, cellHeight } = geometry
    return crop(atlas, column * cellWidth, row * cellHeight, (column + 1) * cellWidth, (row + 1) * cellHeight)
}

/** Without an external neutral frame: the neutral slot, else the first visible idle frame. */
export function baseNeutralCell(atlas, geometry) {
    for (const column of [6, 0, 1, 2, 3, 4, 5, 7]) {
        const cell = atlasCell(atlas, 0, column, geometry)
        if (cellGeometry(cell)) return cell
    }
    return null
}

/** An empty 11-row atlas holding rows 0-8 of `base`. */
export function extendedCanvas(base, geometry) {
    const atlas = blank(geometry.atlasWidth, geometry.atlasHeight(EXTENDED_ROW_COUNT))
    alphaComposite(atlas, crop(base, 0, 0, geometry.atlasWidth, geometry.atlasHeight(STANDARD_ROW_COUNT)), 0, 0)
    return atlas
}

/** Registered row 9 as one transparent row image. */
export function registeredRowImage(cells, geometry) {
    const row = blank(geometry.atlasWidth, geometry.cellHeight)
    cells.forEach((cell, column) => alphaComposite(row, cell, column * geometry.cellWidth, 0))
    return clearTransparentRgb(row)
}

export function registeredRowCells(row, geometry) {
    return Array.from({ length: COLUMNS }, (_, column) => atlasCell(row, 0, column, geometry))
}

/** Rows 9-10 get the 16 look cells; the neutral frame replaces row 0 column 6. */
export function assembleExtendedAtlas(base, lookCells, neutral, geometry) {
    const atlas = extendedCanvas(base, geometry)
    lookCells.forEach((cell, index) => {
        const row = STANDARD_ROW_COUNT + Math.floor(index / COLUMNS)
        alphaComposite(atlas, cell, (index % COLUMNS) * geometry.cellWidth, row * geometry.cellHeight)
    })
    paste(atlas, neutral, NEUTRAL_CELL.column * geometry.cellWidth, NEUTRAL_CELL.row * geometry.cellHeight)
    return clearTransparentRgb(atlas)
}

/** Layout manifest written next to the extended atlas (upstream's spritesheet-extended.json). */
export function extendedLayout(sheetName, geometry) {
    return {
        spritesheetPath: sheetName,
        spritesheetLayout: {
            columns: COLUMNS,
            rows: EXTENDED_ROW_COUNT,
            cellWidth: geometry.cellWidth,
            cellHeight: geometry.cellHeight,
            lookDirectionCount: LOOK_LABELS.length,
            neutralLookFrame: { rowIndex: NEUTRAL_CELL.row, columnIndex: NEUTRAL_CELL.column },
        },
        lookDirections: LOOK_LABELS.map((label, index) => ({
            degrees: Number(label),
            rowIndex: STANDARD_ROW_COUNT + Math.floor(index / COLUMNS),
            columnIndex: index % COLUMNS,
        })),
    }
}
