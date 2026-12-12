'use client'

import { memo, useEffect, useState } from 'react'

import {
    PET_ANIMATIONS,
    PET_ATLAS_COLUMNS,
    PET_ATLAS_ROWS,
    PET_CELL_HEIGHT,
    PET_CELL_WIDTH,
    petLookCell,
    type PetAnimationName,
    type PetLookDirection,
    type PetSprite,
} from '@/lib/pets'
import { useAuthStore } from '@/lib/store'

/**
 * Where the pet touches the ground in its first idle frame, as fractions of the cell: the centre
 * and width of its lowest part, and how far down the cell that is.
 */
export type PetFootprint = { x: number; y: number; width: number }

type AgentPetSpriteProps = {
    sprite: PetSprite
    animation: PetAnimationName
    /** Shows that look direction's still frame in place of the animation. Only version 2 pets have them. */
    look?: PetLookDirection | null
    width?: number
    label?: string
    className?: string
    /** Called with the pet's footprint once its spritesheet has loaded. Must keep its identity between renders. */
    onFootprint?: (footprint: PetFootprint) => void
}

/** Memoized: the pet's parent re-renders with every streamed frame of the Agent's reply. */
export const AgentPetSprite = memo(function AgentPetSprite({
    sprite,
    animation,
    look = null,
    width = 144,
    label,
    className,
    onFootprint,
}: AgentPetSpriteProps) {
    const { spriteUrl, spriteVersionNumber } = sprite
    const token = useAuthStore((state) => state.token)
    // The frame belongs to the animation it was counted for, so a new animation starts at its first frame.
    const [playing, setPlaying] = useState<{ animation: PetAnimationName; frame: number }>({ animation, frame: 0 })
    const [reducedMotion, setReducedMotion] = useState(false)
    const [authenticatedSprite, setAuthenticatedSprite] = useState<{ source: string; url: string } | null>(null)

    useEffect(() => {
        if (!spriteUrl.startsWith('/api/')) return
        let active = true
        let objectUrl: string | null = null
        void fetch(spriteUrl, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        })
            .then((response) => {
                if (!response.ok) throw new Error(`Failed to load pet sprite: ${response.status}`)
                return response.blob()
            })
            .then((blob) => {
                if (!active) return
                objectUrl = URL.createObjectURL(blob)
                setAuthenticatedSprite({ source: spriteUrl, url: objectUrl })
            })
            .catch((error) => console.error('Failed to load Agent pet spritesheet:', error))
        return () => {
            active = false
            if (objectUrl) URL.revokeObjectURL(objectUrl)
        }
    }, [spriteUrl, token])

    const resolvedSpriteUrl = spriteUrl.startsWith('/api/')
        ? authenticatedSprite?.source === spriteUrl ? authenticatedSprite.url : null
        : spriteUrl

    useEffect(() => {
        if (!onFootprint || !resolvedSpriteUrl) return
        let active = true
        const image = new Image()
        image.onload = () => {
            const footprint = active ? measurePetFootprint(image, PET_ATLAS_ROWS[spriteVersionNumber]) : null
            if (footprint) onFootprint(footprint)
        }
        image.src = resolvedSpriteUrl
        return () => {
            active = false
        }
    }, [onFootprint, resolvedSpriteUrl, spriteVersionNumber])

    useEffect(() => {
        const media = window.matchMedia('(prefers-reduced-motion: reduce)')
        const update = () => setReducedMotion(media.matches)
        update()
        media.addEventListener('change', update)
        return () => media.removeEventListener('change', update)
    }, [])

    // Looking follows the pointer, which reduced motion turns off along with the animations.
    const lookCell = look !== null && spriteVersionNumber === 2 && !reducedMotion ? petLookCell(look) : null
    const still = reducedMotion || lookCell !== null

    useEffect(() => {
        if (still) return
        let cancelled = false
        let timer: ReturnType<typeof setTimeout> | null = null
        const durations = PET_ANIMATIONS[animation].durations
        let nextFrame = 0
        const advance = () => {
            timer = setTimeout(() => {
                if (cancelled) return
                nextFrame = (nextFrame + 1) % durations.length
                setPlaying({ animation, frame: nextFrame })
                advance()
            }, durations[nextFrame])
        }
        advance()
        return () => {
            cancelled = true
            if (timer) clearTimeout(timer)
        }
    }, [animation, still])

    const height = width * PET_CELL_HEIGHT / PET_CELL_WIDTH
    const cell = lookCell ?? (reducedMotion
        ? { row: PET_ANIMATIONS.idle.row, column: 0 }
        : { row: PET_ANIMATIONS[animation].row, column: playing.animation === animation ? playing.frame : 0 })
    return (
        <div
            role={label ? 'img' : undefined}
            aria-label={label}
            className={className}
            style={{
                width,
                height,
                backgroundImage: resolvedSpriteUrl ? `url("${resolvedSpriteUrl}")` : undefined,
                backgroundRepeat: 'no-repeat',
                backgroundSize: `${width * PET_ATLAS_COLUMNS}px ${height * PET_ATLAS_ROWS[spriteVersionNumber]}px`,
                backgroundPosition: `${-cell.column * width}px ${-cell.row * height}px`,
            }}
        />
    )
})

/** Reads the first idle frame at a small size and finds the lowest rows that are not transparent. */
function measurePetFootprint(image: HTMLImageElement, rows: number): PetFootprint | null {
    const width = 96
    const height = Math.round(width * PET_CELL_HEIGHT / PET_CELL_WIDTH)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    const cellWidth = image.naturalWidth / PET_ATLAS_COLUMNS
    const cellHeight = image.naturalHeight / rows
    let alpha: Uint8ClampedArray
    try {
        context.drawImage(image, 0, PET_ANIMATIONS.idle.row * cellHeight, cellWidth, cellHeight, 0, 0, width, height)
        alpha = context.getImageData(0, 0, width, height).data
    } catch {
        // A spritesheet from another origin cannot be read back. The pet keeps the default shadow.
        return null
    }
    const solid = (x: number, y: number) => alpha[(y * width + x) * 4 + 3] > 64
    let bottom = height - 1
    while (bottom >= 0 && !Array.from({ length: width }, (_, x) => x).some((x) => solid(x, bottom))) bottom -= 1
    if (bottom < 0) return null
    // What stands on the ground: everything in the lowest tenth of the pet's own height band.
    let left = width
    let right = -1
    for (let y = Math.max(0, bottom - Math.round(height * 0.08)); y <= bottom; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (!solid(x, y)) continue
            left = Math.min(left, x)
            right = Math.max(right, x)
        }
    }
    return { x: (left + right + 1) / 2 / width, y: (bottom + 1) / height, width: (right - left + 1) / width }
}
