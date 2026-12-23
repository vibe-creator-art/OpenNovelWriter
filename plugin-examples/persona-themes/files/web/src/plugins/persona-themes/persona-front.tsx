'use client'

import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { FRONT_LOADING_ATTRIBUTE } from '@/lib/front-pages'
import { registrationEnabled } from '@/lib/registration'
import { useShelfPortalStore } from '@/lib/shelf-portal'
import { useAuthStore } from '@/lib/store'
import { useClock } from './clock'
import { playSfx } from './sfx'
import { SKINS } from './skins'
import { usePersonaSkin, usePersonaStore } from './store'
import { usePersonaText, type PersonaText } from './text'
import type { SkinId } from './types'
import { useEntries } from './use-entries'

/** The scene behind the front pages: the theme's own, or the app's (`original`). */
export function PersonaFrontScene({ original: Original, children }: {
    original: ComponentType<{ children: ReactNode }>
    children: ReactNode
}) {
    const skin = usePersonaSkin()
    return skin ? <Scene skin={skin}>{children}</Scene> : <Original>{children}</Original>
}

function Scene({ skin, children }: { skin: SkinId; children: ReactNode }) {
    const { FrontScene } = SKINS[skin]
    const home = usePathname() === '/'

    // The scene is up: a scene change out of the bookshelf may clear, and the window need not be kept dark.
    useEffect(() => {
        useShelfPortalStore.getState().markReady('out')
        document.documentElement.removeAttribute(FRONT_LOADING_ATTRIBUTE)
    }, [])

    return <FrontScene home={home}>{children}</FrontScene>
}

const TITLE_WORDS = { enter: 'START', signIn: 'SIGN IN', register: 'JOIN', switchAccount: 'SWITCH', style: 'STYLE' } as const

/** The homepage's content while a persona theme is on: the name, and a menu of where to go. */
export function PersonaTitle({ skin, taglines }: { skin: SkinId; taglines: string[] }) {
    const { Title } = SKINS[skin]
    const { title: t } = usePersonaText()
    const router = useRouter()
    const clock = useClock()
    const { token, user, isHydrated, logout } = useAuthStore()
    const [index, setIndex] = useState(0)

    const choices: { id: keyof PersonaText['title']; onChoose: () => void }[] = !isHydrated
        ? []
        : token
          ? [
                { id: 'enter', onChoose: () => useShelfPortalStore.getState().enter() },
                { id: 'style', onChoose: () => usePersonaStore.getState().setChooserOpen(true) },
                { id: 'switchAccount', onChoose: logout },
            ]
          : [
                { id: 'signIn', onChoose: () => router.push('/login') },
                ...(registrationEnabled ? [{ id: 'register' as const, onChoose: () => router.push('/register') }] : []),
                { id: 'style', onChoose: () => usePersonaStore.getState().setChooserOpen(true) },
            ]
    const at = Math.min(index, Math.max(0, choices.length - 1))

    const { entry, handleKey, focusEntry } = useEntries({
        count: choices.length,
        index: at,
        onIndex: setIndex,
        onChoose: (chosen) => {
            playSfx('confirm')
            choices[chosen].onChoose()
        },
        wrap: true,
    })

    // A title screen answers the keyboard at once.
    useEffect(() => {
        if (isHydrated && document.activeElement === document.body) focusEntry(0)
    }, [isHydrated, focusEntry])

    // Someone signed in is one press from the bookshelf: have it loaded.
    useEffect(() => {
        if (token) router.prefetch('/bookshelf')
    }, [token, router])

    return (
        <Title
            ready={isHydrated}
            username={token ? (user?.username ?? '') : null}
            items={choices.map(({ id }, number) => ({
                id,
                word: TITLE_WORDS[id],
                label: t[id],
                selected: number === at,
                entry: entry(number),
            }))}
            taglines={taglines}
            clock={clock}
            onKeyDown={handleKey}
        />
    )
}
