import { prisma } from '@/lib/db'
import { MIN_AGENT_SESSION_RETENTION_LIMIT } from '@/lib/agent-session-retention'
import { scheduleImageGcSweep } from '@/lib/server/image-gc'
import { type AgentSessionCategory } from '@/lib/server/agent-session'
import { deleteAgentSessionWorkspace } from '@/lib/server/agent-session-workspace'
import { deleteAgentSessionState } from '@/lib/server/agent/paths'
import { releaseAgentSession } from '@/lib/server/agent/runtime'

export type AgentSessionCleanupResult = {
    deletedSessionIds: string[]
}

export async function pruneAgentSessionsForCategory(input: {
    ownerId: string
    novelId: string
    category: AgentSessionCategory
    retentionLimit: number
}): Promise<AgentSessionCleanupResult> {
    if (!Number.isInteger(input.retentionLimit) || input.retentionLimit < MIN_AGENT_SESSION_RETENTION_LIMIT) {
        throw new Error(`Agent session retention limit must be at least ${MIN_AGENT_SESSION_RETENTION_LIMIT}.`)
    }

    const [sessions, continuationDrafts, pendingEdits] = await Promise.all([
        prisma.agentSession.findMany({
            where: {
                ownerId: input.ownerId,
                novelId: input.novelId,
                category: input.category,
                status: { not: 'running' },
            },
            orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true },
        }),
        prisma.continuationDraft.findMany({
            where: { novelId: input.novelId, agentSessionId: { not: null } },
            select: { agentSessionId: true },
        }),
        prisma.manuscriptEdit.findMany({
            where: { novelId: input.novelId, status: 'pending', sessionId: { not: null } },
            select: { sessionId: true },
        }),
    ])

    const protectedSessionIds = new Set<string>()
    continuationDrafts.forEach((draft) => {
        if (draft.agentSessionId) protectedSessionIds.add(draft.agentSessionId)
    })
    pendingEdits.forEach((edit) => {
        if (edit.sessionId) protectedSessionIds.add(edit.sessionId)
    })

    const excessSessions = sessions
        .filter((session) => !protectedSessionIds.has(session.id))
        .slice(input.retentionLimit)
    if (excessSessions.length === 0) return { deletedSessionIds: [] }

    const deletedSessionIds: string[] = []
    for (const session of excessSessions) {
        const deleted = await prisma.$transaction(async (tx) => {
            const current = await tx.agentSession.findFirst({
                where: {
                    id: session.id,
                    ownerId: input.ownerId,
                    novelId: input.novelId,
                    category: input.category,
                    status: { not: 'running' },
                },
                select: { id: true },
            })
            if (!current) return false

            const linkedDraft = await tx.continuationDraft.findFirst({
                where: { agentSessionId: session.id },
                select: { panelId: true },
            })
            if (linkedDraft) return false

            const pendingEdit = await tx.manuscriptEdit.findFirst({
                where: { sessionId: session.id, status: 'pending' },
                select: { id: true },
            })
            if (pendingEdit) return false

            await tx.agentSession.delete({ where: { id: session.id } })
            return true
        })
        if (!deleted) continue

        deletedSessionIds.push(session.id)
        await releaseAgentSession(session.id)
        await Promise.all([
            deleteAgentSessionWorkspace(input.ownerId, session.id),
            deleteAgentSessionState(input.ownerId, session.id),
        ]).catch((error) => {
            console.error(`Failed to delete pruned agent session files ${session.id}:`, error)
        })
    }

    if (deletedSessionIds.length > 0) scheduleImageGcSweep()
    return { deletedSessionIds }
}
