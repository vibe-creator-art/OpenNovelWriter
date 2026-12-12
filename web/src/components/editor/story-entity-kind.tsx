'use client'

import { createContext, useContext, type CSSProperties } from 'react'
import {
    BookOpenText,
    Box,
    Building2,
    CalendarClock,
    CircleDot,
    Lightbulb,
    MapPin,
    UserRound,
    type LucideIcon,
} from 'lucide-react'

import type { StoryEntityFace } from '@/components/editor/story-state-visualization-utils'
import { CroppedImage } from '@/components/image/cropped-image'
import { parseImageCrop } from '@/lib/image-crop'
import { cn } from '@/lib/utils'

// How a Story State entity's kind is drawn, wherever entities appear. The colours are the `--ss-cat-*`
// pigments of globals.css: a kind borrows the pigment of the fact category it most belongs to, so green
// means "a place" on an entity and "where" on a fact, and people are ink.

const KIND_ICONS: Record<string, LucideIcon> = {
    CHARACTER: UserRound,
    LOCATION: MapPin,
    ITEM: Box,
    ORGANIZATION: Building2,
    EVENT: CalendarClock,
    INFORMATION: BookOpenText,
    CONCEPT: Lightbulb,
}

/** The `onw-cat-*` class (globals.css) that sets `--cat` to the kind's pigment. */
const KIND_PIGMENTS: Record<string, string> = {
    CHARACTER: 'onw-cat-ink',
    LOCATION: 'onw-cat-location',
    ITEM: 'onw-cat-possession',
    ORGANIZATION: 'onw-cat-identity',
    EVENT: 'onw-cat-event',
    INFORMATION: 'onw-cat-ability',
    CONCEPT: 'onw-cat-knowledge',
}

const KIND_COLORS: Record<string, string> = {
    CHARACTER: 'var(--ss-ink)',
    LOCATION: 'var(--ss-cat-location)',
    ITEM: 'var(--ss-cat-possession)',
    ORGANIZATION: 'var(--ss-cat-identity)',
    EVENT: 'var(--ss-cat-event)',
    INFORMATION: 'var(--ss-cat-ability)',
    CONCEPT: 'var(--ss-cat-knowledge)',
}

const KIND_ORDER = ['CHARACTER', 'LOCATION', 'ITEM', 'ORGANIZATION', 'EVENT', 'INFORMATION', 'CONCEPT', 'OTHER']

/** Puts kinds in Story State's own order: people first, the catch-all last. */
export function compareStoryEntityKinds(a: string, b: string) {
    return KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b)
}

export function StoryEntityKindIcon({ kind, className }: { kind: string; className?: string }) {
    const Icon = KIND_ICONS[kind] ?? CircleDot
    return <Icon className={className} />
}

/** A soft fill and a matching text colour for the kind, for a small mark beside an entity. */
export function storyEntityKindTint(kind: string) {
    return `onw-cat ${KIND_PIGMENTS[kind] ?? 'onw-cat-other'}`
}

/** The kind's colour as a CSS value, for strokes and fills where a class cannot reach. */
export function storyEntityKindColor(kind: string) {
    return KIND_COLORS[kind] ?? 'var(--ss-cat-other)'
}

/** The silhouette of an entity's mark: people are seals, places and groups tiles, events diamonds, the rest dots. */
export type StoryEntityShape = 'seal' | 'tile' | 'diamond' | 'dot'

export function storyEntityShape(kind: string): StoryEntityShape {
    if (kind === 'CHARACTER') return 'seal'
    if (kind === 'LOCATION' || kind === 'ORGANIZATION') return 'tile'
    if (kind === 'EVENT') return 'diamond'
    return 'dot'
}

/** The character a person's seal carries: the first of the name. */
export function storyEntityMonogram(name: string) {
    return Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?'
}

const NO_FACES: ReadonlyMap<string, StoryEntityFace> = new Map()

/** The pictures entities are drawn with, by entity id. Outside a provider, and where pictures are off, there are none. */
const StoryEntityFacesContext = createContext<ReadonlyMap<string, StoryEntityFace>>(NO_FACES)

export const StoryEntityFacesProvider = StoryEntityFacesContext.Provider

/**
 * An entity drawn as its mark, `size` pixels across: a seal with the name's first character for a person, the
 * kind's icon in its shape for everything else. An entity that has a picture (StoryEntityFacesProvider) shows
 * it in the same shape and at the same size, so turning pictures on or off moves nothing.
 */
export function StoryEntityMark({
    entity,
    size,
    className,
    style,
}: {
    entity: { id?: string; name: string; kind: string }
    size: number
    className?: string
    style?: CSSProperties
}) {
    const faces = useContext(StoryEntityFacesContext)
    const face = entity.id ? faces.get(entity.id) : undefined
    const shape = storyEntityShape(entity.kind)
    if (face) {
        return (
            <span
                aria-hidden
                className={cn('onw-ss-mark is-face', `is-${shape}`, shape !== 'seal' && (KIND_PIGMENTS[entity.kind] ?? 'onw-cat-other'), className)}
                style={{ width: size, height: size, ...style }}
            >
                <CroppedImage src={face.src} crop={parseImageCrop(face.crop)} aspectRatio={1} className="h-full w-full" />
            </span>
        )
    }
    if (shape === 'seal') {
        return (
            <span
                aria-hidden
                className={cn('onw-ss-mark is-seal', className)}
                style={{ width: size, height: size, fontSize: Math.round(size * 0.46), ...style }}
            >
                {storyEntityMonogram(entity.name)}
            </span>
        )
    }
    const Icon = KIND_ICONS[entity.kind] ?? CircleDot
    const iconSize = Math.max(10, Math.round(size * 0.52))
    return (
        <span
            aria-hidden
            className={cn('onw-ss-mark', `is-${shape}`, KIND_PIGMENTS[entity.kind] ?? 'onw-cat-other', className)}
            style={{ width: size, height: size, ...style }}
        >
            <Icon className="shrink-0" style={{ width: iconSize, height: iconSize }} strokeWidth={1.9} />
        </span>
    )
}
