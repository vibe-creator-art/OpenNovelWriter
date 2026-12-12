import { createRequire } from 'node:module'

import type { PrismaClient } from '@/generated/prisma/client'

const require = createRequire(import.meta.url)

type RetrievalDatabase = PrismaClient | Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]

const implementation = require('./chapter-retrieval-index.cjs') as {
    chapterHtmlToRetrievalText: (html: string) => string
    hashRetrievalText: (text: string) => string
    syncChapterRetrievalIndex: (
        db: RetrievalDatabase,
        input: { chapterId: string; novelId: string; content: string }
    ) => Promise<unknown>
    syncNovelChapterRetrievalIndexes: (
        db: RetrievalDatabase,
        novelId: string
    ) => Promise<{ chapterCount: number; updated: number }>
}

export const chapterHtmlToRetrievalText = implementation.chapterHtmlToRetrievalText
export const hashRetrievalText = implementation.hashRetrievalText
export const syncChapterRetrievalIndex = implementation.syncChapterRetrievalIndex
export const syncNovelChapterRetrievalIndexes = implementation.syncNovelChapterRetrievalIndexes
