// The native-alpha check every generated original passes before anything reads its pixels
// (port of load_native_alpha_image in extract_strip_frames.py). The pet's transparency comes
// from the image service; nothing here removes a background, keys a colour or edits edges.

import sharp from 'sharp'

import { readImage } from './raster.mjs'

/** Corner pixels may keep this much alpha (faint noise); the final atlas corners must be 0. */
export const CORNER_ALPHA_LIMIT = 16

const ASK_AUTHOR = 'keep the original and ask the author before a paid replacement'

/**
 * Decode `file` and apply upstream's rules: an encoded alpha channel, some fully transparent
 * pixels, some visible pixels, and alpha <= 16 in all four corners. `name` is how messages
 * refer to the file. Returns { image } (RGBA) or { error }.
 */
export async function loadNativeAlpha(file, name) {
    let meta
    try {
        meta = await sharp(file).metadata()
    } catch {
        return { error: `${name} cannot be decoded as an image` }
    }
    if (!meta.hasAlpha) {
        return { error: `${name} has no encoded alpha channel; ${ASK_AUTHOR} with background: transparent` }
    }
    let image
    try {
        image = await readImage(file)
    } catch {
        return { error: `${name} cannot be decoded as an image` }
    }
    let minimum = 255
    let maximum = 0
    for (let index = 3; index < image.data.length; index += 4) {
        const alpha = image.data[index]
        if (alpha < minimum) minimum = alpha
        if (alpha > maximum) maximum = alpha
    }
    if (minimum !== 0) {
        return { error: `${name} has no fully transparent background pixels; ${ASK_AUTHOR} with background: transparent` }
    }
    if (maximum === 0) return { error: `${name} is fully transparent; a sprite requires visible pixels; ${ASK_AUTHOR}` }
    const { width, height } = image
    const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
    if (corners.some(([x, y]) => image.data[(y * width + x) * 4 + 3] > CORNER_ALPHA_LIMIT)) {
        return { error: `${name} has an opaque exterior; the background must be transparent at all four corners; ${ASK_AUTHOR}` }
    }
    return { image }
}
