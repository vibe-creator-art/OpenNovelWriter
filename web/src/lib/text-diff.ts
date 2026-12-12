// Differences between two versions of prose, for showing an edit as one text with the removed
// and added words marked, instead of the old paragraph followed by the new one.
//
// Chinese has no spaces, so a CJK character is a token of its own; Latin words and numbers stay
// whole.

/** A run of text that both versions have, or that only the old or only the new one has. */
export type DiffRun = { type: 'same' | 'removed' | 'added'; text: string }

const TOKEN = /[A-Za-z0-9\u00c0-\u024f]+(?:['\u2019][A-Za-z]+)*|\s+|[\s\S]/gu
const WORD = /[\p{L}\p{N}]/u
/** Above this many cells the word table is not built and the middle counts as rewritten. */
const MAX_CELLS = 2_000_000
/** When less than this much of the shorter paragraph survives, the pair is shown as replaced outright. */
const MIN_SHARED = 0.3
/** Paragraphs are matched across versions when they are at least this alike. */
const MIN_ALIKE = 0.35

export function tokenize(text: string): string[] {
    return text.match(TOKEN) ?? []
}

function push(ops: DiffRun[], type: DiffRun['type'], text: string) {
    if (!text) return
    const last = ops[ops.length - 1]
    if (last?.type === type) last.text += text
    else ops.push({ type, text })
}

/** The differences between two token lists, as runs of unchanged, removed and added text. */
function diffTokens(a: string[], b: string[]): DiffRun[] {
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1
    let endA = a.length
    let endB = b.length
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1
        endB -= 1
    }

    const ops: DiffRun[] = []
    push(ops, 'same', a.slice(0, start).join(''))
    const n = endA - start
    const m = endB - start
    if (n === 0 || m === 0 || n * m > MAX_CELLS) {
        push(ops, 'removed', a.slice(start, endA).join(''))
        push(ops, 'added', b.slice(start, endB).join(''))
    } else {
        // The heaviest common subsequence of the two middles. A shared word outweighs a shared
        // space or comma, so the words are what the two versions get lined up on.
        const width = m + 1
        const table = new Uint16Array((n + 1) * width)
        for (let i = n - 1; i >= 0; i -= 1) {
            for (let j = m - 1; j >= 0; j -= 1) {
                table[i * width + j] = a[start + i] === b[start + j]
                    ? table[(i + 1) * width + j + 1] + (WORD.test(a[start + i]) ? 3 : 1)
                    : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
            }
        }
        let i = 0
        let j = 0
        while (i < n && j < m) {
            if (a[start + i] === b[start + j]) {
                push(ops, 'same', a[start + i])
                i += 1
                j += 1
            } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
                // Within one change the removed text comes first, then what replaced it.
                const added = ops[ops.length - 1]?.type === 'added' ? ops.pop() : undefined
                push(ops, 'removed', a[start + i])
                if (added) push(ops, 'added', added.text)
                i += 1
            } else {
                push(ops, 'added', b[start + j])
                j += 1
            }
        }
        const tail = ops[ops.length - 1]?.type === 'added' && i < n ? ops.pop() : undefined
        push(ops, 'removed', a.slice(start + i, endA).join(''))
        if (tail) push(ops, 'added', tail.text)
        push(ops, 'added', b.slice(start + j, endB).join(''))
    }
    push(ops, 'same', a.slice(endA).join(''))
    return ops
}

/** Unchanged text too slight to anchor the eye: a single character, or only spaces and punctuation. */
function isSlight(text: string) {
    return [...text.trim()].length <= 1 || !WORD.test(text)
}

/**
 * Two changes with only a character between them read as confetti. Such an island joins the
 * changes around it: it is shown as removed and added again, inside one change.
 */
function joinNearbyChanges(ops: DiffRun[]): DiffRun[] {
    type Block = { same: string } | { removed: string; added: string }
    const blocks: Block[] = []
    for (const op of ops) {
        const last = blocks[blocks.length - 1]
        if (op.type === 'same') blocks.push({ same: op.text })
        else if (last && !('same' in last)) last[op.type] += op.text
        else blocks.push({ removed: '', added: '', [op.type]: op.text } as Block)
    }
    for (let index = 1; index < blocks.length - 1;) {
        const [before, island, after] = [blocks[index - 1], blocks[index], blocks[index + 1]]
        if ('same' in island && !('same' in before) && !('same' in after) && isSlight(island.same)) {
            blocks.splice(index - 1, 3, {
                removed: before.removed + island.same + after.removed,
                added: before.added + island.same + after.added,
            })
            index = Math.max(1, index - 1)
        } else {
            index += 1
        }
    }
    const joined: DiffRun[] = []
    for (const block of blocks) {
        if ('same' in block) push(joined, 'same', block.same)
        else {
            push(joined, 'removed', block.removed)
            push(joined, 'added', block.added)
        }
    }
    return joined
}

/** The differences between two paragraphs. One that shares little with the other is replaced outright. */
export function diffWords(before: string, after: string): DiffRun[] {
    const ops = joinNearbyChanges(diffTokens(tokenize(before), tokenize(after)))
    const shared = ops.reduce((sum, op) => sum + (op.type === 'same' ? op.text.length : 0), 0)
    if (shared < Math.min(before.length, after.length) * MIN_SHARED) {
        return [{ type: 'removed', text: before }, { type: 'added', text: after }].filter((op) => op.text) as DiffRun[]
    }
    return ops
}

/** How alike two paragraphs are, from 0 to 1: the share of two-character runs they have in common. */
function alikeness(a: string, b: string) {
    if (a === b) return 1
    const pairs = (text: string) => {
        const counts = new Map<string, number>()
        const compact = text.replace(/\s+/g, '')
        for (let index = 0; index < compact.length - 1; index += 1) {
            const pair = compact.slice(index, index + 2)
            counts.set(pair, (counts.get(pair) ?? 0) + 1)
        }
        return { counts, total: Math.max(0, compact.length - 1) }
    }
    const left = pairs(a)
    const right = pairs(b)
    if (left.total === 0 || right.total === 0) return 0
    let shared = 0
    for (const [pair, count] of left.counts) shared += Math.min(count, right.counts.get(pair) ?? 0)
    return (2 * shared) / (left.total + right.total)
}

/**
 * Match the paragraphs of the old text to those of the new, keeping their order: the pairing
 * that is most alike in total. Paragraphs left over were removed or added.
 */
export function pairParagraphs(before: string[], after: string[]): Array<[number | null, number | null]> {
    const n = before.length
    const m = after.length
    const alike = before.map((a) => after.map((b) => {
        const score = alikeness(a, b)
        return score >= MIN_ALIKE ? score : 0
    }))
    const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], alike[i][j] > 0 ? alike[i][j] + best[i + 1][j + 1] : 0)
        }
    }
    const pairs: Array<[number | null, number | null]> = []
    let i = 0
    let j = 0
    while (i < n && j < m) {
        if (alike[i][j] > 0 && best[i][j] === alike[i][j] + best[i + 1][j + 1]) {
            pairs.push([i, j])
            i += 1
            j += 1
        } else if (best[i + 1][j] >= best[i][j + 1]) {
            pairs.push([i, null])
            i += 1
        } else {
            pairs.push([null, j])
            j += 1
        }
    }
    for (; i < n; i += 1) pairs.push([i, null])
    for (; j < m; j += 1) pairs.push([null, j])
    return pairs
}
