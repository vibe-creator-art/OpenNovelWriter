import { htmlToText } from '@/lib/html-to-text'
import type { Chapter, NovelWritingDay } from '@/lib/api'
import {
    buildTermMentionMatcher,
    findMentionsInText,
    toMentionPhraseKey,
} from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'

/** One chapter of the manuscript, in reading order. */
export type TimelineChapter = {
    id: string
    title: string
    /** 1-based position of the chapter in the manuscript; its timeline index is one less. */
    number: number
    actNumber: number
    text: string
}

/** How often each term is named, in all and chapter by chapter (indexes follow the timeline). */
export type MentionMatrix = {
    totalByTermId: Map<string, number>
    chapterCountsByTermId: Map<string, number[]>
}

/** Chapters in reading order: by act, then by their order in it. */
export function sortChapters(chapters: Chapter[]) {
    return chapters.slice().sort((a, b) => a.actNumber - b.actNumber || a.order - b.order)
}

export function buildTimeline(chapters: Chapter[]): TimelineChapter[] {
    return sortChapters(chapters).map((chapter, index) => ({
        id: chapter.id,
        title: chapter.title,
        number: index + 1,
        actNumber: chapter.actNumber,
        text: htmlToText(chapter.content),
    }))
}

export function buildMentionMatrix(entries: TermEntry[], timeline: TimelineChapter[]): MentionMatrix {
    const totalByTermId = new Map<string, number>()
    const chapterCountsByTermId = new Map<string, number[]>()
    for (const entry of entries) chapterCountsByTermId.set(entry.id, new Array(timeline.length).fill(0))
    const matcher = buildTermMentionMatcher(entries)
    if (!matcher.regex) return { totalByTermId, chapterCountsByTermId }

    timeline.forEach((chapter, chapterIndex) => {
        const matches = findMentionsInText(chapter.text, new RegExp(matcher.regex!.source, matcher.regex!.flags))
        for (const match of matches) {
            const token = matcher.tokenByPhraseKey.get(toMentionPhraseKey(match.text))
            if (!token) continue
            totalByTermId.set(token.termId, (totalByTermId.get(token.termId) ?? 0) + 1)
            const counts = chapterCountsByTermId.get(token.termId)
            if (counts) counts[chapterIndex] += 1
        }
    })
    return { totalByTermId, chapterCountsByTermId }
}

export function shiftDateKey(dateKey: string, deltaDays: number) {
    const [year, month, day] = dateKey.split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, day + deltaDays)).toISOString().slice(0, 10)
}

/** Net change and writing days over the `length` days ending today (by the server's date). */
export function recentWindow(days: NovelWritingDay[], todayDateKey: string, length: number) {
    const fromKey = shiftDateKey(todayDateKey, -(length - 1))
    let net = 0
    let activeDays = 0
    for (const day of days) {
        if (day.dateKey < fromKey || day.dateKey > todayDateKey) continue
        net += day.netWordCount
        if (day.netWordCount !== 0) activeDays += 1
    }
    return { net, activeDays }
}

/**
 * Runs of days in a row on which the manuscript changed. The current run ends today, or yesterday
 * when nothing was written yet today, so a streak is not lost before the day is over.
 */
export function writingStreaks(days: NovelWritingDay[], todayDateKey: string) {
    const written = new Set(days.filter((day) => day.netWordCount !== 0).map((day) => day.dateKey))
    let current = 0
    let cursor = written.has(todayDateKey) ? todayDateKey : shiftDateKey(todayDateKey, -1)
    while (written.has(cursor)) {
        current += 1
        cursor = shiftDateKey(cursor, -1)
    }
    let longest = 0
    for (const dateKey of written) {
        if (written.has(shiftDateKey(dateKey, -1))) continue
        let length = 1
        while (written.has(shiftDateKey(dateKey, length))) length += 1
        longest = Math.max(longest, length)
    }
    return { current, longest }
}
