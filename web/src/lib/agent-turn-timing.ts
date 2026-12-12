import type { AgentSession, AgentSessionMessage } from '@/lib/api'

/** What timing reads from a message; the server's stored messages and the panel's both have it. */
type TimedMessage = Pick<AgentSessionMessage, 'role' | 'kind' | 'retriedAt' | 'createdAt'>

export function getMessageTime(message: TimedMessage) {
    const time = new Date(message.createdAt).getTime()
    return Number.isFinite(time) ? time : null
}

/** When the author retried the turn from this message; null when it was not or does not say. */
export function getRetryTime(message: TimedMessage) {
    const time = message.retriedAt ? new Date(message.retriedAt).getTime() : NaN
    return Number.isFinite(time) ? time : null
}

/**
 * From the author's message to the last thing the turn produced, less the waits before its retries:
 * a retry carries on the same turn, and the author may come back to it much later. The retried run
 * counts from the retry, or, after a failure that does not say when it was retried, from the run's
 * first output.
 */
export function getTurnDuration(messages: TimedMessage[]) {
    const startedAt = messages[0] ? getMessageTime(messages[0]) : null
    if (startedAt === null) return null
    let latest = startedAt
    let duration = 0
    // After a failure, or a stopped retry, the turn waits: until the retry when that is known, else
    // until the next output.
    let waitingUntil: number | null | undefined
    for (const message of messages.slice(1)) {
        const time = getMessageTime(message)
        if (time === null) continue
        if (time > latest) {
            const from = waitingUntil === undefined ? latest : waitingUntil === null ? time : Math.max(latest, waitingUntil)
            duration += Math.max(0, time - from)
            latest = time
        }
        waitingUntil = getRetryTime(message) ?? (message.kind === 'error' ? null : undefined)
    }
    return duration
}

/**
 * Where the live timer of a running turn counts from, so that it shows the turn's working time: the
 * work before the last retry, then the time since that retry.
 */
export function getLiveTimerStart(messages: TimedMessage[]) {
    for (let index = messages.length - 1; index > 0; index -= 1) {
        const retriedAt = getRetryTime(messages[index])
        if (retriedAt !== null) return retriedAt - (getTurnDuration(messages.slice(0, index + 1)) ?? 0)
    }
    return messages[0] ? getMessageTime(messages[0]) : null
}

/**
 * Where the live timer of a conversation's last turn counts from. A turn starts at the author's
 * message, as the panel splits them; what comes before the first one is a turn of its own.
 */
export function getLastTurnTimerStart(messages: TimedMessage[]) {
    let start = 0
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index].role === 'user') {
            start = index
            break
        }
    }
    return getLiveTimerStart(messages.slice(start))
}

/**
 * Where a running session's live timer counts from. The messages say it best once they are loaded;
 * a session known only from the list has the time the server worked out from them.
 */
export function getAgentSessionTimerStart(
    session: Pick<AgentSession, 'turnStartedAt'> & { messages?: TimedMessage[]; historyLoaded?: boolean }
) {
    if (session.historyLoaded !== false && session.messages?.length) return getLastTurnTimerStart(session.messages)
    const time = session.turnStartedAt ? Date.parse(session.turnStartedAt) : NaN
    return Number.isFinite(time) ? time : null
}
