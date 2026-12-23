import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { parseHTML } from 'linkedom'
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ModelSet, Prompt } from '@/lib/api'
import { useAuthStore } from '@/lib/store'
import { usePromptDraftManager } from './use-prompt-draft-manager'

const globals = globalThis as unknown as Record<string, unknown>
const realFetch = globalThis.fetch
const nothing = () => {}
const noModelSets: ModelSet[] = []

/** The prompt as it was stored in the given second. */
const storedAt = (second: number, content: string): Prompt => ({
    id: 'p1',
    name: '续写',
    category: 'chapter_continuation',
    description: null,
    messages: [{ id: 'm1', role: 'system', content }],
    inputs: [],
    modelRefs: [],
    modelSetIds: [],
    agentCallMode: 'generate_then_agent',
    history: [],
    isNsfw: false,
    sortOrder: 0,
    sourcePresetId: null,
    sourcePresetRevision: null,
    ownerId: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: `2026-01-01T00:00:0${second}.000Z`,
})

let root: Root
let library: ReturnType<typeof usePromptDraftManager> & { setPrompts: (prompts: Prompt[]) => void }
let opened: string[]
const showItem = (promptId: string) => { opened.push(promptId) }
/** Runs as a prompt is loaded, before it is on screen. */
let whileLoading: () => void
const setActiveCategory = () => whileLoading()

function Library() {
    const [prompts, setPrompts] = useState([storedAt(1, '旧的。')])
    const manager = usePromptDraftManager({
        prompts,
        modelSets: noModelSets,
        modelSetsLoading: false,
        selectedPromptId: 'p1',
        setPrompts,
        setError: nothing,
        setActiveCategory,
        setEditorTab: nothing,
        showItem,
        onPromptChanged: nothing,
        readOnly: false,
        t: (key) => key,
    })
    useEffect(() => {
        library = { ...manager, setPrompts }
    }, [manager])
    return null
}

/** What was sent to be saved, and the answers that are still to come. */
let sent: string[]
let answers: Array<(prompt: Prompt) => void>

const text = () => library.draft?.messages[0].content
const write = (content: string) => act(async () => library.handleUpdateSystemMessage(content))
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 0))
const answer = (prompt: Prompt) => act(async () => {
    answers.shift()!(prompt)
    await aMoment()
})
const save = () => act(async () => { void library.draftSaver.flush() })
const storeAnew = (prompt: Prompt) => act(async () => library.setPrompts([prompt]))

beforeEach(async () => {
    const parsed = parseHTML('<html><body><main></main></body></html>')
    const document = parsed.document as unknown as Document
    // The mark "saved" goes away by itself after a second, when this page is long gone.
    const window = new Proxy(parsed.window as unknown as Record<PropertyKey, unknown>, {
        get: (target, name) => (name === 'setTimeout' ? nothing : target[name]),
    })
    Object.assign(globals, { document, window, IS_REACT_ACT_ENVIRONMENT: true })
    sent = []
    answers = []
    opened = []
    whileLoading = nothing
    useAuthStore.setState({ token: 'test' })
    globals.fetch = (_url: string, { body }: { body: string }) => {
        sent.push(JSON.parse(body).messages[0].content)
        return new Promise((resolve) => answers.push((prompt) => resolve(Response.json({ prompt }))))
    }
    root = createRoot(document.querySelector('main')!)
    await act(async () => root.render(<Library />))
    assert.equal(text(), '旧的。')
})

afterEach(async () => {
    // Closing saves what is left.
    await act(async () => root.unmount())
    for (const last of answers) last(storedAt(9, sent.at(-1)!))
    await aMoment()
    useAuthStore.setState({ token: null })
    globals.fetch = realFetch
    for (const name of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
})

describe('the open prompt is stored anew by something else', () => {
    test('its new text is shown, where the old one was being read', async () => {
        await storeAnew(storedAt(2, '新的。'))
        assert.equal(text(), '新的。')
        assert.deepEqual(opened, ['p1'], 'it is not another prompt')
        await save()
        assert.deepEqual(sent, [], 'there is nothing to save')
    })

    test('a save at that very moment does not put the old text back', async () => {
        whileLoading = () => { void library.draftSaver.flush() }
        await storeAnew(storedAt(2, '新的。'))
        assert.deepEqual(sent, [])
        assert.equal(text(), '新的。')
    })

    test('nor does the next edit', async () => {
        await storeAnew(storedAt(2, '新的。'))
        await act(async () => library.handleUpdateDraftDescription('说明'))
        await save()
        assert.deepEqual(sent, ['新的。'])
    })

    test('an older version does not come back', async () => {
        await write('写好的。')
        await save()
        await answer(storedAt(3, '写好的。'))
        await storeAnew(storedAt(2, '更早的。'))
        assert.equal(text(), '写好的。')
    })
})

describe('what is being written stays', () => {
    test('when an earlier part of it is stored', async () => {
        await write('一')
        await save()
        await write('一二')
        await answer(storedAt(2, '一'))
        assert.equal(text(), '一二')
        assert.deepEqual(sent, ['一', '一二'])
    })

    test('when the list takes on another change, which is not stored yet', async () => {
        await write('写到一半')
        await act(async () => library.handleStartDraftNameEditing())
        await act(async () => library.handleUpdateDraftName('改了名字'))
        assert.equal(library.draft?.name, '改了名字')
        assert.equal(text(), '写到一半')
    })
})
