import { useEffect } from 'react'
import { ApiError } from '@/lib/api'

/** The server's message for a failed request, else the fallback. */
export function errorMessage(error: unknown, fallback: string) {
    if (error instanceof ApiError || error instanceof Error) return error.message || fallback
    return fallback
}

/** A positive whole number typed into a field; null when empty or not a number. */
export function parsePositive(value: string) {
    const number = Number(value)
    return value.trim() && Number.isFinite(number) && number > 0 ? Math.floor(number) : null
}

/**
 * Tells the settings dialog whether a tab holds unsaved edits, so it can ask before they are
 * dropped by switching tabs or closing. Unmounting clears the flag.
 */
export function useReportDirty(dirty: boolean, onDirtyChange: ((dirty: boolean) => void) | undefined) {
    useEffect(() => {
        onDirtyChange?.(dirty)
    }, [dirty, onDirtyChange])
    useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
}
