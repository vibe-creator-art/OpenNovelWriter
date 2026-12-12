// Where the pending Agent edits of a chapter sit among its blocks, and how those places move when
// the chapter's text changes.
//
// A chapter is a row of blocks (paragraphs). A pending edit owns a run of them: the blocks it put
// there. It also remembers the blocks that stood there before, which is what undoing it brings
// back. The server keeps its records in step with the stored HTML through these functions, and
// the editor keeps its marks in step with the document. Each side passes its own kind of block
// (an HTML string, a document node) with a function that gives equal blocks the same key.

export type EditContent<T> = {
    id: string
    /** The blocks the edit put in the chapter. None when it only removed text. */
    after: T[]
    /** The blocks that stood there before. None when it only added text. */
    before: T[]
    /**
     * The blocks that followed the edit when it was last placed, as many as it took to tell its
     * place from every other (`anchorLength`). When they run to the end of the chapter, that end is
     * part of the anchor; none at all means the edit ended the chapter.
     */
    anchor: T[]
}

export type PlacedEdit<T> = {
    id: string
    /**
     * The edit's blocks are `blocks[start, end)`. For one that only removed text the two are
     * equal: the removed blocks stood right before `blocks[start]`.
     */
    start: number
    end: number
    before: T[]
}

export type RebasedEdit<T> = PlacedEdit<T> & {
    /** Other edits a change ran across together with this one. They are part of it now. */
    absorbed: string[]
    /**
     * Nothing of the edit is left to review: its place holds the blocks from before it again,
     * or was emptied. `start` and `end` are then the blocks that came back.
     */
    settled: boolean
    /** The blocks of the previous version that stood in its place, with those the change covered beside it. */
    replaced: T[]
}

/** A run of blocks that differs between two versions: `prev[start, end)` became `next[nextStart, nextEnd)`. */
export type BlockChange = { start: number; end: number; nextStart: number; nextEnd: number }

type Key<T> = (block: T) => string

function sameKeys(a: string[], b: string[]) {
    return a.length === b.length && a.every((value, index) => value === b[index])
}

/** The runs of blocks that differ between two versions, in order. */
export function diffBlocks(prev: string[], next: string[]): BlockChange[] {
    let head = 0
    while (head < prev.length && head < next.length && prev[head] === next[head]) head += 1
    let prevEnd = prev.length
    let nextEnd = next.length
    while (prevEnd > head && nextEnd > head && prev[prevEnd - 1] === next[nextEnd - 1]) {
        prevEnd -= 1
        nextEnd -= 1
    }
    const n = prevEnd - head
    const m = nextEnd - head
    if (n === 0 && m === 0) return []
    if (n === 0 || m === 0) return [{ start: head, end: prevEnd, nextStart: head, nextEnd }]

    // Longest common run of blocks between the two middles.
    const shared = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            shared[i][j] = prev[head + i] === next[head + j] ? shared[i + 1][j + 1] + 1 : Math.max(shared[i + 1][j], shared[i][j + 1])
        }
    }
    const changes: BlockChange[] = []
    let open: BlockChange | null = null
    const touch = (i: number, j: number) => {
        if (!open) open = { start: head + i, end: head + i, nextStart: head + j, nextEnd: head + j }
        return open
    }
    const close = () => {
        if (open) changes.push(open)
        open = null
    }
    let i = 0
    let j = 0
    while (i < n || j < m) {
        if (i < n && j < m && prev[head + i] === next[head + j]) {
            close()
            i += 1
            j += 1
        } else if (j >= m || (i < n && shared[i + 1][j] >= shared[i][j + 1])) {
            touch(i, j).end = head + i + 1
            i += 1
        } else {
            touch(i, j).nextEnd = head + j + 1
            j += 1
        }
    }
    close()
    return changes
}

/**
 * How many of the blocks after an edit at `keys[start, end)` its anchor takes: the fewest, at least
 * one, for which no other place holds the edit's blocks followed by those blocks. When even all of
 * them up to the end of the chapter do not tell the place apart, that end does, and the anchor
 * runs to it. Zero for an edit that ends the chapter.
 */
export function anchorLength(keys: string[], start: number, end: number): number {
    const length = end - start
    let rivals: number[] = []
    for (let at = 0; at + length <= keys.length; at += 1) {
        if (at !== start && keys.slice(at, at + length).every((value, offset) => value === keys[start + offset])) rivals.push(at)
    }
    let count = 0
    while (end + count < keys.length) {
        const next = keys[end + count]
        rivals = rivals.filter((at) => keys[at + length + count] === next)
        count += 1
        if (rivals.length === 0) break
    }
    return count
}

/**
 * Find each edit among the chapter's blocks. Pass the edits oldest first. An edit sits where its
 * `after` blocks stand in a row, at the place its anchor follows most closely: all of the anchor,
 * and the end of the chapter right after it, beats all of it, which beats a part of it from the
 * front. An anchor stored with the chapter as it is (`anchorLength`) leaves one such place. When
 * the blocks after it have changed since, an edit is still found by its own text; one that only
 * removed text has nothing else and needs at least the first block of its anchor, or the end of
 * the chapter when it ended it. Edits made together come in reading order, so among equal places
 * each takes the first after the edit before it. Those not found are left out; the rest come back
 * in the order they stand in the chapter.
 */
export function locateEdits<T>(blocks: T[], edits: EditContent<T>[], key: Key<T>): PlacedEdit<T>[] {
    const keys = blocks.map(key)
    const placed: PlacedEdit<T>[] = []
    const overlaps = (start: number, end: number) => placed.some((edit) => (
        start === end
            ? edit.start < start && start < edit.end
            : edit.start < end && start < edit.end
    ))
    let cursor = 0

    for (const edit of edits) {
        const after = edit.after.map(key)
        const anchor = edit.anchor.map(key)
        const length = after.length
        const fits = (start: number) => start + length <= keys.length
            && after.every((value, offset) => keys[start + offset] === value)
            && !overlaps(start, start + length)
        // How closely the blocks after `start + length` follow the anchor.
        const closeness = (start: number) => {
            let matched = 0
            while (matched < anchor.length && keys[start + length + matched] === anchor[matched]) matched += 1
            return matched === anchor.length && start + length + matched === keys.length ? matched + 1 : matched
        }

        // From where the previous edit ended to the end of the chapter, then from the top.
        const order: number[] = []
        for (let start = cursor; start <= keys.length; start += 1) order.push(start)
        for (let start = 0; start < cursor; start += 1) order.push(start)

        let found: number | undefined
        let best = length > 0 ? -1 : 0
        for (const start of order) {
            if (!fits(start)) continue
            const score = closeness(start)
            if (score > best) {
                found = start
                best = score
            }
        }
        if (found === undefined) continue

        placed.push({ id: edit.id, start: found, end: found + length, before: edit.before })
        cursor = found + length
    }
    return placed.sort((left, right) => left.start - right.start || left.end - right.end)
}

/** Above this many edits at one change, only undoing all of them or none of the removals beside it is tried. */
const SUBSET_LIMIT = 8

/**
 * Move placed edits from one version of the chapter to the next.
 *
 * A change that is exactly the undo of edits standing at it settles each of them: a rewritten
 * paragraph back to its old text, added paragraphs gone, removed ones back in front of the
 * removal. Among equal neighbours an insertion or a removal can be read at several places; it is
 * read where it undoes an edit.
 *
 * Otherwise a run of blocks replaced by as many is read block by block, so paragraphs typed in
 * side by side stay apart. An edit a change reached takes whatever now stands in its place; when
 * the change also covered blocks beside it, those join the edit, with their old text added to
 * what it brings back, and two edits under one change become one. An edit no change reached
 * keeps its blocks and shifts with them.
 */
export function rebaseEdits<T>(prev: T[], next: T[], edits: PlacedEdit<T>[], key: Key<T>): RebasedEdit<T>[] {
    const prevKeys = prev.map(key)
    const nextKeys = next.map(key)
    const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end)
    const beforeKeys = sorted.map((edit) => edit.before.map(key))
    const grows = (change: BlockChange) => (change.nextEnd - change.nextStart) - (change.end - change.start)

    // A change reaches an edit when it shares blocks with it; one without blocks, when it stands inside the other.
    const reaches = (change: BlockChange, edit: PlacedEdit<T>) => {
        if (edit.start === edit.end) return change.start < edit.start && edit.start < change.end
        if (change.start === change.end) return edit.start < change.start && change.start < edit.end
        return change.start < edit.end && edit.start < change.end
    }

    // Changes that reach the same edit are read as one, with the equal blocks between them.
    let changes = diffBlocks(prevKeys, nextKeys)
    for (const edit of sorted) {
        const first = changes.findIndex((change) => reaches(change, edit))
        if (first < 0) continue
        let last = first
        while (last + 1 < changes.length && reaches(changes[last + 1], edit)) last += 1
        if (last === first) continue
        const joined = { start: changes[first].start, end: changes[last].end, nextStart: changes[first].nextStart, nextEnd: changes[last].nextEnd }
        changes = [...changes.slice(0, first), joined, ...changes.slice(last + 1)]
    }

    const settledAt = new Map<number, { start: number; end: number }>()

    /**
     * The edits a change undoes, if it is exactly their undo: the most of those standing at it
     * for which the previous blocks, with their old blocks put back, are the next ones.
     */
    const undoneBy = (change: BlockChange, others: BlockChange[]) => {
        const at: number[] = []
        sorted.forEach((edit, index) => {
            if (settledAt.has(index)) return
            const stands = edit.start === edit.end
                ? change.start <= edit.start && edit.start <= change.end
                : reaches(change, edit)
            if (stands) at.push(index)
        })
        if (at.length === 0) return null
        const from = Math.min(change.start, ...at.map((index) => sorted[index].start))
        const to = Math.max(change.end, ...at.map((index) => sorted[index].end))
        // Outside the change the two versions run block for block, unless another change is near.
        if (others.some((other) => other.end > from && other.start < to)) return null
        const nextFrom = change.nextStart - (change.start - from)
        const length = (to - from) + grows(change)

        const attempt = (chosen: Set<number>) => {
            const places = new Map<number, { start: number; end: number }>()
            const keys: string[] = []
            let block = from
            for (const index of at) {
                const edit = sorted[index]
                while (block < edit.start) keys.push(prevKeys[block++])
                if (!chosen.has(index)) continue
                places.set(index, { start: nextFrom + keys.length, end: nextFrom + keys.length + beforeKeys[index].length })
                keys.push(...beforeKeys[index])
                block = edit.end
            }
            while (block < to) keys.push(prevKeys[block++])
            return keys.length === length && keys.every((value, offset) => nextKeys[nextFrom + offset] === value) ? places : null
        }

        if (at.length > SUBSET_LIMIT) {
            const inside = at.filter((index) => reaches(change, sorted[index]))
            return attempt(new Set(at)) ?? (inside.length > 0 && inside.length < at.length ? attempt(new Set(inside)) : null)
        }
        const subsets = Array.from({ length: (1 << at.length) - 1 }, (_value, mask) => mask + 1)
        const size = (mask: number) => mask.toString(2).split('1').length - 1
        subsets.sort((left, right) => size(right) - size(left))
        for (const mask of subsets) {
            const places = attempt(new Set(at.filter((_index, bit) => mask & (1 << bit))))
            if (places) return places
        }
        return null
    }

    /** The other places a pure insertion or removal can be read at: among blocks equal to its own, nearest first. */
    const slides = (change: BlockChange, index: number) => {
        const inserts = change.start === change.end
        if (!inserts && change.nextStart !== change.nextEnd) return []
        const keys = inserts ? nextKeys : prevKeys
        const [start, end] = inserts ? [change.nextStart, change.nextEnd] : [change.start, change.end]
        const floor = index > 0 ? changes[index - 1].end : 0
        const ceiling = index + 1 < changes.length ? changes[index + 1].start : prevKeys.length
        const moved = (by: number): BlockChange => ({ start: change.start + by, end: change.end + by, nextStart: change.nextStart + by, nextEnd: change.nextEnd + by })
        const up: BlockChange[] = []
        for (let by = 1; change.start - by >= floor && keys[start - by] === keys[end - by]; by += 1) up.push(moved(-by))
        const down: BlockChange[] = []
        for (let by = 1; change.end + by <= ceiling && keys[start + by - 1] === keys[end + by - 1]; by += 1) down.push(moved(by))
        const places: BlockChange[] = []
        for (let step = 0; step < Math.max(up.length, down.length); step += 1) {
            if (step < up.length) places.push(up[step])
            if (step < down.length) places.push(down[step])
        }
        return places
    }

    // Each change as it is read in the end, and those that are not the undo of anything.
    const read: BlockChange[] = []
    const open: BlockChange[] = []
    const settle = (places: Map<number, { start: number; end: number }>) => places.forEach((place, index) => settledAt.set(index, place))
    changes.forEach((change, index) => {
        const others = changes.filter((other) => other !== change)
        for (const reading of [change, ...slides(change, index)]) {
            const places = undoneBy(reading, others)
            if (!places) continue
            settle(places)
            read.push(reading)
            return
        }
        const length = change.end - change.start
        if (length > 1 && length === change.nextEnd - change.nextStart) {
            for (let offset = 0; offset < length; offset += 1) {
                if (prevKeys[change.start + offset] === nextKeys[change.nextStart + offset]) continue
                const block = { start: change.start + offset, end: change.start + offset + 1, nextStart: change.nextStart + offset, nextEnd: change.nextStart + offset + 1 }
                const places = undoneBy(block, [])
                if (places) settle(places)
                else open.push(block)
                read.push(block)
            }
            return
        }
        open.push(change)
        read.push(change)
    })

    const result: RebasedEdit<T>[] = []
    settledAt.forEach((place, index) => {
        const edit = sorted[index]
        result.push({ id: edit.id, ...place, before: edit.before, absorbed: [], settled: true, replaced: prev.slice(edit.start, edit.end) })
    })

    // The rest: edits joined by the changes that reach them.
    const rest = sorted.map((_edit, index) => index).filter((index) => !settledAt.has(index))
    const group = new Map(rest.map((index) => [index, index]))
    const root = (index: number): number => {
        const parent = group.get(index)!
        if (parent === index) return index
        const top = root(parent)
        group.set(index, top)
        return top
    }
    const reached = open.map((change) => rest.filter((index) => reaches(change, sorted[index])))
    for (const members of reached) {
        for (const index of members.slice(1)) group.set(root(index), root(members[0]))
    }

    for (const lead of rest) {
        if (root(lead) !== lead) continue
        const members = rest.filter((index) => root(index) === lead).map((index) => sorted[index])
        const own = open.filter((_change, index) => reached[index].some((member) => root(member) === lead))
        const first = Math.min(...members.map((edit) => edit.start), ...own.map((change) => change.start))
        const last = Math.max(...members.map((edit) => edit.end), ...own.map((change) => change.end))
        // Changes that end before the edit push it along. A new block right at a removal's place
        // counts as before it, so the removal stays in front of the block it was anchored to.
        const shift = read
            .filter((change) => !own.includes(change) && change.end <= first)
            .reduce((sum, change) => sum + grows(change), 0)
        const start = first + shift
        const end = start + (last - first) + own.reduce((sum, change) => sum + grows(change), 0)

        // What undoing brings back: each member's old blocks, and between them the blocks the change covered.
        const before: T[] = []
        let at = first
        for (const edit of members) {
            while (at < edit.start) before.push(prev[at++])
            before.push(...edit.before)
            at = edit.end
        }
        while (at < last) before.push(prev[at++])

        const settled = own.length > 0 && (start === end || sameKeys(nextKeys.slice(start, end), before.map(key)))
        result.push({
            id: members[0].id,
            start,
            end,
            before,
            absorbed: members.slice(1).map((edit) => edit.id),
            settled,
            replaced: prev.slice(first, last),
        })
    }
    return result.sort((left, right) => left.start - right.start || left.end - right.end)
}
