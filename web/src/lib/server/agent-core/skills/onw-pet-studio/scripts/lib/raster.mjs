// RGBA rasters ({ width, height, data }) and the few Pillow operations the pet pipeline needs.
// Pixel rules follow Pillow so results match the original Python scripts; sharp does decoding,
// encoding and Lanczos resampling, and libwebp as WebAssembly writes the atlases.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'

import encodeWebp, { init as initWebpEncoder } from '@jsquash/webp/encode.js'
import sharp from 'sharp'

const require = createRequire(import.meta.url)

export function blank(width, height) {
    return { width, height, data: new Uint8Array(width * height * 4) }
}

/** Python's round(): halves go to the even neighbour. */
export function pyRound(value) {
    const rounded = Math.round(value)
    return Math.abs(value % 1) === 0.5 && rounded % 2 !== 0 ? rounded - 1 : rounded
}

/** Python's format(value, `.${digits}f`): exact ties round to even, where toFixed rounds them up. */
export function pyFixed(value, digits) {
    const tie = value * 2 ** (digits + 1)
    if (Number.isInteger(tie) && Math.abs(tie) % 2 === 1) {
        const scaled = Math.floor(value * 10 ** digits)
        return ((scaled % 2 === 0 ? scaled : scaled + 1) / 10 ** digits).toFixed(digits)
    }
    return value.toFixed(digits)
}

/** Decode any image to 8-bit sRGB RGBA, ignoring embedded profiles (Pillow's convert('RGBA') does not colour-manage). */
export async function readImage(source) {
    const { data, info } = await sharp(source, { ignoreIcc: true })
        .toColourspace('srgb')
        .ensureAlpha()
        .raw({ depth: 'uchar' })
        .toBuffer({ resolveWithObject: true })
    return { width: info.width, height: info.height, data }
}

/** Format (lower case, as sharp names it), size and alpha of an image file, or null when it cannot be decoded. */
export async function readImageInfo(source) {
    try {
        const meta = await sharp(source).metadata()
        return { format: meta.format, width: meta.width, height: meta.height, hasAlpha: Boolean(meta.hasAlpha) }
    } catch {
        return null
    }
}

export async function sha256File(file) {
    return createHash('sha256').update(await fs.readFile(file)).digest('hex')
}

function toSharp(image) {
    return sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
}

export async function writePng(image, file) {
    await toSharp(image).png().toFile(file)
}

/** PNG without an alpha channel, for opaque images such as layout guides and QA sheets. */
export async function writeRgbPng(image, file) {
    await toSharp(image).removeAlpha().png().toFile(file)
}

let webpEncoder = null

/** libwebp built for WebAssembly, compiled on first use. Node always has WebAssembly SIMD. */
function loadWebpEncoder() {
    webpEncoder ??= fs.readFile(require.resolve('@jsquash/webp/codec/enc/webp_enc_simd.wasm'))
        .then((wasm) => WebAssembly.compile(wasm))
        .then((module) => initWebpEncoder(module))
    return webpEncoder
}

/**
 * Lossless WebP that keeps every pixel as it is, the colour under fully transparent ones included:
 * libwebp's `exact`, which upstream sets when Pillow saves an atlas. Without it libwebp's predictor
 * gives those pixels colour from their neighbours, and the atlas fails the transparent-residue
 * check. sharp cannot ask libwebp for `exact`, so libwebp runs here as WebAssembly, about as fast.
 * Method 4: upstream's method=6 takes about 4 times longer for files about 3% smaller.
 */
export async function writeLosslessWebp(image, file) {
    await loadWebpEncoder()
    const webp = await encodeWebp(image, { lossless: 1, exact: 1, quality: 100, method: 4 })
    await fs.writeFile(file, new Uint8Array(webp))
}

/** Lossless animated WebP that loops forever; every frame has the same size. */
export async function writeAnimatedWebp(frames, delays, file) {
    const { width, height } = frames[0]
    const data = new Uint8Array(width * height * 4 * frames.length)
    frames.forEach((frame, index) => data.set(frame.data, index * width * height * 4))
    await sharp(data, { raw: { width, height: height * frames.length, channels: 4, pageHeight: height } })
        .webp({ lossless: true, loop: 0, delay: delays })
        .toFile(file)
}

/** Lanczos3 resize on premultiplied alpha, like Pillow's LANCZOS on RGBA. */
export async function resizeLanczos(image, width, height) {
    if (image.width === width && image.height === height) return image
    const data = await toSharp(image).resize(width, height, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
    return { width, height, data }
}

/**
 * Pillow's thumbnail size: fit inside maxWidth x maxHeight, keep the aspect ratio, never
 * enlarge. Null when the image already fits.
 */
export function thumbnailSize(width, height, maxWidth, maxHeight) {
    if (maxWidth >= width && maxHeight >= height) return null
    const aspect = width / height
    const roundAspect = (value, key) => {
        const low = Math.floor(value)
        const high = Math.ceil(value)
        return Math.max(key(low) <= key(high) ? low : high, 1)
    }
    if (maxWidth / maxHeight >= aspect) {
        return [roundAspect(maxHeight * aspect, (n) => Math.abs(aspect - n / maxHeight)), maxHeight]
    }
    return [maxWidth, roundAspect(maxWidth / aspect, (n) => (n === 0 ? 0 : Math.abs(aspect - maxWidth / n)))]
}

/** Pillow crop: the box may reach outside the image; those pixels are transparent black. */
export function crop(image, left, top, right, bottom) {
    const output = blank(right - left, bottom - top)
    const x0 = Math.max(left, 0)
    const x1 = Math.min(right, image.width)
    if (x1 <= x0) return output
    const y1 = Math.min(bottom, image.height)
    for (let y = Math.max(top, 0); y < y1; y += 1) {
        const start = (y * image.width + x0) * 4
        output.data.set(image.data.subarray(start, start + (x1 - x0) * 4), ((y - top) * output.width + (x0 - left)) * 4)
    }
    return output
}

/** Pillow paste without a mask: the pixels of `src` replace the destination, clipped to it. */
export function paste(dst, src, dx, dy) {
    const x0 = Math.max(dx, 0)
    const x1 = Math.min(dx + src.width, dst.width)
    if (x1 <= x0) return dst
    for (let y = Math.max(dy, 0); y < Math.min(dy + src.height, dst.height); y += 1) {
        const start = ((y - dy) * src.width + (x0 - dx)) * 4
        dst.data.set(src.data.subarray(start, start + (x1 - x0) * 4), (y * dst.width + x0) * 4)
    }
    return dst
}

/** Bounding box [left, top, right, bottom) of pixels with non-zero alpha, or null (Pillow getbbox on RGBA). */
export function alphaBBox(image) {
    const { width, height, data } = image
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    for (let y = 0; y < height; y += 1) {
        let row = y * width * 4 + 3
        for (let x = 0; x < width; x += 1, row += 4) {
            if (data[row] === 0) continue
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            maxY = y
        }
    }
    return maxX < 0 ? null : [minX, minY, maxX + 1, maxY + 1]
}

/** Pixels with alpha above `threshold` inside a box (the whole image by default). */
export function countAlpha(image, box = [0, 0, image.width, image.height], threshold = 0) {
    const [left, top, right, bottom] = box
    let count = 0
    for (let y = Math.max(top, 0); y < Math.min(bottom, image.height); y += 1) {
        for (let x = Math.max(left, 0); x < Math.min(right, image.width); x += 1) {
            if (image.data[(y * image.width + x) * 4 + 3] > threshold) count += 1
        }
    }
    return count
}

/** Non-transparent pixels in the band `margin` pixels wide along the four edges (edges counted twice at the corners, as upstream). */
export function edgeAlphaCount(image, margin) {
    const { width, height } = image
    return [
        [0, 0, width, margin],
        [0, height - margin, width, height],
        [0, 0, margin, height],
        [width - margin, 0, width, height],
    ].reduce((total, box) => total + countAlpha(image, box), 0)
}

const shiftForDiv255 = (value) => ((value >> 8) + value) >> 8

/** Pillow Image.alpha_composite(src, dest=(dx, dy)) in place; the parts of src outside dst are dropped. */
export function alphaComposite(dst, src, dx, dy) {
    for (let sy = 0; sy < src.height; sy += 1) {
        const ty = dy + sy
        if (ty < 0 || ty >= dst.height) continue
        for (let sx = 0; sx < src.width; sx += 1) {
            const tx = dx + sx
            if (tx < 0 || tx >= dst.width) continue
            const s = (sy * src.width + sx) * 4
            const sa = src.data[s + 3]
            if (sa === 0) continue
            const d = (ty * dst.width + tx) * 4
            const blend = dst.data[d + 3] * (255 - sa)
            const outa255 = sa * 255 + blend
            const coef1 = Math.floor((sa * 255 * 255 * 128) / outa255)
            const coef2 = 255 * 128 - coef1
            for (let channel = 0; channel < 3; channel += 1) {
                const value = src.data[s + channel] * coef1 + dst.data[d + channel] * coef2
                dst.data[d + channel] = shiftForDiv255(value + (0x80 << 7)) >> 7
            }
            dst.data[d + 3] = shiftForDiv255(outa255 + 0x80)
        }
    }
    return dst
}

/** Pillow paste(src, (dx, dy), mask=src) onto an opaque image: out = dst * (1 - a) + src * a. */
export function pasteWithAlpha(dst, src, dx, dy) {
    for (let sy = 0; sy < src.height; sy += 1) {
        const ty = dy + sy
        if (ty < 0 || ty >= dst.height) continue
        for (let sx = 0; sx < src.width; sx += 1) {
            const tx = dx + sx
            if (tx < 0 || tx >= dst.width) continue
            const s = (sy * src.width + sx) * 4
            const d = (ty * dst.width + tx) * 4
            const mask = src.data[s + 3]
            for (let channel = 0; channel < 3; channel += 1) {
                const value = dst.data[d + channel] * (255 - mask) + src.data[s + channel] * mask + 128
                dst.data[d + channel] = ((value >> 8) + value) >> 8
            }
        }
    }
    return dst
}

/** Zero the RGB of fully transparent pixels, in place. */
export function clearTransparentRgb(image) {
    for (let index = 0; index < image.data.length; index += 4) {
        if (image.data[index + 3] === 0) {
            image.data[index] = 0
            image.data[index + 1] = 0
            image.data[index + 2] = 0
        }
    }
    return image
}

export function mirror(image) {
    const output = blank(image.width, image.height)
    for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
            const s = (y * image.width + x) * 4
            const d = (y * image.width + (image.width - 1 - x)) * 4
            output.data.set(image.data.subarray(s, s + 4), d)
        }
    }
    return output
}

/** Opaque image filled with one colour. */
export function filled(width, height, [red, green, blue]) {
    const image = blank(width, height)
    for (let index = 0; index < image.data.length; index += 4) {
        image.data[index] = red
        image.data[index + 1] = green
        image.data[index + 2] = blue
        image.data[index + 3] = 255
    }
    return image
}

/** Fill the inclusive rectangle [x0, x1] x [y0, y1] with an opaque colour, clipped to the image. */
export function fillRect(image, x0, y0, x1, y1, [red, green, blue]) {
    for (let y = Math.max(y0, 0); y <= Math.min(y1, image.height - 1); y += 1) {
        for (let x = Math.max(x0, 0); x <= Math.min(x1, image.width - 1); x += 1) {
            const index = (y * image.width + x) * 4
            image.data[index] = red
            image.data[index + 1] = green
            image.data[index + 2] = blue
            image.data[index + 3] = 255
        }
    }
}

/** Pillow rectangle outline: `width` pixels drawn inward from the inclusive box. */
export function strokeRect(image, x0, y0, x1, y1, color, width = 1) {
    for (let index = 0; index < width; index += 1) {
        fillRect(image, x0, y0 + index, x1, y0 + index, color)
        fillRect(image, x0, y1 - index, x1, y1 - index, color)
        fillRect(image, x1 - index, y0 + width, x1 - index, y1 - width, color)
        fillRect(image, x0 + index, y0 + width, x0 + index, y1 - width, color)
    }
}
