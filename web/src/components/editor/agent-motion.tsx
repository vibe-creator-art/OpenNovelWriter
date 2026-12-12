'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Matches the transition of `.agent-collapse` in globals.css. */
const COLLAPSE_MS = 220

type CollapsePhase = 'closed' | 'mounting' | 'opening' | 'open' | 'closing'

/**
 * A region that opens and closes by height. While closed its children are not mounted, so folded
 * work in a long conversation costs nothing. `appear` makes it grow in when it first mounts open.
 */
export function Collapse({ open, appear = false, id, className, children }: {
    open: boolean
    appear?: boolean
    id?: string
    className?: string
    children: ReactNode
}) {
    const [state, setState] = useState<{ open: boolean; phase: CollapsePhase }>(() => ({
        open,
        phase: open ? (appear ? 'mounting' : 'open') : 'closed',
    }))
    if (state.open !== open) {
        setState({
            open,
            phase: open
                ? (state.phase === 'closed' ? 'mounting' : 'opening')
                : (state.phase === 'closed' ? 'closed' : 'closing'),
        })
    }
    const { phase } = state

    useEffect(() => {
        const settle = (from: CollapsePhase, to: CollapsePhase) => () => {
            setState((current) => current.phase === from ? { ...current, phase: to } : current)
        }
        if (phase === 'mounting') {
            // Painted closed once, so the opening has something to move from.
            const frame = requestAnimationFrame(settle('mounting', 'opening'))
            return () => cancelAnimationFrame(frame)
        }
        if (phase === 'opening' || phase === 'closing') {
            const timer = setTimeout(settle(phase, phase === 'opening' ? 'open' : 'closed'), COLLAPSE_MS)
            return () => clearTimeout(timer)
        }
    }, [phase])

    if (phase === 'closed') return null
    return (
        <div
            id={id}
            className={cn('agent-collapse', className)}
            data-open={phase === 'opening' || phase === 'open'}
            data-settled={phase === 'open' ? true : undefined}
        >
            <div>{children}</div>
        </div>
    )
}

export type PresenceEntry<T> = { key: string; item: T; leaving: boolean }

/**
 * A list whose removed items stay for a moment, marked `leaving`, so they can close before they
 * go. Items keep the order they are given in; a leaving one holds its place. When `scope`
 * changes the list is another list altogether, and nothing from the old one lingers.
 */
export function usePresenceList<T>(items: T[], getKey: (item: T) => string, scope = '', duration = COLLAPSE_MS): PresenceEntry<T>[] {
    const fresh = () => items.map((item) => ({ key: getKey(item), item, leaving: false }))
    const [state, setState] = useState<{ scope: string; entries: PresenceEntry<T>[] }>(() => ({ scope, entries: fresh() }))
    let entries = state.entries
    if (state.scope !== scope) {
        entries = fresh()
        setState({ scope, entries })
    } else {
        const present = entries.filter((entry) => !entry.leaving)
        const changed = present.length !== items.length || items.some((item, index) => present[index].item !== item || present[index].key !== getKey(item))
        if (changed) {
            const keys = new Set(items.map(getKey))
            const next = fresh()
            entries.forEach((entry, index) => {
                if (!keys.has(entry.key)) next.splice(Math.min(index, next.length), 0, { ...entry, leaving: true })
            })
            entries = next
            setState({ scope, entries })
        }
    }
    const leaving = entries.filter((entry) => entry.leaving).map((entry) => entry.key).join('\n')

    useEffect(() => {
        if (!leaving) return
        const timer = setTimeout(() => setState((current) => ({ ...current, entries: current.entries.filter((entry) => !entry.leaving) })), duration)
        return () => clearTimeout(timer)
    }, [leaving, duration])

    return entries
}
