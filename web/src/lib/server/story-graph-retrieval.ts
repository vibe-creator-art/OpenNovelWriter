import type { PrismaClient } from '@/generated/prisma/client'
import { isStoryEvent, storyFactHolds, storyFactPhase } from '@/lib/story-state-model'
import {
    getRetrievalCandidateLimit,
    rankBm25,
    rankVectors,
    reciprocalRankFusion,
    type RankedItem,
} from '@/lib/server/retrieval-algorithms'
import {
    EMBEDDING_STATUS_SELECT,
    getEmbeddingStatus,
    normalizeRetrievalTopK,
} from '@/lib/server/hybrid-retrieval'
import {
    createEmbeddings,
    loadRetrievalModel,
    rerankDocuments,
    type RetrievalModel,
} from '@/lib/server/retrieval-models'
import { slimStoryEntity, slimStoryFact } from '@/lib/server/story-shapes'
import { attachEpisodeSyncStatus } from '@/lib/server/story-state'
import { syncNovelStoryRetrievalIndexes } from '@/lib/server/story-retrieval-index'

const EMBEDDING_BATCH_SIZE = 32
const EXCERPT_CHARACTERS = 600
/** A search first embeds its candidates that lack a fresh vector, when there are no more than this many. */
const SEARCH_EMBEDDING_CATCH_UP_LIMIT = 64
/** How many of the best hits bring their neighbours in. */
const EXPANDED_HITS = 20
/** How many neighbours one hit brings in at most. */
const NEIGHBOURS_PER_HIT = 5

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

/** One hit of a Story State search, in the shape the Agent reads. */
export type StoryGraphSearchResult =
    | { kind: 'entity'; entity: ReturnType<typeof slimStoryEntity> }
    | { kind: 'fact'; fact: ReturnType<typeof slimStoryFact> }
    | {
          kind: 'episode'
          episode: {
              id: string
              sourceKind: string
              chapterId: string | null
              chapterTitle: string | null
              referenceMoment: { id: string; label: string } | null
              excerpt: string
          }
      }

function excerpt(value: string) {
    return value.length <= EXCERPT_CHARACTERS ? value : `${value.slice(0, EXCERPT_CHARACTERS)}…`
}

function scoreById(ranking: RankedItem[]) {
    return new Map(ranking.map((item) => [item.id, item.score]))
}

function errorMessage(error: unknown, fallback: string) {
    return error instanceof Error ? error.message : fallback
}

/**
 * Embeds index rows in batches of 32 and writes each batch as it comes back; `vectors` collects what
 * was made, by row id. A failed batch gets the error recorded on its rows and the error is thrown;
 * earlier batches stay written. A cancelled request records nothing. A row deleted meanwhile (the
 * ledger changed again) is skipped.
 */
async function embedStoryIndexes(
    prisma: PrismaClient,
    model: RetrievalModel,
    rows: Array<{ id: string; searchText: string; contentHash: string }>,
    vectors: Map<string, number[]>,
    signal?: AbortSignal
) {
    for (let offset = 0; offset < rows.length; offset += EMBEDDING_BATCH_SIZE) {
        const batch = rows.slice(offset, offset + EMBEDDING_BATCH_SIZE)
        try {
            const made = await createEmbeddings(model, batch.map((row) => row.searchText), signal)
            const embeddingUpdatedAt = new Date()
            await prisma.$transaction(batch.map((row, batchIndex) => prisma.storyRetrievalIndex.updateMany({
                where: { id: row.id },
                data: {
                    embeddingJson: JSON.stringify(made[batchIndex]),
                    embeddingHash: row.contentHash,
                    embeddingModelKey: model.modelKey,
                    embeddingDimensions: made[batchIndex].length,
                    embeddingError: null,
                    embeddingUpdatedAt,
                },
            })))
            batch.forEach((row, batchIndex) => vectors.set(row.id, made[batchIndex]))
        } catch (error) {
            if (signal?.aborted) throw error
            await prisma.storyRetrievalIndex.updateMany({
                where: { id: { in: batch.map((row) => row.id) } },
                data: { embeddingError: errorMessage(error, 'Embedding update failed.') },
            })
            throw error
        }
    }
}

/** Embeds every Story State row of the novel whose vector is not fresh. */
export async function updateNovelStoryEmbeddings(
    prisma: PrismaClient,
    input: { ownerId: string; novelId: string; signal?: AbortSignal }
) {
    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: { id: true, retrievalEmbeddingEnabled: true },
    })
    if (!novel) throw new Error('Novel not found.')
    if (!novel.retrievalEmbeddingEnabled) {
        throw new Error('Embedding retrieval is not enabled for this novel.')
    }
    const model = await loadRetrievalModel(prisma, input.ownerId, 'embedding')
    await syncNovelStoryRetrievalIndexes(prisma, novel.id)
    const indexes = await prisma.storyRetrievalIndex.findMany({
        where: { novelId: novel.id },
        select: { id: true, searchText: true, ...EMBEDDING_STATUS_SELECT },
        orderBy: { id: 'asc' },
    })
    const indexesToUpdate = indexes.filter((index) => getEmbeddingStatus(index, model.modelKey) !== 'fresh')
    const vectors = new Map<string, number[]>()
    await embedStoryIndexes(prisma, model, indexesToUpdate, vectors, input.signal)
    return {
        updated: vectors.size,
        skipped: indexes.length - indexesToUpdate.length,
        connectionId: model.connectionId,
        modelId: model.modelId,
    }
}

/**
 * The neighbours that the graph adds to a search: for each hit in turn, at most `limit` of its
 * neighbours, the most relevant to the query first and states that have ended only after the rest.
 * A neighbour taken for an earlier hit is not counted again. Ties go by id, so the choice never
 * depends on the order rows come out of the database.
 */
export function selectStoryNeighbours(input: {
    hits: string[]
    neighboursOf: (id: string) => string[]
    /** Relevance to the query by id; a missing id counts as not relevant at all. */
    relevance: Map<string, number>
    /** Ids of states that no longer hold. */
    ended: Set<string>
    limit?: number
}) {
    const limit = input.limit ?? NEIGHBOURS_PER_HIT
    const taken = new Set<string>()
    const selected: string[] = []
    for (const hit of input.hits) {
        const chosen = [...new Set(input.neighboursOf(hit))]
            .filter((id) => !taken.has(id))
            .sort((left, right) =>
                Number(input.ended.has(left)) - Number(input.ended.has(right))
                || (input.relevance.get(right) ?? 0) - (input.relevance.get(left) ?? 0)
                || left.localeCompare(right))
            .slice(0, limit)
        for (const id of chosen) {
            taken.add(id)
            selected.push(id)
        }
    }
    return selected
}

/**
 * Hybrid search over a novel's Story State: entities, facts and the sources that still count. Only
 * facts with a source are found. `atMomentId` keeps what is true then (states that hold at it, events
 * at or before it); without it everything is found, and states that have ended come after the rest of
 * the results. `afterMomentId` keeps what starts after that moment.
 */
export async function searchNovelStoryGraph(
    prisma: PrismaClient,
    input: {
        ownerId: string
        novelId: string
        query: string
        topK?: number
        atMomentId?: string | null
        afterMomentId?: string | null
        signal?: AbortSignal
    }
) {
    const query = input.query.trim()
    if (!query) throw new Error('Query is required.')
    const novel = await prisma.novel.findFirst({
        where: { id: input.novelId, ownerId: input.ownerId },
        select: {
            id: true,
            retrievalTopK: true,
            retrievalEmbeddingEnabled: true,
            retrievalAutoEmbedding: true,
            retrievalRerankerEnabled: true,
        },
    })
    if (!novel) throw new Error('Novel not found.')

    const momentIds = [input.atMomentId, input.afterMomentId].filter(Boolean) as string[]
    const moments = momentIds.length > 0
        ? await prisma.storyMoment.findMany({
              where: { novelId: novel.id, id: { in: momentIds } },
              select: { id: true, storyOrder: true },
          })
        : []
    if (moments.length !== new Set(momentIds).size) throw new Error('Story moment not found.')
    const orderByMomentId = new Map(moments.map((moment) => [moment.id, moment.storyOrder]))
    const atOrder = input.atMomentId ? orderByMomentId.get(input.atMomentId) ?? null : null
    const afterOrder = input.afterMomentId ? orderByMomentId.get(input.afterMomentId) ?? null : null

    await syncNovelStoryRetrievalIndexes(prisma, novel.id)
    const [indexes, entities, facts, rawEpisodes] = await Promise.all([
        prisma.storyRetrievalIndex.findMany({ where: { novelId: novel.id, searchText: { not: '' } } }),
        prisma.storyEntity.findMany({
            where: { novelId: novel.id },
            include: { aliases: { orderBy: { createdAt: 'asc' } } },
        }),
        // Facts with a source that still counts, and only those sources.
        prisma.storyFact.findMany({
            where: { novelId: novel.id, evidence: { some: { episode: { inactiveAt: null } } } },
            include: {
                subjectEntity: { select: { id: true, name: true, kind: true } },
                objectEntity: { select: { id: true, name: true, kind: true } },
                validFromMoment: { select: { id: true, label: true, storyOrder: true } },
                validToMoment: { select: { id: true, label: true, storyOrder: true } },
                evidence: {
                    where: { episode: { inactiveAt: null } },
                    include: { episode: { select: { id: true, inactiveAt: true } } },
                },
            },
        }),
        prisma.storyEpisode.findMany({
            where: { novelId: novel.id, inactiveAt: null },
            include: {
                referenceMoment: { select: { id: true, label: true, storyOrder: true } },
                sourceChapter: { select: { id: true, title: true, summary: true } },
                evidence: { select: { factId: true } },
            },
        }),
    ])

    const episodes = rawEpisodes.map((episode) => attachEpisodeSyncStatus(episode))
    const entitiesById = new Map(entities.map((entity) => [entity.id, entity]))
    const factsById = new Map(facts.map((fact) => [fact.id, fact]))
    const episodesById = new Map(episodes.map((episode) => [episode.id, episode]))
    // At a moment every state found holds then; without one, a state with an end has ended by now.
    const hasEnded = (fact: (typeof facts)[number]) =>
        atOrder === null && !isStoryEvent(fact) && fact.validToMomentId !== null

    const factAllowed = (fact: (typeof facts)[number]) => {
        const fromOrder = fact.validFromMoment?.storyOrder ?? null
        if (atOrder !== null) {
            const phase = storyFactPhase(
                { category: fact.category, fromOrder, toOrder: fact.validToMoment?.storyOrder ?? null },
                atOrder
            )
            if (isStoryEvent(fact) ? phase === 'upcoming' : !storyFactHolds(phase)) return false
        }
        if (afterOrder !== null && (fromOrder === null || fromOrder <= afterOrder)) return false
        return true
    }
    const episodeAllowed = (episode: (typeof episodes)[number]) => {
        if (atOrder !== null && episode.referenceMoment && episode.referenceMoment.storyOrder > atOrder) return false
        if (afterOrder !== null) {
            if (!episode.referenceMoment || episode.referenceMoment.storyOrder <= afterOrder) return false
        }
        return true
    }
    const allowedIndexes = indexes.filter((index) => {
        if (index.sourceKind === 'FACT') {
            const fact = factsById.get(index.sourceId)
            return Boolean(fact && factAllowed(fact))
        }
        if (index.sourceKind === 'EPISODE') {
            const episode = episodesById.get(index.sourceId)
            return Boolean(episode && episodeAllowed(episode))
        }
        return entitiesById.has(index.sourceId)
    })
    const indexById = new Map(allowedIndexes.map((index) => [index.id, index]))
    const indexIdBySource = new Map(
        allowedIndexes.map((index) => [`${index.sourceKind}:${index.sourceId}`, index.id])
    )
    const endedIndexIds = new Set(allowedIndexes
        .filter((index) => {
            const fact = index.sourceKind === 'FACT' ? factsById.get(index.sourceId) : undefined
            return Boolean(fact && hasEnded(fact))
        })
        .map((index) => index.id))

    const topK = normalizeRetrievalTopK(input.topK, novel.retrievalTopK)
    const candidateLimit = getRetrievalCandidateLimit(topK)
    const warnings: string[] = []
    // Every candidate is scored, not only the best: neighbours are chosen by these scores too.
    const allBm25 = rankBm25(
        query,
        allowedIndexes.map((index) => ({ id: index.id, text: index.searchText })),
        allowedIndexes.length
    )
    let allVectors: RankedItem[] = []

    if (novel.retrievalEmbeddingEnabled) {
        try {
            const model = await loadRetrievalModel(prisma, input.ownerId, 'embedding')
            const madeNow = new Map<string, number[]>()
            if (novel.retrievalAutoEmbedding) {
                const notFresh = allowedIndexes.filter((index) => getEmbeddingStatus(index, model.modelKey) !== 'fresh')
                if (notFresh.length > 0 && notFresh.length <= SEARCH_EMBEDDING_CATCH_UP_LIMIT) {
                    try {
                        await embedStoryIndexes(prisma, model, notFresh, madeNow, input.signal)
                    } catch (error) {
                        warnings.push(`Story graph embeddings could not be brought up to date: ${errorMessage(error, 'provider error')}`)
                    }
                }
            }
            // Vectors of older text still help; vectors of another model are not comparable.
            const vectorDocuments = allowedIndexes.flatMap((index) => {
                const made = madeNow.get(index.id)
                if (made) return [{ id: index.id, vector: made }]
                if (index.embeddingModelKey !== model.modelKey) return []
                const vector = parseVector(index.embeddingJson)
                return vector ? [{ id: index.id, vector }] : []
            })
            if (vectorDocuments.length > 0) {
                const [queryVector] = await createEmbeddings(model, [query], input.signal)
                allVectors = rankVectors(queryVector, vectorDocuments, vectorDocuments.length)
            }
        } catch (error) {
            warnings.push(`Story graph embedding retrieval was skipped: ${errorMessage(error, 'provider error')}`)
        }
    }

    const bm25Ranking = allBm25.slice(0, candidateLimit)
    const vectorRanking = allVectors.slice(0, candidateLimit)
    const initialRanking = vectorRanking.length > 0
        ? reciprocalRankFusion([bm25Ranking, vectorRanking], candidateLimit)
        : bm25Ranking
    const factIdsByEntityId = new Map<string, string[]>()
    for (const fact of facts) {
        for (const entityId of new Set([fact.subjectEntityId, fact.objectEntityId])) {
            if (!entityId) continue
            factIdsByEntityId.set(entityId, [...(factIdsByEntityId.get(entityId) ?? []), fact.id])
        }
    }
    const indexIds = (sourceKind: string, sourceIds: Array<string | null>) => sourceIds.flatMap((sourceId) => {
        const indexId = sourceId ? indexIdBySource.get(`${sourceKind}:${sourceId}`) : undefined
        return indexId ? [indexId] : []
    })
    const neighborIds = selectStoryNeighbours({
        hits: initialRanking.slice(0, EXPANDED_HITS).map((item) => item.id),
        neighboursOf: (id) => {
            const index = indexById.get(id)
            if (!index) return []
            if (index.sourceKind === 'ENTITY') return indexIds('FACT', factIdsByEntityId.get(index.sourceId) ?? [])
            if (index.sourceKind === 'FACT') {
                const fact = factsById.get(index.sourceId)
                if (!fact) return []
                return [
                    ...indexIds('ENTITY', [fact.subjectEntityId, fact.objectEntityId]),
                    ...indexIds('EPISODE', fact.evidence.map((evidence) => evidence.episode.id)),
                ]
            }
            const episode = episodesById.get(index.sourceId)
            return episode ? indexIds('FACT', episode.evidence.map((evidence) => evidence.factId)) : []
        },
        relevance: scoreById(reciprocalRankFusion([allBm25, allVectors], allowedIndexes.length)),
        ended: endedIndexIds,
    })
    const graphRanking = neighborIds.slice(0, candidateLimit).map((id, index) => ({
        id,
        rank: index + 1,
        score: 1 / (index + 1),
    }))
    const fusedRanking = graphRanking.length > 0
        ? reciprocalRankFusion([bm25Ranking, vectorRanking, graphRanking].filter((ranking) => ranking.length > 0), candidateLimit)
        : initialRanking
    let finalRanking = fusedRanking
    let rerankerUsed = false

    if (novel.retrievalRerankerEnabled && fusedRanking.length > 0) {
        try {
            const model = await loadRetrievalModel(prisma, input.ownerId, 'reranker')
            const candidates = fusedRanking
                .map((item) => indexById.get(item.id))
                .filter((index): index is NonNullable<typeof index> => Boolean(index))
            const results = await rerankDocuments(model, {
                query,
                documents: candidates.map((index) => index.searchText),
                topN: candidates.length,
            }, input.signal)
            const rerankerScores = new Map<string, number>()
            const rerankedIds = results.map((result) => candidates[result.index]?.id).filter(Boolean) as string[]
            results.forEach((result) => {
                const id = candidates[result.index]?.id
                if (id) rerankerScores.set(id, result.score)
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
            warnings.push(`Story graph reranking was skipped: ${errorMessage(error, 'provider error')}`)
        }
    }

    // Without a moment, a state that has ended stays findable but must not answer "where is X now".
    const best = finalRanking.slice(0, topK).map((item) => item.id)
    const ordered = [...best.filter((id) => !endedIndexIds.has(id)), ...best.filter((id) => endedIndexIds.has(id))]

    // Ranked best first. Scores and index state stay here: only the order means anything to a reader.
    const results: StoryGraphSearchResult[] = []
    for (const id of ordered) {
        const index = indexById.get(id)
        if (!index) continue
        if (index.sourceKind === 'ENTITY') {
            const entity = entitiesById.get(index.sourceId)
            if (entity) results.push({ kind: 'entity', entity: slimStoryEntity(entity) })
            continue
        }
        if (index.sourceKind === 'FACT') {
            const fact = factsById.get(index.sourceId)
            if (!fact) continue
            // With each source's sync status, so a fact read from a summary changed since says so.
            const evidence = fact.evidence.map((item) => ({ episode: episodesById.get(item.episode.id) ?? item.episode }))
            results.push({ kind: 'fact', fact: slimStoryFact({ ...fact, evidence }) })
            continue
        }
        const episode = episodesById.get(index.sourceId)
        if (!episode) continue
        results.push({
            kind: 'episode',
            episode: {
                id: episode.id,
                sourceKind: episode.sourceKind,
                chapterId: episode.sourceChapterId,
                chapterTitle: episode.sourceChapter?.title ?? null,
                referenceMoment: episode.referenceMoment ? { id: episode.referenceMoment.id, label: episode.referenceMoment.label } : null,
                excerpt: excerpt(index.searchText),
            },
        })
    }

    return {
        query,
        topK,
        candidateLimit,
        filters: {
            atMomentId: input.atMomentId ?? null,
            afterMomentId: input.afterMomentId ?? null,
        },
        modes: {
            bm25: true,
            embedding: novel.retrievalEmbeddingEnabled,
            graphExpansion: true,
            reranker: novel.retrievalRerankerEnabled,
            embeddingUsed: vectorRanking.length > 0,
            rerankerUsed,
        },
        warnings,
        results,
    }
}
