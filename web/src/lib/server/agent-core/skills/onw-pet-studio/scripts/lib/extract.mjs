// Cut one generated horizontal strip into cell frames (port of extract_strip_frames.py).
//
// The strip has already passed the native-alpha check. `auto` finds connected sprite
// components (alpha > 16), groups them into the expected number of frames and fits each group
// into a cell; when there are too few components it falls back to equal-width slots.
// `stable-slots` keeps one shared vertical band and viewport width for the whole row so
// extraction does not make the pet pop in size. Cell sizes come from the run's geometry.

import { COMPONENT_ALPHA } from './constants.mjs'
import { alphaBBox, alphaComposite, blank, crop, pyRound, resizeLanczos } from './raster.mjs'

const GROUP_PADDING = 4

/** 4-connected components of pixels with alpha > 16, in raster order of their first pixel. */
export function connectedComponents(image) {
    const { width, height, data } = image
    const total = width * height
    const labels = new Int32Array(total).fill(-1)
    const stack = new Int32Array(total)
    const components = []
    for (let start = 0; start < total; start += 1) {
        if (labels[start] !== -1 || data[start * 4 + 3] <= COMPONENT_ALPHA) continue
        const id = components.length
        let top = 0
        stack[top++] = start
        labels[start] = id
        let area = 0
        let minX = width
        let minY = height
        let maxX = 0
        let maxY = 0
        while (top > 0) {
            const current = stack[--top]
            area += 1
            const x = current % width
            const y = (current - x) / width
            if (x < minX) minX = x
            if (y < minY) minY = y
            if (x > maxX) maxX = x
            if (y > maxY) maxY = y
            for (let side = 0; side < 4; side += 1) {
                let neighbor
                if (side === 0) neighbor = x > 0 ? current - 1 : -1
                else if (side === 1) neighbor = x + 1 < width ? current + 1 : -1
                else if (side === 2) neighbor = y > 0 ? current - width : -1
                else neighbor = y + 1 < height ? current + width : -1
                if (neighbor !== -1 && labels[neighbor] === -1 && data[neighbor * 4 + 3] > COMPONENT_ALPHA) {
                    labels[neighbor] = id
                    stack[top++] = neighbor
                }
            }
        }
        components.push({ id, area, bbox: [minX, minY, maxX + 1, maxY + 1], centerX: (minX + maxX + 1) / 2 })
    }
    return { labels, components }
}

const byAreaDescending = (left, right) => right.area - left.area

/** One component group per frame, left to right, or null when there are fewer components than frames. */
export function componentFrameGroups({ components }, frameCount) {
    if (components.length === 0) return null
    const largestArea = components.reduce((largest, component) => Math.max(largest, component.area), 0)
    const seedThreshold = Math.max(120, largestArea * 0.2)
    let seeds = components.filter((component) => component.area >= seedThreshold)
    if (seeds.length < frameCount) seeds = [...components].sort(byAreaDescending).slice(0, frameCount)
    if (seeds.length < frameCount) return null

    seeds = [...seeds].sort(byAreaDescending).slice(0, frameCount).sort((left, right) => left.centerX - right.centerX)
    const seedIds = new Set(seeds.map((seed) => seed.id))
    const groups = seeds.map((seed) => [seed])
    const noiseThreshold = Math.max(12, largestArea * 0.002)
    for (const component of components) {
        if (seedIds.has(component.id) || component.area < noiseThreshold) continue
        let nearest = 0
        for (let index = 1; index < seeds.length; index += 1) {
            if (Math.abs(seeds[index].centerX - component.centerX) < Math.abs(seeds[nearest].centerX - component.centerX)) {
                nearest = index
            }
        }
        groups[nearest].push(component)
    }
    return groups
}

export function groupBounds(group) {
    return group.reduce(
        (bounds, { bbox }) => [
            Math.min(bounds[0], bbox[0]),
            Math.min(bounds[1], bbox[1]),
            Math.max(bounds[2], bbox[2]),
            Math.max(bounds[3], bbox[3]),
        ],
        [Infinity, Infinity, -Infinity, -Infinity]
    )
}

/** Copy only the group's component pixels into a padded image around them. */
export function componentGroupImage(source, labels, group, padding = GROUP_PADDING) {
    const [left, top, right, bottom] = groupBounds(group)
    const minX = Math.max(0, left - padding)
    const minY = Math.max(0, top - padding)
    const maxX = Math.min(source.width, right + padding)
    const maxY = Math.min(source.height, bottom + padding)
    const output = blank(maxX - minX, maxY - minY)
    for (const component of group) {
        const [x0, y0, x1, y1] = component.bbox
        for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
                const index = y * source.width + x
                if (labels[index] !== component.id) continue
                output.data.set(source.data.subarray(index * 4, index * 4 + 4), ((y - minY) * output.width + (x - minX)) * 4)
            }
        }
    }
    return output
}

async function scaleIntoCell(image, geometry) {
    const { cellWidth, cellHeight, fitPadding, maxSourceScale } = geometry
    const scale = Math.min((cellWidth - fitPadding) / image.width, (cellHeight - fitPadding) / image.height, maxSourceScale)
    const sized = scale === 1
        ? image
        : await resizeLanczos(image, Math.max(1, pyRound(image.width * scale)), Math.max(1, pyRound(image.height * scale)))
    const target = blank(cellWidth, cellHeight)
    alphaComposite(target, sized, Math.floor((cellWidth - sized.width) / 2), Math.floor((cellHeight - sized.height) / 2))
    return target
}

/** Crop to the visible pixels, shrink to fit inside the padded cell, and centre. */
export async function fitToCell(image, geometry) {
    const bbox = alphaBBox(image)
    if (!bbox) return blank(geometry.cellWidth, geometry.cellHeight)
    return scaleIntoCell(crop(image, ...bbox), geometry)
}

/** Shrink a whole viewport (not cropped to its pixels) to fit inside the padded cell, and centre. */
export async function fitViewportToCell(image, geometry) {
    if (!alphaBBox(image)) return blank(geometry.cellWidth, geometry.cellHeight)
    return scaleIntoCell(image, geometry)
}

async function extractComponentFrames(strip, components, frameCount, geometry) {
    const groups = componentFrameGroups(components, frameCount)
    if (!groups) return null
    const frames = []
    for (const group of groups) frames.push(await fitToCell(componentGroupImage(strip, components.labels, group), geometry))
    return frames
}

async function extractSlotFrames(strip, frameCount, geometry) {
    const slotWidth = strip.width / frameCount
    const frames = []
    for (let index = 0; index < frameCount; index += 1) {
        const left = pyRound(index * slotWidth)
        const right = pyRound((index + 1) * slotWidth)
        frames.push(await fitToCell(crop(strip, left, 0, right, strip.height), geometry))
    }
    return frames
}

async function extractStableSlotFrames(strip, components, frameCount, geometry) {
    const padding = GROUP_PADDING
    const groups = componentFrameGroups(components, frameCount)
    const frames = []
    if (groups) {
        const bboxes = groups.map(groupBounds)
        const sharedTop = Math.max(0, Math.min(...bboxes.map((bbox) => bbox[1])) - padding)
        const sharedBottom = Math.min(strip.height, Math.max(...bboxes.map((bbox) => bbox[3])) + padding)
        const viewportWidth = Math.max(...bboxes.map((bbox) => bbox[2] - bbox[0])) + padding * 2
        const viewportHeight = Math.max(1, sharedBottom - sharedTop)
        for (let index = 0; index < groups.length; index += 1) {
            const grouped = componentGroupImage(strip, components.labels, groups[index], padding)
            const groupedTop = Math.max(0, bboxes[index][1] - padding)
            const viewport = blank(viewportWidth, viewportHeight)
            alphaComposite(viewport, grouped, Math.floor((viewportWidth - grouped.width) / 2), groupedTop - sharedTop)
            frames.push(await fitViewportToCell(viewport, geometry))
        }
        return frames
    }

    const bbox = alphaBBox(strip)
    if (!bbox) return Array.from({ length: frameCount }, () => blank(geometry.cellWidth, geometry.cellHeight))
    const sharedTop = Math.max(0, bbox[1] - padding)
    const sharedBottom = Math.min(strip.height, bbox[3] + padding)
    const slotWidth = strip.width / frameCount
    for (let index = 0; index < frameCount; index += 1) {
        const left = pyRound(index * slotWidth)
        const right = pyRound((index + 1) * slotWidth)
        frames.push(await fitViewportToCell(crop(strip, left, sharedTop, right, sharedBottom), geometry))
    }
    return frames
}

/**
 * Extract `frameCount` cell frames from a strip that passed the native-alpha check. `method` is
 * `auto` or `stable-slots`; the returned method is what was actually used: `components`,
 * `slots` or `stable-slots`.
 */
export async function extractStrip(strip, frameCount, { method, geometry }) {
    const components = connectedComponents(strip)
    if (method === 'stable-slots') {
        return { frames: await extractStableSlotFrames(strip, components, frameCount, geometry), method: 'stable-slots' }
    }
    const frames = await extractComponentFrames(strip, components, frameCount, geometry)
    if (frames) return { frames, method: 'components' }
    return { frames: await extractSlotFrames(strip, frameCount, geometry), method: 'slots' }
}

/**
 * Mirror each of `frameCount` equal-width slots in place, so the mirrored strip keeps the
 * frame order (port of mirror_strip_preserving_frame_order).
 */
export function mirrorSlotsPreservingOrder(strip, frameCount, mirror) {
    const output = blank(strip.width, strip.height)
    const slotWidth = strip.width / frameCount
    for (let index = 0; index < frameCount; index += 1) {
        const left = pyRound(index * slotWidth)
        const right = pyRound((index + 1) * slotWidth)
        alphaComposite(output, mirror(crop(strip, left, 0, right, strip.height)), left, 0)
    }
    return output
}
