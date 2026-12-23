import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { parseHTML } from 'linkedom'
import { NextIntlClientProvider } from 'next-intl'
import { act, useEffect, useState, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { NO_PROMPT_LIBRARY_ISSUES } from '@/lib/prompt-validation'
import { PromptEditorPanel } from './prompt-editor-panel'
import type { PromptDraft } from './middle-panel-prompts-shared'

// What the panel does in a message by itself. A click in the template reference writes into the one that
// was edited last, once, and the author can go on behind it. Found text is brought into view.

type PanelProps = ComponentProps<typeof PromptEditorPanel>

const globals = globalThis as unknown as Record<string, unknown>
const VARIABLE = '{{ instruction }}'
const nothing = () => {}

const draftOf = (id: string): PromptDraft => ({
    id,
    name: id,
    category: 'chapter_continuation',
    description: null,
    messages: [
        { id: `${id}-system`, role: 'system', content: `${id}的系统消息。` },
        { id: `${id}-user`, role: 'user', content: `${id}的用户消息。` },
    ],
    inputs: [],
    modelRefs: [],
    modelSetIds: [],
    agentCallMode: 'generate_then_agent',
    history: [],
    isNsfw: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
})

/** linkedom lays nothing out. Here a row holds ten characters, and a message shows ten rows. */
const COLUMNS = 10
const ROW = 24
const SPACE = 8
const SHOWN = 240
/** The row of the character that follows `before`. */
const rowAfter = (before: string) => {
    const lines = before.split('\n')
    const column = lines.pop()!.length
    return lines.reduce((row, line) => row + Math.max(1, Math.ceil(line.length / COLUMNS)), Math.floor(column / COLUMNS))
}
const textsIn = (node: Node): Node[] => (node.nodeType === 3 ? [node] : [...node.childNodes].flatMap(textsIn))
/** Stands for a Range that measures one character of the first message. */
const createRange = () => {
    let measured: Node
    let offset = 0
    return {
        setStart(node: Node, at: number) {
            measured = node
            offset = at
        },
        setEnd: nothing,
        getClientRects() {
            const lines = [...page.querySelector('[aria-hidden] > div')!.children]
            const line = lines.findIndex((item) => item.contains(measured))
            const texts = textsIn(lines[line])
            const column = texts.slice(0, texts.indexOf(measured)).reduce((sum, node) => sum + node.nodeValue!.length, offset)
            const row = rowAfter([...lines.slice(0, line).map((item) => item.textContent), ' '.repeat(column)].join('\n'))
            const boxIn = (at: number) => ({ top: SPACE + at * ROW + 4, bottom: SPACE + at * ROW + 20 })
            // As in Safari, which names the end of the row above, too, for the first character of a row.
            return column && column % COLUMNS === 0 ? [boxIn(row - 1), boxIn(row)] : [boxIn(row)]
        },
    }
}

/** linkedom's text fields have no caret. In a browser, text that code writes into one moves it to the end. */
const fields = parseHTML('').document.createElement('textarea').constructor.prototype as HTMLTextAreaElement
const text = Object.getOwnPropertyDescriptor(fields, 'value')!
const setCaret = (field: HTMLTextAreaElement, start: number, end: number) => Object.assign(field, { selectionStart: start, selectionEnd: end })
/** React was loaded without a page, so it takes this one for that of a very old browser. */
const inOldBrowser: PropertyDescriptorMap = {
    attachEvent: { configurable: true, value: nothing },
    detachEvent: { configurable: true, value: nothing },
}
const withCaret: PropertyDescriptorMap = {
    selectionStart: { configurable: true, writable: true, value: 0 },
    selectionEnd: { configurable: true, writable: true, value: 0 },
    setSelectionRange: { configurable: true, value(this: HTMLTextAreaElement, start: number, end: number) { setCaret(this, start, end) } },
    // As in Chrome, which scrolls to the caret, and in Safari, where the field has its caret again only
    // after it has told of the focus.
    focus: {
        configurable: true,
        value(this: HTMLTextAreaElement) {
            const { selectionStart, selectionEnd } = this
            const top = SPACE + rowAfter(this.value.slice(0, selectionStart)) * ROW
            if (top < this.scrollTop || top + ROW > this.scrollTop + SHOWN) this.scrollTop = top
            setCaret(this, 0, 0)
            this.dispatchEvent(new page.defaultView!.Event('focusin', { bubbles: true }))
            setCaret(this, selectionStart, selectionEnd)
        },
    },
    value: {
        configurable: true,
        get: text.get,
        set(this: HTMLTextAreaElement, next: string) {
            text.set!.call(this, next)
            setCaret(this, next.length, next.length)
        },
    },
    scrollTop: { configurable: true, writable: true, value: 0 },
    clientHeight: { configurable: true, value: SHOWN },
    ...inOldBrowser,
}

let page: Document
let root: Root
let draft: PromptDraft
let setDraft: (next: PromptDraft) => void
let setTab: (tab: PanelProps['editorTab']) => void

function Page() {
    const [current, setCurrent] = useState(draftOf('甲'))
    const [editorTab, setEditorTab] = useState<PanelProps['editorTab']>('instructions')
    useEffect(() => {
        draft = current
        setDraft = setCurrent
        setTab = setEditorTab
    }, [current])
    const write = (index: number, content: string) => setCurrent((prev) => ({
        ...prev,
        messages: prev.messages.map((message, at) => (at === index ? { ...message, content } : message)),
    }))
    const props: Partial<PanelProps> = {
        t: (key) => key,
        draft: current,
        editorTab,
        tabs: [],
        saveState: 'idle',
        templateIssues: NO_PROMPT_LIBRARY_ISSUES,
        includeUsages: { totalCalls: 0, items: [] },
        categoryLabelById: {},
        categoryIconById: {},
        allPrompts: [],
        modelOptions: [],
        modelSets: [],
        systemMessage: current.messages[0],
        additionalMessages: current.messages.slice(1),
        sensors: [],
        onUpdateSystemMessage: (content) => write(0, content),
        onUpdateAdditionalMessage: (_id, { content }) => write(1, content ?? ''),
    }
    return (
        <NextIntlClientProvider locale="en" messages={{}} timeZone="UTC" onError={nothing} getMessageFallback={({ key }) => key}>
            <PromptEditorPanel {...props as PanelProps} />
        </NextIntlClientProvider>
    )
}

beforeEach(async () => {
    const { document, window } = parseHTML('<html><body><main></main></body></html>')
    page = document as unknown as Document
    Object.assign(globals, {
        document,
        window,
        matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
        NodeFilter: { SHOW_TEXT: 4 },
        IS_REACT_ACT_ENVIRONMENT: true,
    })
    Object.assign(document, { createRange })
    // The reference is open. Defined, not assigned: another test may have left one that cannot be written to.
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'true', setItem: nothing } })
    Object.defineProperties(fields, withCaret)
    root = createRoot(page.querySelector('main')!)
    await act(async () => root.render(<Page />))
    for (const field of page.querySelectorAll('textarea')) setCaret(field, 0, 0)
})

afterEach(async () => {
    await act(async () => root.unmount())
    for (const name of ['document', 'window', 'localStorage', 'matchMedia', 'NodeFilter', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
    for (const name of Object.keys(withCaret)) Reflect.deleteProperty(fields, name)
    Object.defineProperty(fields, 'value', text)
})

const contents = () => draft.messages.map((message) => message.content)
const fire = (target: Element, name: string, key?: string) => act(async () => {
    target.dispatchEvent(Object.assign(new page.defaultView!.Event(name, { bubbles: true }), { key }))
})
/** The author clicks into a message. */
const enter = async (index: number, caret = 0) => {
    const field = page.querySelectorAll('textarea')[index]
    await fire(field, 'focusin')
    return setCaret(field, caret, caret)
}
const pickVariable = () => fire([...page.querySelectorAll('button')].find((button) => button.textContent.startsWith(VARIABLE))!, 'click')
const lookAtAnotherTab = async () => {
    await act(async () => setTab('description'))
    assert.equal(page.querySelectorAll('textarea').length, 1)
    await act(async () => setTab('instructions'))
}

test('a variable is put in once, whatever tab is looked at afterwards', async () => {
    await pickVariable()
    assert.deepEqual(contents(), [`${VARIABLE}甲的系统消息。`, '甲的用户消息。'])
    await lookAtAnotherTab()
    await lookAtAnotherTab()
    assert.deepEqual(contents(), [`${VARIABLE}甲的系统消息。`, '甲的用户消息。'])
})

test('it does not get into the prompt that is opened next', async () => {
    await pickVariable()
    await act(async () => setTab('description'))
    await act(async () => setDraft(draftOf('乙')))
    await act(async () => setTab('instructions'))
    assert.deepEqual(contents(), ['乙的系统消息。', '乙的用户消息。'])
})

test('picked twice, it is there twice', async () => {
    await pickVariable()
    await pickVariable()
    assert.deepEqual(contents(), [`${VARIABLE}${VARIABLE}甲的系统消息。`, '甲的用户消息。'])
})

test('it goes into the message that was edited last', async () => {
    await enter(1)
    await pickVariable()
    assert.deepEqual(contents(), ['甲的系统消息。', `${VARIABLE}甲的用户消息。`])
})

test('the caret stands behind it, and the next one goes there', async () => {
    const field = await enter(0, 2)
    const behind = 2 + VARIABLE.length
    await pickVariable()
    assert.deepEqual([field.selectionStart, field.selectionEnd], [behind, behind])
    await pickVariable()
    assert.equal(contents()[0], `甲的${VARIABLE}${VARIABLE}系统消息。`)
})

test('the caret stands behind it at the same place again, too', async () => {
    const field = await enter(0, 2)
    await pickVariable()
    setCaret(field, 2, 2)
    await pickVariable()
    assert.equal(field.selectionStart, 2 + VARIABLE.length)
})

test('the line it was put into is the marked one', async () => {
    const lines = draftOf('乙')
    lines.messages[0].content = '一\n二\n三'
    await act(async () => setDraft(lines))
    await enter(0, 2)
    await pickVariable()
    assert.equal(contents()[0], `一\n${VARIABLE}二\n三`)
    const looks = [...page.querySelectorAll('button')].filter((button) => /^[123]$/.test(button.textContent)).slice(0, 3).map((button) => button.className)
    assert.equal(looks[0], looks[2])
    assert.notEqual(looks[1], looks[0])
})

test('a Tab goes in at the caret, and is gone once it is deleted', async () => {
    const field = await enter(0, 2)
    await fire(field, 'keydown', 'Tab')
    assert.equal(contents()[0], '甲的\t系统消息。')
    assert.equal(field.selectionStart, 3)
    // Backspace: the browser changes the text by itself, and React hears of it with the key.
    text.set!.call(field, '甲的系统消息。')
    await fire(field, 'keyup', 'Backspace')
    assert.equal(contents()[0], '甲的系统消息。')
})

/** Types into the find field of the first message. Returns the button that goes to the next place. */
const find = async (query: string) => {
    const input = page.querySelector<HTMLInputElement>('input[placeholder="editor.findPlaceholder"]')!
    Object.defineProperties(input, inOldBrowser).type = 'text'
    await fire(input, 'focusin')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, query)
    await fire(input, 'keyup')
    return [...page.querySelectorAll('button')].find((button) => button.textContent === 'editor.findNext')!
}
const open = async (content: string) => {
    const next = draftOf('乙')
    next.messages[0].content = content
    await act(async () => setDraft(next))
    return page.querySelectorAll('textarea')[0]
}
const clickNumber = (line: number) => fire([...page.querySelectorAll('button')].find((button) => button.textContent === String(line))!, 'mousedown')
/** All of the rows that hold what is selected, or the caret. */
const assertInView = (field: HTMLTextAreaElement) => {
    const { selectionStart: start, selectionEnd: end, scrollTop } = field
    const [top, last] = [start, Math.max(start, end - 1)].map((at) => SPACE + rowAfter(field.value.slice(0, at)) * ROW)
    assert.ok(top >= scrollTop && last + ROW <= scrollTop + SHOWN, `rows from ${top} to ${last + ROW}, shown ${scrollTop} to ${scrollTop + SHOWN}`)
}

test('found text comes into view, whatever row of a long paragraph it is in', async () => {
    const field = await open(`${'海面\n'.repeat(30)}\n${`雾从${VARIABLE}海面漫上来的时候。`.repeat(30)}\n海面`)
    const next = await find('海面')
    for (const { index } of field.value.matchAll(/海面/g)) {
        await fire(next, 'click')
        assert.equal(field.selectionStart, index)
        assertInView(field)
    }
    // And back to the first.
    await fire(next, 'click')
    assert.deepEqual([field.selectionStart, field.scrollTop], [0, 0])
})

test('a click on a line number shows the start of the line, all of its row', async () => {
    const field = await open(`${'短行\n'.repeat(9)}${'长段落'.repeat(200)}`)
    await clickNumber(3)
    assert.equal(field.scrollTop, 0)
    await clickNumber(10)
    assertInView(field)
})

test('a line that is in view stays where it is, wherever the caret was', async () => {
    const field = await open(Array.from({ length: 40 }, (_, index) => `第${index + 1}行`).join('\n'))
    field.scrollTop = 480
    await clickNumber(25)
    assert.deepEqual([field.selectionStart, field.scrollTop], [field.value.indexOf('第25行'), 480])

    const next = await find('第22行')
    setCaret(field, 0, 0)
    await fire(next, 'click')
    assert.deepEqual([field.selectionStart, field.scrollTop], [field.value.indexOf('第22行'), 480])
})
