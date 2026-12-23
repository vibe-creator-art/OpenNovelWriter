'use client'

import { useLayoutEffect, useRef } from 'react'

/**
 * For a box that stays in the page while one item after another is shown in it: when `itemKey` changes,
 * the box is scrolled to its top, and so are the text fields in it. A hidden box cannot be scrolled, so
 * that is done once it is shown again.
 */
export function useStartAtTop<Box extends HTMLElement>(itemKey: unknown, hidden = false) {
    const boxRef = useRef<Box>(null)
    const shownKeyRef = useRef(itemKey)

    useLayoutEffect(() => {
        if (hidden || shownKeyRef.current === itemKey) return
        shownKeyRef.current = itemKey

        const box = boxRef.current
        if (!box) return
        for (const scrolled of [box, ...box.querySelectorAll('textarea')]) scrolled.scrollTop = 0
    }, [hidden, itemKey])

    return boxRef
}
