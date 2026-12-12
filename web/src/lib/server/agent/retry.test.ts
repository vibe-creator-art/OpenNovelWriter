import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AgentSessionMessage } from '@/lib/server/agent-session'
import { agentContextHasTurn, findFailedAgentTurn } from './retry'

const CREATED_AT = '2026-12-10T12:00:00.000Z'

function message(id: string, role: AgentSessionMessage['role'], kind?: string): AgentSessionMessage {
    return { id, role, kind, content: '', createdAt: CREATED_AT }
}

test('the failed turn is the author message before the last error, while nothing answered after it', () => {
    const messages = [
        message('user-1', 'user'),
        message('reply-1', 'assistant'),
        message('user-2', 'user'),
        message('tool-1', 'event', 'tool'),
        message('error-1', 'event', 'error'),
    ]
    assert.deepEqual(findFailedAgentTurn(messages), { index: 2, message: messages[2] })
    // A compaction after the error leaves the turn failed; a reply or a new message does not.
    assert.equal(findFailedAgentTurn([...messages, message('compaction-1', 'event', 'context_compaction')])?.index, 2)
    assert.equal(findFailedAgentTurn([...messages, message('reply-2', 'assistant')]), null)
    assert.equal(findFailedAgentTurn([...messages, message('user-3', 'user')]), null)
    // A turn that ended well, an empty session, or an error with no message before it.
    assert.equal(findFailedAgentTurn(messages.slice(0, 2)), null)
    assert.equal(findFailedAgentTurn([]), null)
    assert.equal(findFailedAgentTurn([message('error-0', 'event', 'error')]), null)
})

test('the agent has a turn once the turn\'s message is in its context', () => {
    const startedAt = Date.parse(CREATED_AT)
    const earlier = { role: 'user', timestamp: startedAt - 60_000 }
    assert.equal(agentContextHasTurn([earlier], startedAt), false)
    assert.equal(agentContextHasTurn([earlier, { role: 'user', timestamp: startedAt + 40 }], startedAt), true)
    // A summary written as the failed run was set up does not stand for the message.
    assert.equal(agentContextHasTurn([earlier, { role: 'compactionSummary', timestamp: startedAt + 40 }], startedAt), false)
})
