// Where the Agent edits of one chapter stand in its editor, kept in step with the document.
//
// A block is a top-level node of the document. Each tracked edit owns a run of blocks and moves
// with them through `rebaseEdits` on every change. A pending edit's place holds the Agent's
// blocks; an undone one's place holds the blocks from before them again, and it remembers the
// Agent's blocks, so taking the undo back (history, or typing) turns it pending once more.
// Nothing here touches the DOM.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { locateEdits, rebaseEdits, type EditContent, type PlacedEdit } from '@/lib/manuscript-edit-layout'

/** An edit from the chapter's list, its blocks parsed with the editor's schema. */
export type RevisionContent = EditContent<ProseMirrorNode>

export type TrackedRevision = {
    id: string
    /** `pending`: its place holds the Agent's blocks. `undone`: it holds the blocks from before them again. */
    status: 'pending' | 'undone'
    /** Its blocks are `blocks[start, end)` of the current document; the two are equal when it holds none. */
    start: number
    end: number
    /** Pending: what undoing it brings back. Undone: the Agent's blocks that stood in its place. */
    before: ProseMirrorNode[]
    /** Undone: what the undo brought back, for when its place was emptied before the Agent's blocks return. */
    restored: ProseMirrorNode[]
}

export type RevisionsState = {
    /** In document order. */
    tracked: TrackedRevision[]
    /** Edits of the list not found in the document yet, in list order. */
    unplaced: RevisionContent[]
}

export const EMPTY_REVISIONS: RevisionsState = { tracked: [], unplaced: [] }

type Place = { start: number; end: number }

const blockKeys = new WeakMap<ProseMirrorNode, string>()

/** Equal blocks share a key. Nodes are immutable, so the key is kept with the node. */
export function blockKey(node: ProseMirrorNode): string {
    let key = blockKeys.get(node)
    if (key === undefined) {
        key = JSON.stringify(node.toJSON())
        blockKeys.set(node, key)
    }
    return key
}

const documentBlockLists = new WeakMap<ProseMirrorNode, ProseMirrorNode[]>()

/**
 * The blocks of a document. One that holds a single empty textblock has none: that is how the
 * editor shows an empty chapter, whose HTML is empty.
 */
export function documentBlocks(doc: ProseMirrorNode): ProseMirrorNode[] {
    let blocks = documentBlockLists.get(doc)
    if (!blocks) {
        const children: ProseMirrorNode[] = []
        doc.forEach((node) => {
            children.push(node)
        })
        blocks = children.length === 1 && children[0].isTextblock && children[0].content.size === 0 ? [] : children
        documentBlockLists.set(doc, blocks)
    }
    return blocks
}

const documentBlockPositions = new WeakMap<ProseMirrorNode, number[]>()

/** Where each block starts in the document, followed by where the last one ends. */
export function blockPositions(doc: ProseMirrorNode): number[] {
    let positions = documentBlockPositions.get(doc)
    if (!positions) {
        positions = [0]
        let pos = 0
        for (const block of documentBlocks(doc)) {
            pos += block.nodeSize
            positions.push(pos)
        }
        documentBlockPositions.set(doc, positions)
    }
    return positions
}

/** Two places share blocks. A place without blocks only collides with a run it stands inside. */
function overlaps(a: Place, b: Place) {
    if (a.start === a.end) return b.start < a.start && a.start < b.end
    if (b.start === b.end) return a.start < b.start && b.start < a.end
    return a.start < b.end && b.start < a.end
}

function byPlace(left: Place, right: Place) {
    return left.start - right.start || left.end - right.end
}

/**
 * Find list edits among the blocks, keeping clear of places already taken. Edits that land on a
 * taken place are looked for again with those blocks hidden.
 */
function locateClear(blocks: ProseMirrorNode[], edits: RevisionContent[], taken: Place[]): PlacedEdit<ProseMirrorNode>[] {
    const found = locateEdits(blocks, edits, blockKey)
    const clear = found.filter((edit) => !taken.some((place) => overlaps(edit, place)))
    if (clear.length === found.length) return clear

    const clearIds = new Set(clear.map((edit) => edit.id))
    const retry = edits.filter((edit) => found.some((placed) => placed.id === edit.id) && !clearIds.has(edit.id))
    const hidden = [...taken, ...clear]
    const keys = blocks.map((block, index) => (
        hidden.some((place) => place.start <= index && index < place.end) ? `\u0000${index}` : blockKey(block)
    ))
    const again = locateEdits(
        keys,
        retry.map((edit) => ({
            id: edit.id,
            after: edit.after.map(blockKey),
            before: [],
            anchor: edit.anchor.map(blockKey),
        })),
        (key) => key
    )
    const content = new Map(retry.map((edit) => [edit.id, edit]))
    return [
        ...clear,
        ...again.map((edit) => ({ id: edit.id, start: edit.start, end: edit.end, before: content.get(edit.id)!.before })),
    ].sort(byPlace)
}

/** Place the edits still waiting, where the document now has them. */
function placeWaiting(state: RevisionsState, doc: ProseMirrorNode): RevisionsState {
    if (state.unplaced.length === 0) return state
    const pending = state.tracked.filter((edit) => edit.status === 'pending')
    const found = locateClear(documentBlocks(doc), state.unplaced, pending)
    if (found.length === 0) return state
    const placed = new Set(found.map((edit) => edit.id))
    return {
        tracked: [
            ...state.tracked,
            ...found.map((edit): TrackedRevision => ({
                id: edit.id,
                status: 'pending',
                start: edit.start,
                end: edit.end,
                before: edit.before,
                restored: [],
            })),
        ].sort(byPlace),
        unplaced: state.unplaced.filter((edit) => !placed.has(edit.id)),
    }
}

function sameBlocks(left: ProseMirrorNode[], right: ProseMirrorNode[]) {
    return left.length === right.length && left.every((block, index) => block === right[index])
}

function sameTracked(left: TrackedRevision[], right: TrackedRevision[]) {
    return left.length === right.length && left.every((edit, index) => {
        const other = right[index]
        return edit.id === other.id
            && edit.status === other.status
            && edit.start === other.start
            && edit.end === other.end
            && sameBlocks(edit.before, other.before)
            && sameBlocks(edit.restored, other.restored)
    })
}

/**
 * Move tracked edits from one version of the document to the next. Pending and undone edits are
 * moved apart, so a change across both never mixes the Agent's blocks into what an undo brings back.
 */
function rebaseTracked(tracked: TrackedRevision[], prev: ProseMirrorNode[], next: ProseMirrorNode[]): TrackedRevision[] {
    const pending = tracked.filter((edit) => edit.status === 'pending')
    const undone = tracked.filter((edit) => edit.status === 'undone')

    const stillPending: TrackedRevision[] = []
    const nowUndone: TrackedRevision[] = []
    for (const edit of rebaseEdits(prev, next, pending, blockKey)) {
        const place = { id: edit.id, start: edit.start, end: edit.end }
        if (!edit.settled) {
            stillPending.push({ ...place, status: 'pending', before: edit.before, restored: [] })
        } else {
            // Its old blocks are back, or its place was emptied: it remembers the Agent's blocks.
            nowUndone.push({ ...place, status: 'undone', before: edit.replaced, restored: edit.before })
        }
    }

    const restored: TrackedRevision[] = []
    for (const edit of rebaseEdits(prev, next, undone, blockKey)) {
        const lead = undone.find((item) => item.id === edit.id)!
        const place = { id: edit.id, start: edit.start, end: edit.end }
        const remembered: TrackedRevision = { ...place, status: 'undone', before: edit.before, restored: lead.restored }
        // Settled by holding the Agent's blocks again, not by losing the old ones.
        const back = edit.settled && (edit.end > edit.start || edit.before.length === 0)
        if (!back) {
            nowUndone.push(remembered)
            continue
        }
        const reopened: TrackedRevision = { ...place, status: 'pending', before: edit.replaced.length > 0 ? edit.replaced : lead.restored, restored: [] }
        // One whose blocks came back where another pending edit now stands stays undone.
        if ([...stillPending, ...restored].some((other) => overlaps(reopened, other))) nowUndone.push(remembered)
        else restored.push(reopened)
    }

    const result = [...stillPending, ...restored, ...nowUndone].sort(byPlace)
    return sameTracked(result, tracked) ? tracked : result
}

/**
 * The state after the document went through the given versions, oldest first: the document
 * before each step of a transaction, then the one after it. Taking the steps one at a time keeps
 * apart what one change can blur, such as added paragraphs deleted right where removed ones are
 * put back, which a single comparison reads as one paragraph rewritten.
 */
export function moveRevisions(state: RevisionsState, versions: ProseMirrorNode[]): RevisionsState {
    if (state.tracked.length === 0 && state.unplaced.length === 0) return state
    let tracked = state.tracked
    for (let index = 1; index < versions.length && tracked.length > 0; index += 1) {
        tracked = rebaseTracked(tracked, documentBlocks(versions[index - 1]), documentBlocks(versions[index]))
    }
    return placeWaiting(tracked === state.tracked ? state : { tracked, unplaced: state.unplaced }, versions[versions.length - 1])
}

/**
 * The state after the chapter's list of pending edits arrived. Tracked edits keep their state.
 * Pending ones the list no longer has were resolved elsewhere and are dropped; undone ones are
 * kept either way. The rest are placed in the document, or wait until it has them.
 */
export function receiveRevisions(state: RevisionsState, doc: ProseMirrorNode, edits: RevisionContent[]): RevisionsState {
    const listed = new Set(edits.map((edit) => edit.id))
    const tracked = state.tracked.filter((edit) => edit.status === 'undone' || listed.has(edit.id))
    const known = new Set(tracked.map((edit) => edit.id))
    return placeWaiting({ tracked, unplaced: edits.filter((edit) => !known.has(edit.id)) }, doc)
}

/** Edits that turned from pending to undone, and back, between two states. */
export function revisionFlips(prev: RevisionsState, next: RevisionsState): { undone: string[]; restored: string[] } {
    const was = new Map(prev.tracked.map((edit) => [edit.id, edit.status]))
    const undone: string[] = []
    const restored: string[] = []
    for (const edit of next.tracked) {
        const status = was.get(edit.id)
        if (status === 'pending' && edit.status === 'undone') undone.push(edit.id)
        else if (status === 'undone' && edit.status === 'pending') restored.push(edit.id)
    }
    return { undone, restored }
}

export function pendingRevisionIds(state: RevisionsState): string[] {
    return state.tracked.filter((edit) => edit.status === 'pending').map((edit) => edit.id)
}

/**
 * Put back what the given pending edits replaced (all of them when `ids` is omitted), as steps
 * of `tr`. Returns whether there was anything to undo.
 */
export function undoRevisionSteps(tr: Transaction, state: RevisionsState, ids?: readonly string[]): boolean {
    const chosen = state.tracked
        .map((edit, order) => ({ edit, order }))
        .filter(({ edit }) => edit.status === 'pending' && (!ids || ids.includes(edit.id)) && (edit.end > edit.start || edit.before.length > 0))
    if (chosen.length === 0) return false

    const doc = tr.doc
    const positions = blockPositions(doc)
    // The lone empty paragraph of an empty chapter is replaced by the first blocks put back.
    let standIn = documentBlocks(doc).length === 0
    // From the end of the document, so the positions of the edits before stay valid. Removals at
    // the same place go in reverse, which leaves their blocks in document order.
    chosen.sort((left, right) => right.edit.start - left.edit.start || right.edit.end - left.edit.end || right.order - left.order)
    for (const { edit } of chosen) {
        const from = positions[edit.start]
        let to = positions[edit.end]
        if (standIn) {
            to = tr.doc.content.size
            standIn = false
        }
        let content = Fragment.from(edit.before)
        // A document cannot be left without blocks.
        if (content.size === 0 && from === 0 && to === tr.doc.content.size) content = doc.type.createAndFill()?.content ?? content
        tr.replaceWith(from, to, content)
    }
    return true
}
