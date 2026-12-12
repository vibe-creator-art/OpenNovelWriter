import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseAgentSessionMessages, serializeAgentSessionSummary, type AgentSessionMessage, type AgentSessionRecord } from './agent-session'

test('session history retains annotation comments and source ranges on messages and steering events', () => {
    const responseAnnotations = [{
        text: 'selected reply',
        annotation: 'Explain this choice',
        source: { messageId: 'reply-1', startOffset: 24, endOffset: 38 },
    }]
    const messages = parseAgentSessionMessages(JSON.stringify([
        { id: 'user-1', role: 'user', content: 'Review.', responseAnnotations },
        { id: 'steer-1', role: 'event', kind: 'steer', content: 'Also this.', responseAnnotations },
    ]))
    assert.deepEqual(messages.map((message) => message.responseAnnotations), [responseAnnotations, responseAnnotations])
})

test('a running session\'s summary says when its last turn started; an idle one does not', () => {
    const messages: AgentSessionMessage[] = [
        { id: 'ask-1', role: 'user', content: 'Review.', createdAt: '2026-12-08T09:00:00.000Z' },
        { id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: '2026-12-08T09:00:30.000Z' },
        { id: 'ask-2', role: 'user', content: 'Again.', createdAt: '2026-12-08T09:05:00.000Z' },
        { id: 'read', role: 'event', kind: 'tool', content: 'read', createdAt: '2026-12-08T09:05:04.000Z' },
    ]
    const record = {
        continuationPanelId: null,
        id: 'session-1', category: 'general', title: null, titleManuallyEdited: false,
        modelId: 'gpt-6-astra', reasoningEffort: 'high', connectionId: null,
        draftContent: '', draftAttachmentsJson: '[]', draftArtifactsJson: '[]',
        status: 'running', lastError: null, unreadCompletionAt: null, novelId: 'novel-1', ownerId: 'owner-1',
        createdAt: new Date(messages[0].createdAt), updatedAt: new Date(messages[3].createdAt), messagesJson: JSON.stringify(messages),
    } satisfies AgentSessionRecord
    assert.equal(serializeAgentSessionSummary(record).turnStartedAt, '2026-12-08T09:05:00.000Z')
    assert.equal(serializeAgentSessionSummary({ ...record, status: 'idle' }).turnStartedAt, null)
})
