import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

function subscribe(onChange: () => void) {
    const list = window.matchMedia(QUERY)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
}

export function useReducedMotion() {
    return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false)
}
