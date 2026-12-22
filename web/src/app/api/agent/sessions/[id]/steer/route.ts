import fs from 'fs/promises'
import path from 'path'
import { appendAgentArtifactReferences, appendAgentAttachedImageReferences, parseAgentArtifactFiles } from '@/lib/agent-artifacts'
import { copyAttachedImagesToArtifacts } from '@/lib/server/agent-artifact-files'
import { getAgentSessionWorkspacePath } from '@/lib/server/agent-session-workspace'
import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { expandAgentSkillReferences } from '@/lib/server/agent/resources'
import { steerAgentRun } from '@/lib/server/agent/runtime'
import { createIdShortener } from '@/lib/server/agent/tools/ids'
import { normalizeManagedAttachmentUrls, resolveManagedUploadPath } from '@/lib/server/storage'
import { normalizeAgentString } from '@/lib/server/agent-session'
import { normalizeAgentResponseAnnotations, prependAgentResponseAnnotations } from '@/lib/agent-response-annotations'
import { AgentSkillUnavailableError, resolveAgentSessionSkillReferences } from '@/lib/server/agent-session-skills'

interface RouteContext {
    params: Promise<unknown>
}

const prisma = getPrismaClient({ ensureModel: 'agentSession' })

async function getRouteId(params: Promise<unknown>) {
    const resolved = await params
    return typeof resolved === 'object' && resolved !== null && typeof (resolved as { id?: unknown }).id === 'string'
        ? (resolved as { id: string }).id
        : ''
}

export async function POST(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const id = await getRouteId(params)
        const existing = await prisma.agentSession.findFirst({
            where: { id, ownerId: user.userId },
            select: { id: true, novelId: true, status: true, category: true },
        })
        if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
        if (existing.status !== 'running') {
            return NextResponse.json({ detail: 'Agent session is not running.' }, { status: 409 })
        }

        const body = await request.json().catch(() => null)
        const content = normalizeAgentString(body?.content).trim()
        const responseAnnotations = normalizeAgentResponseAnnotations(body?.responseAnnotations)
        let artifactFiles: string[]
        try {
            artifactFiles = parseAgentArtifactFiles(body?.artifactFiles)
        } catch (error) {
            return NextResponse.json({ detail: (error as Error).message }, { status: 400 })
        }
        const artifactsPath = path.join(getAgentSessionWorkspacePath(user.userId, id), 'artifacts')
        for (const fileName of artifactFiles) {
            const stat = await fs.lstat(path.join(artifactsPath, fileName)).catch(() => null)
            if (!stat?.isFile()) {
                return NextResponse.json({ detail: `Artifact ${fileName} was not found in this session.` }, { status: 400 })
            }
        }
        if (!content && responseAnnotations.length === 0 && artifactFiles.length === 0) {
            return NextResponse.json({ detail: 'Message content is required.' }, { status: 400 })
        }

        const skillRefs = await resolveAgentSessionSkillReferences({
            ownerId: user.userId, sessionCategory: existing.category, content, skillIds: body?.skillIds,
        })

        const attachments = normalizeManagedAttachmentUrls(body?.attachments)
        const attachedImageFiles = await copyAttachedImagesToArtifacts(
            artifactsPath,
            attachments.flatMap((url) => resolveManagedUploadPath(url) ?? []),
        )
        const text = await expandAgentSkillReferences(
            prependAgentResponseAnnotations(
                appendAgentAttachedImageReferences(appendAgentArtifactReferences(content, artifactFiles), attachedImageFiles),
                responseAnnotations,
            ),
            skillRefs,
        )
        const steered = await steerAgentRun({
            sessionId: id,
            // A mention holds the full id of what it names; the Agent's files and tools go by the short ones.
            text: await createIdShortener(existing.novelId).text(text),
            imageUrls: attachments,
            event: {
                id: `agent_steer_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`,
                kind: 'steer',
                title: 'Steered conversation',
                content,
                ...(artifactFiles.length ? { jsonArtifacts: artifactFiles } : {}),
                ...(attachments.length ? { attachments } : {}),
                ...(responseAnnotations.length ? { responseAnnotations } : {}),
                createdAt: new Date().toISOString(),
            },
        })
        if (!steered) {
            return NextResponse.json({ detail: 'No active agent turn is available.' }, { status: 409 })
        }
        return NextResponse.json({ ok: true })
    } catch (error) {
        if (error instanceof AgentSkillUnavailableError) {
            return NextResponse.json({ detail: error.message }, { status: 400 })
        }
        console.error('Steer agent turn error:', error)
        return NextResponse.json({ detail: error instanceof Error ? error.message : 'Internal server error' }, { status: 409 })
    }
}
