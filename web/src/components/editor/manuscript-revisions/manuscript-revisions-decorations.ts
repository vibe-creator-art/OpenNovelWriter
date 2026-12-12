// How pending Agent edits are drawn in the manuscript: a thin bar beside their blocks, changed
// words marked in place when one paragraph was reworded, the old text on request, and a few
// small buttons after the edit. Only decorations; the document itself is never marked.

import type { Node as ProseMirrorNode } from 'prosemirror-model'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { SECTION_BREAK_TEXT } from '@/lib/html-to-text'
import { diffWords } from '@/lib/text-diff'
import { blockPositions, documentBlocks, type RevisionsState, type TrackedRevision } from './manuscript-revisions-state'

/** Names the pending edit on its first block, or on the line that stands for removed text, so the page can scroll to it. */
export const MANUSCRIPT_EDIT_ATTRIBUTE = 'data-manuscript-edit'

export type ManuscriptRevisionLabels = {
    accept: string
    undo: string
    showOriginal: string
    hideOriginal: string
    /** Text of the line that stands for removed paragraphs, e.g. "删去 1 段 · 42 字". */
    removed: (paragraphs: number, text: string) => string
    restyled: string
}

/** What the buttons of an edit do. */
export type RevisionActions = {
    accept: (view: EditorView, id: string) => void
    undo: (view: EditorView, id: string) => void
    toggleOriginal: (view: EditorView, id: string) => void
}

export type RevisionDisplay = {
    labels: ManuscriptRevisionLabels
    /** Edits whose old text is shown. */
    originals: ReadonlySet<string>
}

/** Positions are relative to the start of the block's content. */
export type WordMarks =
    | { kind: 'words'; added: Array<{ from: number; to: number }>; removed: Array<{ at: number; text: string }> }
    /** The words are the same: only bold, italic and the like changed. */
    | { kind: 'restyled' }
    /** Too little is shared to mark single words. */
    | { kind: 'rewritten' }

const WORD = /[\p{L}\p{N}]/u

/**
 * The text of a textblock and where each of its characters sits, relative to the start of its
 * content. A hard break, like any inline node that is not text, is one line break.
 */
export function inlineText(block: ProseMirrorNode): { text: string; at: number[] } {
    let text = ''
    const at: number[] = []
    block.forEach((child, offset) => {
        if (child.isText) {
            const value = child.text ?? ''
            text += value
            for (let index = 0; index < value.length; index += 1) at.push(offset + index)
        } else {
            text += '\n'
            at.push(offset)
        }
    })
    at.push(block.content.size)
    return { text, at }
}

const wordMarkCache = new WeakMap<ProseMirrorNode, WeakMap<ProseMirrorNode, WordMarks>>()

/** The words that differ between a paragraph before an edit and as it stands now. Kept per pair of nodes. */
export function wordMarks(before: ProseMirrorNode, current: ProseMirrorNode): WordMarks {
    let byBefore = wordMarkCache.get(current)
    const cached = byBefore?.get(before)
    if (cached) return cached

    const old = inlineText(before).text
    const now = inlineText(current)
    let marks: WordMarks
    if (old === now.text) {
        marks = { kind: 'restyled' }
    } else {
        const runs = diffWords(old, now.text)
        if (!runs.some((run) => run.type === 'same' && WORD.test(run.text))) {
            marks = { kind: 'rewritten' }
        } else {
            const added: Array<{ from: number; to: number }> = []
            const removed: Array<{ at: number; text: string }> = []
            let offset = 0
            for (const run of runs) {
                if (run.type === 'removed') {
                    removed.push({ at: now.at[offset], text: run.text })
                    continue
                }
                if (run.type === 'added') added.push({ from: now.at[offset], to: now.at[offset + run.text.length] })
                offset += run.text.length
            }
            marks = { kind: 'words', added, removed }
        }
    }
    if (!byBefore) {
        byBefore = new WeakMap()
        wordMarkCache.set(current, byBefore)
    }
    byBefore.set(before, marks)
    return marks
}

const leafText = (leaf: ProseMirrorNode) => (leaf.type.name === 'horizontalRule' ? SECTION_BREAK_TEXT : '\n')

/**
 * Plain text of a block: hard breaks and the boundaries of nested blocks are line breaks, and a
 * section break is `* * *`, as in the plain text of the manuscript.
 */
function blockText(block: ProseMirrorNode) {
    if (block.type.name === 'horizontalRule') return SECTION_BREAK_TEXT
    return block.textBetween(0, block.content.size, '\n', leafText)
}

/** Where an edit's buttons go: the end of the text of its last block, or after that block when it has no text. */
function actionsPosition(block: ProseMirrorNode, pos: number) {
    let node = block
    let at = pos
    while (!node.isTextblock) {
        const last = node.lastChild
        if (!last) return pos + block.nodeSize
        at = at + node.nodeSize - 1 - last.nodeSize
        node = last
    }
    return at + node.nodeSize - 1
}

const SVG = 'http://www.w3.org/2000/svg'
const CHECK_ICON = ['M20 6 9 17l-5-5']
const UNDO_ICON = ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11']

function icon(paths: string[]) {
    const svg = document.createElementNS(SVG, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '2')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    svg.setAttribute('aria-hidden', 'true')
    for (const d of paths) {
        const path = document.createElementNS(SVG, 'path')
        path.setAttribute('d', d)
        svg.appendChild(path)
    }
    return svg
}

function button(className: string, label: string, content: string | SVGElement, onPress: () => void) {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = className
    element.setAttribute('aria-label', label)
    element.title = label
    element.append(content)
    // The editor keeps its selection and focus.
    element.addEventListener('mousedown', (event) => event.preventDefault())
    element.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        onPress()
    })
    return element
}

type ActionsOptions = {
    id: string
    labels: ManuscriptRevisionLabels
    actions: RevisionActions
    /** Whether the old text can be shown, and whether it is. Null when there is none to show. */
    original: { open: boolean } | null
    title: string | null
}

function actionsElement(view: EditorView, { id, labels, actions, original, title }: ActionsOptions) {
    const group = document.createElement('span')
    group.className = 'onw-rev-actions'
    group.setAttribute('contenteditable', 'false')
    group.setAttribute('role', 'group')
    if (title) {
        group.title = title
        group.setAttribute('aria-label', title)
    }
    if (original) {
        const label = original.open ? labels.hideOriginal : labels.showOriginal
        const toggle = button('onw-rev-button onw-rev-toggle', label, label, () => actions.toggleOriginal(view, id))
        toggle.setAttribute('aria-expanded', String(original.open))
        group.appendChild(toggle)
    }
    group.appendChild(button('onw-rev-button onw-rev-accept', labels.accept, icon(CHECK_ICON), () => actions.accept(view, id)))
    group.appendChild(button('onw-rev-button onw-rev-undo', labels.undo, icon(UNDO_ICON), () => actions.undo(view, id)))
    return group
}

/** The old blocks, each a paragraph of struck-through text. */
function struckParagraphs(parent: HTMLElement, texts: string[]) {
    for (const text of texts) {
        const paragraph = document.createElement('p')
        const del = document.createElement('del')
        del.textContent = text
        paragraph.appendChild(del)
        parent.appendChild(paragraph)
    }
}

const WIDGET_EVENTS = { stopEvent: () => true, ignoreSelection: true }

function labelsKey(labels: ManuscriptRevisionLabels) {
    return [labels.accept, labels.undo, labels.showOriginal, labels.hideOriginal, labels.restyled].join('\u0001')
}

function editDecorations(
    edit: TrackedRevision,
    blocks: ProseMirrorNode[],
    positions: number[],
    display: RevisionDisplay,
    actions: RevisionActions,
    decorations: Decoration[]
) {
    const { labels } = display
    const shared = labelsKey(labels)
    const beforeTexts = edit.before.map(blockText)
    const id = edit.id

    if (edit.start === edit.end) {
        if (edit.before.length === 0) return
        // The Agent removed paragraphs here: one line stands for them.
        const open = display.originals.has(id)
        const line = labels.removed(edit.before.length, beforeTexts.join('\n'))
        decorations.push(Decoration.widget(positions[edit.start], (view) => {
            const root = document.createElement('div')
            root.className = 'onw-rev-removal'
            root.setAttribute('contenteditable', 'false')
            root.setAttribute(MANUSCRIPT_EDIT_ATTRIBUTE, id)
            const row = document.createElement('div')
            row.className = 'onw-rev-removal-line'
            const text = document.createElement('span')
            text.className = 'onw-rev-removal-label'
            text.textContent = line
            row.append(text, actionsElement(view, { id, labels, actions, original: { open }, title: null }))
            root.appendChild(row)
            if (open) {
                const removed = document.createElement('div')
                removed.className = 'onw-rev-removal-text'
                struckParagraphs(removed, beforeTexts)
                root.appendChild(removed)
            }
            return root
        }, {
            ...WIDGET_EVENTS,
            side: -2,
            key: `${id}:removal:${line}:${shared}:${open ? `open:${beforeTexts.join('\u0001')}` : 'closed'}`,
            revision: id,
        }))
        return
    }

    for (let index = edit.start; index < edit.end; index += 1) {
        const classes = ['onw-rev']
        if (index === edit.start) classes.push('onw-rev-first')
        if (index === edit.end - 1) classes.push('onw-rev-last')
        const attrs: Record<string, string> = { class: classes.join(' ') }
        if (index === edit.start) attrs[MANUSCRIPT_EDIT_ATTRIBUTE] = id
        decorations.push(Decoration.node(positions[index], positions[index + 1], attrs, { revision: id }))
    }

    const first = blocks[edit.start]
    const marks = edit.before.length === 1 && edit.end - edit.start === 1 && edit.before[0].isTextblock && first.isTextblock
        ? wordMarks(edit.before[0], first)
        : null
    if (marks?.kind === 'words') {
        const contentStart = positions[edit.start] + 1
        for (const run of marks.added) {
            decorations.push(Decoration.inline(contentStart + run.from, contentStart + run.to, { class: 'onw-rev-added' }, { revision: id }))
        }
        marks.removed.forEach((run, index) => {
            decorations.push(Decoration.widget(contentStart + run.at, () => {
                const del = document.createElement('del')
                del.className = 'onw-rev-removed'
                del.setAttribute('contenteditable', 'false')
                del.textContent = run.text
                return del
            }, { side: -1, marks: [], key: `${id}:removed:${index}:${run.text}`, revision: id }))
        })
    }

    const canShowOriginal = edit.before.length > 0 && marks?.kind !== 'words' && marks?.kind !== 'restyled'
    const open = canShowOriginal && display.originals.has(id)
    if (open) {
        decorations.push(Decoration.widget(positions[edit.start], () => {
            const root = document.createElement('div')
            root.className = 'onw-rev-original'
            root.setAttribute('contenteditable', 'false')
            struckParagraphs(root, beforeTexts)
            return root
        }, { ...WIDGET_EVENTS, side: -1, key: `${id}:original:${beforeTexts.join('\u0001')}`, revision: id }))
    }

    const title = marks?.kind === 'restyled' ? labels.restyled : null
    const original = canShowOriginal ? { open } : null
    const last = edit.end - 1
    decorations.push(Decoration.widget(
        actionsPosition(blocks[last], positions[last]),
        (view) => actionsElement(view, { id, labels, actions, original, title }),
        {
            ...WIDGET_EVENTS,
            side: 1,
            marks: [],
            key: `${id}:actions:${original ? (open ? 'open' : 'closed') : 'none'}:${title ?? ''}:${shared}`,
            revision: id,
        }
    ))
}

/** The decorations for the pending edits of a document. */
export function buildRevisionDecorations(
    doc: ProseMirrorNode,
    state: RevisionsState,
    display: RevisionDisplay | null,
    actions: RevisionActions
): DecorationSet {
    const pending = state.tracked.filter((edit) => edit.status === 'pending')
    if (!display || pending.length === 0) return DecorationSet.empty
    const blocks = documentBlocks(doc)
    const positions = blockPositions(doc)
    const decorations: Decoration[] = []
    for (const edit of pending) editDecorations(edit, blocks, positions, display, actions, decorations)
    return DecorationSet.create(doc, decorations)
}
