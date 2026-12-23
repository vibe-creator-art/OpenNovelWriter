import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'
import { follow, headsFor, type Trace } from './aim'
import { neighbour, type Direction } from './neighbour'
import { playSfx } from './sfx'
import type { EntryProps } from './types'

const DIRECTIONS: Record<string, Direction> = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
}

/** A pointer that stops this long on an entry it was only passing means that one after all. */
const REST_MS = 110

interface EntriesOptions {
    count: number
    index: number
    onIndex: (index: number) => void
    onChoose: (index: number, element: HTMLButtonElement) => void
    /** Up from the first goes to the last, down from the last to the first. */
    wrap?: boolean
    /**
     * With this, a tap on an entry that is not highlighted only highlights it, then calls this: a finger
     * has no other way to look at one before choosing it.
     */
    onLook?: () => void
    /** What shows the highlighted entry: on its way there the pointer does not pick up the entries between. */
    details?: () => Element | null
}

/** One highlighted entry out of several: the pointer, the focus and the arrow keys all move it. */
export function useEntries({ count, index, onIndex, onChoose, wrap = false, onLook, details }: EntriesOptions) {
    const elements = useRef<(HTMLButtonElement | null)[]>([])
    // Set as a finger comes down: by the time of the click the focus has moved the highlight already.
    const looking = useRef(false)
    const traces = useRef<Trace[]>([])
    const rest = useRef(0)
    useEffect(() => () => window.clearTimeout(rest.current), [])

    const focusEntry = useCallback((next: number) => {
        elements.current[next]?.focus()
    }, [])

    const entryElement = useCallback((at: number) => elements.current[at] ?? null, [])

    const highlight = (at: number) => {
        if (at === index) return
        onIndex(at)
        playSfx('move')
    }

    const entry = (at: number, current = false): EntryProps => ({
        ref: (element) => {
            elements.current[at] = element
        },
        type: 'button',
        tabIndex: at === index ? 0 : -1,
        'data-selected': at === index ? '' : undefined,
        'aria-current': current ? 'page' : undefined,
        onPointerDown: (event) => {
            looking.current = onLook !== undefined && event.pointerType === 'touch' && at !== index
        },
        // Not mouseenter: a list that opens under a resting pointer keeps its own choice.
        onMouseMove: (event) => {
            window.clearTimeout(rest.current)
            traces.current = follow(traces.current, { x: event.clientX, y: event.clientY, at: event.timeStamp })
            if (at === index) return
            const target = details?.()
            if (target && headsFor(traces.current, target.getBoundingClientRect())) {
                rest.current = window.setTimeout(() => highlight(at), REST_MS)
            } else highlight(at)
        },
        onMouseLeave: () => window.clearTimeout(rest.current),
        onFocus: () => {
            if (at !== index) onIndex(at)
        },
        onClick: (event) => {
            const look = looking.current
            looking.current = false
            // No detail: the click came from a key.
            if (!look || event.detail === 0) return onChoose(at, event.currentTarget)
            highlight(at)
            onLook?.()
        },
    })

    /** Moves the highlight for an arrow key, Home or End; true when the key was one of them. */
    const handleKey = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || count === 0) return false
        let next = -1
        if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = count - 1
        else {
            const direction = DIRECTIONS[event.key]
            if (!direction) return false
            const boxes = Array.from({ length: count }, (_, at) => elements.current[at]?.getBoundingClientRect() ?? null)
            next = neighbour(boxes, index, direction)
            if (next < 0 && wrap && (direction === 'up' || direction === 'down')) {
                next = direction === 'up' ? count - 1 : 0
            }
        }
        event.preventDefault()
        if (next >= 0 && next !== index) {
            onIndex(next)
            focusEntry(next)
            playSfx('move')
        }
        return true
    }

    return { entry, handleKey, focusEntry, entryElement }
}
