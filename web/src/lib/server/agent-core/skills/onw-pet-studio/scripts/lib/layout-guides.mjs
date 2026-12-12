// Layout guide images sent with each strip request (port of create_layout_guide in
// prepare_pet_run.py): one 192x208 slot per frame with a cell outline, a safe-area outline and
// dashed centre lines. Drawn pixel by pixel, without text or fonts. Guides only show the model
// slot count and spacing, so they stay at 1x for every atlas scale.

import { BASE_CELL_HEIGHT, BASE_CELL_WIDTH, LOOK_ROWS, ROWS } from './constants.mjs'
import { fillRect, filled, strokeRect } from './raster.mjs'

export const SAFE_MARGIN_X = 18
export const SAFE_MARGIN_Y = 16

const BACKGROUND = [0xf7, 0xf7, 0xf7]
const CELL_OUTLINE = [0x11, 0x11, 0x11]
const SAFE_OUTLINE = [0x2f, 0x80, 0xed]
const CENTER_LINE = [0xb8, 0xb8, 0xb8]
const DASH = 8
const GAP = 6

function dashedVertical(image, x, y0, y1) {
    for (let y = y0; y < y1; y += DASH + GAP) fillRect(image, x, y, x, Math.min(y + DASH, y1), CENTER_LINE)
}

function dashedHorizontal(image, y, x0, x1) {
    for (let x = x0; x < x1; x += DASH + GAP) fillRect(image, x, y, Math.min(x + DASH, x1), y, CENTER_LINE)
}

/** Opaque RGBA raster of the guide for a strip with `frames` slots. */
export function drawLayoutGuide(frames) {
    const width = frames * BASE_CELL_WIDTH
    const height = BASE_CELL_HEIGHT
    const image = filled(width, height, BACKGROUND)
    for (let index = 0; index < frames; index += 1) {
        const left = index * BASE_CELL_WIDTH
        const right = left + BASE_CELL_WIDTH - 1
        strokeRect(image, left, 0, right, height - 1, CELL_OUTLINE, 2)

        const safeLeft = left + SAFE_MARGIN_X
        const safeTop = SAFE_MARGIN_Y
        const safeRight = right - SAFE_MARGIN_X
        const safeBottom = height - 1 - SAFE_MARGIN_Y
        strokeRect(image, safeLeft, safeTop, safeRight, safeBottom, SAFE_OUTLINE, 2)

        const centerX = left + Math.floor(BASE_CELL_WIDTH / 2)
        const centerY = Math.floor(height / 2)
        dashedVertical(image, centerX, safeTop, safeBottom)
        dashedHorizontal(image, centerY, safeLeft, safeRight)
    }
    return image
}

/** Guide names and slot counts: the nine rows, the two look rows and the cardinal strip. */
export const LAYOUT_GUIDES = [
    ...ROWS.map(({ state, frames }) => ({ name: state, frames })),
    ...LOOK_ROWS.map(({ state, directions }) => ({ name: state, frames: directions.length })),
    { name: 'look-cardinals', frames: 4 },
]
