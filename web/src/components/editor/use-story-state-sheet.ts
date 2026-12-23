'use client'

import { useCallback, useEffect, useRef } from 'react'

import { useIsMobile } from '@/hooks/use-is-mobile'

/** How far down the view the head of a raised sheet stands, as a share of the view's height. */
const RAISED_AT = 0.42

/** How far the sheet's top is below the top of the view, and below where a raised sheet has it. */
function placeOf(view: HTMLElement, sheet: HTMLElement) {
    const top = sheet.getBoundingClientRect().top - view.getBoundingClientRect().top
    return { top, below: Math.round(top - view.clientHeight * RAISED_AT) }
}

/**
 * On a phone the side column of Story State is a sheet: it lies below the canvas and slides over it as the
 * view scrolls. Picking something raises the sheet far enough to read about it, with the canvas still in
 * sight above; letting go of it puts the view back where it was.
 */
export function useStoryStateSheet(picked: unknown) {
    const isMobile = useIsMobile()
    const viewRef = useRef<HTMLDivElement>(null)
    const sheetRef = useRef<HTMLElement>(null)
    const pickedRef = useRef<unknown>(null)
    /** Where the view was when a pick raised the sheet; null when the reader raised it. */
    const returnToRef = useRef<number | null>(null)

    useEffect(() => {
        const before = pickedRef.current
        pickedRef.current = picked
        const view = viewRef.current
        const sheet = sheetRef.current
        if (!isMobile || !view || !sheet) return
        const { top, below } = placeOf(view, sheet)
        if (picked === null && returnToRef.current !== null) {
            view.scrollTo({ top: returnToRef.current })
            returnToRef.current = null
        } else if (top < 0) {
            // The reader is further down the sheet, and what it says now starts at its top.
            view.scrollBy({ top })
        } else if (picked !== null && before === null && below > 0) {
            // Only the first pick raises it: a reader who then lowers it is exploring the canvas.
            returnToRef.current = view.scrollTop
            view.scrollBy({ top: below })
        }
    }, [isMobile, picked])

    const toggle = useCallback(() => {
        const view = viewRef.current
        const sheet = sheetRef.current
        if (!view || !sheet) return
        const { below } = placeOf(view, sheet)
        returnToRef.current = null
        if (below > 0) view.scrollBy({ top: below })
        else view.scrollTo({ top: 0 })
    }, [])

    return { viewRef, sheetRef, toggle }
}
