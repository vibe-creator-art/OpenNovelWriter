'use client'

import { useEffect, type CSSProperties } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useFinishElsewhere } from '@/hooks/use-finish-elsewhere'
import { seededRandom } from '@/lib/seeded-random'
import { useShelfPortalStore, type PassageDirection } from '@/lib/shelf-portal'
import { useAuthStore } from '@/lib/store'

const BOOKSHELF_PATH = '/bookshelf'
const HOME_PATH = '/'

/**
 * Each way's times, which follow globals.css. covering: until the cover is over
 * the window and the route changes (--portal-time). revealing: until the cover
 * has cleared; on the way in also until the last of the shelf's books has landed.
 */
const TIMES: Record<PassageDirection, { covering: number; revealing: number }> = {
    in: { covering: 1250, revealing: 2100 },
    out: { covering: 760, revealing: 800 },
}
/** Without motion a page only fades in over one side and off the other. */
const REDUCED_MOTION_TIMES = { covering: 200, revealing: 300 }
/** How long the cover waits for the page under it before it clears anyway. */
const READY_WAIT_MS = 1500

/** Sparks thrown out from the window's centre as the way in clears, placed in units of the window's shorter side. */
const SPARKS = (() => {
    const random = seededRandom(7)
    return Array.from({ length: 22 }, (_, index) => {
        const angle = random() * Math.PI * 2
        const distance = 18 + random() * 34
        return {
            x: Math.cos(angle) * distance,
            y: Math.sin(angle) * distance,
            size: 0.5 + random() * 0.9,
            star: index % 3 === 0,
        }
    })
})()

function times(direction: PassageDirection) {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? REDUCED_MOTION_TIMES : TIMES[direction]
}

/**
 * Plays the way between the front pages and the bookshelf (see shelf-portal.ts).
 *
 * The page being left sends its own books off; this layer brings the cover over
 * it, changes the route once the window is covered, and clears when the page
 * under it is ready. Mounted in the root layout, so it stays up across the
 * route change.
 */
export function ShelfPortalLayer() {
    const direction = useShelfPortalStore((state) => state.passage?.direction ?? null)
    return direction ? <PortalScene key={direction} direction={direction} /> : null
}

function PortalScene({ direction }: { direction: PassageDirection }) {
    const router = useRouter()
    const pathname = usePathname()
    const signOut = useShelfPortalStore((state) => state.passage?.signOut ?? false)
    const ready = useShelfPortalStore((state) => state.passage?.ready ?? false)
    const revealing = useShelfPortalStore((state) => state.passage?.revealing ?? false)
    const reveal = useShelfPortalStore((state) => state.reveal)
    const finish = useShelfPortalStore((state) => state.finish)
    const logout = useAuthStore((state) => state.logout)
    const destination = direction === 'in' ? BOOKSHELF_PATH : HOME_PATH
    const arrived = pathname === destination

    useFinishElsewhere(destination, finish)

    // The route changes once the cover is over the window. Signed out, there is no going back.
    useEffect(() => {
        router.prefetch(destination)
        const timer = window.setTimeout(() => {
            if (signOut) router.replace(destination)
            else router.push(destination)
        }, times(direction).covering)
        return () => window.clearTimeout(timer)
    }, [router, direction, destination, signOut])

    // Signing out waits for the bookshelf to be left behind: signed out, it would
    // send the window to the login page instead.
    useEffect(() => {
        if (signOut && pathname !== BOOKSHELF_PATH) logout()
    }, [signOut, pathname, logout])

    // The cover clears once the page under it is ready.
    useEffect(() => {
        if (!arrived || revealing) return
        if (ready) {
            reveal()
            return
        }
        const timer = window.setTimeout(reveal, READY_WAIT_MS)
        return () => window.clearTimeout(timer)
    }, [arrived, ready, revealing, reveal])

    useEffect(() => {
        if (!revealing) return
        const timer = window.setTimeout(finish, times(direction).revealing)
        return () => window.clearTimeout(timer)
    }, [revealing, direction, finish])

    return (
        <div className="onw-portal" data-direction={direction} data-revealing={revealing ? '' : undefined} aria-hidden>
            <div className="onw-portal-ring" />
            <div className="onw-portal-disc" />
            <div className="onw-portal-page">
                <div className="onw-portal-wait" />
            </div>
            <div className="onw-portal-glow" />
            {direction === 'in' ? (
                <div className="onw-portal-sparks">
                    {SPARKS.map((spark, index) => (
                        <span
                            key={index}
                            className={spark.star ? 'onw-portal-spark onw-portal-spark-star' : 'onw-portal-spark'}
                            style={{
                                '--spark': index,
                                '--spark-x': spark.x,
                                '--spark-y': spark.y,
                                '--spark-size': spark.size,
                            } as CSSProperties}
                        />
                    ))}
                </div>
            ) : null}
        </div>
    )
}
