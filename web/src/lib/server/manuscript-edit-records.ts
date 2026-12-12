// The review records of Agent edits to a chapter's prose, over the chapter's stored HTML. A block
// is one top-level HTML string from `splitBlocks`, and two blocks are the same when their Markdown
// is (see manuscript-edit-layout for how records are placed and carried along).

import { createRequire } from 'module'
import { anchorLength, diffBlocks, locateEdits, type EditContent, type PlacedEdit } from '../manuscript-edit-layout'
import { pairParagraphs } from '../text-diff'

const cjsRequire = createRequire(import.meta.url)
const { splitBlocks, blockMarkdown, blockText, htmlToText } = cjsRequire('./manuscript-edit.cjs') as {
    splitBlocks: (html: string) => string[]
    blockMarkdown: (blockHtml: string) => string
    blockText: (blockHtml: string) => string
    htmlToText: (html: string) => string
}

export type ManuscriptEditRegion = {
    beforeHtml: string
    afterHtml: string
    beforeText: string
    afterText: string
    /**
     * The blocks that follow the edit in the new text, as many as tell its place apart
     * (`manuscriptEditAnchor`); empty at the end of the chapter.
     */
    afterAnchorHtml: string
}

/**
 * The anchor to store for an edit that stands at `blocks[start, end)` of a chapter: the blocks
 * after it, as many as it takes for `placeManuscriptEdits` to find it there and nowhere else,
 * whatever repeats in the chapter (section breaks, short lines). Empty at the end of the chapter.
 */
export function manuscriptEditAnchor(blocks: string[], start: number, end: number): string {
    return blocks.slice(end, end + anchorLength(blockKeys(blocks), start, end)).join('')
}

const keysOfBlocks = new WeakMap<string[], string[]>()

/** The keys of a chapter's blocks, kept with the list: the anchors of all its records are worked out on the same one. */
function blockKeys(blocks: string[]) {
    let keys = keysOfBlocks.get(blocks)
    if (!keys) {
        keys = blocks.map(blockMarkdown)
        keysOfBlocks.set(blocks, keys)
    }
    return keys
}

/** What `locateEdits` needs of a stored record. */
export type StoredManuscriptEdit = {
    id: string
    beforeHtml: string
    afterHtml: string
    afterAnchorHtml: string
}

/**
 * The edits that turn one version of a chapter into another, in reading order. A paragraph that
 * was rewritten is an edit of its own. Paragraphs added or removed together, with no rewritten
 * one between them, make one edit.
 */
export function diffManuscriptEdits(originalHtml: string, finalHtml: string): ManuscriptEditRegion[] {
    const before = splitBlocks(originalHtml)
    const after = splitBlocks(finalHtml)
    const edits: ManuscriptEditRegion[] = []
    // `next` is where the edit ends in the new text: its anchor starts there.
    const record = (removed: string[], added: string[], next: number) => {
        if (removed.length === 0 && added.length === 0) return
        const beforeHtml = removed.join('')
        const afterHtml = added.join('')
        edits.push({
            beforeHtml,
            afterHtml,
            beforeText: htmlToText(beforeHtml),
            afterText: htmlToText(afterHtml),
            afterAnchorHtml: manuscriptEditAnchor(after, next - added.length, next),
        })
    }

    for (const change of diffBlocks(before.map(blockMarkdown), after.map(blockMarkdown))) {
        const removed = before.slice(change.start, change.end)
        const added = after.slice(change.nextStart, change.nextEnd)
        let run: { removed: string[]; added: string[] } = { removed: [], added: [] }
        let next = change.nextStart
        const closeRun = () => {
            record(run.removed, run.added, next)
            run = { removed: [], added: [] }
        }
        // Old paragraphs are matched to the new ones that rewrite them; the rest were removed or added.
        for (const [i, j] of pairParagraphs(removed.map(blockText), added.map(blockText))) {
            if (i !== null && j !== null) {
                closeRun()
                next += 1
                if (blockMarkdown(removed[i]) !== blockMarkdown(added[j])) record([removed[i]], [added[j]], next)
            } else if (i !== null) {
                run.removed.push(removed[i])
            } else if (j !== null) {
                run.added.push(added[j])
                next += 1
            }
        }
        closeRun()
    }
    return edits
}

/** The blocks of a stored anchor. One that is a single empty paragraph is that paragraph, not an empty chapter. */
function anchorBlocks(html: string) {
    const blocks = splitBlocks(html)
    return blocks.length === 0 && html.trim() ? [html] : blocks
}

/** A stored record as blocks: what it put in the chapter, what stood there before, and the blocks after it. */
function manuscriptEditContent(edit: StoredManuscriptEdit): EditContent<string> {
    return {
        id: edit.id,
        after: splitBlocks(edit.afterHtml),
        before: splitBlocks(edit.beforeHtml),
        anchor: anchorBlocks(edit.afterAnchorHtml),
    }
}

/** Where each record sits among the chapter's blocks. Pass the records oldest first; those not found are left out. */
export function placeManuscriptEdits(blocks: string[], edits: StoredManuscriptEdit[]): PlacedEdit<string>[] {
    return locateEdits(blocks, edits.map(manuscriptEditContent), blockMarkdown)
}

/** The chapter's blocks with the given placed edits undone: the blocks of each give way to those from before it. */
export function undoManuscriptEdits(blocks: string[], placed: PlacedEdit<string>[]): string[] {
    const result: string[] = []
    let at = 0
    for (const edit of [...placed].sort((left, right) => left.start - right.start || left.end - right.end)) {
        result.push(...blocks.slice(at, edit.start), ...edit.before)
        at = Math.max(at, edit.end)
    }
    result.push(...blocks.slice(at))
    return result
}
