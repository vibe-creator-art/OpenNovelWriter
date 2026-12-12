const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')

const alias = { '@': path.resolve(__dirname, '../..') }
const jiti = createJiti(__filename, { alias })

function deferred() {
    let resolve
    let reject
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise
        reject = rejectPromise
    })
    return { promise, resolve, reject }
}

/** Lets the store's own follow-up work (a queued send started by a trigger) run. */
async function settle() {
    for (let index = 0; index < 20; index += 1) await new Promise(setImmediate)
}

function memoryStorage() {
    const items = new Map()
    return {
        items,
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => { items.set(key, String(value)) },
        removeItem: (key) => { items.delete(key) },
    }
}

function summary(session) {
    const { messages, historyLoaded, ...metadata } = session
    return { ...metadata, messageCount: messages.length }
}

const at = '2026-09-07T00:00:00.000Z'
const later = '2026-09-07T00:01:00.000Z'
const first = {
    id: 'first', content: 'Keep this instruction', attachments: ['/uploads/a.png'],
    artifactFiles: ['reference.pdf', 'notes.docx'],
    responseAnnotations: [{ text: 'Selected text', annotation: 'Keep this comment' }], createdAt: at,
}
const second = { ...first, id: 'second', content: 'Next instruction', attachments: [], responseAnnotations: [] }
const third = { ...second, id: 'third', content: 'Last instruction' }

test('the store sends queued messages one run at a time and pauses on failure', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api, ApiError } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const originalApi = { get: api.get, list: api.list, update: api.update, streamMessage: api.streamMessage }
    t.after(async () => {
        // Queued sends keep the composer and save it again half a second later.
        await new Promise((resolve) => setTimeout(resolve, 550))
        Object.assign(api, originalApi)
        store.setState(originalState, true)
    })
    const session = {
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id: 'queue-session', novelId: 'queue-novel', category: 'general', status: 'idle',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: at, lastError: null,
    }
    const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
    const queue = () => store.getState().queuedMessagesBySession[session.id]
    const paused = () => store.getState().queuePausedBySession[session.id]
    const reason = () => store.getState().queuePauseReasonBySession[session.id]
    const process = () => store.getState().processQueue(session.novelId, session.id)
    api.update = async () => ({ session: current() })
    const seed = ({ status = 'idle', messages = [first, second], queuePaused = false } = {}) => {
        store.setState({
            sessionsByNovel: { [session.novelId]: {
                sessions: [{ ...session, status }], selectedSessionId: session.id, loaded: true, loading: false, error: null,
            } },
            imageAttachmentsBySession: { [session.id]: [] },
            queuedMessagesBySession: { [session.id]: messages },
            queuePausedBySession: queuePaused ? { [session.id]: true } : {},
            queuePauseReasonBySession: {},
            queueingEnabledBySession: {},
        })
        api.get = async () => ({ session: { ...session, status } })
    }
    const done = (options) => options.onEvent({ type: 'done', session: { ...current(), status: 'idle', updatedAt: later } })

    await t.test('a refused message goes back to the head and the queue pauses with the reason', async () => {
        seed()
        const requests = []
        api.streamMessage = async (_id, content) => { requests.push(content); throw new ApiError(400, 'Rejected') }
        await process()
        assert.deepEqual(queue(), [first, second])
        assert.equal(paused(), true)
        assert.equal(reason(), 'Rejected')
        assert.deepEqual(current().messages, [])
        assert.equal(current().draftContent, '')

        // Paused: neither another attempt nor a queue change sends anything.
        await process()
        store.getState().setQueuedMessages(session.id, (messages) => [...messages, third])
        await settle()
        assert.deepEqual(requests, [first.content])

        // Resuming sends the head, and each next message once the run before it ends.
        const sent = []
        api.streamMessage = async (_id, content, options) => {
            sent.push({ content, attachments: options.attachments, artifactFiles: options.artifactFiles, responseAnnotations: options.responseAnnotations })
            done(options)
        }
        store.getState().setQueuePaused(session.id, false)
        assert.equal(reason(), undefined)
        await settle()
        assert.deepEqual(sent.map((request) => request.content), [first.content, second.content, third.content])
        assert.deepEqual(sent[0], { content: first.content, attachments: first.attachments, artifactFiles: first.artifactFiles, responseAnnotations: first.responseAnnotations })
        assert.deepEqual(queue(), [])
        assert.equal(paused(), false)
        const userMessages = current().messages.filter((message) => message.role === 'user')
        assert.equal(userMessages[0].content, first.content)
        assert.deepEqual(userMessages[0].attachments, first.attachments)
        assert.deepEqual(userMessages[0].jsonArtifacts, first.artifactFiles)
        assert.deepEqual(userMessages[0].responseAnnotations, first.responseAnnotations)
    })

    await t.test('an offline send keeps the message and pauses the queue', async () => {
        seed()
        api.get = async () => { throw new Error('Offline') }
        api.streamMessage = async () => { throw new Error('Offline') }
        await process()
        assert.deepEqual(queue(), [first, second])
        assert.equal(paused(), true)
        assert.equal(reason(), 'Offline')
    })

    for (const scenario of ['streamed failure', 'accepted with lost response']) {
        await t.test(`${scenario}: the message is not sent again and the queue pauses`, async () => {
            seed()
            let requests = 0
            api.streamMessage = async (_id, _content, options) => {
                requests += 1
                const acceptedSession = { ...current(), status: 'error', updatedAt: later }
                if (scenario === 'streamed failure') {
                    options.onEvent({ type: 'error', session: acceptedSession, detail: 'Provider failed' })
                } else {
                    api.get = async () => ({ session: acceptedSession })
                    throw new Error('Response lost')
                }
            }
            await process()
            await settle()
            assert.equal(requests, 1)
            assert.deepEqual(queue(), [second])
            assert.equal(paused(), true)
            assert.equal(reason(), scenario === 'streamed failure' ? 'Provider failed' : 'Response lost')
            assert.equal(current().messages[0].content, first.content)
        })
    }

    await t.test('the next message goes out only when the run before it ends', async () => {
        seed()
        const streams = []
        api.streamMessage = (_id, content, options) => {
            const stream = deferred()
            streams.push({ content, options, stream })
            return stream.promise
        }
        const running = process()
        assert.equal(streams.length, 1)
        assert.equal(current().status, 'running')
        assert.deepEqual(queue(), [second])
        // A running session sends nothing more, however it is asked.
        await process()
        store.getState().setQueuedMessages(session.id, (messages) => [...messages, third])
        await settle()
        assert.equal(streams.length, 1)

        done(streams[0].options)
        streams[0].stream.resolve()
        await running
        await settle()
        assert.deepEqual(streams.map((request) => request.content), [first.content, second.content])
        assert.deepEqual(queue(), [third])
        done(streams[1].options)
        streams[1].stream.resolve()
        await settle()
        done(streams[2].options)
        streams[2].stream.resolve()
        await settle()
        assert.deepEqual(streams.map((request) => request.content), [first.content, second.content, third.content])
        assert.deepEqual(queue(), [])
    })

    await t.test('a queue paused by hand sends nothing and keeps no reason', async () => {
        seed({ queuePaused: true })
        let requests = 0
        api.streamMessage = async (_id, _content, options) => { requests += 1; done(options) }
        await process()
        store.getState().setQueuePaused(session.id, true, 'Rejected')
        store.getState().setQueuePaused(session.id, true)
        assert.equal(reason(), undefined)
        await settle()
        assert.equal(requests, 0)
        assert.deepEqual(queue(), [first, second])
    })

    await t.test('a run of its own that fails pauses a waiting queue; one that succeeds lets it go', async () => {
        for (const outcome of ['fails', 'succeeds']) {
            seed({ messages: [] })
            const stream = deferred()
            const requests = []
            api.streamMessage = (_id, content, options) => {
                requests.push(content)
                if (requests.length === 1) {
                    return stream.promise.then(() => {
                        if (outcome === 'fails') options.onEvent({ type: 'error', session: { ...current(), status: 'error', updatedAt: later }, detail: 'Provider failed' })
                        else done(options)
                    })
                }
                done(options)
                return Promise.resolve()
            }
            const run = store.getState().sendMessage(session.novelId, session.id, 'Typed directly')
            store.getState().setQueuedMessages(session.id, () => [first, second])
            await settle()
            assert.deepEqual(requests, ['Typed directly'], 'nothing is sent while the run is going')
            stream.resolve()
            if (outcome === 'fails') {
                await assert.rejects(run, /Provider failed/)
                await settle()
                assert.deepEqual(requests, ['Typed directly'])
                assert.deepEqual(queue(), [first, second])
                assert.equal(paused(), true)
                assert.equal(reason(), 'Provider failed')
            } else {
                await run
                await settle()
                assert.deepEqual(requests, ['Typed directly', first.content, second.content])
                assert.deepEqual(queue(), [])
            }
        }
    })

    await t.test('a run that ended unseen (another tab, or before a reload) lets the queue go on', async () => {
        for (const refresh of ['list', 'session']) {
            seed({ status: 'running', messages: [first] })
            const requests = []
            api.streamMessage = async (_id, content, options) => { requests.push(content); done(options) }
            await process()
            assert.deepEqual(requests, [])
            const finished = { ...session, status: 'idle', updatedAt: later }
            api.list = async () => ({ sessions: [summary(finished)] })
            api.get = async () => ({ session: finished })
            if (refresh === 'list') await store.getState().loadSessions(session.novelId, { force: true })
            else await store.getState().loadSession(session.novelId, session.id, { force: true })
            await settle()
            assert.deepEqual(requests, [first.content], refresh)
            assert.deepEqual(queue(), [])
        }
    })

    await t.test('a run that failed unseen pauses the queue with its error instead of sending on top of it', async () => {
        for (const refresh of ['list', 'session']) {
            seed({ status: 'running', messages: [first, second] })
            const requests = []
            api.streamMessage = async (_id, content, options) => { requests.push(content); done(options) }
            const failed = { ...session, status: 'error', lastError: 'Provider failed', updatedAt: later }
            api.list = async () => ({ sessions: [summary(failed)] })
            api.get = async () => ({ session: failed })
            if (refresh === 'list') await store.getState().loadSessions(session.novelId, { force: true })
            else await store.getState().loadSession(session.novelId, session.id, { force: true })
            await settle()
            assert.deepEqual(requests, [], refresh)
            assert.deepEqual(queue(), [first, second])
            assert.equal(paused(), true)
            assert.equal(reason(), 'Provider failed')

            // The author can still send the queue on by resuming it.
            store.getState().setQueuePaused(session.id, false)
            await settle()
            assert.deepEqual(requests, [first.content, second.content], refresh)
        }
    })

    await t.test('a queue that is already paused keeps its reason when another run fails', async () => {
        seed({ queuePaused: true })
        store.getState().setQueuePaused(session.id, true, 'Rejected')
        api.streamMessage = async (_id, _content, options) => {
            options.onEvent({ type: 'error', session: { ...current(), status: 'error', updatedAt: later }, detail: 'Provider failed' })
        }
        await assert.rejects(store.getState().sendMessage(session.novelId, session.id, 'Typed directly'), /Provider failed/)
        await settle()
        assert.equal(paused(), true)
        assert.equal(reason(), 'Rejected')
        assert.deepEqual(queue(), [first, second])
    })

    await t.test('a message that loses the session to another run waits for that run', async (t) => {
        const { MANUSCRIPT_FLUSH_REQUESTED_EVENT } = await jiti.import('../../lib/manuscript-flush-events.ts')
        const page = new EventTarget()
        globalThis.window = page
        t.after(() => { delete globalThis.window })
        seed({ messages: [first] })
        // The queued send waits for the manuscript to be saved; a direct send slips in meanwhile.
        const saving = deferred()
        let flushes = 0
        page.addEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, (event) => {
            flushes += 1
            if (flushes === 1) event.detail.register(saving.promise)
        })
        const streams = []
        api.streamMessage = (_id, content, options) => {
            const stream = deferred()
            streams.push({ content, options, stream })
            return stream.promise
        }
        const queued = process()
        const direct = store.getState().sendMessage(session.novelId, session.id, 'Typed directly')
        saving.resolve()
        await queued
        assert.deepEqual(streams.map((request) => request.content), ['Typed directly'])
        assert.deepEqual(queue(), [first], 'the message is back at the head')
        assert.equal(Boolean(paused()), false)
        done(streams[0].options)
        streams[0].stream.resolve()
        await direct
        await settle()
        assert.deepEqual(streams.map((request) => request.content), ['Typed directly', first.content])
        done(streams[1].options)
        streams[1].stream.resolve()
        await settle()
    })

    for (const only of ['documents', 'annotations']) {
        await t.test(`a message with ${only} and no text is sent`, async () => {
            const message = only === 'documents'
                ? { ...first, content: '', attachments: [], responseAnnotations: [] }
                : { ...first, content: '', attachments: [], artifactFiles: [] }
            seed({ messages: [message] })
            const requests = []
            api.streamMessage = async (_id, content, options) => {
                requests.push({ content, files: options.artifactFiles, annotations: options.responseAnnotations })
                done(options)
            }
            await process()
            assert.deepEqual(requests, [{ content: '', files: message.artifactFiles, annotations: message.responseAnnotations }])
            assert.deepEqual(queue(), [])
            assert.equal(Boolean(paused()), false)
        })
    }

    await t.test('the composer is left as it is when a queued message goes out', async () => {
        seed({ messages: [first] })
        store.setState({ sessionsByNovel: { [session.novelId]: {
            ...store.getState().sessionsByNovel[session.novelId],
            sessions: [{ ...current(), draftContent: 'The next thought, half typed' }],
        } } })
        api.streamMessage = async (_id, _content, options) => { done(options) }
        await process()
        assert.equal(current().draftContent, 'The next thought, half typed')
    })
})

test('queues are saved, come back after a reload, and leave with their session', async (t) => {
    const { useEditorAgentStore: store } = await jiti.import('./editor-agent-store.ts')
    const { AGENT_QUEUE_STORAGE_KEY } = await jiti.import('./agent-queue-storage.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const originalState = store.getState()
    const originalList = api.list
    const storage = memoryStorage()
    globalThis.window = Object.assign(new EventTarget(), { localStorage: storage })
    t.after(() => {
        store.setState(originalState, true)
        api.list = originalList
        delete globalThis.window
    })
    const novelId = 'saved-novel'
    const blank = (id) => ({
        historyLoaded: true, messageCount: 0, previewTitle: '', previewText: '',
        id, novelId, category: 'general', status: 'running',
        draftContent: '', draftAttachments: [], draftArtifacts: [], messages: [],
        updatedAt: at, lastError: null,
    })
    store.setState({ sessionsByNovel: { [novelId]: {
        sessions: [blank('saved-a'), blank('saved-b')], selectedSessionId: 'saved-a', loaded: true, loading: false, error: null,
    } } })
    const saved = () => JSON.parse(storage.getItem(AGENT_QUEUE_STORAGE_KEY))

    // The sessions are running, so the queue only waits.
    store.getState().setQueuedMessages('saved-a', () => [first, second])
    assert.deepEqual(saved(), { version: 1, sessions: { 'saved-a': { messages: [first, second] } } })
    store.getState().setQueueingEnabled('saved-a', false)
    store.getState().setQueuePaused('saved-a', true, 'Rejected')
    store.getState().setQueuePaused('saved-b', true)
    store.getState().setQueueingEnabled('saved-b', true)
    assert.deepEqual(saved(), { version: 1, sessions: {
        'saved-a': { messages: [first, second], queueingEnabled: false, paused: true, pauseReason: 'Rejected' },
        'saved-b': { messages: [], paused: true },
    } })

    // A reload builds the store again from what was saved.
    const reloaded = (await createJiti(__filename, { alias, moduleCache: false }).import('./editor-agent-store.ts')).useEditorAgentStore
    assert.notEqual(reloaded, store)
    const restored = reloaded.getState()
    assert.deepEqual(restored.queuedMessagesBySession, { 'saved-a': [first, second] })
    assert.deepEqual(restored.queueingEnabledBySession, { 'saved-a': false })
    assert.deepEqual(restored.queuePausedBySession, { 'saved-a': true, 'saved-b': true })
    assert.deepEqual(restored.queuePauseReasonBySession, { 'saved-a': 'Rejected' })

    // Back to the defaults: nothing is kept for that session.
    store.getState().setQueuePaused('saved-b', false)
    assert.deepEqual(Object.keys(saved().sessions), ['saved-a'])

    // A deleted session takes its queue with it.
    store.getState().removeDeletedSession(novelId, 'saved-a')
    assert.equal(storage.getItem(AGENT_QUEUE_STORAGE_KEY), null)

    // So does one deleted elsewhere, which leaves the list when it is next loaded.
    store.getState().setQueuedMessages('saved-b', () => [third])
    assert.deepEqual(Object.keys(saved().sessions), ['saved-b'])
    api.list = async () => ({ sessions: [] })
    await store.getState().loadSessions(novelId, { force: true })
    assert.equal(store.getState().queuedMessagesBySession['saved-b'], undefined)
    assert.equal(storage.getItem(AGENT_QUEUE_STORAGE_KEY), null)
})

test('a saved queue that cannot be read starts empty', async () => {
    const { AGENT_QUEUE_STORAGE_KEY, readAgentQueue, emptyAgentQueue } = await jiti.import('./agent-queue-storage.ts')
    const storage = memoryStorage()
    assert.deepEqual(readAgentQueue(storage), emptyAgentQueue())
    for (const raw of ['not json', 'null', '[]', JSON.stringify({ version: 2, sessions: { a: { messages: [first] } } }), JSON.stringify({ version: 1 })]) {
        storage.setItem(AGENT_QUEUE_STORAGE_KEY, raw)
        assert.deepEqual(readAgentQueue(storage), emptyAgentQueue(), raw)
    }
    // Damaged entries are skipped; the readable ones are kept.
    storage.setItem(AGENT_QUEUE_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
        a: { messages: [first, { id: 'broken', content: 3 }, null] },
        b: 'not an entry',
        c: { messages: 'not a list', paused: true, pauseReason: 'Rejected' },
    } }))
    assert.deepEqual(readAgentQueue(storage), {
        ...emptyAgentQueue(),
        queuedMessagesBySession: { a: [first] },
        queuePausedBySession: { c: true },
        queuePauseReasonBySession: { c: 'Rejected' },
    })
    // Without a page there is no storage at all.
    assert.deepEqual(readAgentQueue(), emptyAgentQueue())
})

const panelFile = path.join(__dirname, 'right-panel-agent.tsx')
const panelSource = ts.createSourceFile(panelFile, fs.readFileSync(panelFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const panelCallbacks = new Map()
function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name) panelCallbacks.set(node.name.text, node.getText(panelSource))
    if (ts.isVariableDeclaration(node) && node.initializer) panelCallbacks.set(node.name.getText(panelSource), node.initializer.getText(panelSource))
    ts.forEachChild(node, visit)
}
visit(panelSource)
function callback(name, dependencies) {
    const value = panelCallbacks.get(name)
    assert.ok(value, `Missing component callback: ${name}`)
    const code = ts.transpileModule(`const callback = ${value};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
    return new Function(...Object.keys(dependencies), `${code}\nreturn callback;`)(...Object.values(dependencies))
}

test('the composer retains document drafts on rejection and includes them in sends, queues, and steering', async (t) => {
    const { useEditorAgentStore: store, AgentSendError } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api, ApiError } = await jiti.import('../../lib/api.ts')
    const mentionBindings = await jiti.import('./agent-mention-bindings.ts')
    const { ManuscriptNotSavedError } = await jiti.import('../../lib/manuscript-flush-events.ts')
    const originalState = store.getState()
    const originalApi = { get: api.get, update: api.update, streamMessage: api.streamMessage }
    t.after(async () => {
        await new Promise((resolve) => setTimeout(resolve, 550))
        Object.assign(api, originalApi)
        store.setState(originalState, true)
    })
    for (const action of ['send', 'reject', 'queue', 'steer']) {
        const artifact = { fileName: 'form.pdf', originalName: 'form.pdf', size: 12 }
        const running = action === 'queue' || action === 'steer'
        const session = { id: 'document-composer', novelId: 'document-novel', historyLoaded: true, status: running ? 'running' : 'idle', draftContent: '', draftAttachments: [], draftArtifacts: [artifact], messages: [], updatedAt: new Date().toISOString() }
        store.setState({ sessionsByNovel: { [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true } }, queuedMessagesBySession: {} })
        const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
        api.get = async () => ({ session })
        api.update = async () => ({ session: current() })
        let submitted
        api.streamMessage = async (_id, content, options) => {
            submitted = { content, files: options.artifactFiles }
            if (action === 'reject') throw new ApiError(400, 'Rejected')
            options.onEvent({ type: 'done', session: { ...current(), status: 'idle' } })
        }
        const dependencies = {
            AgentSendError, novelId: session.novelId, novelKey: session.novelId, selectedSession: session, draft: '', draftArtifacts: [artifact],
            slash: null, draftIsEmpty: false, markupActive: false, artifactUploading: false,
            preparingEditingImage: false, savingImageComment: false, running, sendBlocked: null,
            queueingEnabled: action === 'queue', imageCommentPrompt: '',
            imageAttachments: { readyUrls: [], uploading: false, clear: () => {} },
            responseAnnotationsBySession: {}, clearResponseAnnotations: () => {}, setResponseAnnotationsBySession: () => {},
            expandSkillCommands: (text) => ({ text, skillIds: [] }),
            activePromptSkill: null, setTweakOpen: () => {}, setTweakBlocks: () => {}, setTweakChatInput: () => {},
            ManuscriptNotSavedError, failureText: callback('failureText', { ManuscriptNotSavedError, t: (key) => key }),
            setRunError: () => {}, ensureSession: async () => session.id, useEditorAgentStore: store,
            sendMessage: store.getState().sendMessage, updateDraftArtifacts: store.getState().updateDraftArtifacts,
            updateDraft: store.getState().updateDraft, setQueuedMessages: store.getState().setQueuedMessages,
            createQueuedAgentMessage: callback('createQueuedAgentMessage', {}),
            steerContent: async (_content, _id, _images, _annotations, files) => { submitted = { content: _content, files } },
            ...mentionBindings,
        }
        for (const name of ['expandModelMentions', 'expandTermMentions', 'expandSnippetMentions', 'expandMaterialMentions', 'expandDetailedOutlineMentions', 'expandActMentions', 'expandChapterMentions']) dependencies[name] = (text) => text
        dependencies.sendContent = callback('sendContent', dependencies)
        dependencies.enqueueQueuedMessage = callback('enqueueQueuedMessage', dependencies)
        dependencies.steerOrQueue = callback('steerOrQueue', dependencies)
        callback('submit', dependencies)()
        await new Promise((resolve) => setImmediate(resolve))
        if (action === 'queue') {
            assert.deepEqual(store.getState().queuedMessagesBySession[session.id][0].artifactFiles, ['form.pdf'])
        } else {
            assert.deepEqual(submitted, { content: '', files: ['form.pdf'] }, action)
        }
        assert.deepEqual(current().draftArtifacts, action === 'reject' ? [artifact] : [], action)
    }
})

test('a message held back because the manuscript could not be saved stays in the box and says why', async (t) => {
    const { useEditorAgentStore: store, AgentSendError } = await jiti.import('./editor-agent-store.ts')
    const { agentSessionApi: api } = await jiti.import('../../lib/api.ts')
    const { MANUSCRIPT_FLUSH_REQUESTED_EVENT, ManuscriptNotSavedError, requestManuscriptFlush } = await jiti.import('../../lib/manuscript-flush-events.ts')
    const mentionBindings = await jiti.import('./agent-mention-bindings.ts')
    const originalState = store.getState()
    const originalApi = { streamMessage: api.streamMessage, steerMessage: api.steerMessage }
    // An editor with unsaved text whose save fails: the connection is down.
    const page = new EventTarget()
    page.addEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, (event) => event.detail.register(Promise.reject(new TypeError('Failed to fetch'))))
    globalThis.window = page
    t.after(() => { delete globalThis.window; Object.assign(api, originalApi); store.setState(originalState, true) })
    const artifact = { fileName: 'form.pdf', originalName: 'form.pdf', size: 12 }
    const annotation = { text: 'Selected text', annotation: 'Keep this comment' }
    for (const action of ['send', 'steer']) {
        const running = action === 'steer'
        const session = { id: 'unsaved-composer', novelId: 'unsaved-novel', historyLoaded: true, status: running ? 'running' : 'idle', draftContent: 'Go on', draftAttachments: [], draftArtifacts: [artifact], messages: [], updatedAt: new Date().toISOString() }
        store.setState({
            sessionsByNovel: { [session.novelId]: { sessions: [session], selectedSessionId: session.id, loaded: true } },
            queuedMessagesBySession: {}, optimisticSteerMessagesBySession: {}, userInputRequestsBySession: {},
        })
        const current = () => store.getState().sessionsByNovel[session.novelId].sessions[0]
        const requests = []
        api.streamMessage = async (_id, content) => { requests.push(content) }
        api.steerMessage = async (_id, content) => { requests.push(content) }
        const notices = []
        let annotations = { [session.id]: [annotation] }
        let imagesCleared = false
        const dependencies = {
            AgentSendError, ManuscriptNotSavedError, requestManuscriptFlush, flushContinuationPanel: async () => {}, agentSessionApi: api,
            novelId: session.novelId, novelKey: session.novelId, selectedSession: session, draft: 'Go on', draftArtifacts: [artifact],
            slash: null, draftIsEmpty: false, markupActive: false, artifactUploading: false,
            preparingEditingImage: false, savingImageComment: false, running, sendBlocked: null,
            queueingEnabled: false, imageCommentPrompt: '',
            imageAttachments: { readyUrls: [], uploading: false, clear: () => { imagesCleared = true } },
            responseAnnotationsBySession: annotations,
            clearResponseAnnotations: (id) => { annotations = { ...annotations, [id]: [] } },
            setResponseAnnotationsBySession: (update) => { annotations = update(annotations) },
            expandSkillCommands: (text) => ({ text, skillIds: [] }),
            setRunError: (message, sessionId, run = false) => notices.push([message, sessionId, run]),
            failureText: callback('failureText', { ManuscriptNotSavedError, t: (key) => key }),
            ensureSession: async () => session.id, useEditorAgentStore: store,
            sendMessage: store.getState().sendMessage, updateDraftArtifacts: store.getState().updateDraftArtifacts,
            updateDraft: store.getState().updateDraft, setQueuedMessages: store.getState().setQueuedMessages,
            setOptimisticSteerMessages: store.getState().setOptimisticSteerMessages,
            createQueuedAgentMessage: callback('createQueuedAgentMessage', {}),
            createOptimisticSteerMessage: callback('createOptimisticSteerMessage', {}),
            flattenSkillCommandsForSteer: callback('flattenSkillCommandsForSteer', {}),
            ...mentionBindings,
        }
        for (const name of ['expandModelMentions', 'expandTermMentions', 'expandSnippetMentions', 'expandMaterialMentions', 'expandDetailedOutlineMentions', 'expandActMentions', 'expandChapterMentions']) dependencies[name] = (text) => text
        dependencies.sendContent = callback('sendContent', dependencies)
        dependencies.enqueueQueuedMessage = callback('enqueueQueuedMessage', dependencies)
        dependencies.steerContent = callback('steerContent', dependencies)
        dependencies.steerOrQueue = callback('steerOrQueue', dependencies)
        callback('submit', dependencies)()
        await settle()
        assert.deepEqual(requests, [], action)
        // Shown as it is above the message box: it is not a failed run.
        assert.deepEqual(notices.at(-1), ['agent.manuscriptNotSaved', session.id, false], action)
        // Nothing of the message is lost, and nothing is queued or shown as sent.
        assert.equal(current().draftContent, 'Go on', action)
        assert.deepEqual(current().draftArtifacts, [artifact], action)
        assert.deepEqual(annotations[session.id], [annotation], action)
        assert.equal(imagesCleared, false, action)
        assert.deepEqual(store.getState().queuedMessagesBySession[session.id] ?? [], [], action)
        assert.deepEqual(store.getState().optimisticSteerMessagesBySession[session.id] ?? [], [], action)
    }
})
