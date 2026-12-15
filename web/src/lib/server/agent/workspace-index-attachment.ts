import fs from 'node:fs/promises'
import path from 'node:path'

import type { AgentSession } from '@earendil-works/pi-coding-agent'

import { AGENT_WORKSPACE_INDEX_FILE_NAME } from '@/lib/server/agent-session-workspace'

/**
 * The workspace index (index.md) goes into the model's context on its own: a cheap model does not
 * reliably read the file because the rules say so. It always goes at the head of the author's
 * message. A message of its own before it would come before Pi's system prompt on a session's
 * first run (Pi records the prompt as the run starts, after what the context holds), and on later
 * runs it would make two user messages in a row, which strict chat templates refuse.
 */

const OPENING_TAG = '<workspace_index>'

/** What the model reads before the file's text. */
const WORKSPACE_INDEX_NOTE =
    `[OpenNovelWriter] The workspace index, attached automatically: the author did not write it, and it needs no reply. It is ${AGENT_WORKSPACE_INDEX_FILE_NAME} in the working directory as it is now; read that file again when you need current numbers.`

type ContextMessage = { role: string; content?: unknown }

/**
 * Whether the context holds the index: an author message that starts with it. Live sessions are
 * rebuilt from disk and turns are retried, so this is read from the context every time instead of
 * remembered; a compaction that summarises that message away makes it false again.
 */
export function agentContextHasWorkspaceIndex(messages: readonly ContextMessage[]) {
    return messages.some((message) => message.role === 'user' && (firstText(message.content)?.startsWith(`${OPENING_TAG}\n`) ?? false))
}

function firstText(content: unknown) {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return undefined
    const block = content.find((item): item is { type: 'text'; text: string } => item?.type === 'text' && typeof item.text === 'string')
    return block?.text
}

/**
 * The index as the model reads it, from the text of index.md: the generated-file comment on its
 * first line is left out. Null when nothing is left.
 */
export function formatWorkspaceIndex(fileText: string) {
    const newline = fileText.indexOf('\n')
    const firstLine = newline < 0 ? fileText : fileText.slice(0, newline)
    const body = (/^\s*<!--.*-->\s*$/.test(firstLine) ? fileText.slice(firstLine.length + 1) : fileText).trim()
    if (!body) return null
    return `${OPENING_TAG}\n${WORKSPACE_INDEX_NOTE}\n\n${body}\n</workspace_index>`
}

async function readWorkspaceIndex(workspacePath: string) {
    try {
        return await fs.readFile(path.join(workspacePath, AGENT_WORKSPACE_INDEX_FILE_NAME), 'utf8')
    } catch (error) {
        // An index that cannot be read must not fail the author's turn.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Reading the Agent workspace index failed:', error)
        return null
    }
}

/**
 * The index block this run's author message starts with, or null: the context holds it already,
 * or the file is missing or empty. Only reads the session's context.
 */
export async function workspaceIndexForRun(session: AgentSession, workspacePath: string) {
    if (agentContextHasWorkspaceIndex(session.agent.state.messages)) return null
    const fileText = await readWorkspaceIndex(workspacePath)
    return fileText === null ? null : formatWorkspaceIndex(fileText)
}

/** The author's message with the index at its head, when there is one for this run. */
export function withWorkspaceIndex(text: string, index: string | null) {
    return index ? `${index}\n\n${text}` : text
}
