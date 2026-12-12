/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, jiti } = require('./test-harness.cjs')

const bridge = jiti('@/lib/server/agent-user-input-bridge')

function interaction(t, { enabled = true } = {}) {
    const workspace = createSessionWorkspace(t)
    const context = { ...workspace.context, sessionId: `session-${Math.random().toString(16).slice(2)}` }
    const settings = { enabled }
    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma: { novel: { findFirst: async () => ({ agentUserInputEnabled: settings.enabled }) } } },
        },
        real: ['@/lib/server/agent-user-input-bridge'],
    })
    const module = load('lib/server/agent/tools/interaction.ts')
    const tools = new Map(module.createInteractionTools(context).map((tool) => [tool.name, tool]))
    return { module, context, settings, tool: (name) => tools.get(name) }
}

/** Wait until the bridge lists a question for the session. */
async function pendingQuestion(sessionId) {
    for (let i = 0; i < 50; i += 1) {
        const [request] = bridge.listAgentUserInputRequests(sessionId)
        if (request) return request
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error('No question was asked')
}

test('both tools are direct, with their rules in the description', (t) => {
    const { module, tool } = interaction(t)
    for (const name of [module.REQUEST_USER_INPUT_TOOL, module.UPDATE_PLAN_TOOL]) {
        const definition = tool(name)
        assert.equal(definition.exposure, 'direct', name)
        // Pi leaves its tool list and rules out of a prompt with its own opening, so nothing may depend on them.
        assert.equal(definition.promptSnippet, undefined, name)
        assert.equal(definition.promptGuidelines, undefined, name)
        assert.ok(definition.description.split('\n').length > 2, name)
        assert.equal(definition.annotations.readOnlyHint, true, name)
    }
    assert.equal(tool('update_plan').executionMode, 'parallel')
    assert.equal(tool('request_user_input').executionMode, 'sequential')
})

test('update_plan returns the whole plan in its details', async (t) => {
    const { tool } = interaction(t)
    const plan = [
        { step: '统一第 3 章称呼', status: 'completed' },
        { step: '统一第 4 章称呼', status: 'in_progress' },
        { step: '统一第 5 章称呼', status: 'pending' },
    ]
    const result = await tool('update_plan').execute('call', { explanation: '  第 4 章称呼更多  ', plan })
    assert.equal(result.content[0].text, 'Plan updated.')
    assert.deepEqual(result.details, { explanation: '第 4 章称呼更多', plan })
    const plain = await tool('update_plan').execute('call', { plan: [{ step: '  只有一步 ', status: 'pending' }] })
    assert.deepEqual(plain.details, { explanation: null, plan: [{ step: '只有一步', status: 'pending' }] })
    await assert.rejects(tool('update_plan').execute('call', { plan: [] }), /plan must be a non-empty array/)
    await assert.rejects(tool('update_plan').execute('call', { plan: [{ step: 'x', status: 'inProgress' }] }), /status must be one of/)
    await assert.rejects(tool('update_plan').execute('call', { plan: [{ step: ' ', status: 'pending' }] }), /step cannot be empty/)
})

test('request_user_input waits for the answer and hides secret answers in the timeline', async (t) => {
    const { tool, context } = interaction(t)
    const call = tool('request_user_input').execute('call', { questions: [
        { question: '用第几人称？', options: [{ label: '第一人称', description: '贴近主角' }, { label: '第三人称', description: '视角更自由' }] },
        { question: '接口密钥？', isSecret: true },
    ] })
    const request = await pendingQuestion(context.sessionId)
    assert.deepEqual(request.questions, [
        { id: 'q1', question: '用第几人称？', isSecret: false, options: [{ label: '第一人称', description: '贴近主角' }, { label: '第三人称', description: '视角更自由' }] },
        { id: 'q2', question: '接口密钥？', isSecret: true, options: null },
    ])
    assert.equal(bridge.resolveAgentUserInput(context.sessionId, request.id, { answers: { q1: { answers: ['第一人称'] }, q2: { answers: ['sk-test'] } } }).ok, true)
    const result = await call
    assert.equal(result.content[0].text, 'The author answered:\n\nQ: 用第几人称？\nA: 第一人称\n\nQ: 接口密钥？\nA: sk-test')
    assert.equal(result.details.displayText, 'The author answered:\n\nQ: 用第几人称？\nA: 第一人称\n\nQ: 接口密钥？\nA: ••••••')
})

test('a skipped question tells the model to continue on assumptions', async (t) => {
    const { tool, context } = interaction(t)
    const call = tool('request_user_input').execute('call', { questions: [{ question: '要不要加一场雨？' }] })
    const request = await pendingQuestion(context.sessionId)
    bridge.resolveAgentUserInput(context.sessionId, request.id, { answers: {} })
    assert.match((await call).content[0].text, /^The author skipped these questions\./)
})

test('a reply typed in the message box reaches the model as one answer to all the questions', async (t) => {
    const { tool, context } = interaction(t)
    const call = tool('request_user_input').execute('call', { questions: [{ question: '用第几人称？' }, { question: '写多长？' }] })
    const request = await pendingQuestion(context.sessionId)
    assert.equal(bridge.resolveAgentUserInput(context.sessionId, request.id, { answers: {}, reply: '第一人称，两千字左右' }).ok, true)
    const result = await call
    assert.equal(result.content[0].text, 'The author replied to these questions in one message:\n\nQ: 用第几人称？\n\nQ: 写多长？\n\nA: 第一人称，两千字左右')
    assert.equal(result.details.displayText, result.content[0].text)
})

test('a reply to a secret question is hidden in the timeline', async (t) => {
    const { tool, context } = interaction(t)
    const call = tool('request_user_input').execute('call', { questions: [{ question: '接口密钥？', isSecret: true }] })
    const request = await pendingQuestion(context.sessionId)
    bridge.resolveAgentUserInput(context.sessionId, request.id, { answers: {}, reply: 'sk-test' })
    const result = await call
    assert.match(result.content[0].text, /A: sk-test$/)
    assert.match(result.details.displayText, /A: ••••••$/)
})

test('a question left unanswered for half an hour lets the run continue on assumptions', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { tool, context } = interaction(t)
    const call = tool('request_user_input').execute('call', { questions: [{ question: '要不要加一场雨？' }] })
    // setTimeout is mocked here, so wait for the question with setImmediate.
    while (bridge.listAgentUserInputRequests(context.sessionId).length === 0) await new Promise(setImmediate)
    t.mock.timers.tick(30 * 60 * 1000 - 1)
    assert.equal(bridge.listAgentUserInputRequests(context.sessionId).length, 1)
    t.mock.timers.tick(1)
    assert.match((await call).content[0].text, /^The author did not answer these questions in time\./)
    assert.deepEqual(bridge.listAgentUserInputRequests(context.sessionId), [])
})

test('stopping the run cancels the question', async (t) => {
    const { tool, context } = interaction(t)
    const controller = new AbortController()
    const call = tool('request_user_input').execute('call', { questions: [{ question: '继续吗？' }] }, controller.signal)
    await pendingQuestion(context.sessionId)
    controller.abort()
    await assert.rejects(call, bridge.AgentUserInputCancelledError)
    assert.deepEqual(bridge.listAgentUserInputRequests(context.sessionId), [])
})

test('with questions turned off, request_user_input asks nothing', async (t) => {
    const { tool, context } = interaction(t, { enabled: false })
    const result = await tool('request_user_input').execute('call', { questions: [{ question: '继续吗？' }] })
    assert.match(result.content[0].text, /turned off/)
    assert.deepEqual(bridge.listAgentUserInputRequests(context.sessionId), [])
    await assert.rejects(tool('request_user_input').execute('call', { questions: [] }), /non-empty array/)
    await assert.rejects(tool('request_user_input').execute('call', { questions: [1, 2, 3, 4].map((n) => ({ question: `${n}?` })) }), /at most 3/)
})

test('the novel setting decides whether request_user_input is declared to the model', (t) => {
    const { module } = interaction(t)
    const calls = []
    const session = (active) => ({
        getActiveToolNames: () => active,
        setActiveToolsByName: (names) => calls.push(names),
    })
    module.applyUserInputSetting(session(['read', 'request_user_input', 'update_plan']), false)
    module.applyUserInputSetting(session(['read', 'update_plan']), true)
    module.applyUserInputSetting(session(['read', 'request_user_input']), true)
    module.applyUserInputSetting(session(['read']), false)
    assert.deepEqual(calls, [['read', 'update_plan'], ['read', 'update_plan', 'request_user_input']])
})

test('the run recorder turns update_plan into a plan_update event instead of a tool card', (t) => {
    const { module } = interaction(t)
    const load = createLoader({ mocks: {
        '@earendil-works/pi-coding-agent': { calculateContextTokens: () => 0 },
        '@/lib/server/agent/tools/interaction': module,
        '@/lib/server/agent-message-projection': { projectAgentRunEvent: (event) => event },
    } })
    const { AgentRunRecorder } = load('lib/server/agent/event-mapper.ts')
    const messages = []
    const sent = []
    const recorder = new AgentRunRecorder({ runId: 'run', session: {}, messages, send: (event, data) => sent.push({ event, data }) })
    const plan = { explanation: null, plan: [{ step: '读第二幕大纲', status: 'in_progress' }] }
    recorder.handle({ type: 'tool_execution_start', toolCallId: 'p1', toolName: 'update_plan', args: plan })
    recorder.handle({ type: 'tool_execution_end', toolCallId: 'p1', toolName: 'update_plan', isError: false, result: { content: [{ type: 'text', text: 'Plan updated.' }], details: plan } })
    assert.equal(messages.length, 1)
    assert.equal(messages[0].kind, 'plan_update')
    assert.equal(messages[0].content, `Updated Plan\n\n${JSON.stringify(plan, null, 2)}`)
    assert.deepEqual(sent.map((item) => [item.event, item.data.kind, item.data.title]), [['event', 'plan_update', 'Updated Plan']])

    // A rejected plan shows as a failed tool card, so the error is visible.
    recorder.handle({ type: 'tool_execution_end', toolCallId: 'p2', toolName: 'update_plan', isError: true, result: { content: [{ type: 'text', text: 'plan must be a non-empty array.' }] } })
    assert.equal(messages[1].kind, 'tool')
    assert.equal(messages[1].workStatus, 'failed')

    // The timeline shows displayText (secret answers hidden), not the model-facing text.
    recorder.handle({ type: 'tool_execution_start', toolCallId: 'q1', toolName: 'request_user_input', args: { questions: [] } })
    recorder.handle({ type: 'tool_execution_end', toolCallId: 'q1', toolName: 'request_user_input', isError: false, result: { content: [{ type: 'text', text: 'A: sk-test' }], details: { displayText: 'A: ••••••' } } })
    assert.equal(messages[2].content, 'request_user_input\n\nA: ••••••')
})
