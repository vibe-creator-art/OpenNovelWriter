/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, jiti } = require('./tools/test-harness.cjs')

const load = createLoader({
    mocks: {
        '@earendil-works/pi-coding-agent': { calculateContextTokens: (usage) => usage.totalTokens ?? 0 },
        '@/lib/server/agent/compaction': { isNothingToCompact: () => false },
        '@/lib/server/agent/context-breakdown': {
            // Right after compaction no count is reported, and the estimate (900 here) is the size.
            measureAgentContext: (_session, reportedTokens) => ({ usedTokens: reportedTokens ?? 900, breakdown: { messages: reportedTokens ?? 900 } }),
        },
        '@/lib/server/agent/tools/interaction': { UPDATE_PLAN_TOOL: 'update_plan' },
    },
    real: ['@/lib/server/agent-message-projection'],
})
const { AgentRunRecorder } = load('lib/server/agent/event-mapper.ts')

function recorder({ messages = [], session = {} } = {}) {
    const sent = []
    let checkpoints = 0
    const run = new AgentRunRecorder({
        runId: 'run',
        session,
        messages,
        send: (event, data) => sent.push({ event, data }),
        onCheckpoint: () => { checkpoints += 1 },
    })
    return { run, messages, sent, checkpoints: () => checkpoints }
}

const assistant = (stopReason = 'stop') => ({ role: 'assistant', stopReason, usage: {} })
const update = (assistantMessageEvent) => ({ type: 'message_update', assistantMessageEvent })

/** One model response: optional thinking, then text, as Pi streams it. */
function respond(run, { text = [], thinking, stopReason } = {}) {
    run.handle({ type: 'message_start', message: assistant() })
    if (thinking) run.handle(update({ type: 'thinking_delta', contentIndex: 0, delta: thinking }))
    for (const delta of text) run.handle(update({ type: 'text_delta', contentIndex: 1, delta }))
    if (text.length) run.handle(update({ type: 'text_end', contentIndex: 1, content: text.join('') }))
    run.handle({ type: 'message_end', message: assistant(stopReason) })
    run.handle({ type: 'turn_end', message: assistant(stopReason) })
}

test('text before and after a tool call stays as two replies, and identical text is not merged', () => {
    const { run, messages, sent, checkpoints } = recorder()
    respond(run, { text: ['Rea', 'dy.'] })
    run.handle({ type: 'tool_execution_start', toolCallId: 'read', toolName: 'read_chapter', args: { chapterId: 'c1' } })
    run.handle({ type: 'tool_execution_end', toolCallId: 'read', toolName: 'read_chapter', result: { content: [{ type: 'text', text: 'Chapter text' }] }, isError: false })
    respond(run, { text: ['Ready.'] })

    const replies = messages.filter((message) => message.role === 'assistant')
    assert.deepEqual(replies.map((message) => message.content), ['Ready.', 'Ready.'])
    assert.notEqual(replies[0].id, replies[1].id)
    assert.deepEqual(messages.map((message) => message.role), ['assistant', 'event', 'assistant'])
    assert.equal(messages[1].kind, 'tool')
    assert.equal(messages[1].workStatus, 'completed')

    const deltas = sent.filter((item) => item.event === 'assistant_delta').map((item) => item.data)
    assert.deepEqual(deltas.map((delta) => delta.id), [replies[0].id, replies[0].id, replies[1].id])
    assert.deepEqual(deltas.map((delta) => delta.delta), ['Rea', 'dy.', 'Ready.'])
    assert.equal(checkpoints(), 2)
})

test('the final text replaces streamed text when the provider corrects it', () => {
    const { run, messages } = recorder()
    run.handle({ type: 'message_start', message: assistant() })
    run.handle(update({ type: 'text_delta', contentIndex: 0, delta: 'Draf' }))
    run.handle(update({ type: 'text_end', contentIndex: 0, content: 'Draft done.' }))
    run.handle({ type: 'message_end', message: assistant() })
    assert.deepEqual(messages.map((message) => message.content), ['Draft done.'])
})

test('reasoning left open by an aborted response is closed, and the abort is recorded', () => {
    const { run, messages, sent } = recorder()
    respond(run, { thinking: 'Checking continuity.', stopReason: 'aborted' })
    assert.equal(messages[0].kind, 'reasoning')
    assert.equal(messages[0].workStatus, 'completed')
    assert.equal(run.aborted, true)
    assert.deepEqual(sent.map((item) => item.event), ['reasoning_delta', 'event'])
})

test('a failed response keeps its error until a later response succeeds', () => {
    const { run } = recorder()
    run.handle({ type: 'message_start', message: assistant() })
    run.handle({ type: 'message_end', message: { ...assistant('error'), errorMessage: 'Rate limited' } })
    assert.equal(run.lastError, 'Rate limited')
    respond(run, { text: ['OK'] })
    assert.equal(run.lastError, null)
})

test('replies that failed after streaming only blank text are not stored; the retried reply is', (t) => {
    t.mock.method(console, 'warn', () => {})
    const { run, messages } = recorder()
    for (const blank of [' ', ' \u200b']) {
        run.handle({ type: 'message_start', message: assistant() })
        run.handle(update({ type: 'text_delta', contentIndex: 0, delta: blank }))
        run.handle({ type: 'message_end', message: { ...assistant('error'), errorMessage: 'Stream ended without finish_reason' } })
        run.handle({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: 'Stream ended without finish_reason' })
    }
    respond(run, { text: ['Done.'] })
    assert.deepEqual(messages.map((message) => message.content), ['Done.'])
})

test('a failed reply that streamed real text keeps it', () => {
    const { run, messages } = recorder({ messages: [{ id: 'earlier', role: 'assistant', content: ' ', createdAt: '' }] })
    run.handle({ type: 'message_start', message: assistant() })
    run.handle(update({ type: 'text_delta', contentIndex: 0, delta: '第一句' }))
    run.handle({ type: 'message_end', message: { ...assistant('error'), errorMessage: 'Stream ended without finish_reason' } })
    // Only this run's own replies are looked at: an earlier run's message stays as stored.
    assert.deepEqual(messages.map((message) => message.content), [' ', '第一句'])
})

test('an automatic retry is sent to the panel with the provider error, and nothing is stored', (t) => {
    t.mock.method(console, 'warn', () => {})
    const { run, messages, sent } = recorder()
    run.handle({ type: 'auto_retry_start', attempt: 2, maxAttempts: 3, delayMs: 4000, errorMessage: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' })
    assert.deepEqual(sent, [{
        event: 'retry',
        data: { attempt: 2, maxAttempts: 3, delayMs: 4000, detail: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' },
    }])
    assert.deepEqual(messages, [])
})

test('a turn\'s context window goes on that run\'s latest message, never on an earlier turn\'s reply', () => {
    const session = {
        model: { contextWindow: 10000 },
        getSessionStats: () => ({ tokens: { input: 3000, cacheRead: 0, cacheWrite: 0, output: 200 } }),
    }
    const earlier = { id: 'earlier-reply', role: 'assistant', content: 'Done.', createdAt: '2026-12-01T00:00:00.000Z' }
    const user = { id: 'user-2', role: 'user', content: 'Check chapter two.', createdAt: '2026-12-01T00:01:00.000Z' }
    const { run, messages, sent } = recorder({ messages: [earlier, user], session })
    const usage = { input: 2500, cacheRead: 0, cacheWrite: 0, output: 100, totalTokens: 2600 }

    // A model request that answers nothing yet: no message of this run to carry the window.
    run.handle({ type: 'turn_end', message: { role: 'assistant', stopReason: 'toolUse', usage } })
    assert.deepEqual(messages.map((message) => message.contextWindow), [undefined, undefined])
    assert.equal(run.contextWindow.usedTokens, 2600)

    // A turn of tool calls only: the window goes on the tool call.
    run.handle({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'novel/outline.md' } })
    run.handle({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', result: { content: [] }, isError: false })
    run.handle({ type: 'turn_end', message: { role: 'assistant', stopReason: 'toolUse', usage } })
    assert.equal(messages[0].contextWindow, undefined)
    assert.equal(messages[1].contextWindow, undefined)
    assert.equal(messages[2].kind, 'tool')
    assert.equal(messages[2].contextWindow.usedTokens, 2600)
    assert.deepEqual(messages[2].contextWindow.breakdown, { messages: 2600 })
    assert.equal(sent.filter((item) => item.event === 'context_window').length, 2)
})

test('after compaction the context window is the estimate, until the model reports a count again', () => {
    const session = {
        model: { contextWindow: 10000 },
        getContextUsage: () => ({ tokens: null, contextWindow: 10000, percent: null }),
        getSessionStats: () => ({ tokens: { input: 3000, cacheRead: 0, cacheWrite: 0, output: 200 } }),
    }
    const { run, messages, sent } = recorder({ session })
    run.handle({ type: 'compaction_start' })
    run.handle({ type: 'compaction_end', result: { summary: 'Summary' } })
    assert.equal(messages[0].kind, 'context_compaction')
    assert.equal(messages[0].contextWindow.usedTokens, 900)
    assert.equal(messages[0].contextWindow.usagePercent, 9)
    assert.equal(messages[0].contextWindow.lastTokenUsage, null)
    assert.deepEqual(sent.at(-1).data.contextWindow.breakdown, { messages: 900 })
})

test('update_plan becomes a plan_update event instead of a tool card', () => {
    const { run, messages, sent } = recorder()
    const plan = [{ step: 'Read the chapter', status: 'completed' }, { step: 'Revise', status: 'inProgress' }]
    run.handle({ type: 'tool_execution_start', toolCallId: 'p1', toolName: 'update_plan', args: { plan } })
    run.handle({ type: 'tool_execution_end', toolCallId: 'p1', toolName: 'update_plan', result: { details: { explanation: null, plan } }, isError: false })
    assert.equal(messages.length, 1)
    assert.equal(messages[0].kind, 'plan_update')
    assert.equal(messages[0].content, `Updated Plan\n\n${JSON.stringify({ explanation: null, plan }, null, 2)}`)
    assert.deepEqual(sent.map((item) => item.event), ['event'])
})

test('the conversation\'s edit line is drawn from what the tool gives the interface, not from the counts the model reads', () => {
    const { projectAgentMessage } = jiti('@/lib/server/agent-message-projection')
    const { run, messages } = recorder()
    const display = { chapterId: 'c1', failedCount: 1, applied: [{ id: 'edit-1' }, { id: 'edit-2' }] }
    run.handle({ type: 'tool_execution_start', toolCallId: 'e1', toolName: 'edit_chapter_content', args: { chapterId: 'c1' } })
    run.handle({
        type: 'tool_execution_end', toolCallId: 'e1', toolName: 'edit_chapter_content', isError: false,
        result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: true, chapterId: 'c1', regions: [{ removedChars: 6, addedChars: 12 }], chapterWordCount: 12, failed: [{ index: 1, error: 'x' }] }) }],
            details: { displayText: JSON.stringify(display) },
        },
    })
    // The stored message is what a reopened session is drawn from.
    const [stored] = messages.filter((message) => message.kind === 'tool')
    assert.deepEqual(projectAgentMessage(stored).manuscriptEdit, { chapterId: 'c1', failedCount: 1, editIds: ['edit-1', 'edit-2'] })
})

test('a call is titled with its key argument; names are listed', () => {
    const { run, messages } = recorder()
    const titled = (toolName, args) => {
        run.handle({ type: 'tool_execution_start', toolCallId: `t${messages.length}`, toolName, args })
        return messages.at(-1).content
    }
    assert.equal(titled('query_story_state', { names: ['洛海瑶', '魏无极'], category: 'LOCATION' }), 'query_story_state: 洛海瑶、魏无极')
    assert.equal(titled('query_story_state', { category: 'EVENT' }), 'query_story_state')
    assert.equal(titled('inspect_story_ledger', { query: '海瑶' }), 'inspect_story_ledger: 海瑶')
    assert.equal(titled('get_writing_context', { chapterId: 'c1', focus: '洛海瑶进城' }), 'get_writing_context: 洛海瑶进城')
    assert.equal(titled('get_writing_context', { chapterId: 'c1' }), 'get_writing_context')
})
