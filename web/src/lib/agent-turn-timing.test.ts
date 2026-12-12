import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AgentSessionMessage } from '@/lib/api'
import { getAgentSessionTimerStart, getLastTurnTimerStart, getLiveTimerStart } from './agent-turn-timing'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, 0) + seconds * 1000).toISOString()
const time = (seconds: number) => Date.parse(at(seconds))

const firstAsk: AgentSessionMessage = { id: 'ask-1', role: 'user', content: 'Tidy the ending', createdAt: at(0) }
const firstReply: AgentSessionMessage = { id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: at(30) }
const secondAsk: AgentSessionMessage = { id: 'ask-2', role: 'user', content: 'Now the opening', createdAt: at(100) }
const read: AgentSessionMessage = { id: 'read', role: 'event', kind: 'tool', workStatus: 'completed', content: 'read', createdAt: at(104) }
const history = [firstAsk, firstReply, secondAsk, read]

test('the timer counts from the last turn, not from an earlier finished one', () => {
    assert.equal(getLastTurnTimerStart(history), time(100))
    // What comes before the first message of the author's is a turn of its own.
    assert.equal(getLastTurnTimerStart([read]), time(104))
    assert.equal(getLastTurnTimerStart([]), null)
})

test('a retry inside the last turn moves the start as the panel\'s live timer does', () => {
    // The run failed 12 seconds in; the author retried at 200, so the timer goes on from 12s then.
    const failure: AgentSessionMessage = { id: 'failure', role: 'event', kind: 'error', content: '503', createdAt: at(112), retriedAt: at(200) }
    const messages = [...history, failure]
    assert.equal(getLastTurnTimerStart(messages), time(188))
    assert.equal(getLastTurnTimerStart(messages), getLiveTimerStart([secondAsk, read, failure]))
})

test('loaded messages say when the turn started, before the summary does', () => {
    assert.equal(getAgentSessionTimerStart({ messages: history, historyLoaded: true, turnStartedAt: at(5) }), time(100))
})

test('a session known only from the list counts from the summary\'s start', () => {
    assert.equal(getAgentSessionTimerStart({ messages: [], historyLoaded: false, turnStartedAt: at(100) }), time(100))
    assert.equal(getAgentSessionTimerStart({ turnStartedAt: at(100) }), time(100))
    // Messages left from before the history went stale do not count.
    assert.equal(getAgentSessionTimerStart({ messages: [firstAsk], historyLoaded: false, turnStartedAt: at(100) }), time(100))
})

test('no messages and no start: no timer', () => {
    assert.equal(getAgentSessionTimerStart({ messages: [], historyLoaded: false, turnStartedAt: null }), null)
    assert.equal(getAgentSessionTimerStart({ messages: [], historyLoaded: true, turnStartedAt: null }), null)
    assert.equal(getAgentSessionTimerStart({ turnStartedAt: 'not a date' }), null)
})
