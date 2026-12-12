import type { Chapter } from '@/lib/api'
import type { TermEntry } from '@/components/editor/terms/types'
import { htmlToText } from '@/lib/html-to-text'
import {
    buildMentionRegex,
    countMentionsInText,
    getMentionPhrasesFromTitleAndAliases,
} from '@/components/editor/terms/term-mentions-utils'

/** Each active term's mentions in the whole manuscript, by term id. */
export type TermMentionTotals = ReadonlyMap<string, number>

/** One count of the manuscript, done a slice at a time. */
export type TermMentionCountRun = {
    /** Counts until `shouldYield` returns true; gives the totals once every chapter is done, else null. */
    step: (shouldYield: () => boolean) => TermMentionTotals | null
}

/** A chapter as last counted: its plain text and how often each term pattern occurs in it. */
type ChapterScan = {
    content: string
    text: string
    countBySource: Map<string, number>
}

function sameTotals(a: TermMentionTotals, b: TermMentionTotals) {
    if (a.size !== b.size) return false
    for (const [id, count] of a) {
        if (b.get(id) !== count) return false
    }
    return true
}

/**
 * Counts every active term in the manuscript the way the term panel does, one pattern per term.
 * It keeps each chapter's text and counts, so after an edit only the changed chapter, or the
 * changed term, is searched again.
 */
export function createTermMentionCounter() {
    const scans = new Map<string, ChapterScan>()
    let lastTotals: TermMentionTotals | null = null
    let passes = 0

    const begin = (entries: TermEntry[], chapters: Chapter[]): TermMentionCountRun => {
        const chapterIds = new Set(chapters.map((chapter) => chapter.id))
        for (const id of scans.keys()) {
            if (!chapterIds.has(id)) scans.delete(id)
        }

        // Terms with the same names share a pattern, and so a search.
        const patterns = new Map<string, RegExp>()
        const sourceByEntryId = new Map<string, string | null>()
        for (const entry of entries) {
            if (entry.archived) continue
            const regex = buildMentionRegex(getMentionPhrasesFromTitleAndAliases(entry.title, entry.aliases))
            if (regex && !patterns.has(regex.source)) patterns.set(regex.source, regex)
            sourceByEntryId.set(entry.id, regex?.source ?? null)
        }
        const regexes = [...patterns.values()]
        const sumBySource = new Map(regexes.map((regex) => [regex.source, 0]))

        // Where the run stands, kept between slices.
        let chapterIndex = 0
        let regexIndex = 0

        const finish = () => {
            const totals = new Map<string, number>()
            for (const [id, source] of sourceByEntryId) {
                totals.set(id, source ? sumBySource.get(source) ?? 0 : 0)
            }
            // The same numbers keep the same map, so the list does not render again for nothing.
            if (!lastTotals || !sameTotals(lastTotals, totals)) lastTotals = totals
            return lastTotals
        }

        const step = (shouldYield: () => boolean) => {
            while (chapterIndex < chapters.length) {
                const chapter = chapters[chapterIndex]
                let scan = scans.get(chapter.id)
                if (!scan || scan.content !== chapter.content) {
                    scan = { content: chapter.content, text: htmlToText(chapter.content), countBySource: new Map() }
                    scans.set(chapter.id, scan)
                    if (shouldYield()) return null
                }

                while (regexIndex < regexes.length) {
                    const regex = regexes[regexIndex]
                    regexIndex += 1
                    const cached = scan.countBySource.get(regex.source)
                    const count = cached ?? countMentionsInText(scan.text, regex)
                    sumBySource.set(regex.source, (sumBySource.get(regex.source) ?? 0) + count)
                    if (cached !== undefined) continue

                    scan.countBySource.set(regex.source, count)
                    passes += 1
                    if (shouldYield()) return null
                }

                // Counts for names no term uses any more.
                for (const source of scan.countBySource.keys()) {
                    if (!patterns.has(source)) scan.countBySource.delete(source)
                }
                chapterIndex += 1
                regexIndex = 0
            }
            return finish()
        }

        return { step }
    }

    return {
        /** Starts a count of these terms over these chapters; chapters no longer there leave the cache. */
        begin,
        /** How many times a chapter's text has been searched with one pattern; tests read it to see what the cache spared. */
        get passes() {
            return passes
        },
    }
}
