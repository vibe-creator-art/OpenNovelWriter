import { gunzipSync } from 'node:zlib'

import sharp from 'sharp'

import { NAI_FREE_PIXELS, type NaiModel } from './models'

type Size = { width: number; height: number }

/** A part of an image as fractions of its width and height, from the top left. */
export type NaiArea = { x: number; y: number; width: number; height: number }

/** NovelAI repaints in squares of this many pixels, so a mask follows the same grid. */
const MASK_CELL = 8
/** The canvases V4.5 takes a Precise Reference on. */
const V45_REFERENCE_SIZES: Size[] = [{ width: 1024, height: 1536 }, { width: 1536, height: 1024 }, { width: 1472, height: 1472 }]

/** Every picture goes to NovelAI as a PNG, turned the way its EXIF data says. */
export function toPng(bytes: Buffer) {
    return sharp(bytes).rotate().png().toBuffer()
}

export async function imageSize(bytes: Buffer): Promise<Size> {
    const { autoOrient } = await sharp(bytes).metadata()
    return { width: autoOrient.width, height: autoOrient.height }
}

/**
 * The size to draw at when an image is the starting point and the author names none: its own when
 * NovelAI takes that without Anlas, else the closest shape that fits.
 */
export function closestNaiSize({ width, height }: Size): Size {
    if (width % 64 === 0 && height % 64 === 0 && width * height <= NAI_FREE_PIXELS) return { width, height }
    const shape = Math.log(width / height)
    let best = { width: 1024, height: 1024 }
    let bestScore = Infinity
    for (let w = 256; w <= 4096; w += 64) {
        const h = Math.floor(NAI_FREE_PIXELS / w / 64) * 64
        if (h < 256) continue
        for (const candidate of [{ width: w, height: h }, { width: w, height: h - 64 }]) {
            if (candidate.height < 256) continue
            const unused = 1 - candidate.width * candidate.height / NAI_FREE_PIXELS
            const score = Math.abs(Math.log(candidate.width / candidate.height) - shape) + unused / 4
            if (score < bestScore) [best, bestScore] = [candidate, score]
        }
    }
    return best
}

/** The starting image at the output size: cut to the new shape, or only scaled so that a mask still fits it. */
export function fitBaseImage(bytes: Buffer, size: Size, fit: 'cover' | 'fill') {
    return sharp(bytes).rotate().resize({ ...size, fit }).png().toBuffer()
}

/** A mask in NovelAI's form (white is repainted) that covers the given areas of the image. */
export async function maskFromAreas(areas: NaiArea[], size: Size) {
    const columns = size.width / MASK_CELL
    const rows = size.height / MASK_CELL
    const cells = Buffer.alloc(columns * rows)
    for (const area of areas) {
        const left = Math.floor(area.x * columns)
        const right = Math.min(columns, Math.ceil((area.x + area.width) * columns))
        const bottom = Math.min(rows, Math.ceil((area.y + area.height) * rows))
        for (let row = Math.floor(area.y * rows); row < bottom; row += 1) cells.fill(255, row * columns + left, row * columns + right)
    }
    return maskPng(cells, { width: columns, height: rows }, size)
}

/** A mask file in NovelAI's form. White is repainted; black and transparent stay. */
export async function maskFromFile(bytes: Buffer, size: Size) {
    const grid = { width: size.width / MASK_CELL, height: size.height / MASK_CELL }
    const cells = await sharp(bytes).rotate()
        .flatten({ background: 'black' })
        .resize({ ...grid, fit: 'fill' })
        .grayscale()
        .threshold(128)
        .raw()
        .toBuffer()
    if (!cells.includes(255)) throw new Error('The mask has no white area, so there is nothing to repaint.')
    return maskPng(cells, grid, size)
}

function maskPng(cells: Buffer, grid: Size, size: Size) {
    return sharp(cells, { raw: { ...grid, channels: 1 } })
        .resize({ ...size, kernel: 'nearest', fit: 'fill' })
        .toColourspace('srgb')
        .ensureAlpha()
        .png()
        .toBuffer()
}

/**
 * A Precise Reference picture the way novelai.net prepares it: V5 cuts it to the closest shape of
 * about one megapixel, V4.5 lays it on a black canvas.
 */
export function prepareReference(bytes: Buffer, size: Size, generation: NaiModel['generation']) {
    const shape = Math.log(size.width / size.height)
    const distance = (candidate: Size) => Math.abs(Math.log(candidate.width / candidate.height) - shape)
    const canvas = (generation === 'v5' ? v5ReferenceSizes() : V45_REFERENCE_SIZES)
        .reduce((best, candidate) => distance(candidate) < distance(best) ? candidate : best)
    const image = sharp(bytes).rotate()
    return generation === 'v5'
        ? image.resize({ ...canvas, fit: 'cover' }).png().toBuffer()
        : image.flatten({ background: 'black' }).resize({ ...canvas, fit: 'contain', background: 'black' }).png().toBuffer()
}

function v5ReferenceSizes(): Size[] {
    const sizes: Size[] = []
    for (let long = 1024; long <= 4096; long += 64) {
        const short = Math.floor(NAI_FREE_PIXELS / long / 64) * 64
        sizes.push({ width: short, height: long }, { width: long, height: short })
    }
    return sizes
}

// --- Parameters inside an image -------------------------------------------------------------------

const HIDDEN_MAGIC = 'stealth_pngcomp'

type NaiMetadata = { Source?: string; Description?: string; Comment?: unknown }

/**
 * The prompt and settings NovelAI wrote into an image it made: in the PNG's text, or hidden in the
 * transparency, where they survive sites that strip the text. Null when the image has neither.
 */
export async function readNaiParameters(bytes: Buffer): Promise<Record<string, unknown> | null> {
    const { comments = [] } = await sharp(bytes).metadata()
    let metadata: NaiMetadata | null = Object.fromEntries(comments.map(({ keyword, text }) => [keyword, text]))
    if (!metadata.Comment) metadata = await readHiddenMetadata(bytes)
    if (!metadata?.Comment) return null
    let settings: Record<string, unknown>
    try {
        settings = (typeof metadata.Comment === 'string' ? JSON.parse(metadata.Comment) : metadata.Comment) as Record<string, unknown>
    } catch {
        return null
    }
    const caption = (value: unknown) => {
        const captions = (value as { caption?: { char_captions?: Array<{ char_caption?: string; centers?: unknown }> } } | undefined)?.caption?.char_captions
        return captions?.map(({ char_caption, centers }) => ({ prompt: char_caption, centers }))
    }
    // The rest of the settings holds whole reference pictures, which no one can read.
    return {
        source: metadata.Source,
        prompt: settings.prompt ?? metadata.Description,
        negativePrompt: settings.uc,
        characters: caption(settings.v4_prompt),
        characterNegativePrompts: caption(settings.v4_negative_prompt),
        size: `${settings.width}x${settings.height}`,
        steps: settings.steps,
        guidance: settings.scale,
        guidanceRescale: settings.cfg_rescale,
        sampler: settings.sampler,
        seed: settings.seed,
        strength: settings.strength,
        noise: settings.noise,
    }
}

/** Read column by column, one bit in the last bit of each pixel's alpha: a name, the length in bits, then gzipped JSON. */
async function readHiddenMetadata(bytes: Buffer): Promise<NaiMetadata | null> {
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
    if (info.channels !== 4) return null
    const pixels = info.width * info.height
    const read = (start: number, length: number) => {
        const out = Buffer.alloc(length)
        for (let bit = 0; bit < length * 8; bit += 1) {
            const pixel = start + bit
            const at = ((pixel % info.height) * info.width + Math.floor(pixel / info.height)) * 4 + 3
            out[bit >> 3] |= (data[at] & 1) << (7 - (bit & 7))
        }
        return out
    }
    const headerBits = (HIDDEN_MAGIC.length + 4) * 8
    if (pixels < headerBits || read(0, HIDDEN_MAGIC.length).toString('latin1') !== HIDDEN_MAGIC) return null
    const length = read(HIDDEN_MAGIC.length * 8, 4).readUInt32BE(0)
    if (length === 0 || headerBits + length > pixels) return null
    try {
        return JSON.parse(gunzipSync(read(headerBits, Math.floor(length / 8))).toString('utf8')) as NaiMetadata
    } catch {
        return null
    }
}
