import type { ManuscriptEditChapterContent } from '@/lib/api'
import { prisma } from '@/lib/db'
import { deleteAgentSession } from '@/lib/server/agent-session-deletion'

export type ContinuationDraftDto = {
    panelId: string
    novelId: string
    chapterId: string
    agentSessionId: string | null
    promptSnapshotJson: string | null
    content: string
    planning: string
    reasoning: string
    updatedBy: string
    updatedAt: string
}

type ContinuationDraftRecord = {
    panelId: string
    novelId: string
    chapterId: string
    agentSessionId: string | null
    promptSnapshotJson: string | null
    content: string
    planning: string
    reasoning: string
    updatedBy: string
    updatedAt: Date
}

export function serializeContinuationDraft(record: ContinuationDraftRecord): ContinuationDraftDto {
    return {
        panelId: record.panelId,
        novelId: record.novelId,
        chapterId: record.chapterId,
        agentSessionId: record.agentSessionId,
        promptSnapshotJson: record.promptSnapshotJson,
        content: record.content,
        planning: record.planning,
        reasoning: record.reasoning,
        updatedBy: record.updatedBy,
        updatedAt: record.updatedAt.toISOString(),
    }
}

/** Load a draft and verify its novel belongs to the owner. Returns null when missing or not owned. */
export async function getOwnedContinuationDraft(ownerId: string, panelId: string) {
    const draft = await prisma.continuationDraft.findUnique({ where: { panelId } })
    if (!draft) return null
    const novel = await prisma.novel.findFirst({ where: { id: draft.novelId, ownerId }, select: { id: true } })
    if (!novel) return null
    return draft
}

/** Delete a draft row only. Leaf operation; does not touch any linked session. */
export async function rawDeleteContinuationDraft(panelId: string) {
    await prisma.continuationDraft.deleteMany({ where: { panelId } })
}

/**
 * Deleting a chapter removes the inline continuation panels living in it, so their shared drafts
 * and the paired Agent sessions must go too (the panel markers vanish with the chapter content).
 * Call BEFORE deleting the chapter. No marker strip is needed — the surrounding HTML is being
 * deleted anyway. Deleting a session undoes the manuscript changes it left for review; `chapters`
 * are the ones that rewrote, as stored now.
 */
export async function cascadeDeleteContinuationDraftsForChapter(ownerId: string, chapterId: string) {
    const deletedSessionIds: string[] = []
    const chapters = new Map<string, ManuscriptEditChapterContent>()
    const drafts = await prisma.continuationDraft.findMany({
        where: { chapterId },
        select: { panelId: true, agentSessionId: true },
    })
    if (drafts.length === 0) return { deletedSessionIds, chapters: [] }
    for (const draft of drafts) {
        if (!draft.agentSessionId) continue
        const deleted = await deleteAgentSession(ownerId, draft.agentSessionId)
        if (!deleted) continue
        deletedSessionIds.push(draft.agentSessionId)
        for (const chapter of deleted.chapters) chapters.set(chapter.id, chapter)
    }
    await prisma.continuationDraft.deleteMany({ where: { chapterId } })
    return { deletedSessionIds, chapters: [...chapters.values()] }
}
