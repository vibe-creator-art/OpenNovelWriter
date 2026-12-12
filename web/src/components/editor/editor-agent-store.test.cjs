const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createJiti } = require('jiti')

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../../') } })

function deferred() {
    let resolve
    let reject
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise
        reject = rejectPromise
    })
    return { promise, resolve, reject }
}

function summary(session) {
    const { messages, historyLoaded, ...metadata } = session
    return { ...metadata, messageCount: messages.length }
}

test('question recovery preserves drafts and does not resurrect resolved requests', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage, update: api.update, listUserInputRequests: api.listUserInputRequests, answerUserInput: api.answerUserInput }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'question-session', novelId: 'question-novel', category: 'general', status: 'idle',
        draftContent: 'My draft', draftAttachments: ['/reference.png'], draftArtifacts: [], messages: [],
        updatedAt: '2026-09-10T00:00:00Z', lastError: null,
    }
    store.setState({ sessionsByNovel: {
        [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
    } })
    api.update = async () => ({ session })
    const streaming = deferred()
    let streamOptions
    api.streamMessage = (_id, _text, options) => { streamOptions = options; return streaming.promise }
    const run = store.getState().sendMessage(session.novelId, session.id, 'Review the chapter', { preserveComposer: true })
    const first = { id: 'first', sessionId: session.id, questions: [] }
    const second = { ...first, id: 'second' }
    const requests = () => store.getState().userInputRequestsBySession[session.id]
    const refreshResponse = deferred()
    api.listUserInputRequests = () => refreshResponse.promise
    const refresh = store.getState().refreshUserInputRequests(session.id)
    streamOptions.onEvent({ type: 'user_input_request', request: first })
    streamOptions.onEvent({ type: 'user_input_request', request: first })
    assert.equal(requests().length, 1)
    streamOptions.onEvent({ type: 'user_input_resolved', id: first.id })
    refreshResponse.resolve({ requests: [first] })
    await refresh
    assert.deepEqual(requests(), [])
    api.listUserInputRequests = async () => ({ requests: [first, second] })
    await store.getState().refreshUserInputRequests(session.id)
    let submitted
    api.answerUserInput = async (...args) => { submitted = args }
    const response = { answers: { tone: { answers: ['Reflective'] } } }
    await store.getState().answerUserInput(session.id, first.id, response)
    assert.deepEqual(submitted, [session.id, first.id, response])
    assert.deepEqual(requests(), [second])
    const current = store.getState().sessionsByNovel[session.novelId].sessions[0]
    assert.equal(current.draftContent, session.draftContent)
    assert.deepEqual(current.draftAttachments, session.draftAttachments)
    streamOptions.onEvent({ type: 'done', session })
    assert.deepEqual(requests(), [])
    streaming.resolve()
    await run
    await new Promise((resolve) => setTimeout(resolve, 550))
})

test('a model-settings answer is dropped once the settings changed again', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const originalUpdate = api.update
    t.after(() => { api.update = originalUpdate; store.setState(originalState, true) })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'level-session', novelId: 'level-novel', category: 'general', status: 'idle',
        connectionId: 'c1', modelId: 'm1', reasoningEffort: 'low',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: '2026-12-07T00:00:00Z', lastError: null,
    }
    store.setState({ sessionsByNovel: {
        [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
    } })
    const level = () => store.getState().sessionsByNovel[session.novelId].sessions[0].reasoningEffort
    const answers = []
    api.update = (_id, patch) => {
        const answer = deferred()
        answers.push({ patch, answer })
        return answer.promise
    }
    const change = (reasoningEffort) => store.getState().updateModelSettings(session.novelId, session.id, { reasoningEffort })

    // Two steps in a row: the first answer comes back while the second request is still out.
    const first = change('high')
    const second = change('max')
    assert.equal(level(), 'max')
    answers[0].answer.resolve({ session: { ...summary(session), reasoningEffort: 'high' } })
    await first
    assert.equal(level(), 'max', 'the older answer does not put the level back')
    answers[1].answer.resolve({ session: { ...summary(session), reasoningEffort: 'max' } })
    await second
    assert.equal(level(), 'max')

    // A refused older request does not undo the newer choice; a refused latest one restores the model.
    const refused = change('off')
    const kept = change('low')
    answers[2].answer.reject(new Error('refused'))
    await assert.rejects(refused, /refused/)
    assert.equal(level(), 'low')
    answers[3].answer.resolve({ session: { ...summary(session), reasoningEffort: 'low' } })
    await kept
    const last = change('high')
    answers[4].answer.reject(new Error('refused'))
    await assert.rejects(last, /refused/)
    assert.equal(level(), 'low')
})

test('stopping a run removes its pending questions', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const originalStop = api.stop
    t.after(() => { api.stop = originalStop; store.setState(originalState, true) })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'stop-session', novelId: 'stop-novel', category: 'general', status: 'running',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: '2026-12-06T00:00:00Z', lastError: null,
    }
    store.setState({
        sessionsByNovel: { [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null } },
        userInputRequestsBySession: { [session.id]: [{ id: 'question', sessionId: session.id, questions: [] }] },
    })
    api.stop = async () => ({ session: { ...session, status: 'idle' } })
    await store.getState().stop(session.novelId, session.id)
    assert.deepEqual(store.getState().userInputRequestsBySession[session.id], [])
    assert.equal(store.getState().sessionsByNovel[session.novelId].sessions[0].status, 'idle')
})

test('Agent refresh and stream recovery', async (t) => {
    const { useEditorAgentStore: store, flushAgentStreamBuffers } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api, ApiError } = await jiti.import('../../lib/api.ts')
    const originalGet = api.get
    const originalList = api.list
    const originalStream = api.streamMessage
    const originalUpdate = api.update
    api.update = async () => ({ session })
    const originalState = store.getState()
    t.after(() => {
        api.get = originalGet
        api.list = originalList
        api.streamMessage = originalStream
        api.update = originalUpdate
        store.setState(originalState, true)
    })

    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'session-recovery-test', novelId: 'novel-recovery-test', category: 'general',
        status: 'idle', draftContent: '', draftAttachments: [], draftArtifacts: [],
        messages: [], updatedAt: '2026-09-06T00:00:00.000Z', lastError: null,
    }
    const completed = {
        ...session,
        updatedAt: '2026-09-06T00:01:00.000Z',
        messages: [{ id: 'final', role: 'assistant', content: 'Task finished', createdAt: '2026-09-06T00:01:00.000Z' }],
    }
    api.get = async () => ({ session })
    const seed = () => store.setState({
        sessionsByNovel: {
            [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
        },
    })
    const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
    let streamOptions
    let stream
    api.streamMessage = (_id, _content, options) => {
        streamOptions = options
        stream = deferred()
        options.signal.addEventListener('abort', () => stream.resolve(), { once: true })
        return stream.promise
    }

    await t.test('native message IDs separate replies while interleaved work keeps each reply intact', async () => {
        seed()
        const run = store.getState().sendMessage(session.novelId, session.id, 'Check message boundaries')
        const firstAt = session.updatedAt
        const lastAt = '2026-09-06T00:02:00.000Z'
        const delta = (id, text, createdAt = firstAt) => streamOptions.onEvent({ type: 'assistant_delta', id, delta: text, createdAt })
        delta('first', 'Wait')
        streamOptions.onEvent({ type: 'event', event: { id: 'tool', kind: 'command', title: 'sleep', content: '', workStatus: 'running', createdAt: firstAt } })
        delta('first', 'ing.')
        streamOptions.onEvent({ type: 'event', event: { id: 'tool', kind: 'command', title: 'sleep', content: '', workStatus: 'completed', createdAt: firstAt } })
        delta('second', 'hel', lastAt)
        delta('second', 'lo', lastAt)
        delta('third', 'hello', lastAt)
        flushAgentStreamBuffers()
        const replies = current().messages.filter((message) => message.role === 'assistant')
        assert.deepEqual(replies.map((message) => [message.id, message.content, message.createdAt]), [
            ['first', 'Waiting.', firstAt], ['second', 'hello', lastAt], ['third', 'hello', lastAt],
        ])
        const saved = { ...current(), status: 'idle', updatedAt: lastAt }
        streamOptions.onEvent({ type: 'done', session: saved })
        stream.resolve()
        await run
        assert.deepEqual(current().messages.filter((message) => message.role === 'assistant'), replies)
    })

    await t.test('tool start and completion update one row and preserve its arguments', async () => {
        seed()
        const run = store.getState().sendMessage(session.novelId, session.id, 'Check story state')
        const event = { id: 'tool-1', kind: 'tool', title: 'query_story_state', content: '', workStatus: 'running', toolInput: '{"name":"Mira"}', createdAt: session.updatedAt }
        streamOptions.onEvent({ type: 'event', event })
        assert.equal(current().messages.find((message) => message.id === event.id).workStatus, 'running')
        streamOptions.onEvent({ type: 'event', event: { ...event, workStatus: 'completed', content: '{"ok":true}' } })
        const calls = current().messages.filter((message) => message.id === event.id)
        assert.equal(calls.length, 1)
        assert.equal(calls[0].workStatus, 'completed')
        assert.equal(calls[0].toolInput, event.toolInput)
        assert.equal(calls[0].content, 'query_story_state\n\n{"ok":true}')
        streamOptions.onEvent({ type: 'done', session: completed })
        stream.resolve()
        await run
    })

    await t.test('reasoning deltas stay separate and final text survives reload', async () => {
        seed()
        const run = store.getState().sendMessage(session.novelId, session.id, 'Think through the scene')
        const thought = { id: 'thought', delta: 'First', createdAt: session.updatedAt }
        streamOptions.onEvent({ type: 'reasoning_delta', ...thought })
        streamOptions.onEvent({ type: 'assistant_delta', id: 'reply', delta: 'Answer', createdAt: session.updatedAt })
        streamOptions.onEvent({ type: 'reasoning_delta', ...thought, delta: ' thought' })
        flushAgentStreamBuffers()
        assert.equal(current().messages.find((message) => message.id === 'thought').content, 'First thought')
        streamOptions.onEvent({ type: 'event', event: { id: thought.id, kind: 'reasoning', title: '', content: 'Final thought', workStatus: 'completed', createdAt: thought.createdAt } })
        assert.equal(current().messages.filter((message) => message.role === 'assistant').map((message) => message.content).join(''), 'Answer')
        assert.equal(current().messages.filter((message) => message.id === thought.id).length, 1)
        const saved = { ...current(), status: 'idle' }
        streamOptions.onEvent({ type: 'done', session: saved })
        stream.resolve()
        await run
        api.list = async () => ({ sessions: [summary(saved)] })
        await store.getState().loadSessions(session.novelId, { force: true })
        assert.equal(current().messages.find((message) => message.id === 'thought').content, 'Final thought')
    })

    await t.test('a delayed list response cannot erase a completed streamed turn', async () => {
        seed()
        const response = deferred()
        api.list = () => response.promise
        const refresh = store.getState().loadSessions(session.novelId, { force: true })
        const run = store.getState().sendMessage(session.novelId, session.id, 'Run task')
        streamOptions.onEvent({ type: 'done', session: completed })
        stream.resolve()
        await run
        response.resolve({ sessions: [summary(session)] })
        await refresh
        assert.deepEqual(current().messages, completed.messages)
        assert.equal(current().status, 'idle')
    })

    await t.test('a refresh recovers the result after a dropped stream', async () => {
        seed()
        const run = store.getState().sendMessage(session.novelId, session.id, 'Run task')
        stream.reject(new Error('Connection dropped'))
        await assert.rejects(run, /Connection dropped/)
        api.list = async () => ({ sessions: [summary(completed)] })
        api.get = async () => ({ session: completed })
        await store.getState().loadSessions(session.novelId, { force: true })
        await store.getState().loadSession(session.novelId, session.id)
        assert.equal(current().status, 'idle')
        assert.deepEqual(current().messages, completed.messages)
    })

    await t.test('a recovered stalled stream releases the task and ignores late events', async () => {
        seed()
        const run = store.getState().sendMessage(session.novelId, session.id, 'Run task')
        const oldOptions = streamOptions
        api.list = async () => ({ sessions: [summary(completed)] })
        api.get = async () => ({ session: completed })
        await store.getState().loadSessions(session.novelId, { force: true })
        await store.getState().loadSession(session.novelId, session.id)
        await run
        assert.equal(oldOptions.signal.aborted, true)
        assert.deepEqual(current().messages, completed.messages)

        const nextRun = store.getState().sendMessage(session.novelId, session.id, 'Next task')
        assert.notEqual(streamOptions, oldOptions)
        assert.equal(current().status, 'running')
        const nextMessages = current().messages
        oldOptions.onEvent({ type: 'done', session: completed })
        oldOptions.onEvent({ type: 'assistant_delta', id: 'late', delta: 'old output' })
        assert.equal(current().status, 'running')
        assert.equal(current().messages, nextMessages)
        streamOptions.onEvent({ type: 'done', session: completed })
        stream.resolve()
        await nextRun
    })

    for (const status of [400, 404, 409]) {
        await t.test(`HTTP ${status} restores the rejected draft and its attachments`, async () => {
            const draft = { ...session, draftContent: 'Unsent draft', draftAttachments: ['/image.png'], draftArtifacts: [{ fileName: 'draft.json' }] }
            seed()
            store.setState({
                sessionsByNovel: { [session.novelId]: { ...store.getState().sessionsByNovel[session.novelId], sessions: [draft] } },
                imageAttachmentsBySession: { [session.id]: [{ id: 'image', url: '/image.png', status: 'ready' }] },
            })
            const images = store.getState().imageAttachmentsBySession[session.id]
            api.get = async () => ({ session: draft })
            api.streamMessage = async () => { throw new ApiError(status, 'Rejected') }
            await assert.rejects(store.getState().sendMessage(session.novelId, session.id, draft.draftContent), /Rejected/)
            assert.equal(current().status, 'idle')
            assert.deepEqual(current().messages, [])
            assert.equal(current().draftContent, draft.draftContent)
            assert.deepEqual(current().draftAttachments, draft.draftAttachments)
            assert.deepEqual(current().draftArtifacts, draft.draftArtifacts)
            assert.equal(store.getState().imageAttachmentsBySession[session.id], images)
        })
    }

    await t.test('rejection preserves composer edits made while sending, even when cleared again', async () => {
        seed()
        store.getState().updateDraft(session.novelId, session.id, 'Original draft')
        api.get = async () => ({ session })
        const request = deferred()
        api.streamMessage = () => request.promise
        const run = store.getState().sendMessage(session.novelId, session.id, 'Rejected draft')
        store.getState().updateDraft(session.novelId, session.id, 'New draft')
        store.getState().updateDraft(session.novelId, session.id, '')
        request.reject(new ApiError(400, 'Rejected'))
        await assert.rejects(run, /Rejected/)
        assert.equal(current().draftContent, '')
        assert.deepEqual(current().messages, [])
    })

    await t.test('a lost response to an accepted message does not restore it as a draft', async () => {
        seed()
        api.streamMessage = async (_id, content, options) => {
            api.get = async () => ({ session: {
                ...session, status: 'running',
                messages: [{ id: options.messageId, role: 'user', content }],
            } })
            throw new Error('Connection dropped')
        }
        await assert.rejects(store.getState().sendMessage(session.novelId, session.id, 'Accepted task'), /Connection dropped/)
        assert.equal(current().status, 'running')
        assert.equal(current().messages.length, 1)
        assert.equal(current().messages[0].content, 'Accepted task')
        assert.equal(current().draftContent, '')
    })

    await t.test('offline failure restores inputs without resubmitting', async () => {
        seed()
        store.getState().updateDraft(session.novelId, session.id, 'Offline draft')
        api.get = async () => { throw new Error('Offline') }
        let sends = 0
        api.streamMessage = async () => { sends++; throw new Error('Offline') }
        await assert.rejects(store.getState().sendMessage(session.novelId, session.id, 'Offline draft'), /Offline/)
        assert.equal(current().draftContent, 'Offline draft')
        assert.equal(current().status, 'error')
        assert.deepEqual(current().messages, [])
        assert.equal(sends, 1)
    })

    await t.test('a deleted session is not recreated during rejected-send recovery', async () => {
        seed()
        api.get = async () => { throw new ApiError(404, 'Not found') }
        api.streamMessage = async () => { throw new ApiError(404, 'Not found') }
        await assert.rejects(store.getState().sendMessage(session.novelId, session.id, 'Draft'), /Not found/)
        assert.deepEqual(store.getState().sessionsByNovel[session.novelId].sessions, [])
    })
    await new Promise((resolve) => setTimeout(resolve, 550))
})

test('image actions preserve the composer while sending only their selected image', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const originalStream = api.streamMessage
    const originalUpdate = api.update
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'image-action-session', novelId: 'image-action-novel', category: 'general', status: 'idle',
        draftContent: 'My unfinished draft', draftAttachments: ['/uploads/reference.png', '/uploads/selected.png'],
        draftArtifacts: [{ fileName: 'notes.json', originalName: 'notes.json' }], messages: [],
        updatedAt: '2026-09-09T00:00:00Z', lastError: null,
    }
    const images = session.draftAttachments.map((url, i) => ({ id: `image-${i}`, url, previewUrl: url, status: 'ready' }))
    const saves = []
    api.update = async (_id, patch) => { saves.push(patch); return { session } }
    const request = deferred()
    let sent
    api.streamMessage = async (_id, content, options) => {
        sent = { content, attachments: options.attachments }
        await request.promise
    }
    t.after(() => {
        api.streamMessage = originalStream
        api.update = originalUpdate
        store.setState(originalState, true)
    })
    store.setState({ sessionsByNovel: {
        [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
    }, imageAttachmentsBySession: { [session.id]: images } })
    const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
    const run = store.getState().sendMessage(session.novelId, session.id, 'Remove background', {
        attachments: ['/uploads/selected.png'], preserveComposer: true,
    })
    assert.deepEqual(sent, { content: 'Remove background', attachments: ['/uploads/selected.png'] })
    assert.equal(current().draftContent, session.draftContent)
    assert.deepEqual(current().draftArtifacts, session.draftArtifacts)
    assert.deepEqual(store.getState().imageAttachmentsBySession[session.id], images)
    store.getState().updateDraft(session.novelId, session.id, 'Edited while the image action runs')
    request.resolve()
    await run
    assert.equal(current().draftContent, 'Edited while the image action runs')
    await new Promise((resolve) => setTimeout(resolve, 550))
    assert.equal(saves.at(-1).draftContent, current().draftContent)
    assert.deepEqual(saves.at(-1).draftAttachments, session.draftAttachments)
})

test('a compaction that fails before its stream starts gives the session and the draft back', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api, ApiError } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { streamCompaction: api.streamCompaction, update: api.update, get: api.get }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    const base = {
        historyLoaded: true, messageCount: 1, previewTitle: '', previewText: '',
        novelId: 'compact-novel', category: 'general', status: 'idle',
        draftContent: '/compact', draftAttachments: [], draftArtifacts: [],
        messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: '2026-12-08T00:00:00Z' }],
        updatedAt: '2026-12-08T00:00:00Z', lastError: null,
    }
    const saves = []
    api.update = async (id, patch) => { saves.push({ id, patch }); return { session: base } }
    const seed = (id) => {
        const session = { ...base, id }
        store.setState({ sessionsByNovel: {
            [base.novelId]: { sessions: [session], selectedSessionId: id, loaded: true, loading: false, error: null },
        } })
        return session
    }
    const current = () => store.getState().sessionsByNovel[base.novelId]?.sessions[0]

    await t.test('the server refuses: status and draft return, the draft is saved again', async () => {
        const session = seed('compact-refused')
        const request = deferred()
        api.streamCompaction = () => request.promise
        api.get = async () => ({ session: { ...session, draftContent: '' } })
        const run = store.getState().compact(base.novelId, session.id)
        await Promise.resolve()
        assert.equal(current().status, 'running')
        assert.equal(current().draftContent, '')
        request.reject(new ApiError(400, 'This session has nothing to compact yet.'))
        await assert.rejects(run, /nothing to compact/)
        assert.equal(current().status, 'idle')
        assert.equal(current().draftContent, '/compact')
        assert.equal(current().lastError, null)
        await new Promise((resolve) => setTimeout(resolve, 550))
        assert.deepEqual(saves.at(-1), { id: session.id, patch: { draftContent: '/compact' } })
        // The run is released: a second attempt reaches the server again.
        let calls = 0
        api.streamCompaction = async () => { calls += 1 }
        await store.getState().compact(base.novelId, session.id)
        assert.equal(calls, 1)
    })

    await t.test('the server cannot be reached: the session shows the error instead of running', async () => {
        const session = seed('compact-offline')
        api.streamCompaction = async () => { throw new TypeError('Failed to fetch') }
        api.get = async () => { throw new TypeError('Failed to fetch') }
        await assert.rejects(store.getState().compact(base.novelId, session.id), /Failed to fetch/)
        assert.equal(current().status, 'error')
        assert.equal(current().lastError, 'Failed to fetch')
        assert.equal(current().draftContent, '/compact')
        await new Promise((resolve) => setTimeout(resolve, 550))
    })

    await t.test('text typed while the request was out is kept', async () => {
        const session = seed('compact-typed')
        const request = deferred()
        api.streamCompaction = () => request.promise
        api.get = async () => ({ session: { ...session, draftContent: '' } })
        const run = store.getState().compact(base.novelId, session.id)
        await Promise.resolve()
        store.getState().updateDraft(base.novelId, session.id, 'A new thought')
        request.reject(new ApiError(409, 'Agent session is already running.'))
        await assert.rejects(run, /already running/)
        assert.equal(current().draftContent, 'A new thought')
        await new Promise((resolve) => setTimeout(resolve, 550))
    })

    await t.test('the session is gone: it leaves the list', async () => {
        const session = seed('compact-gone')
        api.streamCompaction = async () => { throw new ApiError(404, 'Agent session not found') }
        api.get = async () => { throw new ApiError(404, 'Agent session not found') }
        await assert.rejects(store.getState().compact(base.novelId, session.id), /not found/)
        assert.equal(current(), undefined)
    })

    await t.test('an error the stream reported is left as the stream set it', async () => {
        const session = seed('compact-stream-error')
        let fetched = 0
        api.get = async () => { fetched += 1; return { session } }
        api.streamCompaction = async (_id, options) => {
            options.onEvent({ type: 'error', detail: 'Compaction failed.', session: { ...session, status: 'error', lastError: 'Compaction failed.', draftContent: '', updatedAt: '2026-12-08T00:00:01Z' } })
        }
        await assert.rejects(store.getState().compact(base.novelId, session.id), /Compaction failed/)
        assert.equal(fetched, 0)
        assert.equal(current().status, 'error')
        assert.equal(current().lastError, 'Compaction failed.')
    })
})

test('retrying a failed turn runs it again without a second author message, and leaves the message box alone', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api, ApiError } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { streamRetry: api.streamRetry, get: api.get, update: api.update }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    api.update = async () => ({ session: {} })
    const failedMessages = [
        { id: 'user-1', role: 'user', content: 'Redo the pet', attachments: ['/uploads/pet.png'], createdAt: '2026-12-10T00:00:00Z' },
        { id: 'error-1', role: 'event', kind: 'error', content: 'Stream ended without finish_reason', createdAt: '2026-12-10T00:01:00Z' },
    ]
    const base = {
        historyLoaded: true, messageCount: 2, previewTitle: '', previewText: '',
        novelId: 'retry-novel', category: 'general', status: 'error',
        draftContent: 'Typed meanwhile', draftAttachments: [], draftArtifacts: [], messages: failedMessages,
        updatedAt: '2026-12-10T00:01:00Z', lastError: 'Stream ended without finish_reason',
    }
    const seed = (id) => {
        const session = { ...base, id }
        store.setState({ sessionsByNovel: {
            [base.novelId]: { sessions: [session], selectedSessionId: id, loaded: true, loading: false, error: null },
        } })
        return session
    }
    const current = () => store.getState().sessionsByNovel[base.novelId]?.sessions[0]

    await t.test('the run goes on in the same turn', async () => {
        const session = seed('retry-runs')
        const streaming = deferred()
        let streamOptions
        api.streamRetry = (_id, options) => { streamOptions = options; return streaming.promise }
        const clicked = Date.now()
        const run = store.getState().retryTurn(base.novelId, session.id)
        assert.equal(current().status, 'running')
        assert.deepEqual(current().messages.map((message) => message.id), ['user-1', 'error-1'])
        // The failure says at once when it was retried, so the timer leaves out the wait before.
        const retriedAt = Date.parse(current().messages[1].retriedAt)
        assert.ok(retriedAt >= clicked && retriedAt <= Date.now())
        assert.equal(current().draftContent, 'Typed meanwhile')
        const reply = { id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: '2026-12-10T00:02:00Z' }
        streamOptions.onEvent({ type: 'done', session: { ...session, status: 'idle', lastError: null, messageCount: 3, messages: [...failedMessages, reply], updatedAt: '2026-12-10T00:02:00Z' } })
        streaming.resolve()
        await run
        assert.deepEqual(current().messages.map((message) => message.id), ['user-1', 'error-1', 'reply-1'])
        assert.equal(current().status, 'idle')
        assert.equal(current().draftContent, 'Typed meanwhile')
    })

    await t.test('the server refuses: the session is as the server has it, the box as the author left it', async () => {
        const session = seed('retry-refused')
        const request = deferred()
        api.streamRetry = () => request.promise
        api.get = async () => ({ session: { ...session, draftContent: '' } })
        const run = store.getState().retryTurn(base.novelId, session.id)
        store.getState().updateDraft(base.novelId, session.id, 'A new thought')
        request.reject(new ApiError(409, 'Agent session is already running.'))
        await assert.rejects(run, /already running/)
        assert.equal(current().status, 'error')
        assert.equal(current().lastError, 'Stream ended without finish_reason')
        assert.deepEqual(current().messages.map((message) => message.id), ['user-1', 'error-1'])
        assert.equal(current().messages[1].retriedAt, undefined, 'nothing was retried')
        assert.equal(current().draftContent, 'A new thought')
        await new Promise((resolve) => setTimeout(resolve, 550))
    })

    await t.test('the server cannot be reached: the session shows the error instead of running', async () => {
        const session = seed('retry-offline')
        api.streamRetry = async () => { throw new TypeError('Failed to fetch') }
        api.get = async () => { throw new TypeError('Failed to fetch') }
        await assert.rejects(store.getState().retryTurn(base.novelId, session.id), /Failed to fetch/)
        assert.equal(current().status, 'error')
        assert.equal(current().lastError, 'Failed to fetch')
        assert.equal(current().messages[1].retriedAt, undefined, 'nothing was retried')
        assert.equal(current().draftContent, 'Typed meanwhile')
    })
})

test('sending waits until the author\'s unsaved manuscript text is stored', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const { MANUSCRIPT_FLUSH_REQUESTED_EVENT } = await jiti.import('../../lib/manuscript-flush-events.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage }
    // The store runs without a page here; give it one that an editor with unsaved text listens on.
    const page = new EventTarget()
    globalThis.window = page
    t.after(() => { delete globalThis.window; Object.assign(api, original); store.setState(originalState, true) })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'flush-session', novelId: 'flush-novel', category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: '2026-12-09T00:00:00Z', lastError: null,
    }
    store.setState({ sessionsByNovel: {
        [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
    } })
    const saving = deferred()
    let flushRequests = 0
    const editor = (event) => { flushRequests += 1; event.detail.register(saving.promise) }
    page.addEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, editor)
    const sent = []
    api.streamMessage = async (_id, text, options) => {
        sent.push(text)
        options.onEvent({ type: 'done', session: { ...session, status: 'idle' } })
    }

    const run = store.getState().sendMessage(session.novelId, session.id, '接着写')
    await new Promise(setImmediate)
    assert.equal(flushRequests, 1)
    assert.deepEqual(sent, [], 'the message must not reach Agent before the save finishes')
    saving.resolve()
    await run
    assert.deepEqual(sent, ['接着写'])

    // With nothing unsaved the editor registers no save, and the message goes out at once.
    page.removeEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, editor)
    const second = store.getState().sendMessage(session.novelId, session.id, '再来一段')
    assert.deepEqual(sent, ['接着写', '再来一段'])
    await second
})

test('nothing goes to Agent while the author\'s text cannot be saved, and nothing of the message is lost', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const { MANUSCRIPT_FLUSH_REQUESTED_EVENT, MANUSCRIPT_NOT_SAVED_MESSAGE, ManuscriptNotSavedError } = await jiti.import('../../lib/manuscript-flush-events.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage, streamRetry: api.streamRetry }
    const page = new EventTarget()
    globalThis.window = page
    t.after(() => { delete globalThis.window; Object.assign(api, original); store.setState(originalState, true) })
    // An editor with unsaved text whose saves fail until the connection is back. It asks again on every send.
    let online = false
    let saves = 0
    page.addEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, (event) => {
        saves += 1
        event.detail.register(online ? Promise.resolve() : Promise.reject(new TypeError('Failed to fetch')))
    })
    const requests = []
    api.streamMessage = async (_id, text, options) => {
        requests.push(text)
        options.onEvent({ type: 'done', session: { ...current(), status: 'idle' } })
    }
    api.streamRetry = async () => { requests.push('retry') }
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'unsaved-session', novelId: 'unsaved-novel', category: 'general', status: 'idle',
        draftContent: '接着写', draftAttachments: ['/uploads/a.png'], draftArtifacts: [{ fileName: 'notes.md', name: 'notes.md' }],
        messages: [], updatedAt: '2026-12-11T00:00:00Z', lastError: null,
    }
    const images = [{ id: 'image-1', url: '/uploads/a.png' }]
    const seed = (changes = {}) => store.setState({
        sessionsByNovel: { [session.novelId]: {
            sessions: [{ ...session, ...changes }], selectedSessionId: session.id, loaded: true, loading: false, error: null,
        } },
        imageAttachmentsBySession: { [session.id]: images },
        queuedMessagesBySession: {},
        queuePausedBySession: {},
        queuePauseReasonBySession: {},
    })
    const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
    const notSaved = (error) => error instanceof ManuscriptNotSavedError
        && /manuscript could not be saved/.test(error.message)
        && error.cause?.message === 'Failed to fetch'

    await t.test('a message is not sent, and the box keeps its text and attachments', async () => {
        seed()
        await assert.rejects(store.getState().sendMessage(session.novelId, session.id, '接着写', { attachments: ['/uploads/a.png'] }), notSaved)
        assert.equal(saves, 1)
        assert.deepEqual(requests, [])
        assert.equal(current().status, 'idle')
        assert.deepEqual(current().messages, [])
        assert.equal(current().draftContent, session.draftContent)
        assert.deepEqual(current().draftAttachments, session.draftAttachments)
        assert.deepEqual(current().draftArtifacts, session.draftArtifacts)
        assert.equal(store.getState().imageAttachmentsBySession[session.id], images)
    })

    await t.test('a failed turn is not retried, and stays as it was', async () => {
        const failed = [
            { id: 'user-1', role: 'user', content: '接着写', createdAt: '2026-12-11T00:00:00Z' },
            { id: 'error-1', role: 'event', kind: 'error', content: 'Provider failed', createdAt: '2026-12-11T00:01:00Z' },
        ]
        seed({ status: 'error', lastError: 'Provider failed', messageCount: 2, messages: failed })
        await assert.rejects(store.getState().retryTurn(session.novelId, session.id), notSaved)
        assert.equal(saves, 2)
        assert.deepEqual(requests, [])
        assert.equal(current().status, 'error')
        assert.deepEqual(current().messages, failed)
    })

    await t.test('a queued message stays at the head, and the paused queue says why', async () => {
        seed()
        const queued = [
            { id: 'q1', content: 'First', attachments: [], artifactFiles: [], responseAnnotations: [], createdAt: '2026-12-11T00:00:00Z' },
            { id: 'q2', content: 'Second', attachments: [], artifactFiles: [], responseAnnotations: [], createdAt: '2026-12-11T00:00:00Z' },
        ]
        store.setState({ queuedMessagesBySession: { [session.id]: queued } })
        await store.getState().processQueue(session.novelId, session.id)
        assert.equal(saves, 3)
        assert.deepEqual(requests, [])
        assert.deepEqual(store.getState().queuedMessagesBySession[session.id], queued)
        assert.equal(store.getState().queuePausedBySession[session.id], true)
        assert.equal(store.getState().queuePauseReasonBySession[session.id], MANUSCRIPT_NOT_SAVED_MESSAGE)
    })

    await t.test('sending again saves again, and the message goes out once the save works', async () => {
        seed()
        online = true
        await store.getState().sendMessage(session.novelId, session.id, '接着写')
        assert.equal(saves, 4)
        assert.deepEqual(requests, ['接着写'])
    })
})

test('a session created from the message box starts with what was typed while it was on its way', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { create: api.create, update: api.update }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    const blank = (id, novelId, extra = {}) => ({
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id, novelId, category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: '2026-12-09T00:00:00Z', lastError: null, ...extra,
    })
    const novel = (novelId) => store.getState().sessionsByNovel[novelId]
    const saves = []
    api.update = async (id, patch) => { saves.push([id, patch]); return { session: blank(id, 'x') } }

    await t.test('a new session', async () => {
        const novelId = 'typed-novel'
        store.setState({ sessionsByNovel: { [novelId]: { sessions: [], selectedSessionId: null, loaded: true, loading: false, error: null } } })
        const creating = deferred()
        let creations = 0
        api.create = () => { creations += 1; return creating.promise }
        let typed = '帮'
        const first = store.getState().createSession(novelId, { draft: () => typed })
        // More keystrokes while the request is out: each asks again and all share the one creation.
        typed = '帮我看看'
        const second = store.getState().createSession(novelId, { draft: () => typed })
        typed = '帮我看看第一章'
        await Promise.resolve()
        assert.equal(creations, 1)

        // The moment the session is selected it already holds the text: no empty draft in between.
        const seen = []
        const unsubscribe = store.subscribe((state) => {
            const current = state.sessionsByNovel[novelId]
            const selected = current.sessions.find((session) => session.id === current.selectedSessionId)
            if (selected) seen.push(selected.draftContent)
        })
        creating.resolve({ session: blank('typed-session', novelId), agentSessionCleanup: { deletedSessionIds: [] } })
        assert.deepEqual(await Promise.all([first, second]), ['typed-session', 'typed-session'])
        unsubscribe()
        assert.deepEqual([...new Set(seen)], ['帮我看看第一章'])
        assert.equal(novel(novelId).selectedSessionId, 'typed-session')

        await new Promise((resolve) => setTimeout(resolve, 550))
        assert.deepEqual(saves, [['typed-session', { draftContent: '帮我看看第一章' }]])
    })

    await t.test('an empty session that already exists is reused and keeps its own draft in front', async () => {
        const novelId = 'reuse-novel'
        saves.length = 0
        store.setState({ sessionsByNovel: { [novelId]: {
            sessions: [blank('reuse-session', novelId, { draftContent: '上次没发的。' })],
            selectedSessionId: null, loaded: true, loading: false, error: null,
        } } })
        api.create = () => { throw new Error('must not create') }
        assert.equal(await store.getState().createSession(novelId, { draft: () => '接着写' }), 'reuse-session')
        assert.equal(novel(novelId).selectedSessionId, 'reuse-session')
        assert.equal(novel(novelId).sessions[0].draftContent, '上次没发的。接着写')
        await new Promise((resolve) => setTimeout(resolve, 550))
        assert.deepEqual(saves, [['reuse-session', { draftContent: '上次没发的。接着写' }]])
    })

    await t.test('nothing typed: the session is left as the server made it and nothing is saved', async () => {
        const novelId = 'plain-novel'
        saves.length = 0
        store.setState({ sessionsByNovel: { [novelId]: { sessions: [], selectedSessionId: null, loaded: true, loading: false, error: null } } })
        api.create = async () => ({ session: blank('plain-session', novelId), agentSessionCleanup: { deletedSessionIds: [] } })
        assert.equal(await store.getState().createSession(novelId), 'plain-session')
        assert.equal(novel(novelId).sessions[0].draftContent, '')
        await new Promise((resolve) => setTimeout(resolve, 550))
        assert.deepEqual(saves, [])
    })

    await t.test('a creation that fails leaves nothing behind for the next one', async () => {
        const novelId = 'failed-novel'
        store.setState({ sessionsByNovel: { [novelId]: { sessions: [], selectedSessionId: null, loaded: true, loading: false, error: null } } })
        api.create = async () => { throw new Error('offline') }
        await assert.rejects(store.getState().createSession(novelId, { draft: () => '第一次' }), /offline/)
        assert.equal(novel(novelId).selectedSessionId, null)
        api.create = async () => ({ session: blank('retry-session', novelId), agentSessionCleanup: { deletedSessionIds: [] } })
        // The retry comes from somewhere that has no text to hand over: the failed attempt's reader is gone.
        assert.equal(await store.getState().createSession(novelId), 'retry-session')
        assert.equal(novel(novelId).sessions[0].draftContent, '')
    })
})

test('stream text reaches the store once per frame and keeps the order of the stream', async (t) => {
    const { useEditorAgentStore: store, flushAgentStreamBuffers, isAgentRunStreaming } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    const novelId = 'frame-novel'
    const at = '2026-12-09T00:00:00.000Z'
    const blank = (id) => ({
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id, novelId, category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: at, lastError: null,
    })
    let streamOptions
    let stream
    api.streamMessage = (_id, _content, options) => {
        streamOptions = options
        stream = deferred()
        options.signal.addEventListener('abort', () => stream.resolve(), { once: true })
        return stream.promise
    }
    const seed = (id) => {
        store.setState({ sessionsByNovel: {
            [novelId]: { sessions: [blank(id), blank(`${id}-other`)], selectedSessionId: id, loaded: true, loading: false, error: null },
        } })
    }
    const find = (id) => store.getState().sessionsByNovel[novelId].sessions.find((session) => session.id === id)
    const text = (id, delta, type = 'assistant_delta') => streamOptions.onEvent({ type, id, delta, createdAt: at })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
    const finish = async (run, session) => {
        streamOptions.onEvent({ type: 'done', session })
        stream.resolve()
        await run
    }

    await t.test('many deltas become one store update equal to the token-by-token result', async () => {
        seed('frame-many')
        const run = store.getState().sendMessage(novelId, 'frame-many', 'Go')
        assert.equal(isAgentRunStreaming('frame-many'), true)
        const other = find('frame-many-other')
        let updates = 0
        const unsubscribe = store.subscribe(() => { updates += 1 })
        const words = ['Let', ' me', ' think']
        words.forEach((word) => text('thought', word, 'reasoning_delta'))
        const reply = ['Hel', 'lo', ' wor', 'ld']
        reply.forEach((word) => text('reply', word))
        assert.equal(updates, 0, 'nothing reaches the store before the frame')
        await settle()
        unsubscribe()
        assert.equal(updates, 1)
        const session = find('frame-many')
        assert.deepEqual(session.messages.slice(1), [
            { id: 'thought', role: 'event', kind: 'reasoning', workStatus: 'running', content: words.join(''), createdAt: at },
            { id: 'reply', role: 'assistant', content: reply.join(''), createdAt: at },
        ])
        assert.equal(session.messageCount, 3)
        assert.equal(find('frame-many-other'), other, 'an untouched session keeps its identity')
        await finish(run, { ...session, status: 'idle' })
        assert.equal(isAgentRunStreaming('frame-many'), false)
    })

    await t.test('a visible page applies the text on the next animation frame', async (t) => {
        const frames = []
        globalThis.document = { visibilityState: 'visible' }
        globalThis.requestAnimationFrame = (callback) => frames.push(callback)
        globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null }
        t.after(() => {
            delete globalThis.document
            delete globalThis.requestAnimationFrame
            delete globalThis.cancelAnimationFrame
        })
        seed('frame-raf')
        const run = store.getState().sendMessage(novelId, 'frame-raf', 'Go')
        text('reply', 'One')
        text('reply', ' two')
        assert.equal(frames.length, 1, 'one frame is asked for, however many deltas arrive')
        assert.equal(find('frame-raf').messages.length, 1)
        frames[0]()
        assert.equal(find('frame-raf').messages[1].content, 'One two')
        // A flush asked for directly cancels the frame that was waiting.
        text('reply', ' three')
        flushAgentStreamBuffers()
        assert.equal(frames[1], null)
        assert.equal(find('frame-raf').messages[1].content, 'One two three')
        await finish(run, { ...find('frame-raf'), status: 'idle' })
    })

    await t.test('a tool event between deltas keeps its place', async () => {
        seed('frame-order')
        const run = store.getState().sendMessage(novelId, 'frame-order', 'Go')
        text('first', 'Wait')
        streamOptions.onEvent({ type: 'event', event: { id: 'tool', kind: 'tool', title: 'query_story_state', content: '', workStatus: 'running', createdAt: at } })
        // The event applied the text that came before it at once.
        assert.equal(find('frame-order').messages[1].content, 'Wait')
        text('first', 'ing')
        text('second', 'Done')
        flushAgentStreamBuffers()
        assert.deepEqual(
            find('frame-order').messages.map((message) => [message.id, message.content]),
            [[find('frame-order').messages[0].id, 'Go'], ['first', 'Waiting'], ['tool', 'query_story_state'], ['second', 'Done']]
        )
        await finish(run, { ...find('frame-order'), status: 'idle' })
    })

    await t.test('done after buffered deltas ends with the server session', async () => {
        seed('frame-done')
        const run = store.getState().sendMessage(novelId, 'frame-done', 'Go')
        text('reply', 'Partial')
        const saved = {
            ...blank('frame-done'), messageCount: 2, updatedAt: '2026-12-09T00:01:00.000Z',
            messages: [
                { id: 'user', role: 'user', content: 'Go', createdAt: at },
                { id: 'reply', role: 'assistant', content: 'Partial and final', createdAt: at },
            ],
        }
        await finish(run, saved)
        await settle()
        assert.deepEqual(find('frame-done').messages, saved.messages)
        assert.equal(find('frame-done').status, 'idle')
    })

    await t.test('deltas for a deleted session are dropped', async () => {
        seed('frame-deleted')
        const run = store.getState().sendMessage(novelId, 'frame-deleted', 'Go')
        text('reply', 'Lost')
        store.getState().removeDeletedSession(novelId, 'frame-deleted')
        const before = store.getState()
        flushAgentStreamBuffers()
        text('reply', ' later')
        await settle()
        assert.equal(store.getState(), before, 'nothing is applied after the deletion')
        assert.equal(find('frame-deleted'), undefined)
        stream.resolve()
        await run
    })
})

test('a retry notice lasts until the run moves on', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage, stop: api.stop }
    t.after(() => { Object.assign(api, original); store.setState(originalState, true) })
    const novelId = 'retry-novel'
    const at = '2026-12-09T00:00:00.000Z'
    const blank = (id) => ({
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id, novelId, category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: at, lastError: null,
    })
    let streamOptions
    let stream
    api.streamMessage = (_id, _content, options) => {
        streamOptions = options
        stream = deferred()
        options.signal.addEventListener('abort', () => stream.resolve(), { once: true })
        return stream.promise
    }
    const notice = (id) => store.getState().retryBySession[id]
    const start = (id) => {
        store.setState({ sessionsByNovel: {
            [novelId]: { sessions: [blank(id)], selectedSessionId: id, loaded: true, loading: false, error: null },
        } })
        const run = store.getState().sendMessage(novelId, id, 'Go')
        const before = Date.now()
        streamOptions.onEvent({ type: 'retry', attempt: 2, maxAttempts: 5, delayMs: 4000, detail: '429 Too Many Requests' })
        const shown = notice(id)
        assert.deepEqual({ ...shown, retryAt: undefined }, { attempt: 2, maxAttempts: 5, retryAt: undefined, detail: '429 Too Many Requests' })
        assert.ok(shown.retryAt >= before + 4000 && shown.retryAt <= Date.now() + 4000)
        return run
    }
    const end = async (id, run) => {
        streamOptions.onEvent({ type: 'done', session: { ...blank(id), status: 'idle', updatedAt: '2026-12-09T00:01:00.000Z' } })
        stream.resolve()
        await run
    }

    await t.test('the first delta clears it before the text is applied', async () => {
        const run = start('retry-delta')
        streamOptions.onEvent({ type: 'reasoning_delta', id: 'thought', delta: 'Hm', createdAt: at })
        assert.equal(notice('retry-delta'), undefined)
        assert.equal(store.getState().sessionsByNovel[novelId].sessions[0].messages.length, 1, 'the text is still waiting for its frame')
        await end('retry-delta', run)
    })

    await t.test('a work event clears it', async () => {
        const run = start('retry-event')
        streamOptions.onEvent({ type: 'event', event: { id: 'tool', kind: 'tool', title: 'query_story_state', content: '', workStatus: 'running', createdAt: at } })
        assert.equal(notice('retry-event'), undefined)
        await end('retry-event', run)
    })

    await t.test('done and error clear it', async () => {
        const done = start('retry-done')
        await end('retry-done', done)
        assert.equal(notice('retry-done'), undefined)
        const failed = start('retry-error')
        streamOptions.onEvent({ type: 'error', detail: 'Provider gave up' })
        stream.resolve()
        await assert.rejects(failed, /Provider gave up/)
        assert.equal(notice('retry-error'), undefined)
    })

    await t.test('stopping clears it', async () => {
        const run = start('retry-stop')
        api.stop = async () => ({ session: { ...blank('retry-stop'), status: 'idle', updatedAt: '2026-12-09T00:01:00.000Z' } })
        await store.getState().stop(novelId, 'retry-stop')
        await run
        assert.equal(notice('retry-stop'), undefined)
    })

    await t.test('deleting the session clears it', async () => {
        const run = start('retry-deleted')
        store.getState().removeDeletedSession(novelId, 'retry-deleted')
        assert.equal(notice('retry-deleted'), undefined)
        stream.resolve()
        await run
    })
})

test('a finished install_pet call tells the page its pet list changed; other tools do not', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const { PETS_CHANGED_EVENT } = await jiti.import('../../lib/pet-events.ts')
    const { NOVEL_REFRESH_REQUESTED_EVENT } = await jiti.import('../../lib/novel-refresh-events.ts')
    const originalState = store.getState()
    const original = { streamMessage: api.streamMessage }
    const page = new EventTarget()
    globalThis.window = page
    t.after(() => { delete globalThis.window; Object.assign(api, original); store.setState(originalState, true) })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'pet-session', novelId: 'pet-novel', category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: '2026-12-09T00:00:00Z', lastError: null,
    }
    store.setState({ sessionsByNovel: {
        [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true, loading: false, error: null },
    } })
    const heard = []
    page.addEventListener(PETS_CHANGED_EVENT, () => heard.push('pets'))
    page.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, () => heard.push('novel'))
    const tool = (id, title, workStatus) => ({ type: 'event', event: { id, kind: 'tool', title, content: '', workStatus, createdAt: '2026-12-09T00:00:01Z' } })
    api.streamMessage = async (_id, _text, options) => {
        options.onEvent(tool('t1', 'install_pet: artifacts/pets/mochi/package', 'running'))
        options.onEvent(tool('t1', 'install_pet: artifacts/pets/mochi/package', 'completed'))
        options.onEvent(tool('t2', 'generate_images: artifacts/pets/mochi/rows', 'completed'))
        options.onEvent(tool('t3', 'update_chapter_title: 码头', 'completed'))
        options.onEvent({ type: 'done', session: { ...session, status: 'idle' } })
    }
    await store.getState().sendMessage(session.novelId, session.id, '装上这只宠物')
    assert.deepEqual(heard, ['pets', 'novel'])
})
