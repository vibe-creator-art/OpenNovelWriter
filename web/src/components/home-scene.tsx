'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { FRONT_LOADING_ATTRIBUTE } from '@/lib/front-pages'
import { seededRandom } from '@/lib/seeded-random'
import { useShelfPortalStore } from '@/lib/shelf-portal'

interface FloatingBook {
    /** Where its centre sits, in percent of the scene. */
    x: number
    y: number
    /** Where it sits on a phone; null when a phone has no room for it. */
    phone: [x: number, y: number] | null
    /** Its width in percent of the scene's shorter side. */
    size: number
    /** How far the pointer moves it, in px: more for the nearer books. */
    depth: number
    /** How clearly it shows: less for the farther books. */
    fade: number
    /** The cover's two colours (the bookshelf's category covers). */
    cover: [from: string, to: string]
    /** The angles it rests at and how far it turns from them, in degrees. */
    yaw: number
    pitch: number
    roll: number
    sway: number
}

const VIOLET: FloatingBook['cover'] = ['#a855f7', '#4f46e5']
const SKY: FloatingBook['cover'] = ['#0ea5e9', '#2563eb']
const CYAN: FloatingBook['cover'] = ['#06b6d4', '#1d4ed8']
const AMBER: FloatingBook['cover'] = ['#f59e0b', '#ea580c']
const ROSE: FloatingBook['cover'] = ['#ec4899', '#e11d48']
const SLATE: FloatingBook['cover'] = ['#64748b', '#1f2937']
const STONE: FloatingBook['cover'] = ['#a8a29e', '#b45309']
const EMERALD: FloatingBook['cover'] = ['#10b981', '#0d9488']

/** The books keep to the scene's edges, clear of what the page shows in its middle. Nearest first. */
const BOOKS: FloatingBook[] = [
    { x: 9, y: 25, phone: [11, 9], size: 13, depth: 34, fade: 1, cover: VIOLET, yaw: 30, pitch: 8, roll: -10, sway: -16 },
    { x: 91, y: 23, phone: [88, 12], size: 12, depth: 30, fade: 1, cover: AMBER, yaw: -32, pitch: 6, roll: 9, sway: 14 },
    { x: 13, y: 76, phone: [10, 91], size: 12.5, depth: 32, fade: 1, cover: SKY, yaw: 26, pitch: -7, roll: 8, sway: -14 },
    { x: 88, y: 74, phone: [90, 89], size: 13.5, depth: 36, fade: 1, cover: ROSE, yaw: -28, pitch: -6, roll: -8, sway: 15 },
    { x: 18, y: 49, phone: null, size: 8, depth: 19, fade: 0.82, cover: EMERALD, yaw: 34, pitch: 5, roll: 12, sway: -20 },
    { x: 83, y: 48, phone: null, size: 8.5, depth: 20, fade: 0.82, cover: CYAN, yaw: -36, pitch: -5, roll: -11, sway: 18 },
    { x: 27, y: 12, phone: [36, 4], size: 7.5, depth: 16, fade: 0.78, cover: STONE, yaw: 22, pitch: 10, roll: 16, sway: -18 },
    { x: 73, y: 90, phone: [62, 96], size: 7.5, depth: 17, fade: 0.78, cover: VIOLET, yaw: -24, pitch: -9, roll: 14, sway: 16 },
    { x: 3, y: 51, phone: null, size: 9, depth: 22, fade: 0.8, cover: SLATE, yaw: 38, pitch: -4, roll: -14, sway: -12 },
    { x: 97, y: 50, phone: null, size: 8.5, depth: 21, fade: 0.8, cover: EMERALD, yaw: -40, pitch: 4, roll: 13, sway: 12 },
    { x: 42, y: 8, phone: [64, 6], size: 5, depth: 9, fade: 0.55, cover: AMBER, yaw: -20, pitch: 8, roll: -18, sway: 22 },
    { x: 60, y: 7, phone: null, size: 4.5, depth: 8, fade: 0.5, cover: SKY, yaw: 24, pitch: 6, roll: 20, sway: -22 },
    { x: 74, y: 13, phone: null, size: 5.5, depth: 10, fade: 0.55, cover: ROSE, yaw: -26, pitch: -8, roll: -15, sway: 20 },
    { x: 26, y: 89, phone: [36, 95], size: 5, depth: 9, fade: 0.55, cover: CYAN, yaw: 28, pitch: -6, roll: 17, sway: -20 },
    { x: 61, y: 94, phone: null, size: 4.5, depth: 7, fade: 0.48, cover: STONE, yaw: -22, pitch: 7, roll: -20, sway: 24 },
    { x: 37, y: 94, phone: null, size: 4, depth: 6, fade: 0.45, cover: VIOLET, yaw: 20, pitch: -8, roll: 22, sway: -24 },
]

const random = seededRandom(20261207)

/** How each book bobs: a period in seconds, and how far into it the book starts. */
const DRIFTS = BOOKS.map(() => {
    const seconds = 7 + random() * 6
    return { seconds, offset: random() * seconds }
})

/** A layer of stars as one element's shadows, placed in percent of the scene. */
function starField(count: number, spreadPx: number, colour: (alpha: number) => string) {
    return Array.from({ length: count }, () => {
        const x = (random() * 100).toFixed(2)
        const y = (random() * 100).toFixed(2)
        return `${x}cqw ${y}cqh 0 ${spreadPx}px ${colour(0.35 + random() * 0.6)}`
    }).join(', ')
}

const STAR_LAYERS = [
    { shadow: starField(90, 0, (alpha) => `rgb(226 222 255 / ${alpha.toFixed(2)})`), seconds: 4.5 },
    { shadow: starField(46, 0.5, (alpha) => `rgb(255 255 255 / ${alpha.toFixed(2)})`), seconds: 6.5 },
    { shadow: starField(16, 1, (alpha) => `rgb(255 232 184 / ${alpha.toFixed(2)})`), seconds: 8 },
]

/** Four-pointed stars that flare up and go out again. */
const SPARKLES = Array.from({ length: 10 }, () => {
    const seconds = 3.5 + random() * 4
    return {
        x: 4 + random() * 92,
        y: 4 + random() * 92,
        size: 9 + random() * 11,
        seconds,
        offset: random() * seconds,
    }
})

/** Motes of light that rise through the scene. */
const MOTES = Array.from({ length: 18 }, () => {
    const seconds = 9 + random() * 9
    return {
        x: 6 + random() * 88,
        y: 30 + random() * 66,
        size: 2 + random() * 3,
        rise: 14 + random() * 22,
        sway: (random() - 0.5) * 12,
        seconds,
        offset: random() * seconds,
    }
})

/**
 * The scene behind the front pages (the homepage, signing in, registering): a
 * night sky of books drifting around a warm light. It stays up while those
 * pages change under it.
 *
 * On the way into the bookshelf the books spiral into the light, where
 * ShelfPortalLayer opens its disc. On the way back out of it the scene comes up
 * under that layer's page and waits, its books not out yet: the page closes
 * into the light, the light flares, and the books burst out of it.
 */
export function HomeScene({ children }: { children: ReactNode }) {
    const sceneRef = useRef<HTMLDivElement>(null)
    const leaving = useShelfPortalStore((state) => state.passage?.direction === 'in')
    const held = useShelfPortalStore((state) =>
        state.passage?.direction === 'out' ? (state.passage.revealing ? 'closing' : 'covered') : null,
    )
    // Kept for as long as the scene is up, so the flare can fade after the passage is over.
    const [fromShelf] = useState(() => useShelfPortalStore.getState().passage?.direction === 'out')

    // The scene is up under the page that came over the bookshelf: it can close now.
    useEffect(() => {
        useShelfPortalStore.getState().markReady('out')
    }, [])

    // The scene is up: the window no longer has to be kept dark for it.
    useEffect(() => {
        document.documentElement.removeAttribute(FRONT_LOADING_ATTRIBUTE)
    }, [])

    // The books shift against the pointer, the nearer ones more.
    useEffect(() => {
        const scene = sceneRef.current
        if (!scene || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        let frame = 0
        const handlePointerMove = (event: PointerEvent) => {
            if (event.pointerType !== 'mouse') return
            window.cancelAnimationFrame(frame)
            frame = window.requestAnimationFrame(() => {
                scene.style.setProperty('--pointer-x', ((event.clientX / window.innerWidth) * 2 - 1).toFixed(3))
                scene.style.setProperty('--pointer-y', ((event.clientY / window.innerHeight) * 2 - 1).toFixed(3))
            })
        }
        window.addEventListener('pointermove', handlePointerMove)
        return () => {
            window.removeEventListener('pointermove', handlePointerMove)
            window.cancelAnimationFrame(frame)
        }
    }, [])

    return (
        <div
            ref={sceneRef}
            className="onw-home"
            data-leaving={leaving ? '' : undefined}
            data-from-shelf={fromShelf ? '' : undefined}
            data-held={held ?? undefined}
        >
            <div className="onw-home-sky" aria-hidden>
                <div className="onw-home-aurora onw-home-aurora-a" />
                <div className="onw-home-aurora onw-home-aurora-b" />
                <div className="onw-home-aurora onw-home-aurora-c" />
                {STAR_LAYERS.map((layer, index) => (
                    <div
                        key={index}
                        className="onw-home-stars"
                        style={{ boxShadow: layer.shadow, '--twinkle-time': `${layer.seconds}s` } as CSSProperties}
                    />
                ))}
                {SPARKLES.map((sparkle, index) => (
                    <span
                        key={index}
                        className="onw-home-sparkle"
                        style={{
                            '--x': sparkle.x,
                            '--y': sparkle.y,
                            '--size': sparkle.size,
                            '--time': `${sparkle.seconds}s`,
                            '--offset': `${-sparkle.offset}s`,
                        } as CSSProperties}
                    />
                ))}
                <div className="onw-home-rays" />
                <div className="onw-home-core" />
                {MOTES.map((mote, index) => (
                    <span
                        key={index}
                        className="onw-home-mote"
                        style={{
                            '--x': mote.x,
                            '--y': mote.y,
                            '--size': mote.size,
                            '--rise': mote.rise,
                            '--sway': mote.sway,
                            '--time': `${mote.seconds}s`,
                            '--offset': `${-mote.offset}s`,
                        } as CSSProperties}
                    />
                ))}
                {BOOKS.map((book, index) => (
                    <div
                        key={index}
                        className="onw-home-orbit"
                        data-phone={book.phone ? undefined : 'hidden'}
                        style={{
                            '--book': index,
                            '--desk-x': book.x,
                            '--desk-y': book.y,
                            '--phone-x': book.phone?.[0],
                            '--phone-y': book.phone?.[1],
                            '--size': book.size,
                            '--depth': book.depth,
                            '--fade': book.fade,
                            '--cover-from': book.cover[0],
                            '--cover-to': book.cover[1],
                            '--yaw': `${book.yaw}deg`,
                            '--pitch': `${book.pitch}deg`,
                            '--roll': `${book.roll}deg`,
                            '--sway': `${book.sway}deg`,
                            '--drift-time': `${DRIFTS[index].seconds}s`,
                            '--drift-offset': `${-DRIFTS[index].offset}s`,
                        } as CSSProperties}
                    >
                        <div className="onw-home-book">
                            <div className="onw-home-book-drift">
                                <div className="onw-home-book-solid">
                                    <div className="onw-home-book-back" />
                                    <div className="onw-home-book-spine" />
                                    <div className="onw-home-book-fore" />
                                    <div className="onw-home-book-head" />
                                    <div className="onw-home-book-tail" />
                                    <div className="onw-home-book-front">
                                        <span className="onw-home-book-title" />
                                        <span className="onw-home-book-mark" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                ))}
                <div className="onw-home-spark" />
                <div className="onw-home-vignette" />
            </div>
            <div className="onw-home-content">{children}</div>
        </div>
    )
}
