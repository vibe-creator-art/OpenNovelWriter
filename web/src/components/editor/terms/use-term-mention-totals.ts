import { useEffect, useState } from 'react'
import type { Chapter } from '@/lib/api'
import type { TermEntry } from '@/components/editor/terms/types'
import {
    createTermMentionCounter,
    type TermMentionCountRun,
    type TermMentionTotals,
} from '@/components/editor/terms/term-mention-totals'

// Counting waits for typing to pause, then works in slices short enough to leave the page responsive.
const SETTLE_MS = 300
const SLICE_MS = 8

/**
 * Each active term's mentions in the whole manuscript, for the term list. Counted in the background,
 * never while rendering: null until the first count is done, then the last count while a newer one runs.
 * Nothing is counted while `enabled` is false.
 */
export function useTermMentionTotals(
    entries: TermEntry[],
    chapters: Chapter[],
    enabled: boolean,
): TermMentionTotals | null {
    const [counter] = useState(createTermMentionCounter)
    const [totals, setTotals] = useState<TermMentionTotals | null>(null)

    useEffect(() => {
        if (!enabled) return

        let run: TermMentionCountRun | null = null
        const work = () => {
            run ??= counter.begin(entries, chapters)
            const deadline = performance.now() + SLICE_MS
            const result = run.step(() => performance.now() >= deadline)
            if (result) setTotals(result)
            else timer = setTimeout(work, 0)
        }
        let timer = setTimeout(work, SETTLE_MS)

        return () => clearTimeout(timer)
    }, [chapters, counter, enabled, entries])

    return totals
}
