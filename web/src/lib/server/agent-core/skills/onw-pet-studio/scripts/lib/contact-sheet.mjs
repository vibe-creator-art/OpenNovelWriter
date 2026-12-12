// Labelled contact sheet of a 9- or 11-row atlas (port of make_contact_sheet.py), with the
// labels drawn by the built-in bitmap font. Tiles are half a 1x cell (96x104) whatever the
// atlas scale, so every sheet has upstream's size.

import { drawText, textWidth } from './bitmap-font.mjs'
import { ATLAS_ROW_FRAMES, BASE_CELL_HEIGHT, BASE_CELL_WIDTH, COLUMNS, CONTACT_ROW_NAMES, EXTENDED_ROW_COUNT, NEUTRAL_CELL } from './constants.mjs'
import { crop, fillRect, filled, paste, pasteWithAlpha, pyRound, resizeLanczos, strokeRect } from './raster.mjs'

const SCALE = 0.5
const LABEL_HEIGHT = 22
const TEXT_SCALE = 2
const BACKGROUND = [0xf7, 0xf7, 0xf7]
const LABEL_BAR = [0x11, 0x11, 0x11]
const WHITE = [0xff, 0xff, 0xff]
const CHECKER_LIGHT = [0xff, 0xff, 0xff]
const CHECKER_DARK = [0xe8, 0xe8, 0xe8]
const USED_OUTLINE = [0x18, 0xa0, 0x58]
const UNUSED_OUTLINE = [0xcc, 0x33, 0x44]

function checker(width, height, square = 16) {
    const image = filled(width, height, CHECKER_LIGHT)
    for (let y = 0; y < height; y += square) {
        for (let x = 0; x < width; x += square) {
            if ((x / square + y / square) % 2) fillRect(image, x, y, x + square - 1, y + square - 1, CHECKER_DARK)
        }
    }
    return image
}

const isUsedCell = (rows, row, column) =>
    column < ATLAS_ROW_FRAMES[row] || (rows === EXTENDED_ROW_COUNT && row === NEUTRAL_CELL.row && column === NEUTRAL_CELL.column)

const frameCountLabel = (rows, row) =>
    rows === EXTENDED_ROW_COUNT && row === NEUTRAL_CELL.row ? '6 + neutral' : `${ATLAS_ROW_FRAMES[row]} frames`

/**
 * Render every row of an atlas whose cells are `geometry`-sized: one label bar per row, each
 * cell on a checkerboard, used cells outlined green and unused cells red. Returns an opaque
 * RGBA raster.
 */
export async function makeContactSheet(atlas, geometry) {
    const { cellWidth: sourceWidth, cellHeight: sourceHeight } = geometry
    const rows = Math.floor(atlas.height / sourceHeight)
    const cellWidth = Math.max(1, pyRound(BASE_CELL_WIDTH * SCALE))
    const cellHeight = Math.max(1, pyRound(BASE_CELL_HEIGHT * SCALE))
    const width = COLUMNS * cellWidth
    const sheet = filled(width, rows * (cellHeight + LABEL_HEIGHT), BACKGROUND)
    const textTop = Math.floor((LABEL_HEIGHT - 7 * TEXT_SCALE) / 2)

    for (let row = 0; row < rows; row += 1) {
        const y = row * (cellHeight + LABEL_HEIGHT)
        fillRect(sheet, 0, y, width, y + LABEL_HEIGHT - 1, LABEL_BAR)
        drawText(sheet, `row ${row}: ${CONTACT_ROW_NAMES[row]}`, 6, y + textTop, WHITE, TEXT_SCALE)
        const count = frameCountLabel(rows, row)
        drawText(sheet, count, width - 6 - textWidth(count, TEXT_SCALE), y + textTop, WHITE, TEXT_SCALE)
        for (let column = 0; column < COLUMNS; column += 1) {
            const cell = crop(atlas, column * sourceWidth, row * sourceHeight, (column + 1) * sourceWidth, (row + 1) * sourceHeight)
            const tile = pasteWithAlpha(checker(cellWidth, cellHeight), await resizeLanczos(cell, cellWidth, cellHeight), 0, 0)
            const x = column * cellWidth
            const top = y + LABEL_HEIGHT
            paste(sheet, tile, x, top)
            strokeRect(sheet, x, top, x + cellWidth - 1, top + cellHeight - 1, isUsedCell(rows, row, column) ? USED_OUTLINE : UNUSED_OUTLINE)
            drawText(sheet, String(column), x + 4, top + 4, LABEL_BAR, TEXT_SCALE)
        }
    }
    return sheet
}
