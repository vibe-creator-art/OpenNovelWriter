import type { Chapter } from '@/lib/api'
import { htmlToText } from '@/lib/html-to-text'
import {
    buildMentionRegex,
    countMentionsInText,
    findMentionsInText,
    getMentionPhrasesFromTitleAndAliases,
    type TextMentionMatch,
} from '@/components/editor/terms/term-mentions-utils'

export type ManuscriptMention = {
    before: string
    match: string
    after: string
    prefixEllipsis: boolean
    suffixEllipsis: boolean
}

export type ManuscriptMentionGroup = {
    chapterId: string
    chapterIndex: number
    chapterTitle: string
    count: number
    mentions: ManuscriptMention[]
}

export type SummaryMentionChapter = {
    chapterId: string
    chapterIndex: number
    chapterTitle: string
    summary: string
    matches: TextMentionMatch[]
    count: number
}

export type ChapterMentionCount = {
    chapterId: string
    /** 1-based position of the chapter in reading order. */
    number: number
    title: string
    actNumber: number
    count: number
}

export type ManuscriptMentionCounts = { totalCount: number; chapters: ChapterMentionCount[] }

function sortChapters(chapters: Chapter[]) {
    return [...chapters].sort((a, b) => a.actNumber - b.actNumber || a.order - b.order)
}

/** How often the term occurs in each chapter, every chapter in reading order, those without it at 0. */
export function scanEntryChapterMentionCounts(
    entryTitle: string,
    entryAliases: string | undefined,
    chapters: Chapter[],
): ManuscriptMentionCounts {
    const regex = buildMentionRegex(getMentionPhrasesFromTitleAndAliases(entryTitle, entryAliases))
    let totalCount = 0

    const counts = sortChapters(chapters).map((chapter, index): ChapterMentionCount => {
        const text = regex ? htmlToText(chapter.content) : ''
        const count = regex && text ? countMentionsInText(text, regex) : 0
        totalCount += count
        return { chapterId: chapter.id, number: index + 1, title: chapter.title, actNumber: chapter.actNumber, count }
    })

    return { totalCount, chapters: counts }
}

export function scanEntryManuscriptMentions(
    entryTitle: string,
    entryAliases: string | undefined,
    chapters: Chapter[],
    options?: { includeSnippets?: boolean; snippetRadius?: number }
) {
    const includeSnippets = options?.includeSnippets ?? false
    const snippetRadius = options?.snippetRadius ?? 80

    const phrases = getMentionPhrasesFromTitleAndAliases(entryTitle, entryAliases)
    const regex = buildMentionRegex(phrases)
    if (!regex) {
        return { totalCount: 0, groups: [] as ManuscriptMentionGroup[] }
    }

    const groups: ManuscriptMentionGroup[] = []
    let totalCount = 0

    for (const [chapterIndex, chapter] of sortChapters(chapters).entries()) {
        const text = htmlToText(chapter.content)
        if (!text) continue

        const matches = findMentionsInText(text, regex)
        totalCount += matches.length
        if (!includeSnippets || matches.length === 0) continue

        const mentions: ManuscriptMention[] = matches.map((match) => {
            const startSnippet = Math.max(0, match.start - snippetRadius)
            const endSnippet = Math.min(text.length, match.end + snippetRadius)
            return {
                before: text.slice(startSnippet, match.start).replace(/\s+/g, ' '),
                match: text.slice(match.start, match.end).replace(/\s+/g, ' '),
                after: text.slice(match.end, endSnippet).replace(/\s+/g, ' '),
                prefixEllipsis: startSnippet > 0,
                suffixEllipsis: endSnippet < text.length,
            }
        })

        groups.push({
            chapterId: chapter.id,
            chapterIndex: chapterIndex + 1,
            chapterTitle: chapter.title,
            count: mentions.length,
            mentions,
        })
    }

    return { totalCount, groups }
}

export function scanEntrySummaryMentionChapters(
    entryTitle: string,
    entryAliases: string | undefined,
    chapters: Chapter[],
) {
    const phrases = getMentionPhrasesFromTitleAndAliases(entryTitle, entryAliases)
    const regex = buildMentionRegex(phrases)
    if (!regex) {
        return { totalCount: 0, chapters: [] as SummaryMentionChapter[] }
    }

    const summaryMentions: SummaryMentionChapter[] = []
    let totalCount = 0

    for (const [chapterIndex, chapter] of sortChapters(chapters).entries()) {
        const summary = (chapter.summary ?? '').trim()
        if (!summary) continue

        const matches = findMentionsInText(summary, regex)
        if (matches.length === 0) continue

        totalCount += matches.length
        summaryMentions.push({
            chapterId: chapter.id,
            chapterIndex: chapterIndex + 1,
            chapterTitle: chapter.title,
            summary,
            matches,
            count: matches.length,
        })
    }

    return { totalCount, chapters: summaryMentions }
}
