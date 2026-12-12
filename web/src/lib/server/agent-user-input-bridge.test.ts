import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
    AgentUserInputCancelledError,
    createAgentUserInputRequest,
    listAgentUserInputRequests,
    resolveAgentUserInput,
    skipAgentUserInputForNovel,
    subscribeAgentUserInput,
    waitForAgentUserInput,
} from './agent-user-input-bridge'

function request(sessionId: string) {
    return createAgentUserInputRequest(sessionId, [
        { question: 'Which direction?', isSecret: false, options: [{ label: 'North', description: 'Take the northern route.' }] },
        { question: 'Which pace?', isSecret: false, options: null },
    ])
}

function recordEvents(sessionId: string) {
    const events: string[] = []
    const unsubscribe = subscribeAgentUserInput(sessionId, {
        onRequest: (item) => events.push(`request:${item.id}`),
        onResolved: (id) => events.push(`resolved:${id}`),
    })
    return { events, unsubscribe }
}

test('questions get ids in order and answers come back under them', async () => {
    const item = request('answers')
    assert.deepEqual(item.questions.map((question) => question.id), ['q1', 'q2'])
    const { events, unsubscribe } = recordEvents(item.sessionId)
    const result = waitForAgentUserInput(item, 'novel')
    assert.deepEqual(listAgentUserInputRequests(item.sessionId), [item])
    const response = { answers: { q1: { answers: ['North'] }, q2: { answers: ['Slow'] } } }
    assert.equal(resolveAgentUserInput('another-session', item.id, response).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: [] }).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: { unknown: { answers: ['North'] } } }).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: { q1: { answers: [1] } } }).ok, false)
    assert.equal(listAgentUserInputRequests(item.sessionId).length, 1)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, response).ok, true)
    assert.deepEqual(await result, response)
    assert.deepEqual(events, [`request:${item.id}`, `resolved:${item.id}`])
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, response).ok, false)
    unsubscribe()
})

test('an empty answer set skips the questions', async () => {
    const item = request('skip')
    const result = waitForAgentUserInput(item, 'novel')
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {} }).ok, true)
    assert.deepEqual(await result, { answers: {} })
    assert.deepEqual(listAgentUserInputRequests(item.sessionId), [])
})

test('a reply from the message box answers all the questions at once', async () => {
    const item = request('reply')
    const result = waitForAgentUserInput(item, 'novel')
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {}, reply: '   ' }).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {}, reply: 1 }).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: { q1: { answers: ['North'] } }, reply: 'North, slowly' }).ok, false)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {}, reply: ' North, slowly ' }).ok, true)
    assert.deepEqual(await result, { answers: {}, reply: 'North, slowly' })
})

test('a question nobody answers in time lets the run go on', async () => {
    const item = request('timeout')
    const { events, unsubscribe } = recordEvents(item.sessionId)
    assert.deepEqual(await waitForAgentUserInput(item, 'novel', undefined, 5), { answers: {}, timedOut: true })
    assert.deepEqual(listAgentUserInputRequests(item.sessionId), [])
    assert.deepEqual(events, [`request:${item.id}`, `resolved:${item.id}`])
    unsubscribe()

    // An answer that arrives first wins, and the timer does nothing afterwards.
    const answered = request('timeout-answered')
    const result = waitForAgentUserInput(answered, 'novel', undefined, 5)
    resolveAgentUserInput(answered.sessionId, answered.id, { answers: {} })
    assert.deepEqual(await result, { answers: {} })
    await new Promise((resolve) => setTimeout(resolve, 15))
})

test('stopping the run cancels the wait without inventing an answer', async () => {
    const item = request('cancel')
    const { events, unsubscribe } = recordEvents(item.sessionId)
    const controller = new AbortController()
    const result = waitForAgentUserInput(item, 'novel', controller.signal)
    const rejected = assert.rejects(result, AgentUserInputCancelledError)
    controller.abort()
    await rejected
    assert.deepEqual(listAgentUserInputRequests(item.sessionId), [])
    assert.deepEqual(events, [`request:${item.id}`, `resolved:${item.id}`])
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {} }).ok, false)
    unsubscribe()
    await assert.rejects(waitForAgentUserInput(request('cancel'), 'novel', controller.signal), AgentUserInputCancelledError)
    assert.deepEqual(listAgentUserInputRequests('cancel'), [])
})

test('stopping after the answer arrived changes nothing', async () => {
    const item = request('late-abort')
    const controller = new AbortController()
    const result = waitForAgentUserInput(item, 'novel', controller.signal)
    assert.equal(resolveAgentUserInput(item.sessionId, item.id, { answers: {} }).ok, true)
    controller.abort()
    assert.deepEqual(await result, { answers: {} })
})

test('turning questions off skips only that novel\'s pending questions', async () => {
    const first = request('disabled')
    const second = request('other')
    const firstResult = waitForAgentUserInput(first, 'novel')
    const secondResult = waitForAgentUserInput(second, 'another-novel')
    skipAgentUserInputForNovel('novel')
    assert.deepEqual(await firstResult, { answers: {} })
    assert.deepEqual(listAgentUserInputRequests('disabled'), [])
    assert.equal(listAgentUserInputRequests('other').length, 1)
    resolveAgentUserInput(second.sessionId, second.id, { answers: {} })
    await secondResult
})

test('listeners only hear their own session and stop after unsubscribing', async () => {
    const { events, unsubscribe } = recordEvents('listener-a')
    const other = request('listener-b')
    const otherResult = waitForAgentUserInput(other, 'novel')
    resolveAgentUserInput(other.sessionId, other.id, { answers: {} })
    await otherResult
    unsubscribe()
    const mine = request('listener-a')
    const mineResult = waitForAgentUserInput(mine, 'novel')
    resolveAgentUserInput(mine.sessionId, mine.id, { answers: {} })
    await mineResult
    assert.deepEqual(events, [])
})
