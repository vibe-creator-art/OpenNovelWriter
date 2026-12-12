/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

// The real connections module (for getModelThinkingLevels), without Pi's catalog or a database.
const connections = createLoader({
    mocks: {
        '@earendil-works/pi-ai': {},
        '@earendil-works/pi-ai/providers/all': { builtinProviders: () => [] },
        '@/lib/db': { getPrismaClient: () => ({}) },
    },
    real: ['@/lib/agent-models'],
})('lib/server/agent/connections.ts')

function loadRunner({ groups = [] } = {}) {
    return createLoader({
        mocks: {
            '@/lib/server/agent/connections': { ...connections, listAgentModelGroups: async () => groups },
        },
        real: ['@/lib/agent-models', '@/lib/model-refs'],
    })('lib/server/model-runner.ts')
}

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

function chatModel(overrides = {}) {
    return { id: 'writer', name: 'Writer', api: 'openai-completions', provider: 'conn-c', baseUrl: 'https://relay.example/v1', input: ['text'], reasoning: false, contextWindow: 128_000, maxTokens: 16_000, cost: {}, ...overrides }
}

/** A runtime whose streamSimple records its arguments and plays back the given events and final message. */
function fakeRuntime({ events = [], message = {} } = {}) {
    const calls = []
    return {
        calls,
        streamSimple(model, context, options) {
            calls.push({ model, context, options })
            return {
                async *[Symbol.asyncIterator]() { yield* events },
                result: async () => ({ role: 'assistant', content: [{ type: 'text', text: 'OK' }], usage: ZERO_USAGE, stopReason: 'stop', ...message }),
            }
        },
    }
}

function target(runtime, model = chatModel()) {
    return { runtime, model, modelName: model.name, connectionName: 'Relay' }
}

const run = (runner, runtime, model, input) => runner.runModel(target(runtime, model), { sessionId: 'chat_1', ...input })

test('leading system turns become the system prompt; later ones keep their place', async () => {
    const runner = loadRunner()
    const messages = [
        { role: 'system', content: 'A' },
        { role: 'system', content: 'B' },
        { role: 'user', content: 'Q1' },
        { role: 'assistant', content: 'R1' },
        { role: 'system', content: 'Later rule' },
        { role: 'user', content: '  ' },
        { role: 'user', content: 'Q2' },
    ]

    const plain = fakeRuntime()
    await run(runner, plain, chatModel(), { messages })
    const { context } = plain.calls[0]
    assert.equal(context.systemPrompt, 'A\n\nB')
    assert.deepEqual(context.messages.map((message) => [message.role, typeof message.content === 'string' ? message.content : message.content[0].text]), [
        ['user', 'Q1'], ['assistant', 'R1'], ['user', 'Later rule'], ['user', 'Q2'],
    ])
    const earlier = context.messages[1]
    assert.equal(earlier.stopReason, 'stop')
    assert.deepEqual([earlier.api, earlier.provider, earlier.model], ['openai-completions', 'conn-c', 'writer'])

    // Where Pi sends later system messages in place, they stay system messages; Gemini never does.
    const inPlace = fakeRuntime()
    await run(runner, inPlace, chatModel({ compat: { supportsMidConvoSystemMessages: true } }), { messages })
    assert.equal(inPlace.calls[0].context.messages[2].role, 'system')
    const gemini = fakeRuntime()
    await run(runner, gemini, chatModel({ api: 'google-generative-ai', compat: { supportsMidConvoSystemMessages: true } }), { messages })
    assert.equal(gemini.calls[0].context.messages[2].role, 'user')

    const systemOnly = fakeRuntime()
    await run(runner, systemOnly, chatModel(), { messages: [{ role: 'system', content: 'Only' }, { role: 'system', content: 'rules' }] })
    assert.equal(systemOnly.calls[0].context.systemPrompt, undefined)
    assert.deepEqual(systemOnly.calls[0].context.messages.map((message) => [message.role, message.content]), [['user', 'Only\n\nrules']])
})

test('thinking is "high" or the closest level the model has, and absent without reasoning; no temperature or output cap', async () => {
    const runner = loadRunner()
    const options = async (model) => {
        const runtime = fakeRuntime()
        await run(runner, runtime, model, { messages: [{ role: 'user', content: 'Hi' }] })
        return runtime.calls[0].options
    }
    const plain = await options(chatModel())
    assert.deepEqual(Object.keys(plain).sort(), ['disableContinuation', 'sessionId', 'signal'])
    assert.equal(plain.sessionId, 'chat_1')
    assert.equal(plain.disableContinuation, true)
    assert.equal((await options(chatModel({ reasoning: true }))).reasoning, 'high')
    assert.equal((await options(chatModel({ reasoning: true, thinkingLevelMap: { high: null } }))).reasoning, 'medium')
    assert.equal((await options(chatModel({ reasoning: true, thinkingLevelMap: { high: null, xhigh: 'xhigh' } }))).reasoning, 'xhigh')
    assert.equal(Object.hasOwn(await options(chatModel({ reasoning: true, thinkingLevelMap: { minimal: null, low: null, medium: null, high: null } })), 'reasoning'), false)
})

test('deltas stream to the callbacks; the final message gives text, reasoning and usage with cached input counted', async () => {
    const runner = loadRunner()
    const runtime = fakeRuntime({
        events: [
            { type: 'thinking_delta', delta: 'Think' },
            { type: 'text_delta', delta: 'Hel' },
            { type: 'text_delta', delta: 'lo' },
        ],
        message: {
            content: [{ type: 'thinking', thinking: 'Think' }, { type: 'thinking', thinking: 'secret', redacted: true }, { type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }],
            usage: { ...ZERO_USAGE, input: 10, cacheRead: 90, cacheWrite: 5, output: 20, totalTokens: 125 },
        },
    })
    const text = [], reasoning = []
    const result = await run(runner, runtime, chatModel(), {
        messages: [{ role: 'user', content: 'Hi' }],
        onTextDelta: (delta) => text.push(delta),
        onReasoningDelta: (delta) => reasoning.push(delta),
    })
    assert.deepEqual(text, ['Hel', 'lo'])
    assert.deepEqual(reasoning, ['Think'])
    assert.deepEqual(result, { text: 'Hello', reasoningText: 'Think', usage: { inputTokens: 105, outputTokens: 20, totalTokens: 125 }, truncated: false })

    const silent = await run(runner, fakeRuntime(), chatModel(), { messages: [{ role: 'user', content: 'Hi' }] })
    assert.deepEqual(silent, { text: 'OK', truncated: false })
})

test('stop reasons: error throws with a code, abort throws an AbortError, length returns what arrived', async () => {
    const runner = loadRunner()
    const messages = [{ role: 'user', content: 'Hi' }]

    const failed = fakeRuntime({ message: { content: [{ type: 'text', text: 'partial' }], stopReason: 'error', errorMessage: '401 Invalid credential' } })
    await assert.rejects(run(runner, failed, chatModel(), { messages }), (error) => {
        assert.equal(error.name, 'ModelRunError')
        assert.equal(error.code, 'MODEL_RUN_FAILED')
        assert.equal(error.message, '401 Invalid credential')
        return true
    })

    const controller = new AbortController()
    const aborted = fakeRuntime({ message: { stopReason: 'aborted', errorMessage: 'Request was aborted' } })
    aborted.streamSimple = ((streamSimple) => (...args) => { controller.abort(); return streamSimple(...args) })(aborted.streamSimple.bind(aborted))
    await assert.rejects(run(runner, aborted, chatModel(), { messages, signal: controller.signal }), { name: 'AbortError' })
    await assert.rejects(run(runner, fakeRuntime(), chatModel(), { messages, signal: controller.signal }), { name: 'AbortError' }, 'an aborted signal stops before the request')

    const cut = await run(runner, fakeRuntime({ message: { content: [{ type: 'text', text: 'Half a sen' }], stopReason: 'length' } }), chatModel(), { messages })
    assert.deepEqual(cut, { text: 'Half a sen', truncated: true })
})

test('bound models: shown models of ready connections, in binding order, as run_llm TOKENs with "model · connection" names', async () => {
    const groups = [
        { connectionId: 'zen', name: 'Zenmux', ready: true, models: [{ id: 'gpt-6', name: 'GPT-6', shown: true }, { id: 'hidden', name: 'Hidden', shown: false }] },
        { connectionId: 'relay', name: 'Relay', ready: true, models: [{ id: 'google/gemini 3', name: 'Gemini 3', shown: true }] },
        { connectionId: 'off', name: 'Off', ready: false, models: [] },
    ]
    const runner = loadRunner({ groups })
    const refs = [
        { connectionId: 'relay', modelId: 'google/gemini 3' },
        { connectionId: 'zen', modelId: 'hidden' },
        { connectionId: 'off', modelId: 'gpt-6' },
        { connectionId: 'zen', modelId: 'removed' },
        { connectionId: 'zen', modelId: 'gpt-6' },
    ]
    assert.deepEqual(await runner.describeBoundModels('owner', refs), [
        { model: 'relay:google/gemini%203', name: 'Gemini 3 · Relay' },
        { model: 'zen:gpt-6', name: 'GPT-6 · Zenmux' },
    ])
    assert.deepEqual(await runner.describeBoundModels('owner', []), [])
})

test('POST /api/ai/run checks the request before streaming, then streams NDJSON deltas and one end or error event', async () => {
    let user = { userId: 'owner' }
    let outcome = async (input) => {
        await input.onReasoningDelta('R')
        await input.onTextDelta('Hi')
        return { text: 'Hi', reasoningText: 'R', usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 }, truncated: false }
    }
    const runs = []
    const runner = loadRunner()
    const route = createLoader({
        mocks: {
            '@/lib/auth': { getCurrentUser: async () => user },
            '@/lib/server/model-runner': {
                ModelRunError: runner.ModelRunError,
                loadRunnableModel: async (ownerId, ref) => {
                    if (ref.modelId === 'gone') throw new runner.ModelRunError('MODEL_NOT_FOUND', 'Model "gone" is not available.')
                    return { ownerId, ref }
                },
                runModel: async (target, input) => { runs.push({ target, input }); return outcome(input) },
            },
        },
        real: ['@/lib/model-refs', '@/lib/server/abort-error'],
    })('app/api/ai/run/route.ts')
    const post = (body) => route.POST(new Request('http://localhost/api/ai/run', { method: 'POST', body: JSON.stringify(body) }))
    const valid = { connectionId: 'c', modelId: 'm', sessionId: 'chat_1', messages: [{ role: 'user', content: 'Hello' }] }
    const events = async (response) => (await response.text()).trim().split('\n').map((line) => JSON.parse(line))

    const ok = await post(valid)
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get('content-type'), 'application/x-ndjson; charset=utf-8')
    assert.deepEqual(await events(ok), [
        { type: 'reasoning_delta', delta: 'R' },
        { type: 'text_delta', delta: 'Hi' },
        { type: 'end', text: 'Hi', reasoningText: 'R', usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 } },
    ])
    assert.deepEqual(runs[0].target, { ownerId: 'owner', ref: { connectionId: 'c', modelId: 'm' } })
    assert.equal(runs[0].input.sessionId, 'chat_1')
    assert.deepEqual(runs[0].input.messages, [{ role: 'user', content: 'Hello' }])

    outcome = async () => { throw new runner.ModelRunError('MODEL_RUN_FAILED', '429 Too many requests') }
    assert.deepEqual(await events(await post(valid)), [{ type: 'error', code: 'MODEL_RUN_FAILED', message: '429 Too many requests' }])
    outcome = async () => { throw new DOMException('Aborted', 'AbortError') }
    assert.equal((await (await post(valid)).text()), '', 'an abort ends the stream without an event')

    const detail = async (response) => [response.status, (await response.json()).detail]
    assert.deepEqual(await detail(await post({ ...valid, modelId: 'gone' })), [404, 'Model "gone" is not available.'])
    assert.equal((await post({ ...valid, connectionId: '' })).status, 400)
    assert.equal((await post({ ...valid, sessionId: ' ' })).status, 400)
    assert.equal((await post({ ...valid, messages: [] })).status, 400)
    assert.equal((await post({ ...valid, messages: [{ role: 'tool', content: 'x' }] })).status, 400)
    assert.equal((await post({ ...valid, messages: [{ role: 'user', content: ' ' }] })).status, 400)
    user = null
    assert.equal((await post(valid)).status, 401)
})
