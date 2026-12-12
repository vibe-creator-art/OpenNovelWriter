import type { ManuscriptEditChapterContent } from '@/lib/api'
import { prisma } from '@/lib/db'
import { deleteAgentSessionState } from '@/lib/server/agent/paths'
import { releaseAgentSession, stopAgentRun } from '@/lib/server/agent/runtime'
import { deleteAgentSessionWorkspace } from '@/lib/server/agent-session-workspace'
import { scheduleImageGcSweep } from '@/lib/server/image-gc'
import { resolveManuscriptEdits } from '@/lib/server/manuscript-edit-actions'

/** What deleting a session did to the manuscript changes it left for review. */
export type AgentSessionDeletion = {
    /** Pending changes undone: their chapters are back to the text from before them. */
    undoneEdits: number
    /** Pending changes the author has rewritten since. They cannot be undone and stay for review. */
    keptEdits: number
    /** The chapters the undo rewrote, as they are stored now. */
    chapters: ManuscriptEditChapterContent[]
}

/**
 * Delete an Agent session with its files. The manuscript changes it left for review are undone
 * first, so that none of them stays in the text without the author having accepted it. Null when
 * the session is not there (any more).
 */
export async function deleteAgentSession(ownerId: string, sessionId: string): Promise<AgentSessionDeletion | null> {
    const existing = await prisma.agentSession.findFirst({
        where: { id: sessionId, ownerId },
        select: { id: true, ownerId: true, novelId: true },
    })
    if (!existing) return null

    // Stopped first, so the run writes nothing more while its changes are undone.
    await stopAgentRun(sessionId)
    await releaseAgentSession(sessionId)
    const pending = await prisma.manuscriptEdit.findMany({
        where: { sessionId, status: 'pending' },
        select: { id: true },
    })
    const undo = pending.length > 0
        ? await resolveManuscriptEdits(ownerId, existing.novelId, 'reject', { ids: pending.map((edit) => edit.id) })
        : { processed: 0, failed: [], chapters: [] }
    await prisma.continuationDraft.updateMany({ where: { agentSessionId: sessionId }, data: { agentSessionId: null } })
    const deleted = await prisma.agentSession.deleteMany({
        where: { id: sessionId, ownerId },
    })
    try {
        await Promise.all([
            deleteAgentSessionWorkspace(existing.ownerId, existing.id),
            deleteAgentSessionState(existing.ownerId, existing.id),
        ])
    } catch (error) {
        console.error('Delete agent session files error:', error)
    }
    if (deleted.count === 0) return null
    scheduleImageGcSweep()
    return { undoneEdits: undo.processed, keptEdits: undo.failed.length, chapters: undo.chapters }
}
