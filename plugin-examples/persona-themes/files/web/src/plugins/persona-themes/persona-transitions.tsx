'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useFinishElsewhere } from '@/hooks/use-finish-elsewhere'
import { useNovelBookStore, type NovelBookTransition } from '@/lib/novel-book'
import { useShelfPortalStore, type PassageDirection } from '@/lib/shelf-portal'
import { useAuthStore, useSettingsStore } from '@/lib/store'
import { SKINS } from './skins'
import { usePersonaText } from './text'
import type { SkinId, WipeModel } from './types'
import { useReducedMotion } from './use-reduced-motion'

const BOOKSHELF_PATH = '/bookshelf'
const HOME_PATH = '/'

/** Without motion the cover only fades in and out. */
const REDUCED_TIMING = { cover: 140, reveal: 160 }
/** How long an opened book's title stays once the window is covered; quick open does not wait. */
const TITLE_HOLD_MS = 650
/** How long the cover waits for the page under it before it clears anyway. */
const READY_WAIT_MS = 1500

export function useWipeTiming(skin: SkinId) {
    const reduced = useReducedMotion()
    return reduced ? REDUCED_TIMING : SKINS[skin].timing
}

/** True once `ms` have passed since it was first asked. */
function useElapsed(ms: number) {
    const [elapsed, setElapsed] = useState(false)
    useEffect(() => {
        const timer = window.setTimeout(() => setElapsed(true), ms)
        return () => window.clearTimeout(timer)
    }, [ms])
    return elapsed
}

/** The frame a theme draws its scene change in. */
export function PersonaWipe({ skin, ...model }: WipeModel & { skin: SkinId }) {
    const { Wipe } = SKINS[skin]
    const timing = useWipeTiming(skin)
    return (
        <div
            role="status"
            className={`pt-wipe pt-scope-${skin}`}
            data-kind={model.kind}
            data-phase={model.phase}
            style={{ '--pt-cover': `${timing.cover}ms`, '--pt-reveal': `${timing.reveal}ms` } as CSSProperties}
        >
            <Wipe {...model} />
        </div>
    )
}

/** Plays a novel opening out of the bookshelf and closing back onto it, in place of NovelBookLayer's book. */
export function PersonaBookTransition({ skin, transition }: { skin: SkinId; transition: NovelBookTransition }) {
    return transition.kind === 'opening' ? (
        <Opening key={`opening:${transition.novel.novelId}`} skin={skin} transition={transition} />
    ) : (
        <Closing key={`closing:${transition.novel.novelId}`} skin={skin} transition={transition} />
    )
}

function Opening({ skin, transition }: { skin: SkinId; transition: Extract<NovelBookTransition, { kind: 'opening' }> }) {
    const { wipe: t } = usePersonaText()
    const router = useRouter()
    const quickOpen = useSettingsStore((state) => state.fastNovelOpen)
    const finish = useNovelBookStore((state) => state.finish)
    const timing = useWipeTiming(skin)
    const editorPath = `/editor/${transition.novel.novelId}`
    const covered = useElapsed(timing.cover)
    const titleShown = useElapsed(timing.cover + TITLE_HOLD_MS)
    const revealing = transition.editorReady && covered && (quickOpen || titleShown)

    useFinishElsewhere(editorPath, finish)

    useEffect(() => {
        router.prefetch(editorPath)
    }, [router, editorPath])

    useEffect(() => {
        if (covered) router.push(editorPath)
    }, [covered, router, editorPath])

    useEffect(() => {
        if (!revealing) return
        const timer = window.setTimeout(finish, timing.reveal)
        return () => window.clearTimeout(timer)
    }, [revealing, finish, timing.reveal])

    return (
        <PersonaWipe
            skin={skin}
            kind="open"
            phase={revealing ? 'reveal' : covered ? 'hold' : 'cover'}
            title={transition.novel.title}
            label={t.open}
        />
    )
}

function Closing({ skin, transition }: { skin: SkinId; transition: Extract<NovelBookTransition, { kind: 'closing' }> }) {
    const { wipe: t } = usePersonaText()
    const router = useRouter()
    const finish = useNovelBookStore((state) => state.finish)
    const timing = useWipeTiming(skin)
    const covered = useElapsed(timing.cover)
    // The bookshelf says when it has its novels.
    const revealing = covered && transition.landing !== null

    useFinishElsewhere(BOOKSHELF_PATH, finish)

    useEffect(() => {
        router.prefetch(BOOKSHELF_PATH)
    }, [router])

    useEffect(() => {
        if (covered) router.push(BOOKSHELF_PATH)
    }, [covered, router])

    useEffect(() => {
        if (!revealing) return
        const timer = window.setTimeout(finish, timing.reveal)
        return () => window.clearTimeout(timer)
    }, [revealing, finish, timing.reveal])

    return (
        <PersonaWipe
            skin={skin}
            kind="close"
            phase={revealing ? 'reveal' : covered ? 'hold' : 'cover'}
            title={transition.novel.title}
            label={t.close}
        />
    )
}

/** Plays the way between the homepage and the bookshelf, in place of ShelfPortalLayer's disc. */
export function PersonaPortalTransition({ skin, direction }: { skin: SkinId; direction: PassageDirection }) {
    const { wipe: t } = usePersonaText()
    const router = useRouter()
    const pathname = usePathname()
    const signOut = useShelfPortalStore((state) => state.passage?.signOut ?? false)
    const ready = useShelfPortalStore((state) => state.passage?.ready ?? false)
    const revealing = useShelfPortalStore((state) => state.passage?.revealing ?? false)
    const reveal = useShelfPortalStore((state) => state.reveal)
    const finish = useShelfPortalStore((state) => state.finish)
    const logout = useAuthStore((state) => state.logout)
    const timing = useWipeTiming(skin)
    const covered = useElapsed(timing.cover)
    const destination = direction === 'in' ? BOOKSHELF_PATH : HOME_PATH
    const arrived = pathname === destination

    useFinishElsewhere(destination, finish)

    useEffect(() => {
        router.prefetch(destination)
    }, [router, destination])

    // Signed out, there is no going back.
    useEffect(() => {
        if (!covered) return
        if (signOut) router.replace(destination)
        else router.push(destination)
    }, [covered, router, destination, signOut])

    // Signing out waits for the bookshelf to be left behind: signed out, it would send the window to the login page.
    useEffect(() => {
        if (signOut && pathname !== BOOKSHELF_PATH) logout()
    }, [signOut, pathname, logout])

    useEffect(() => {
        if (!arrived || revealing) return
        const timer = window.setTimeout(reveal, ready ? 0 : READY_WAIT_MS)
        return () => window.clearTimeout(timer)
    }, [arrived, ready, revealing, reveal])

    useEffect(() => {
        if (!revealing) return
        const timer = window.setTimeout(finish, timing.reveal)
        return () => window.clearTimeout(timer)
    }, [revealing, finish, timing.reveal])

    return (
        <PersonaWipe
            skin={skin}
            kind={direction === 'in' ? 'enter' : 'leave'}
            phase={revealing ? 'reveal' : covered ? 'hold' : 'cover'}
            title={null}
            label={direction === 'in' ? t.enter : t.leave}
        />
    )
}
