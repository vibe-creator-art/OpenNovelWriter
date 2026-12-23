'use client'

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Novel } from '@/lib/api'
import { useClock } from './clock'
import { playSfx } from './sfx'
import { SKINS } from './skins'
import { usePersonaText } from './text'
import type { MenuItemModel, NavItemModel, SkinId } from './types'
import { useEntries } from './use-entries'
import { useModalFocus } from './use-modal-focus'

export type CommandMenuItem = NavItemModel & Pick<MenuItemModel, 'figures'>

/**
 * The full-screen menu over the editor. It owns what every theme shares: which entry is
 * highlighted, the keys, the focus, and the time it takes to leave. The theme draws it.
 */
export function PersonaCommandMenu({ skin, items, novel, onClosed }: {
    skin: SkinId
    items: CommandMenuItem[]
    novel: Novel | null
    /** The menu has gone, its way out played. */
    onClosed: () => void
}) {
    const { CommandMenu, timing } = SKINS[skin]
    const { menu: t } = usePersonaText()
    const clock = useClock()
    const [index, setIndex] = useState(() => Math.max(0, items.findIndex((item) => item.active)))
    const [phase, setPhase] = useState<'open' | 'closing'>('open')
    const rootRef = useRef<HTMLDivElement>(null)

    const leave = useCallback(() => setPhase('closing'), [])

    const cancel = useCallback(() => {
        playSfx('cancel')
        leave()
    }, [leave])

    const choose = (at: number) => {
        if (phase === 'closing') return
        setIndex(at)
        playSfx('confirm')
        items[at]?.onSelect()
        leave()
    }

    const { entry, handleKey, focusEntry } = useEntries({
        count: items.length,
        index,
        onIndex: setIndex,
        onChoose: choose,
        wrap: true,
    })

    useModalFocus(rootRef, phase === 'open', () => focusEntry(index))

    useEffect(() => playSfx('open'), [])

    useEffect(() => {
        if (phase !== 'closing') return
        const timer = window.setTimeout(onClosed, timing.menuClose)
        return () => window.clearTimeout(timer)
    }, [phase, onClosed, timing.menuClose])

    const handleKeyDown = (event: KeyboardEvent) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
            event.preventDefault()
            cancel()
            return
        }
        if (event.key === 'Tab') {
            // The focus stays in the menu.
            const stops = [...(rootRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])') ?? [])]
            if (stops.length === 0) return
            const at = stops.indexOf(document.activeElement as HTMLElement)
            const next = event.shiftKey ? at - 1 : at + 1
            event.preventDefault()
            stops[(next + stops.length) % stops.length].focus()
            return
        }
        handleKey(event)
    }

    const models = items.map((item, at): MenuItemModel => ({ ...item, entry: entry(at, item.active) }))

    return createPortal(
        <div
            ref={rootRef}
            role="dialog"
            aria-modal="true"
            aria-label={t.title}
            className={`pt-menu pt-scope-${skin}`}
            data-phase={phase}
            style={{ '--pt-menu-close': `${timing.menuClose}ms` } as CSSProperties}
            onKeyDown={handleKeyDown}
        >
            <CommandMenu
                phase={phase}
                items={models}
                index={index}
                selected={models[index]}
                novel={novel}
                clock={clock}
                onClose={cancel}
                text={t}
            />
        </div>,
        document.body,
    )
}
