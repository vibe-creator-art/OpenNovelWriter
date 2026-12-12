import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentMessageDetailVersion, projectAgentMessage, projectAgentRunEvent } from './agent-message-projection'
import { parseAgentSessionMessages, serializeAgentSession, serializeAgentSessionSummary, type AgentSessionMessage, type AgentSessionRecord } from './agent-session'
import { getLiveAgentMessages, registerLiveAgentMessages } from './agent-live-messages'

const tool: AgentSessionMessage = {
    id: 'tool-1', role: 'event', kind: 'tool', workStatus: 'completed',
    content: `opennovelwriter.query_story_state\n\n${'PRIVATE_RESULT'.repeat(30_000)}`,
    toolInput: 'PRIVATE_ARGUMENTS', createdAt: '2026-09-11T00:00:00.000Z',
}
const messages: AgentSessionMessage[] = [
    { id: 'user-1', role: 'user', content: 'Review the chapter', createdAt: tool.createdAt },
    tool,
    { id: 'reply-1', role: 'assistant', content: 'The chapter is ready.', attachments: ['/uploads/result.png'], createdAt: tool.createdAt },
]
const record = {
    continuationPanelId: null,
    id: 'session-1', category: 'general', title: 'Review', titleManuallyEdited: false,
    modelId: 'gpt-6-astra', reasoningEffort: 'high', connectionId: null,
    draftContent: 'Unsent draft', draftAttachmentsJson: '["/uploads/reference.png"]', draftArtifactsJson: '[]',
    status: 'idle', lastError: null, unreadCompletionAt: null, novelId: 'novel-1', ownerId: 'owner-1',
    createdAt: new Date(tool.createdAt), updatedAt: new Date(tool.createdAt), messagesJson: JSON.stringify(messages),
} satisfies AgentSessionRecord

test('list summaries contain previews and counts without any history or tool payload', () => {
    const summary = serializeAgentSessionSummary(record)
    assert.equal(summary.messageCount, 3)
    assert.equal(summary.previewTitle, 'Review the chapter')
    assert.equal(summary.previewText, 'The chapter is ready.')
    assert.equal('messages' in summary, false)
    assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 2_000)
    assert.doesNotMatch(JSON.stringify(summary), /PRIVATE_RESULT|PRIVATE_ARGUMENTS/)
    assert.deepEqual(summary.draftAttachments, ['/uploads/reference.png'])
})

test('opening a session delivers replies and tool descriptors, keeping stored results intact', () => {
    const session = serializeAgentSession(record)
    assert.equal(session.historyLoaded, true)
    assert.equal(session.messages[0].content, messages[0].content)
    assert.equal(session.messages[2].content, messages[2].content)
    assert.deepEqual(session.messages[2].attachments, ['/uploads/result.png'])
    assert.equal(session.messages[1].content, 'opennovelwriter.query_story_state')
    assert.ok(session.messages[1].detailVersion)
    assert.ok(Buffer.byteLength(JSON.stringify(session)) < 3_000)
    assert.doesNotMatch(JSON.stringify(session), /PRIVATE_RESULT|PRIVATE_ARGUMENTS/)
    assert.equal(parseAgentSessionMessages(record.messagesJson)[1].content, tool.content)
})

test('a step a retry was started from still says when, once slimmed for the panel', () => {
    // A stopped retry left this step last in its failed turn; the author retried from there.
    const retriedAt = '2026-09-11T00:05:00.000Z'
    const stopped = serializeAgentSession({ ...record, messagesJson: JSON.stringify([messages[0], { ...tool, retriedAt }]) })
    assert.equal(stopped.messages[1].retriedAt, retriedAt)
    assert.equal(stopped.messages[1].content, 'opennovelwriter.query_story_state')
    assert.equal('retriedAt' in serializeAgentSession(record).messages[1], false)
})

test('live and persisted messages have the same detail version, which changes with the result', () => {
    assert.equal(agentMessageDetailVersion(tool), agentMessageDetailVersion(parseAgentSessionMessages(JSON.stringify([tool]))[0]))
    assert.notEqual(agentMessageDetailVersion(tool), agentMessageDetailVersion({ ...tool, content: `${tool.content}new` }))
    const event = { id: tool.id, kind: 'tool', workStatus: tool.workStatus, title: 'opennovelwriter.query_story_state', content: tool.content.split('\n\n')[1], toolInput: tool.toolInput, createdAt: tool.createdAt }
    const projected = projectAgentRunEvent(event)
    assert.equal(projected.detailVersion, projectAgentMessage(tool).detailVersion)
    assert.doesNotMatch(JSON.stringify(projected), /PRIVATE_RESULT|PRIVATE_ARGUMENTS/)
})

test('a chapter edit keeps the records it left for review, without the raw tool-result envelope', () => {
    const result = { chapterId: 'chapter-1', applied: [{ id: 'edit-1' }, { id: 'edit-2' }], failedCount: 0 }
    const message = { ...tool, content: `opennovelwriter.edit_chapter_content\n\n${JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(result) }], extra: 'PRIVATE_RESULT' })}` }
    const projected = projectAgentMessage(message)
    assert.deepEqual(projected.manuscriptEdit, { chapterId: 'chapter-1', failedCount: 0, editIds: ['edit-1', 'edit-2'] })
    assert.doesNotMatch(JSON.stringify(projected), /PRIVATE_RESULT|PRIVATE_ARGUMENTS/)
})

test('an edit that left nothing to review still gets its line in the conversation', () => {
    const result = { chapterId: 'chapter-1', applied: [], failedCount: 0 }
    const message = { ...tool, content: `opennovelwriter.edit_chapter_content\n\n${JSON.stringify(result)}` }
    assert.deepEqual(projectAgentMessage(message).manuscriptEdit, { chapterId: 'chapter-1', failedCount: 0, editIds: [] })
})

test('plan updates and reasoning keep their display content', () => {
    for (const kind of ['plan_update', 'reasoning']) {
        const event = { id: 'event-1', kind, title: 'Title', content: 'Content', attachments: ['/uploads/result.png'], createdAt: tool.createdAt }
        assert.equal(projectAgentRunEvent(event), event)
    }
})

test('live history is visible before persistence and removed when its run finishes', () => {
    const live = [...messages]
    const release = registerLiveAgentMessages('session-1', live)
    live.push({ ...tool, id: 'new-tool' })
    assert.equal(getLiveAgentMessages('session-1')?.at(-1)?.id, 'new-tool')
    const next = [tool]
    const releaseNext = registerLiveAgentMessages('session-1', next)
    release()
    assert.equal(getLiveAgentMessages('session-1'), next)
    releaseNext()
    assert.equal(getLiveAgentMessages('session-1'), undefined)
})
