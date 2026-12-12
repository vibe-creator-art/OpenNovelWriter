'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'

/**
 * A search box whose query lags the typing: `value` is what the box shows, `query` is what to search
 * for. `query` follows `value` after `delay` ms of quiet and never while an input method is still
 * composing, so typing pinyin does not search for the letters. Spread `inputProps` on the input.
 */
export function useSearchQuery(initialValue = '', delay = 250) {
    const [value, setValueState] = useState(initialValue)
    const [query, setQuery] = useState(() => initialValue.trim())
    const composingRef = useRef(false)
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const schedule = useCallback((next: string, wait: number) => {
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = null
        if (wait <= 0) {
            setQuery(next.trim())
            return
        }
        timerRef.current = setTimeout(() => {
            timerRef.current = null
            setQuery(next.trim())
        }, wait)
    }, [])

    useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current)
    }, [])

    /** Set the box from code. The query follows at once: nobody is typing. */
    const setValue = useCallback((next: string) => {
        setValueState(next)
        schedule(next, 0)
    }, [schedule])

    const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
        const next = event.target.value
        setValueState(next)
        // Emptying the box clears the results at once.
        if (!composingRef.current) schedule(next, next.trim() ? delay : 0)
    }, [delay, schedule])

    const onCompositionStart = useCallback(() => {
        composingRef.current = true
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = null
    }, [])

    const onCompositionEnd = useCallback((event: { currentTarget: HTMLInputElement }) => {
        composingRef.current = false
        schedule(event.currentTarget.value, delay)
    }, [delay, schedule])

    return {
        value,
        query,
        setValue,
        inputProps: { value, onChange, onCompositionStart, onCompositionEnd },
    }
}
