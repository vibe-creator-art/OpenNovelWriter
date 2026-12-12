import type { AgentSessionMessage } from '@/lib/server/agent-session'

/** The custom message type of the note a retried turn starts with. */
export const AGENT_RETRY_MESSAGE_TYPE = 'onw-retry'

/** What the model reads when the author retries a turn whose reply failed. */
export const AGENT_RETRY_NOTE =
    '[OpenNovelWriter] The request for your reply failed before it was complete, and the author asked to try again. Carry on from where you stopped.'

/**
 * The turn the conversation ended on with a failure: its author message and that message's index.
 * A turn failed when an error is recorded after its message and no reply or author message
 * followed the error. Null when there is nothing to retry.
 */
export function findFailedAgentTurn(messages: AgentSessionMessage[]) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (message.role === 'user' || message.role === 'assistant') return null
        if (message.kind !== 'error') continue
        const turnIndex = messages.findLastIndex((item, itemIndex) => itemIndex < index && item.role === 'user')
        return turnIndex < 0 ? null : { index: turnIndex, message: messages[turnIndex] }
    }
    return null
}

/**
 * Whether the agent's context holds the turn that started at `startedAt`. The turn's author message
 * enters the context as a user message when its run starts, so a turn that failed before that (no
 * model, a missing key) is not there.
 */
export function agentContextHasTurn(messages: readonly { role: string; timestamp?: number }[], startedAt: number) {
    return messages.some((message) => message.role === 'user' && (message.timestamp ?? -Infinity) >= startedAt)
}
