import { createRequire } from 'module'
import type { Chapter, PrismaClient } from '@/generated/prisma/client'

const require = createRequire(import.meta.url)

type ChapterContentUpdateResult = {
    chapter: Chapter
    /** The stored content this write replaced. */
    previousContent: string
    delta: number
    endingWordCount: number
    /** Agent changes that lost to the author's edit of the same blocks (only with `baseContent`). */
    dropped: DroppedAgentChange[]
}

/**
 * An Agent change a merge left out: `afterHtml` is what Agent had written, at blocks `[start, end)`
 * of `previousContent` (equal for a removal, which stood in front of block `start`), and
 * `beforeHtml` what it had replaced.
 */
export type DroppedAgentChange = { beforeHtml: string; afterHtml: string; start: number; end: number }

const implementation = require('./manuscript-word-count.cjs') as {
    calculateManuscriptWordCount: (content: string) => number
    getLocalDateKey: (date?: Date) => string
    getNovelTotalWordCount: (db: unknown, novelId: string) => Promise<number>
    recordNovelWritingDelta: (db: unknown, novelId: string, delta: number, dateKey?: string) => Promise<number>
    updateChapterContentWithStats: (
        prisma: PrismaClient,
        chapterId: string,
        content: string,
        options?: { recordStats?: boolean; dateKey?: string; baseContent?: string }
    ) => Promise<ChapterContentUpdateResult>
}

export const calculateManuscriptWordCount = implementation.calculateManuscriptWordCount
export const getLocalDateKey = implementation.getLocalDateKey
export const getNovelTotalWordCount = implementation.getNovelTotalWordCount
export const recordNovelWritingDelta = implementation.recordNovelWritingDelta
export const updateChapterContentWithStats = implementation.updateChapterContentWithStats
