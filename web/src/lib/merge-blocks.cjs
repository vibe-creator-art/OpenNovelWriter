// Three-way merge of a list of blocks: the paragraphs of a chapter, the lines and sentences of a term.
// Two sides changed the same list apart from each other, and both their changes are to stay.

// LCS-based block diff: which original blocks were deleted, which final blocks inserted.
function diffBlockOps(aKeys, bKeys) {
    const n = aKeys.length
    const m = bKeys.length
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            dp[i][j] = aKeys[i] === bKeys[j]
                ? dp[i + 1][j + 1] + 1
                : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
    }

    const ops = []
    let i = 0
    let j = 0
    while (i < n && j < m) {
        if (aKeys[i] === bKeys[j]) {
            ops.push({ type: 'equal', b: j })
            i += 1
            j += 1
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            ops.push({ type: 'delete', a: i })
            i += 1
        } else {
            ops.push({ type: 'insert', b: j })
            j += 1
        }
    }
    while (i < n) { ops.push({ type: 'delete', a: i }); i += 1 }
    while (j < m) { ops.push({ type: 'insert', b: j }); j += 1 }
    return ops
}

// One side's changes against the base, as runs of replaced base blocks. `start`/`end` are base
// block positions (end exclusive; equal for a pure insertion), `blocks` is what the side has there,
// starting at the side's own block `at`. `kept[i]` is the side's own block for base block i when
// the side left it alone.
function changeHunks(baseKeys, sideBlocks, keyOf) {
    const hunks = []
    const kept = []
    let current = null
    let basePos = 0
    let sidePos = 0
    for (const op of diffBlockOps(baseKeys, sideBlocks.map(keyOf))) {
        if (op.type === 'equal') {
            if (current) hunks.push(current)
            current = null
            kept[basePos] = sideBlocks[op.b]
            basePos += 1
            sidePos += 1
            continue
        }
        if (!current) current = { start: basePos, end: basePos, blocks: [], at: sidePos }
        if (op.type === 'delete') {
            basePos += 1
            current.end = basePos
        } else {
            current.blocks.push(sideBlocks[op.b])
            sidePos += 1
        }
    }
    if (current) hunks.push(current)
    return { hunks, kept }
}

/**
 * Merges `mine` and `theirs`, which both started from `base`. Changes to different blocks are both
 * kept, and so are insertions at the same place (mine first). Where both sides changed the same
 * blocks differently, `settle` returns what is to stand there. It gets those blocks as each version
 * has them, and in `theirHunks` the single changes of theirs among them: the base blocks
 * `[start, end)` became `blocks`, which stand from `at` on in `theirs`.
 *
 * @template T
 * @param {T[]} base
 * @param {T[]} mine
 * @param {T[]} theirs
 * @param {(block: T) => string} keyOf what a block reads as; blocks that read alike count as the same
 * @param {(collision: { base: T[], mine: T[], theirs: T[], theirHunks: Array<{ start: number, end: number, blocks: T[], at: number }> }) => T[]} settle
 * @returns {T[]}
 */
function mergeBlocks(base, mine, theirs, keyOf, settle) {
    const baseKeys = base.map(keyOf)
    const my = changeHunks(baseKeys, mine, keyOf)
    const their = changeHunks(baseKeys, theirs, keyOf)
    const merged = []
    let pos = 0
    let i = 0
    let j = 0

    // Blocks neither side touched, up to base position `to`.
    const emitKept = (to) => {
        for (; pos < to; pos += 1) merged.push(my.kept[pos])
    }
    // One side's version of base[lo, hi) given its hunks inside that range.
    const render = (side, hunks, lo, hi) => {
        const out = []
        let at = lo
        for (const hunk of hunks) {
            for (; at < hunk.start; at += 1) out.push(side.kept[at])
            out.push(...hunk.blocks)
            at = hunk.end
        }
        for (; at < hi; at += 1) out.push(side.kept[at])
        return out
    }
    // Hunks whose ends only touch do not collide, except two insertions at the same place.
    const before = (a, b) => a.end <= b.start && !(a.start === a.end && b.start === b.end && a.start === b.start)
    const same = (a, b) => a.length === b.length && a.every((block, index) => keyOf(block) === keyOf(b[index]))

    while (i < my.hunks.length || j < their.hunks.length) {
        const a = my.hunks[i]
        const b = their.hunks[j]
        if (!b || (a && before(a, b))) {
            emitKept(a.start)
            merged.push(...a.blocks)
            pos = a.end
            i += 1
            continue
        }
        if (!a || before(b, a)) {
            emitKept(b.start)
            merged.push(...b.blocks)
            pos = b.end
            j += 1
            continue
        }

        // The two hunks cover common base blocks. Pull in every later hunk that reaches into the range.
        const lo = Math.min(a.start, b.start)
        let hi = Math.max(a.end, b.end)
        const myHunks = [a]
        const theirHunks = [b]
        i += 1
        j += 1
        for (;;) {
            if (i < my.hunks.length && my.hunks[i].start < hi) {
                hi = Math.max(hi, my.hunks[i].end)
                myHunks.push(my.hunks[i])
                i += 1
            } else if (j < their.hunks.length && their.hunks[j].start < hi) {
                hi = Math.max(hi, their.hunks[j].end)
                theirHunks.push(their.hunks[j])
                j += 1
            } else {
                break
            }
        }

        emitKept(lo)
        const myBlocks = render(my, myHunks, lo, hi)
        const theirBlocks = render(their, theirHunks, lo, hi)
        if (same(myBlocks, theirBlocks)) merged.push(...myBlocks)
        else if (lo === hi) merged.push(...myBlocks, ...theirBlocks)
        else merged.push(...settle({ base: base.slice(lo, hi), mine: myBlocks, theirs: theirBlocks, theirHunks }))
        pos = hi
    }
    emitKept(base.length)
    return merged
}

module.exports = { changeHunks, mergeBlocks }
