/**
 * Vectors made in the background after the Agent writes chapter summaries or Story State, so what it
 * just recorded can be found by meaning without the manual button in novel settings.
 *
 * One run per novel at a time, in this process; requests that arrive during a run are merged into one
 * run after it. A run does nothing unless the novel has embedding retrieval and automatic embedding on
 * and an embedding model is chosen. Only rows whose vector is not fresh are embedded. A failure is
 * recorded on the rows (the settings page and the pending list show it) and logged, never thrown.
 */
import type { PrismaClient } from '@/generated/prisma/client'
import { updateNovelChapterEmbeddings } from '@/lib/server/hybrid-retrieval'
import { getModelPurposeKey, ModelPurposeError } from '@/lib/server/model-purposes'
import { updateNovelStoryEmbeddings } from '@/lib/server/story-graph-retrieval'

type EmbeddingRequest = {
    ownerId: string
    story: boolean
    chapterIds: Set<string>
    db: PrismaClient | undefined
}

type NovelQueue = {
    /** What the next run does; null when nothing is waiting. */
    next: EmbeddingRequest | null
    /** Settles when the novel has nothing left to run. Never rejects. */
    idle: Promise<void>
}

// On globalThis so that a module reload in development keeps one queue per novel rather than two.
const globalQueues = globalThis as typeof globalThis & { onwNovelEmbeddingQueues?: Map<string, NovelQueue> }
const queues = (globalQueues.onwNovelEmbeddingQueues ??= new Map<string, NovelQueue>())

/**
 * Asks for the novel's Story State rows (`story`) and the given chapters' rows to get fresh vectors
 * in the background. Returns at once. `db` is for tests; the server's own client is used otherwise.
 */
export function scheduleNovelEmbeddingUpdate(
    input: { ownerId: string; novelId: string; story?: boolean; chapterIds?: string[] },
    db?: PrismaClient
): void {
    const story = input.story === true
    const chapterIds = new Set((input.chapterIds ?? []).filter(Boolean))
    if (!story && chapterIds.size === 0) return

    const queue = queues.get(input.novelId)
    if (queue) {
        queue.next = {
            ownerId: input.ownerId,
            story: story || queue.next?.story === true,
            chapterIds: new Set([...(queue.next?.chapterIds ?? []), ...chapterIds]),
            db: db ?? queue.next?.db,
        }
        return
    }
    const created: NovelQueue = { next: { ownerId: input.ownerId, story, chapterIds, db }, idle: Promise.resolve() }
    queues.set(input.novelId, created)
    created.idle = drain(input.novelId, created)
}

/** Settles once the novel has no background embedding running or waiting. */
export function waitForNovelEmbeddingIdle(novelId: string): Promise<void> {
    return queues.get(novelId)?.idle ?? Promise.resolve()
}

async function drain(novelId: string, queue: NovelQueue) {
    // Requests made in the same turn of the event loop join the first run.
    await Promise.resolve()
    while (queue.next) {
        const request = queue.next
        queue.next = null
        try {
            await runUpdate(novelId, request)
        } catch (error) {
            console.error(`Background embedding update for novel ${novelId} failed:`, error)
        }
    }
    queues.delete(novelId)
}

async function runUpdate(novelId: string, request: EmbeddingRequest) {
    const db = request.db ?? (await import('@/lib/db')).prisma
    const novel = await db.novel.findFirst({
        where: { id: novelId, ownerId: request.ownerId },
        select: { retrievalEmbeddingEnabled: true, retrievalAutoEmbedding: true },
    })
    if (!novel?.retrievalEmbeddingEnabled || !novel.retrievalAutoEmbedding) return
    if (!(await getModelPurposeKey(db, request.ownerId, 'embedding'))) return

    const input = { ownerId: request.ownerId, novelId }
    const steps = [
        ...(request.chapterIds.size > 0
            ? [() => updateNovelChapterEmbeddings(db, { ...input, chapterIds: [...request.chapterIds] })]
            : []),
        ...(request.story ? [() => updateNovelStoryEmbeddings(db, input)] : []),
    ]
    for (const step of steps) {
        try {
            await step()
        } catch (error) {
            // The chosen model cannot be used (its connection changed): the settings page says so.
            if (error instanceof ModelPurposeError) return
            console.error(`Background embedding update for novel ${novelId} failed:`, error instanceof Error ? error.message : error)
        }
    }
}
