'use client'

import { useEffect } from 'react'
import { StyleChooser } from './style-chooser'
import { usePersonaStore } from './store'

/** How long after the last key the page counts as being written on. */
const HUSH_MS = 6000

/**
 * Marks <html> while the author types into the manuscript, so the theme's ornaments step back
 * (`.pt-decor` in base.css). Moving the pointer brings them back.
 */
function useWritingHush(on: boolean) {
    useEffect(() => {
        if (!on) return
        const root = document.documentElement
        let timer = 0
        const wake = () => {
            window.clearTimeout(timer)
            timer = 0
            delete root.dataset.ptHush
        }
        const handleInput = (event: Event) => {
            if (!(event.target instanceof Element) || !event.target.closest('.onw-manuscript-editor')) return
            root.dataset.ptHush = ''
            window.clearTimeout(timer)
            timer = window.setTimeout(wake, HUSH_MS)
        }
        const handlePointerMove = (event: PointerEvent) => {
            // A nudge of the desk is not a gesture.
            if (timer && Math.abs(event.movementX) + Math.abs(event.movementY) > 3) wake()
        }
        document.addEventListener('input', handleInput, { passive: true })
        window.addEventListener('pointermove', handlePointerMove, { passive: true })
        return () => {
            document.removeEventListener('input', handleInput)
            window.removeEventListener('pointermove', handlePointerMove)
            wake()
        }
    }, [on])
}

/** What a persona theme needs on every page; mounted once, in the root layout. */
export function PersonaRoot() {
    const skin = usePersonaStore((state) => state.skin)
    const open = usePersonaStore((state) => state.chooserOpen || (state.hydrated && !state.seen))
    useWritingHush(skin !== null)
    return open ? <StyleChooser /> : null
}
