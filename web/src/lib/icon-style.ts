import type { CSSProperties } from 'react'
import type { StaticImageData } from 'next/image'

/** Turbopack hands an SVG from node_modules over as its URL; webpack hands over `{ src, width, height }`. */
export type IconAsset = string | StaticImageData

/** Draws an icon file on an element of any size. `color` icons keep their own colours. */
export function iconStyle(asset: IconAsset, color: boolean): CSSProperties {
    const url = `url("${typeof asset === 'string' ? asset : asset.src}")`
    if (color) return { backgroundImage: url, backgroundSize: 'contain', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }
    // A mono icon is a mask over the text colour, so it follows the theme and muted or disabled
    // text like a lucide icon does. Inline, with the -webkit- copy for older Chromium.
    const mask = `${url} center / contain no-repeat`
    return { backgroundColor: 'currentColor', WebkitMask: mask, mask }
}
