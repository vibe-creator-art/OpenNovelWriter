import { createRequire } from 'node:module'

import type { PrismaClient } from '@/generated/prisma/client'
import { pickChapterExcerpts, type ChapterExcerpt } from '@/lib/server/chapter-excerpt'
import { syncNovelChapterRetrievalIndexes } from '@/lib/server/chapter-retrieval-index'
import { getModelPurposeKey } from '@/lib/server/model-purposes'
import {
    getRetrievalCandidateLimit,
    rankBm25WithWeights,
    rankVectors,
    reciprocalRankFusion,
    type RankedItem,
} from '@/lib/server/retrieval-algorithms'
import {
    createEmbeddings,
    loadRetrievalModel,
    rerankDocuments,
} from '@/lib/server/retrieval-models'
import {
    syncNovelStoryRetrievalIndexes,
    type StoryRetrievalSourceKind,
} from '@/lib/server/story-retrieval-index'

const require = createRequire(import.meta.url)
const { buildNovelWorkspaceChapterFile } = require('./novel-workspace-projection.cjs') as {
    buildNovelWorkspaceChapterFile: (chapter: {
        id: string
        title: string
        language: string | null
        summary: string | null
        content: string
    }) => { markdown: string; firstProseLine: number }
}

const DEFAULT_TOP_K = 10
const MIN_TOP_K = 1
const MAX_TOP_K = 50
const EMBEDDING_BATCH_SIZE = 32

type ChapterEmbeddingStatus = 'fresh' | 'stale' | 'missing' | 'error'

type ChapterRetrievalStatus = {
    chapterId: string
    status: ChapterEmbeddingStatus
    embeddedAt: string | null
    error: string | null
}

type HybridChapterSearchResult = {
    chapterId: string
    chapterTitle: string
    chapterOrder: number
    actNumber: number
    /** From the chapter's file in the Agent's workspace. */
    excerpts: ChapterExcerpt[]
    embeddingStatus: ChapterEmbeddingStatus
    scores: {
        bm25: number | null
        vector: number | null
        fusion: number | null
        reranker: number | null
    }
}

export function normalizeRetrievalTopK(value: unknown, fallback = DEFAULT_TOP_K) {
    const parsed = typeof value === 'number' ? value : Number(value)
    if (!Number.isInteger(parsed)) return fallback
    return Math.max(MIN_TOP_K, Math.min(MAX_TOP_K, parsed))
}

function parseVector(value: string | null) {
    if (!value) return null
    try {
        const parsed = JSON.parse(value) as unknown
        if (!Array.isArray(parsed) || parsed.length === 0) return null
        if (parsed.some((item) => typeof item !== 'number' || !Number.isFinite(item))) return null
        return parsed as number[]
    } catch {
        return null
    }
}

/**
 * State of an index row's vector. `expectedModelKey` is the embedding model's key when the novel uses
 * embedding, else null. A vector made by another model, or from older text, is stale. The last
 * update's error shows until an update succeeds. `embeddingHash` is written together with the vector
 * and never without it, so it tells whether there is one without reading the vector itself.
 */
export function getEmbeddingStatus(
    index: {
        contentHash: string
        embeddingHash: string | null
        embeddingModelKey: string | null
        embeddingError: string | null
    },
    expectedModelKey: string | null
): ChapterEmbeddingStatus {
    if (!expectedModelKey) return 'missing'
    if (index.embeddingError) return 'error'
    if (!index.embeddingHash) return 'missing'
    return index.embeddingModelKey === expectedModelKey && index.embeddingHash === index.contentHash ? 'fresh' : 'stale'
}

/** What getEmbeddingStatus reads of an index row: everything but the vector. */
export const EMBEDDING_STATUS_SELECT = {
    contentHash: true,
    embeddingHash: true,
    embeddingModelKey: true,
    embeddingError: true,
} as const

/** The embedding model's key when the novel uses embedding: what its index rows should have been made with. */
async function getExpectedEmbeddingModelKey(
    prisma: PrismaClient,
    ownerId: string,
    novel: { retrievalEmbeddingEnabled: boolean }
) {
    return novel.retrievalEmbeddingEnabled ? getModelPurposeKey(prisma, ownerId, 'embedding') : null
}

/** What each chapter's file says about a query. The files are built here the way the workspace writes them, so the lines match. */
async function quoteChapters(
    prisma: PrismaClient,
    novel: { id: string; language: string | null },
    chapterIds: string[],
    tokenWeights: Map<string, number>
) {
    const chapters = await prisma.chapter.findMany({
        where: { id: { in: chapterIds }, novelId: novel.id },
        select: { id: true, title: true, summary: true, content: true },
    })
    return new Map(chapters.map((chapter) => [
        chapter.id,
        pickChapterExcerpts(buildNovelWorkspaceChapterFile({ ...chapter, language: novel.language }), tokenWeights),
    ]))
}

export async function getNovelRetrievalStatus(
    prisma: PrismaClient,
    input: { ownerId: string; novelId: string }
) {
    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: {
            id: true,
            retrievalEmbeddingEnabled: true,
        },
    })
    if (!novel) throw new Error('Novel not found.')

    await Promise.all([
        syncNovelChapterRetrievalIndexes(prisma, novel.id),
        syncNovelStoryRetrievalIndexes(prisma, novel.id),
    ])
    const [indexes, storyIndexes] = await Promise.all([
        prisma.chapterRetrievalIndex.findMany({
            where: { novelId: novel.id },
            select: { chapterId: true, embeddingUpdatedAt: true, ...EMBEDDING_STATUS_SELECT },
        }),
        prisma.storyRetrievalIndex.findMany({
            where: { novelId: novel.id },
            select: { sourceKind: true, ...EMBEDDING_STATUS_SELECT },
        }),
    ])
    const expectedModelKey = await getExpectedEmbeddingModelKey(prisma, input.ownerId, novel)
    const statuses: ChapterRetrievalStatus[] = indexes.map((index) => {
        const status = getEmbeddingStatus(index, expectedModelKey)
        return {
            chapterId: index.chapterId,
            status,
            embeddedAt: index.embeddingUpdatedAt?.toISOString() ?? null,
            error: status === 'error' ? index.embeddingError ?? null : null,
        }
    })
    const counts: Record<ChapterEmbeddingStatus, number> = { fresh: 0, stale: 0, missing: 0, error: 0 }
    statuses.forEach((item) => { counts[item.status] += 1 })
    const emptyCounts = (): Record<ChapterEmbeddingStatus, number> => ({ fresh: 0, stale: 0, missing: 0, error: 0 })
    const storyStateCounts: Record<StoryRetrievalSourceKind, Record<ChapterEmbeddingStatus, number>> = {
        ENTITY: emptyCounts(),
        FACT: emptyCounts(),
        EPISODE: emptyCounts(),
    }
    storyIndexes.forEach((index) => {
        const sourceCounts = storyStateCounts[index.sourceKind as StoryRetrievalSourceKind]
        if (!sourceCounts) return
        sourceCounts[getEmbeddingStatus(index, expectedModelKey)] += 1
    })

    return {
        embeddingEnabled: novel.retrievalEmbeddingEnabled,
        cachedCount: indexes.filter((index) => Boolean(index.embeddingHash)).length,
        statuses,
        counts,
        storyStateCounts,
    }
}

/**
 * Story State records and chapters that cannot be found by meaning: `missing` have no vector, `failed`
 * had their last attempt fail. Rows with a vector of older text or another model are not counted: the
 * search still uses them or the next update replaces them. Null when the novel does not use embedding.
 */
export async function countNovelEmbeddingGaps(
    prisma: PrismaClient,
    input: { ownerId: string; novelId: string }
): Promise<{ missing: number; failed: number } | null> {
    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: { retrievalEmbeddingEnabled: true },
    })
    if (!novel?.retrievalEmbeddingEnabled) return null
    const missing = { novelId: input.novelId, embeddingHash: null, embeddingError: null }
    const failed = { novelId: input.novelId, embeddingError: { not: null } }
    const [storyMissing, chapterMissing, storyFailed, chapterFailed] = await Promise.all([
        prisma.storyRetrievalIndex.count({ where: missing }),
        prisma.chapterRetrievalIndex.count({ where: missing }),
        prisma.storyRetrievalIndex.count({ where: failed }),
        prisma.chapterRetrievalIndex.count({ where: failed }),
    ])
    return { missing: storyMissing + chapterMissing, failed: storyFailed + chapterFailed }
}

export async function updateNovelChapterEmbeddings(
    prisma: PrismaClient,
    input: {
        ownerId: string
        novelId: string
        /** This chapter only, even when its vector is fresh: the write page's button for one chapter. */
        chapterId?: string | null
        /** These chapters only, and of them only those whose vector is not fresh. */
        chapterIds?: string[]
        signal?: AbortSignal
    }
) {
    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: {
            id: true,
            retrievalEmbeddingEnabled: true,
        },
    })
    if (!novel) throw new Error('Novel not found.')
    if (!novel.retrievalEmbeddingEnabled) {
        throw new Error('Embedding retrieval is not enabled for this novel.')
    }

    const model = await loadRetrievalModel(prisma, input.ownerId, 'embedding')
    const usedModel = { connectionId: model.connectionId, modelId: model.modelId }
    await syncNovelChapterRetrievalIndexes(prisma, novel.id)

    const indexes = await prisma.chapterRetrievalIndex.findMany({
        where: {
            novelId: novel.id,
            ...(input.chapterId
                ? { chapterId: input.chapterId }
                : input.chapterIds ? { chapterId: { in: input.chapterIds } } : {}),
        },
        select: { chapterId: true, searchText: true, ...EMBEDDING_STATUS_SELECT },
        orderBy: { chapterId: 'asc' },
    })
    if (input.chapterId && indexes.length === 0) {
        const chapter = await prisma.chapter.findFirst({
            where: { id: input.chapterId, novelId: novel.id },
            select: { id: true },
        })
        if (!chapter) throw new Error('Chapter not found.')
        return { updated: 0, skipped: 1, ...usedModel }
    }

    const indexesToUpdate = input.chapterId
        ? indexes
        : indexes.filter((index) => getEmbeddingStatus(index, model.modelKey) !== 'fresh')

    let updated = 0
    for (let offset = 0; offset < indexesToUpdate.length; offset += EMBEDDING_BATCH_SIZE) {
        const batch = indexesToUpdate.slice(offset, offset + EMBEDDING_BATCH_SIZE)
        try {
            const vectors = await createEmbeddings(
                model,
                batch.map((index) => index.searchText),
                input.signal
            )
            await prisma.$transaction(
                batch.map((index, batchIndex) => {
                    const vector = vectors[batchIndex]
                    return prisma.chapterRetrievalIndex.update({
                        where: { chapterId: index.chapterId },
                        data: {
                            embeddingJson: JSON.stringify(vector),
                            embeddingHash: index.contentHash,
                            embeddingModelKey: model.modelKey,
                            embeddingDimensions: vector.length,
                            embeddingError: null,
                            embeddingUpdatedAt: new Date(),
                        },
                    })
                })
            )
            updated += batch.length
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Embedding update failed.'
            await prisma.chapterRetrievalIndex.updateMany({
                where: { chapterId: { in: batch.map((index) => index.chapterId) } },
                data: { embeddingError: message },
            })
            throw error
        }
    }

    return {
        updated,
        skipped: indexes.length - indexesToUpdate.length,
        ...usedModel,
    }
}

function scoreById(ranking: RankedItem[]) {
    return new Map(ranking.map((item) => [item.id, item.score]))
}

export async function searchNovelChapters(
    prisma: PrismaClient,
    /** `chapterIds`: look only in these chapters. */
    input: { ownerId: string; novelId: string; query: string; topK?: number; chapterIds?: string[]; signal?: AbortSignal }
) {
    const query = input.query.trim()
    if (!query) throw new Error('Query is required.')

    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: {
            id: true,
            language: true,
            retrievalTopK: true,
            retrievalEmbeddingEnabled: true,
            retrievalRerankerEnabled: true,
        },
    })
    if (!novel) throw new Error('Novel not found.')

    const topK = normalizeRetrievalTopK(input.topK, novel.retrievalTopK)
    const candidateLimit = getRetrievalCandidateLimit(topK)
    await syncNovelChapterRetrievalIndexes(prisma, novel.id)

    const indexes = await prisma.chapterRetrievalIndex.findMany({
        where: { novelId: novel.id, searchText: { not: '' }, ...(input.chapterIds ? { chapterId: { in: input.chapterIds } } : {}) },
        include: {
            chapter: {
                select: { title: true, summary: true, order: true, actNumber: true },
            },
        },
    })

    // A summary names what happens in words the prose often does not use. It counts here only: vectors are
    // of the prose alone, so editing a summary leaves them fresh.
    const { ranking: bm25Ranking, tokenWeights } = rankBm25WithWeights(
        query,
        indexes.map((index) => ({
            id: index.chapterId,
            text: [index.chapter.title, index.chapter.summary, index.searchText].join('\n'),
        })),
        candidateLimit
    )
    let vectorRanking: RankedItem[] = []
    const warnings: string[] = []

    if (novel.retrievalEmbeddingEnabled) {
        try {
            const model = await loadRetrievalModel(prisma, input.ownerId, 'embedding')
            // Vectors of older text still help; vectors of another model are not comparable.
            const vectorDocuments = indexes.flatMap((index) => {
                if (index.embeddingModelKey !== model.modelKey) return []
                const vector = parseVector(index.embeddingJson)
                return vector ? [{ id: index.chapterId, vector }] : []
            })
            if (vectorDocuments.length > 0) {
                const [queryVector] = await createEmbeddings(model, [query], input.signal)
                vectorRanking = rankVectors(queryVector, vectorDocuments, candidateLimit)
            }
        } catch (error) {
            warnings.push(`Embedding retrieval was skipped: ${error instanceof Error ? error.message : 'provider error'}`)
        }
    }

    const fusedRanking = vectorRanking.length > 0
        ? reciprocalRankFusion([bm25Ranking, vectorRanking], candidateLimit)
        : bm25Ranking.slice(0, candidateLimit)
    const indexesByChapterId = new Map(indexes.map((index) => [index.chapterId, index]))
    const rerank = novel.retrievalRerankerEnabled && fusedRanking.length > 0
    const excerptsByChapterId = await quoteChapters(
        prisma,
        novel,
        fusedRanking.slice(0, rerank ? fusedRanking.length : topK).map((item) => item.id),
        tokenWeights
    )
    let finalRanking = fusedRanking
    const rerankerScores = new Map<string, number>()
    let rerankerUsed = false

    if (rerank) {
        try {
            const model = await loadRetrievalModel(prisma, input.ownerId, 'reranker')
            const candidates = fusedRanking
                .map((item) => indexesByChapterId.get(item.id))
                .filter((index): index is NonNullable<typeof index> => Boolean(index))
            const reranked = await rerankDocuments(model, {
                query,
                // Whole chapters take several times as long to rerank and do not rank better.
                documents: candidates.map((index) => [
                    index.chapter.title,
                    index.chapter.summary,
                    ...(excerptsByChapterId.get(index.chapterId) ?? []).map((excerpt) => excerpt.text),
                ].filter(Boolean).join('\n')),
                topN: candidates.length,
            }, input.signal)
            const rerankedIds = reranked.map((item) => candidates[item.index]?.chapterId).filter(Boolean) as string[]
            reranked.forEach((item) => {
                const chapterId = candidates[item.index]?.chapterId
                if (chapterId) rerankerScores.set(chapterId, item.score)
            })
            const returned = new Set(rerankedIds)
            const remainingIds = fusedRanking.map((item) => item.id).filter((id) => !returned.has(id))
            const fusionScores = scoreById(fusedRanking)
            finalRanking = [...rerankedIds, ...remainingIds].map((id, index) => ({
                id,
                rank: index + 1,
                score: rerankerScores.get(id) ?? fusionScores.get(id) ?? 0,
            }))
            rerankerUsed = rerankedIds.length > 0
        } catch (error) {
            warnings.push(`Reranking was skipped: ${error instanceof Error ? error.message : 'provider error'}`)
        }
    }

    const bm25Scores = scoreById(bm25Ranking)
    const vectorScores = scoreById(vectorRanking)
    const fusionScores = scoreById(fusedRanking)
    const expectedModelKey = await getExpectedEmbeddingModelKey(prisma, input.ownerId, novel)
    const results: HybridChapterSearchResult[] = finalRanking.slice(0, topK).flatMap((item) => {
        const index = indexesByChapterId.get(item.id)
        if (!index) return []
        return [{
            chapterId: index.chapterId,
            chapterTitle: index.chapter.title,
            chapterOrder: index.chapter.order,
            actNumber: index.chapter.actNumber,
            excerpts: excerptsByChapterId.get(index.chapterId) ?? [],
            embeddingStatus: getEmbeddingStatus(index, expectedModelKey),
            scores: {
                bm25: bm25Scores.get(index.chapterId) ?? null,
                vector: vectorScores.get(index.chapterId) ?? null,
                fusion: fusionScores.get(index.chapterId) ?? null,
                reranker: rerankerScores.get(index.chapterId) ?? null,
            },
        }]
    })

    return {
        query,
        topK,
        candidateLimit,
        modes: {
            bm25: true,
            embedding: novel.retrievalEmbeddingEnabled,
            reranker: novel.retrievalRerankerEnabled,
            embeddingUsed: vectorRanking.length > 0,
            rerankerUsed,
        },
        warnings,
        results,
    }
}
