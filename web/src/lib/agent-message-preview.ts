import type { AgentSession } from '@/lib/api'

const AGENT_INLINE_REFERENCE_RE = /\[([^\]\r\n]+)\]\((?:model|skill|term|snippet|material|outlineChapter|outlineAct|chapter|act|continuation|image|llm):[^)\r\n]+\)/g

export function flattenAgentMessagePreview(content: string) {
    return content
        .replace(AGENT_INLINE_REFERENCE_RE, (_match, label: string) => label)
        .trim()
        .replace(/\s+/g, ' ')
}

export function getAgentSessionPreviewTitle(
    session: Pick<AgentSession, 'title' | 'titleManuallyEdited'> & { messages?: AgentSession['messages']; previewTitle?: string; historyLoaded?: boolean },
    fallback: string
) {
    if (session.titleManuallyEdited && session.title?.trim()) {
        return flattenAgentMessagePreview(session.title)
    }
    if (session.previewTitle !== undefined && (!session.messages || session.historyLoaded === false)) return session.previewTitle || fallback
    const firstUser = session.messages?.find((message) => message.role === 'user' && message.content.trim())
    if (firstUser) return flattenAgentMessagePreview(firstUser.content).slice(0, 60) || fallback
    return session.title ? flattenAgentMessagePreview(session.title) || fallback : fallback
}

export function getAgentSessionPreviewText(
    session: Pick<AgentSession, 'draftContent'> & { messages?: AgentSession['messages']; previewText?: string; historyLoaded?: boolean },
    fallback: string
) {
    if (session.previewText !== undefined && (!session.messages || session.historyLoaded === false)) return session.previewText || flattenAgentMessagePreview(session.draftContent) || fallback
    const lastMessage = [...(session.messages ?? [])].reverse().find((message) => message.role !== 'event' && message.content.trim())
    const content = lastMessage?.content || session.draftContent
    return content ? flattenAgentMessagePreview(content) || fallback : fallback
}
