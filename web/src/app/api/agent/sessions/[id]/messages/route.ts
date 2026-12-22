import { prepareContinuationHandoff } from '@/lib/server/continuation-handoff'
import { appendAgentArtifactReferences, appendAgentAttachedImageReferences, parseAgentArtifactFiles } from '@/lib/agent-artifacts'
import { copyAttachedImagesToArtifacts } from '@/lib/server/agent-artifact-files'
import { registerLiveAgentMessages } from '@/lib/server/agent-live-messages'
import fs from 'fs/promises'
import path from 'path'

import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { normalizeManagedAttachmentUrls, resolveManagedUploadPath } from '@/lib/server/storage'
import { getPrismaClient } from '@/lib/db'
import { expandAgentSkillReferences } from '@/lib/server/agent/resources'
import {
    AgentRunStoppedError,
    finishAgentRun,
    reserveAgentRun,
    runAgentPrompt,
    runAgentRetry,
    type AgentRunResult,
} from '@/lib/server/agent/runtime'
import { findFailedAgentTurn } from '@/lib/server/agent/retry'
import { createIdShortener } from '@/lib/server/agent/tools/ids'
import { startSseHeartbeat } from '@/lib/server/agent/sse-heartbeat'
import {
    AgentSkillUnavailableError,
    resolveAgentSessionSkillReferences,
    type AgentSkillReference,
} from '@/lib/server/agent-session-skills'
import { MATERIAL_SUMMARY_SELECT, toMaterialSummary } from '@/lib/server/material-access'
import { materialMentionInstruction } from '@/lib/server/material-projection'
import { materialStats } from '@/lib/server/material-stats'
import { getNovelWorkspaceTermFileMap } from '@/lib/server/novel-workspace'
import { getAgentSessionWorkspacePath } from '@/lib/server/agent-session-workspace'
import {
    normalizeAgentResponseAnnotations,
    prependAgentResponseAnnotations,
} from '@/lib/agent-response-annotations'
import {
    type AgentContextWindow,
    createAgentMessageId,
    createAgentSessionTitle,
    normalizeAgentString,
    normalizeAgentStringId,
    parseAgentSessionMessages,
    serializeAgentSession,
    type AgentSessionMessage,
} from '@/lib/server/agent-session'

interface RouteContext {
    params: Promise<unknown>
}

/** What a run needs besides the message: the session, and where its events go. */
type AgentTurnInput = Omit<Parameters<typeof runAgentPrompt>[0], 'text' | 'imageUrls'>

/** An artifact the message names is not in the session's workspace. */
class MissingArtifactError extends Error {}

const prisma = getPrismaClient({ ensureModel: 'agentSession' })
const encoder = new TextEncoder()

async function getRouteId(params: Promise<unknown>) {
    const resolved = await params
    return typeof resolved === 'object' && resolved !== null && typeof (resolved as { id?: unknown }).id === 'string'
        ? (resolved as { id: string }).id
        : ''
}

function imageArtifactInstruction(label: string, target: string) {
    const hashIndex = target.lastIndexOf('#')
    const rawPath = (hashIndex >= 0 ? target.slice(0, hashIndex) : target).replace(/\\/g, '/')
    const itemId = hashIndex >= 0 ? target.slice(hashIndex + 1).trim() : ''
    const normalized = path.posix.normalize(rawPath.trim())
    if (
        !normalized ||
        normalized === '.' ||
        normalized === '..' ||
        normalized.startsWith('../') ||
        normalized.startsWith('/') ||
        path.posix.extname(normalized).toLowerCase() !== '.json'
    ) {
        return label
    }
    return itemId
        ? `${label} (image artifact — read artifacts/${normalized}, select item id ${itemId}, and use that item's file when the request needs the image)`
        : `${label} (image artifact gallery — read artifacts/${normalized} and use the relevant item files when the request needs these images)`
}

function encodeSse(event: string, data: unknown) {
    return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

/**
 * The turn's context window goes on its latest message: the last reply, a tool call when the turn
 * wrote no text, or the user's own message when the run added nothing. `messages` always ends with
 * this turn, so an earlier turn's message is never touched.
 */
function attachContextWindowToTurn(messages: AgentSessionMessage[], contextWindow: AgentContextWindow | null) {
    const index = messages.length - 1
    if (!contextWindow || index < 0) return
    messages[index] = { ...messages[index], contextWindow }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    const id = await getRouteId(params)
    const existing = await prisma.agentSession.findFirst({
        where: { id, ownerId: user.userId },
    })
    if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
    if (
        existing.category !== 'general' &&
        existing.category !== 'chapter_operation' &&
        existing.category !== 'chapter_continuation'
    ) {
        return NextResponse.json({ detail: 'This Agent session category is not runnable yet.' }, { status: 400 })
    }
    const body = await request.json().catch(() => null)
    const currentMessages = parseAgentSessionMessages(existing.messagesJson)
    // A retry (the error card's) runs the turn the conversation ended on with a failure again, with
    // the message the author sent then. That message is neither stored nor sent a second time.
    const failedTurn = body?.retry === true ? findFailedAgentTurn(currentMessages) : null
    if (body?.retry === true && !failedTurn) {
        return NextResponse.json({ detail: 'This session has no failed turn to retry.' }, { status: 400 })
    }
    const input = failedTurn ? {
        messageId: failedTurn.message.id,
        content: failedTurn.message.content,
        attachments: failedTurn.message.attachments,
        responseAnnotations: failedTurn.message.responseAnnotations,
        artifactFiles: failedTurn.message.jsonArtifacts,
    } : body
    const messageId = normalizeAgentStringId(input?.messageId)
    const content = normalizeAgentString(input?.content).trim()
    const attachments = normalizeManagedAttachmentUrls(input?.attachments)
    const responseAnnotations = normalizeAgentResponseAnnotations(input?.responseAnnotations)
    let artifactFiles: string[]
    try {
        artifactFiles = parseAgentArtifactFiles(input?.artifactFiles)
    } catch (error) {
        return NextResponse.json({ detail: (error as Error).message }, { status: 400 })
    }
    if (!content && attachments.length === 0 && artifactFiles.length === 0 && responseAnnotations.length === 0) {
        return NextResponse.json({ detail: 'Message content is required.' }, { status: 400 })
    }
    if (!messageId) {
        return NextResponse.json({ detail: 'Message id is required.' }, { status: 400 })
    }

    let skillRefs: AgentSkillReference[]
    try {
        skillRefs = await resolveAgentSessionSkillReferences({
            ownerId: user.userId, sessionCategory: existing.category, content, skillIds: input?.skillIds,
        })
    } catch (error) {
        if (error instanceof AgentSkillUnavailableError) {
            return NextResponse.json({ detail: error.message }, { status: 400 })
        }
        throw error
    }

    const activeRun = reserveAgentRun(id, 'prompt')
    if (!activeRun) {
        return NextResponse.json({ detail: 'Agent session is already running.' }, { status: 409 })
    }
    let claimResult: { count: number }
    try {
        claimResult = await prisma.agentSession.updateMany({
            where: existing.status === 'running'
                ? { id, ownerId: user.userId, status: 'running', updatedAt: existing.updatedAt }
                : { id, ownerId: user.userId, status: existing.status },
            data: {
                status: 'running',
                lastError: null,
                unreadCompletionAt: null,
                updatedAt: new Date(),
            },
        })
    } catch (error) {
        finishAgentRun(activeRun)
        throw error
    }
    if (claimResult.count !== 1) {
        finishAgentRun(activeRun)
        return NextResponse.json({ detail: 'Agent session is already running.' }, { status: 409 })
    }

    let claimReleased = false
    const releaseClaim = async () => {
        if (claimReleased) return
        claimReleased = true
        try {
            await prisma.agentSession.updateMany({
                where: { id, ownerId: user.userId, status: 'running' },
                data: {
                    status: existing.status === 'running' ? 'idle' : existing.status,
                    lastError: existing.status === 'running' ? null : existing.lastError,
                    unreadCompletionAt: existing.unreadCompletionAt,
                    updatedAt: new Date(),
                },
            })
        } finally {
            finishAgentRun(activeRun)
        }
    }

    try {
        const artifactsPath = path.join(getAgentSessionWorkspacePath(user.userId, existing.id), 'artifacts')
        // Everything the agent reads for the message. Built when the message is sent; on a retry, only
        // when the agent never got it.
        const buildPrompt = async () => {
            for (const fileName of artifactFiles) {
                const filePath = path.join(artifactsPath, fileName)
                const stat = await fs.lstat(filePath).catch(() => null)
                if (!stat?.isFile() || stat.isSymbolicLink()) {
                    throw new MissingArtifactError(`Artifact ${fileName} was not found in this session.`)
                }
            }
            const attachedImageFiles = await copyAttachedImagesToArtifacts(
                artifactsPath,
                attachments.flatMap((url) => resolveManagedUploadPath(url) ?? []),
            )

            // Term mentions `[title](term:TERM_ID)` point Agent at the read-only Markdown file the term is
            // projected to under `novel/terms/`. Resolve each id to its (collision-free) file name so the
            // rewritten instruction names an exact path Agent can open.
            const contentTermIds: string[] = []
            for (const match of content.matchAll(/\[[^\]]+\]\(term:([^)]+)\)/g)) {
                if (match[1]) contentTermIds.push(match[1])
            }
            const termFileById = contentTermIds.length > 0
                ? await getNovelWorkspaceTermFileMap(user.userId, existing.novelId)
                : new Map<string, { title: string; fileName: string }>()

            // Material mentions `[label](material:MATERIAL_ID)`: how the Agent is told to read one depends
            // on its size, so the mentioned materials of this novel are measured (a text is read only the
            // first time it is measured, one at a time).
            const contentMaterialIds = new Set<string>()
            for (const match of content.matchAll(/\[[^\]]+\]\(material:([^)]+)\)/g)) {
                if (match[1]) contentMaterialIds.add(match[1])
            }
            const mentionedMaterialById = new Map<string, { id: string; note: string; charCount: number; pageCount: number }>()
            if (contentMaterialIds.size > 0) {
                const rows = await prisma.material.findMany({
                    where: { id: { in: [...contentMaterialIds] }, novelId: existing.novelId },
                    select: MATERIAL_SUMMARY_SELECT,
                })
                for (const row of rows) {
                    const material = toMaterialSummary(row)
                    const stats = await materialStats(material.id, material.format, async () => {
                        const found = await prisma.material.findFirst({ where: { id: material.id, novelId: existing.novelId }, select: { content: true } })
                        return found ? found.content : null
                    })
                    if (stats) mentionedMaterialById.set(material.id, { id: material.id, note: material.note, charCount: stats.charCount, pageCount: stats.pageCount })
                }
            }

            // Detailed-outline (细纲) mentions are offered for every chapter/act that has an outline ROW,
            // including ones the author created but left blank. Only non-blank outlines are projected to a
            // file, so look up which referenced outlines are empty and word those as a write target instead
            // of a (dangling) read instruction.
            const refOutlineChapterIds: string[] = []
            for (const match of content.matchAll(/\[[^\]]+\]\(outlineChapter:([^)]+)\)/g)) {
                if (match[1]) refOutlineChapterIds.push(match[1])
            }
            const refOutlineActNumbers: number[] = []
            for (const match of content.matchAll(/\[[^\]]+\]\(outlineAct:([^)]+)\)/g)) {
                const parsed = Number.parseInt(match[1] ?? '', 10)
                if (Number.isInteger(parsed)) refOutlineActNumbers.push(parsed)
            }
            const emptyOutlineChapterIds = new Set<string>()
            const emptyOutlineActNumbers = new Set<number>()
            if (refOutlineChapterIds.length > 0 || refOutlineActNumbers.length > 0) {
                const rows = await prisma.outline.findMany({
                    where: {
                        novelId: existing.novelId,
                        OR: [
                            { chapterId: { in: refOutlineChapterIds } },
                            { type: 'ACT', actNumber: { in: refOutlineActNumbers } },
                        ],
                    },
                    select: { chapterId: true, actNumber: true, type: true, wordCount: true },
                })
                const wordCountByChapterId = new Map<string, number>()
                const wordCountByActNumber = new Map<number, number>()
                for (const row of rows) {
                    if (row.type === 'CHAPTER' && row.chapterId) wordCountByChapterId.set(row.chapterId, row.wordCount)
                    else if (row.type === 'ACT' && row.actNumber != null) wordCountByActNumber.set(row.actNumber, row.wordCount)
                }
                // A referenced outline counts as empty when its row has no words or no longer exists.
                for (const id of refOutlineChapterIds) if ((wordCountByChapterId.get(id) ?? 0) <= 0) emptyOutlineChapterIds.add(id)
                for (const num of refOutlineActNumbers) if ((wordCountByActNumber.get(num) ?? 0) <= 0) emptyOutlineActNumbers.add(num)
            }

            const promptText = content
                // A continuation panel reference becomes an explicit instruction carrying the panelId,
                // which Agent passes to get_continuation_draft / set_continuation_draft to write the result.
                .replace(
                    /\[([^\]]+)\]\(continuation:([^:)]+):([^:)]+)\)/g,
                    (_full, label: string, chapterId: string, panelId: string) =>
                        `${label} (continuation panel — write your result here with set_continuation_draft: panelId=${panelId}, chapterId=${chapterId})`
                )
                // A term reference becomes an explicit instruction to read that term's projected file.
                .replace(/\[([^\]]+)\]\(term:([^)]+)\)/g, (_full, label: string, termId: string) => {
                    const entry = termFileById.get(termId)
                    return entry
                        ? `${label} (term — read its full details in novel/terms/${entry.fileName} before responding)`
                        : label
                })
                // A snippet reference points Agent at the snippet's projected file (keyed by id).
                .replace(
                    /\[([^\]]+)\]\(snippet:([^)]+)\)/g,
                    (_full, label: string, snippetId: string) =>
                        `${label} (snippet — read its full content in novel/snippets/${snippetId}.md before responding)`
                )
                // A material reference names the material's page files under novel/materials/<id>/: all of
                // them for a short material, and for a large one its page list and a search of its folder
                // instead of a whole read. A material that no longer exists is left as its label.
                .replace(
                    /\[([^\]]+)\]\(material:([^)]+)\)/g,
                    (_full, label: string, materialId: string) =>
                        materialMentionInstruction(label, mentionedMaterialById.get(materialId) ?? null)
                )
                .replace(
                    /\[([^\]]+)\]\(image:([^)]+)\)/g,
                    (_full, label: string, target: string) => imageArtifactInstruction(label, target)
                )
                // A chapter detailed-outline (章纲) reference: read the projected file when it has content,
                // otherwise tell Agent the slot exists but is empty (a write target). Must run before the bare
                // `chapter:` rewrite — it is a longer, more specific token, but they are textually distinct.
                .replace(
                    /\[([^\]]+)\]\(outlineChapter:([^)]+)\)/g,
                    (_full, label: string, chapterId: string) =>
                        emptyOutlineChapterIds.has(chapterId)
                            ? `${label} (章纲 — this chapter's detailed outline exists but is currently empty; if the author asks you to write it, save it with edit_outline (chapterId=${chapterId}))`
                            : `${label} (章纲 — read this chapter's detailed outline in novel/DetailedOutline/chapters/${chapterId}.md before responding)`
                )
                // A volume detailed-outline (卷纲) reference, keyed by act number — same empty-vs-content split.
                .replace(
                    /\[([^\]]+)\]\(outlineAct:([^)]+)\)/g,
                    (_full, label: string, actNumber: string) =>
                        emptyOutlineActNumbers.has(Number(actNumber))
                            ? `${label} (卷纲 — this volume's detailed outline exists but is currently empty; if the author asks you to write it, save it with edit_outline (actNumber=${actNumber}))`
                            : `${label} (卷纲 — read this volume's detailed outline in novel/DetailedOutline/acts/${actNumber}.md before responding)`
                )
                // A chapter reference gives the chapter's id and file, and says which of the two ways in fits the request.
                .replace(
                    /\[([^\]]+)\]\(chapter:([^)]+)\)/g,
                    (_full, label: string, chapterId: string) =>
                        `${label} (章 — chapterId ${chapterId}, file novel/chapters/${chapterId}.md; to write new prose in it, call get_writing_context first; for anything else, read the whole file before responding)`
                )
                // A volume (act) has no single file — point Agent at the volume's section in the outline,
                // where it can read the per-chapter summaries and open the chapter files it actually needs.
                .replace(
                    /\[([^\]]+)\]\(act:([^)]+)\)/g,
                    (_full, label: string, actNumber: string) =>
                        `${label} (卷 — read the section marked \`<!-- act_number: ${actNumber} -->\` in novel/outline.md for this volume's chapter structure and summaries, then open the relevant novel/chapters/<chapter_id>.md when you need the prose, before responding)`
                )

            const earlierMessages = failedTurn ? currentMessages.slice(0, failedTurn.index) : currentMessages
            const handoff = existing.continuationPanelId && !earlierMessages.some((message) => message.role === 'user') ? await prepareContinuationHandoff({
                ownerId: user.userId, sessionId: id, novelId: existing.novelId,
                panelId: existing.continuationPanelId,
            }) : null
            const promptArtifactFiles = handoff ? [...artifactFiles, ...handoff.fileNames] : artifactFiles
            let text = appendAgentAttachedImageReferences(
                appendAgentArtifactReferences([promptText, handoff?.instruction].filter(Boolean).join('\n\n'), promptArtifactFiles),
                attachedImageFiles,
            )
            text = prependAgentResponseAnnotations(text, responseAnnotations)
            text = await expandAgentSkillReferences(text, skillRefs)
            // The paths and ids written above are the full ones; the Agent's files and tools go by the short ones.
            text = await createIdShortener(existing.novelId).text(text)
            return { text, artifactFiles: promptArtifactFiles }
        }

        let turnMessages: AgentSessionMessage[]
        let startTurn: (run: AgentTurnInput) => Promise<AgentRunResult>
        if (failedTurn) {
            // The turn records where and when the author retried it: the wait before is not work. Its
            // last message is the failure, or what a stopped retry left after it.
            const retriedAt = new Date().toISOString()
            turnMessages = [...currentMessages.slice(0, -1), { ...currentMessages[currentMessages.length - 1], retriedAt }]
            await prisma.agentSession.update({ where: { id }, data: { messagesJson: JSON.stringify(turnMessages) } })
            const turnStartedAt = Date.parse(failedTurn.message.createdAt)
            startTurn = (run) => runAgentRetry({
                ...run,
                turnStartedAt,
                buildPrompt: async () => ({ text: (await buildPrompt()).text, imageUrls: attachments }),
            })
        } else {
            let prompt: Awaited<ReturnType<typeof buildPrompt>>
            try {
                prompt = await buildPrompt()
            } catch (error) {
                if (!(error instanceof MissingArtifactError)) throw error
                await releaseClaim()
                return NextResponse.json({ detail: error.message }, { status: 400 })
            }
            const now = new Date()
            const userMessage: AgentSessionMessage = {
                id: messageId,
                role: 'user',
                content,
                attachments,
                jsonArtifacts: prompt.artifactFiles,
                ...(responseAnnotations.length ? { responseAnnotations } : {}),
                createdAt: now.toISOString(),
            }
            turnMessages = [...currentMessages, userMessage]
            const title = existing.titleManuallyEdited ? existing.title : createAgentSessionTitle(turnMessages)

            await prisma.agentSession.update({
                where: { id },
                data: {
                    messagesJson: JSON.stringify(turnMessages),
                    draftContent: '',
                    draftAttachmentsJson: '[]',
                    draftArtifactsJson: '[]',
                    status: 'running',
                    lastError: null,
                    unreadCompletionAt: null,
                    title,
                    updatedAt: now,
                },
            })
            startTurn = (run) => runAgentPrompt({ ...run, text: prompt.text, imageUrls: attachments })
        }

        const streamState = { closed: false, stopHeartbeat: () => {} }
        const bodyStream = new ReadableStream<Uint8Array>({
            async start(controller) {
                const write = (chunk: Uint8Array) => {
                    if (streamState.closed) return
                    try {
                        controller.enqueue(chunk)
                    } catch {
                        streamState.closed = true
                    }
                }
                const send = (event: string, data: unknown) => write(encodeSse(event, data))
                const close = () => {
                    streamState.stopHeartbeat()
                    if (streamState.closed) return
                    streamState.closed = true
                    try {
                        controller.close()
                    } catch {
                        return
                    }
                }
                const streamedMessages = [...turnMessages]
                const releaseLiveMessages = registerLiveAgentMessages(id, streamedMessages)
                let checkpoint = Promise.resolve()
                const saveCheckpoint = () => {
                    const messagesJson = JSON.stringify(streamedMessages)
                    checkpoint = checkpoint.then(async () => {
                        await prisma.agentSession.updateMany({
                            where: { id, ownerId: user.userId, status: 'running' },
                            data: { messagesJson, updatedAt: new Date() },
                        })
                    })
                }

                streamState.stopHeartbeat = startSseHeartbeat(write)
                try {
                    const result = await startTurn({
                        run: activeRun,
                        ownerId: user.userId,
                        novelId: existing.novelId,
                        sessionId: existing.id,
                        category: existing.category,
                        connectionId: existing.connectionId,
                        modelId: existing.modelId,
                        reasoningEffort: existing.reasoningEffort,
                        messages: streamedMessages,
                        send,
                        onCheckpoint: saveCheckpoint,
                    })
                    await checkpoint
                    attachContextWindowToTurn(streamedMessages, result.recorder.contextWindow)
                    const completedAt = new Date()
                    const session = await prisma.agentSession.update({
                        where: { id },
                        data: {
                            connectionId: result.connectionId || existing.connectionId,
                            messagesJson: JSON.stringify(streamedMessages),
                            status: 'idle',
                            lastError: null,
                            unreadCompletionAt: completedAt,
                            updatedAt: completedAt,
                        },
                    })

                    send('done', { session: serializeAgentSession(session) })
                } catch (error) {
                    await Promise.allSettled([checkpoint])
                    if (error instanceof AgentRunStoppedError) {
                        const session = await prisma.agentSession.update({
                            where: { id },
                            data: {
                                messagesJson: JSON.stringify(streamedMessages),
                                status: 'idle',
                                lastError: null,
                                unreadCompletionAt: null,
                                updatedAt: new Date(),
                            },
                        })
                        send('done', { session: serializeAgentSession(session) })
                        return
                    }
                    console.error('Agent run failed:', error)
                    const message = error instanceof Error ? error.message : 'Agent run failed.'
                    const failedAt = new Date()
                    const failedMessages: AgentSessionMessage[] = [
                        ...streamedMessages,
                        {
                            id: createAgentMessageId('agent_error'),
                            role: 'event',
                            kind: 'error',
                            content: message,
                            createdAt: failedAt.toISOString(),
                        },
                    ]
                    const session = await prisma.agentSession.update({
                        where: { id },
                        data: {
                            messagesJson: JSON.stringify(failedMessages),
                            status: 'error',
                            lastError: message,
                            unreadCompletionAt: failedAt,
                            updatedAt: failedAt,
                        },
                    })

                    send('error', { session: serializeAgentSession(session), detail: message })
                } finally {
                    releaseLiveMessages()
                    finishAgentRun(activeRun)
                    close()
                }
            },
            cancel() {
                streamState.closed = true
                streamState.stopHeartbeat()
            },
        })

        return new Response(bodyStream, {
            status: 200,
            headers: {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
            },
        })
    } catch (error) {
        await releaseClaim()
        throw error
    }
}
