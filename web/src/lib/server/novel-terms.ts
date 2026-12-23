import { prisma } from '@/lib/db'
import { syncNovelWorkspaceTerms } from '@/lib/server/novel-workspace'

/** All terms of a novel, stored as one piece. */
export type NovelTermState = { entries: unknown[] } & Record<string, unknown>

/** The terms as stored, and when. No two states of a novel have the same `updatedAt`, so it also names the state. */
type StoredTerms = { state: NovelTermState; updatedAt: Date }

function parseTermState(stateJson: string): NovelTermState {
    try {
        const state = JSON.parse(stateJson) as unknown
        if (state && typeof state === 'object' && Array.isArray((state as NovelTermState).entries)) return state as NovelTermState
    } catch {
        // Fall through to an empty state.
    }
    return { entries: [] }
}

export async function readNovelTerms(novelId: string, db: Pick<typeof prisma, 'novelTermState'> = prisma): Promise<StoredTerms | null> {
    const record = await db.novelTermState.findUnique({ where: { novelId }, select: { stateJson: true, updatedAt: true } })
    return record && { state: parseTermState(record.stateJson), updatedAt: record.updatedAt }
}

/**
 * Every write of a novel's terms. As they are stored as one piece, a writer that starts from terms it
 * read earlier takes back what others wrote since. So `change` gets them as they are now, and may
 * change them in place; what it returns as `state` is stored (null: nothing is) before anyone else
 * can write. It must not wait for anything itself. Its result is returned with the new `updatedAt`.
 */
export async function writeNovelTerms<Result extends { state: object | null }>(
    ownerId: string,
    novelId: string,
    change: (stored: StoredTerms | null) => Result
): Promise<Result & { updatedAt: Date | null }> {
    const { result, updatedAt, previousState } = await prisma.$transaction(async (tx) => {
        const stored = await readNovelTerms(novelId, tx)
        const previousState = structuredClone(stored?.state)
        const result = change(stored)
        if (!result.state) return { result, updatedAt: null, previousState }

        const stateJson = JSON.stringify(result.state)
        const updatedAt = new Date(Math.max(Date.now(), stored ? stored.updatedAt.getTime() + 1 : 0))
        await tx.novelTermState.upsert({
            where: { novelId },
            create: { novelId, stateJson, updatedAt },
            update: { stateJson, updatedAt },
        })
        return { result, updatedAt, previousState }
    })
    if (updatedAt) await syncNovelWorkspaceTerms(ownerId, novelId, { previousState, nextState: result.state })
    return { ...result, updatedAt }
}
