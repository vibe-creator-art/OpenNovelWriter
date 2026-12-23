import { useEffect, useRef, type RefObject } from 'react'

/** Keeps the focus inside a full-window piece while it is up, then gives it back to where it was. */
export function useModalFocus(root: RefObject<HTMLElement | null>, active: boolean, focusInside: () => void) {
    const inside = useRef(focusInside)
    useEffect(() => {
        inside.current = focusInside
    })
    useEffect(() => {
        const node = root.current
        if (!active || !node) return
        const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
        inside.current()
        const handleFocusIn = (event: FocusEvent) => {
            if (event.target instanceof Node && !node.contains(event.target)) inside.current()
        }
        document.addEventListener('focusin', handleFocusIn)
        return () => {
            document.removeEventListener('focusin', handleFocusIn)
            if (document.activeElement === document.body || node.contains(document.activeElement)) {
                before?.focus({ preventScroll: true })
            }
        }
    }, [root, active])
}
