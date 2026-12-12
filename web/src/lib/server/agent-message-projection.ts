import type { AgentRunEvent } from '@/lib/api'
import { createHash } from 'node:crypto'
import type { AgentSessionMessage } from '@/lib/server/agent-session'
import { getWorkEventBody, getWorkEventTitle } from '@/lib/agent-work-events'
import { findManuscriptEditPayload } from '@/lib/agent-manuscript-edit'

export function agentMessageDetailVersion(message: AgentSessionMessage) {
    return createHash('sha256').update(JSON.stringify([message.id, message.content, message.toolInput ?? null, message.workStatus ?? null, message.attachments ?? []])).digest('hex')
}

export function projectAgentMessage(message: AgentSessionMessage): AgentSessionMessage {
    if (message.role !== 'event' || message.kind !== 'tool') return message
    const title = getWorkEventTitle(message.content)
    const manuscriptEdit = title.includes('edit_chapter_content')
        ? findManuscriptEditPayload(getWorkEventBody(message.content))
        : null
    return {
        id: message.id,
        role: message.role,
        kind: message.kind,
        workStatus: message.workStatus,
        content: title.slice(0, 240),
        createdAt: message.createdAt,
        contextWindow: message.contextWindow,
        ...(message.retriedAt ? { retriedAt: message.retriedAt } : {}),
        detailVersion: agentMessageDetailVersion(message),
        ...(manuscriptEdit ? { manuscriptEdit } : {}),
    }
}

export function projectAgentRunEvent(event: AgentRunEvent): AgentRunEvent {
    const message: AgentSessionMessage = {
        ...event,
        role: 'event',
        content: [event.title, event.content].filter(Boolean).join('\n\n'),
    }
    const projected = projectAgentMessage(message)
    if (projected === message) return event
    const separator = projected.content.indexOf('\n\n')
    return {
        id: event.id,
        kind: event.kind,
        title: separator < 0 ? projected.content : projected.content.slice(0, separator),
        content: separator < 0 ? '' : projected.content.slice(separator + 2),
        workStatus: projected.workStatus,
        detailVersion: projected.detailVersion,
        manuscriptEdit: projected.manuscriptEdit,
        createdAt: event.createdAt,
    }
}
