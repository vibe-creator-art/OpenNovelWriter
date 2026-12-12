// Blind direction review: the unlabelled A/B pair sheet with its hidden answer key (port of
// make_direction_blind_qa_sheet.py) and the check of the reviewer's verdicts against it (port of
// validate_direction_blind_verdicts.py).
//
// A/B order is shuffled exactly as upstream does it: Python's random.Random seeded with the first
// eight bytes of the SHA-256 of the atlas's RGBA pixels, so the same atlas gives the same key.

import { createHash } from 'node:crypto'

import { drawText } from './bitmap-font.mjs'
import { BASE_CELL_HEIGHT, BASE_CELL_WIDTH, COLUMNS, LOOK_LABELS, STANDARD_ROW_COUNT } from './constants.mjs'
import { alphaComposite, filled, resizeLanczos } from './raster.mjs'
import { atlasCell } from './register.mjs'

/** [axis, first label, first direction, second label, second direction]. */
export const AXIS_PAIRS = [
    ['horizontal', '022.5', 'screen-right', '337.5', 'screen-left'],
    ['horizontal', '045', 'screen-right', '315', 'screen-left'],
    ['horizontal', '067.5', 'screen-right', '292.5', 'screen-left'],
    ['horizontal', '090', 'screen-right', '270', 'screen-left'],
    ['horizontal', '112.5', 'screen-right', '247.5', 'screen-left'],
    ['horizontal', '135', 'screen-right', '225', 'screen-left'],
    ['horizontal', '157.5', 'screen-right', '202.5', 'screen-left'],
    ['vertical', '000', 'up', '180', 'down'],
    ['vertical', '022.5', 'up', '157.5', 'down'],
    ['vertical', '045', 'up', '135', 'down'],
    ['vertical', '067.5', 'up', '112.5', 'down'],
    ['vertical', '337.5', 'up', '202.5', 'down'],
    ['vertical', '315', 'up', '225', 'down'],
    ['vertical', '292.5', 'up', '247.5', 'down'],
]

export const BLIND_DIRECTIONS = ['screen-left', 'screen-right', 'up', 'down', 'ambiguous']
export const ANSWER_KEY_INSTRUCTIONS = 'Do not provide this answer key to the blind visual QA reviewer.'

const N = 624
const M = 397

/** Python's random.Random (MT19937 with init_by_array seeding), as far as shuffle() needs it. */
export class PythonRandom {
    constructor(seed) {
        this.mt = new Uint32Array(N)
        this.index = N
        let value = BigInt(seed)
        if (value < 0n) value = -value
        const key = []
        do {
            key.push(Number(value & 0xffffffffn))
            value >>= 32n
        } while (value > 0n)
        this.initByArray(key)
    }

    initGenrand(seed) {
        const { mt } = this
        mt[0] = seed >>> 0
        for (let index = 1; index < N; index += 1) {
            const previous = mt[index - 1] ^ (mt[index - 1] >>> 30)
            mt[index] = (Math.imul(1812433253, previous) + index) >>> 0
        }
    }

    initByArray(key) {
        const { mt } = this
        this.initGenrand(19650218)
        let i = 1
        let j = 0
        for (let k = Math.max(N, key.length); k > 0; k -= 1) {
            const previous = mt[i - 1] ^ (mt[i - 1] >>> 30)
            mt[i] = ((mt[i] ^ Math.imul(previous, 1664525)) >>> 0) + key[j] + j
            i += 1
            j += 1
            if (i >= N) {
                mt[0] = mt[N - 1]
                i = 1
            }
            if (j >= key.length) j = 0
        }
        for (let k = N - 1; k > 0; k -= 1) {
            const previous = mt[i - 1] ^ (mt[i - 1] >>> 30)
            mt[i] = ((mt[i] ^ Math.imul(previous, 1566083941)) >>> 0) - i
            i += 1
            if (i >= N) {
                mt[0] = mt[N - 1]
                i = 1
            }
        }
        mt[0] = 0x80000000
        this.index = N
    }

    nextUint32() {
        const { mt } = this
        if (this.index >= N) {
            for (let kk = 0; kk < N; kk += 1) {
                const y = (mt[kk] & 0x80000000) | (mt[(kk + 1) % N] & 0x7fffffff)
                mt[kk] = mt[(kk + M) % N] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
            }
            this.index = 0
        }
        let y = mt[this.index]
        this.index += 1
        y ^= y >>> 11
        y ^= (y << 7) & 0x9d2c5680
        y ^= (y << 15) & 0xefc60000
        y ^= y >>> 18
        return y >>> 0
    }

    /** getrandbits(k) for 0 < k <= 32. */
    getrandbits(k) {
        return this.nextUint32() >>> (32 - k)
    }

    randbelow(n) {
        const bits = n.toString(2).length
        let value = this.getrandbits(bits)
        while (value >= n) value = this.getrandbits(bits)
        return value
    }

    shuffle(list) {
        for (let i = list.length - 1; i > 0; i -= 1) {
            const j = this.randbelow(i + 1)
            const swap = list[i]
            list[i] = list[j]
            list[j] = swap
        }
        return list
    }
}

/** Upstream's seed: the first eight bytes, big-endian, of the SHA-256 of the RGBA pixels. */
export function blindSeed(atlas) {
    return BigInt(`0x${createHash('sha256').update(atlas.data).digest('hex').slice(0, 16)}`)
}

/** The hidden answer pairs, in AXIS_PAIRS order, with A and B shuffled per pair. */
export function blindAnswerPairs(atlas) {
    const random = new PythonRandom(blindSeed(atlas))
    const counters = { horizontal: 0, vertical: 0 }
    return AXIS_PAIRS.map(([axis, firstLabel, firstDirection, secondLabel, secondDirection]) => {
        counters[axis] += 1
        const pair = random.shuffle([[firstLabel, firstDirection], [secondLabel, secondDirection]])
        const labels = new Set([firstLabel, secondLabel])
        const hard = (labels.has('000') && labels.has('180')) || (labels.has('090') && labels.has('270'))
        return {
            pair: `${axis}-${counters[axis]}`,
            axis,
            gate: hard ? 'hard' : 'review',
            A: { expected_direction: pair[0][1], source_direction: pair[0][0] },
            B: { expected_direction: pair[1][1], source_direction: pair[1][0] },
        }
    })
}

const LABEL_HEIGHT = 28
/** Upstream stacks the pairs in one 2-column sheet, 3304 pixels tall; vision models shrink that past readability, so four pairs share a row here. */
const PAIRS_PER_ROW = 4
const TEXT_SCALE = 2
const TILE_BACKGROUND = [242, 242, 242]
const BLACK = [0, 0, 0]
const WHITE = [255, 255, 255]

/**
 * The unlabelled pair sheet. Each cell shows only its pair id (which names the axis to judge,
 * e.g. `horizontal-1`) and A or B; upstream writes the same as "Horizontal pair 1 A".
 */
export async function makeBlindSheet(atlas, answers, geometry) {
    const rows = Math.ceil(answers.length / PAIRS_PER_ROW)
    const sheet = filled(PAIRS_PER_ROW * 2 * BASE_CELL_WIDTH, rows * (BASE_CELL_HEIGHT + LABEL_HEIGHT), WHITE)
    for (const [index, answer] of answers.entries()) {
        for (const [slotIndex, slot] of ['A', 'B'].entries()) {
            const directionIndex = LOOK_LABELS.indexOf(answer[slot].source_direction)
            const cell = atlasCell(atlas, STANDARD_ROW_COUNT + Math.floor(directionIndex / COLUMNS), directionIndex % COLUMNS, geometry)
            const x = ((index % PAIRS_PER_ROW) * 2 + slotIndex) * BASE_CELL_WIDTH
            const y = Math.floor(index / PAIRS_PER_ROW) * (BASE_CELL_HEIGHT + LABEL_HEIGHT)
            alphaComposite(sheet, filled(BASE_CELL_WIDTH, BASE_CELL_HEIGHT, TILE_BACKGROUND), x, y + LABEL_HEIGHT)
            alphaComposite(sheet, await resizeLanczos(cell, BASE_CELL_WIDTH, BASE_CELL_HEIGHT), x, y + LABEL_HEIGHT)
            drawText(sheet, `${answer.pair} ${slot}`, x + 6, y + 7, BLACK, TEXT_SCALE)
        }
    }
    return sheet
}

/** The words a reviewer may use for each axis, as upstream's blind worker prompt lists them. */
const AXIS_WORDS = {
    horizontal: ['screen-left', 'screen-right', 'ambiguous'],
    vertical: ['up', 'down', 'ambiguous'],
}

/**
 * Problems that make a verdicts file unusable (not judgements): unreadable shape, missing or
 * extra pairs, a word that does not belong to the pair's axis. The labelled sheet waits until
 * there are none, so the reviewer cannot fill gaps after seeing labels.
 */
export function blindVerdictShapeErrors(answerKey, verdicts) {
    if (!verdicts || typeof verdicts !== 'object' || Array.isArray(verdicts) || !Array.isArray(verdicts.pairs)) {
        return ['verdicts must be a JSON object with a "pairs" array']
    }
    const errors = []
    const axes = new Map(answerKey.pairs.map((entry) => [entry.pair, entry.axis ?? 'horizontal']))
    const expected = new Set(axes.keys())
    const seen = new Set()
    for (const entry of verdicts.pairs) {
        if (!entry || typeof entry !== 'object' || typeof entry.pair !== 'string') {
            errors.push('every verdict needs a "pair" id such as horizontal-1')
            continue
        }
        if (seen.has(entry.pair)) errors.push(`${entry.pair} appears more than once`)
        seen.add(entry.pair)
        if (!expected.has(entry.pair)) continue
        const words = AXIS_WORDS[axes.get(entry.pair)] ?? BLIND_DIRECTIONS
        for (const slot of ['A', 'B']) {
            if (!words.includes(entry[slot])) errors.push(`${entry.pair} ${slot} must be ${words.slice(0, -1).join(', ')} or ${words.at(-1)}`)
        }
    }
    for (const pair of expected) if (!seen.has(pair)) errors.push(`missing blind verdict for ${pair}`)
    const extra = [...seen].filter((pair) => !expected.has(pair)).sort()
    if (extra.length > 0) errors.push(`unexpected blind verdict pairs: ${extra.join(', ')}`)
    return errors
}

/** Python's repr() of a JSON value, as upstream's messages print it. */
function pyRepr(value) {
    if (value === undefined || value === null) return 'None'
    if (value === true) return 'True'
    if (value === false) return 'False'
    if (typeof value === 'string') {
        const quote = value.includes("'") && !value.includes('"') ? '"' : "'"
        const escaped = value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t')
        return `${quote}${quote === "'" ? escaped.replace(/'/g, "\\'") : escaped}${quote}`
    }
    return JSON.stringify(value)
}

/** validate_direction_blind_verdicts.py: cardinal pairs are hard gates, the rest review warnings. */
export function validateBlindVerdicts(answerKey, verdicts) {
    const verdictByPair = new Map()
    for (const entry of verdicts?.pairs ?? []) if (entry && typeof entry === 'object') verdictByPair.set(entry.pair, entry)
    const expectedPairs = new Map()
    for (const entry of answerKey?.pairs ?? []) expectedPairs.set(entry.pair, entry)
    const errors = []
    const warnings = []
    const unconfirmed = []
    const results = []

    for (const [pairId, expected] of expectedPairs) {
        const verdict = verdictByPair.get(pairId)
        if (!verdict) {
            errors.push(`missing blind verdict for ${pairId}`)
            continue
        }
        const axis = expected.axis ?? 'horizontal'
        let gate = expected.gate ?? 'hard'
        if (gate !== 'hard' && gate !== 'review') {
            errors.push(`${pairId} has invalid gate: ${pyRepr(gate)}`)
            gate = 'hard'
        }
        const result = { pair: pairId, axis, gate }
        for (const slot of ['A', 'B']) {
            const observed = verdict[slot]
            const expectedDirection = expected[slot].expected_direction ?? expected[slot].expected_horizontal
            if (!BLIND_DIRECTIONS.includes(observed)) {
                errors.push(`${pairId} ${slot} has invalid classification: ${pyRepr(observed)}`)
            } else if (observed === 'ambiguous') {
                const message = `${pairId} ${slot} ${axis} axis is ambiguous`
                warnings.push(message)
                if (gate === 'hard') unconfirmed.push(message)
            } else if (observed !== expectedDirection) {
                const message = `${pairId} ${slot} classified ${observed}; expected ${expectedDirection}`
                if (gate === 'hard') errors.push(message)
                else warnings.push(message)
            }
            result[slot] = {
                observed: observed ?? null,
                expected: expectedDirection,
                source_direction: expected[slot].source_direction,
                pass: observed === expectedDirection,
            }
        }
        if (verdict.A === verdict.B && verdict.A !== 'ambiguous') {
            const message = `${pairId} A and B were classified as the same ${axis} direction`
            if (gate === 'hard') errors.push(message)
            else warnings.push(message)
        }
        results.push(result)
    }

    const extra = [...verdictByPair.keys()].filter((pair) => !expectedPairs.has(pair)).sort()
    if (extra.length > 0) errors.push(`unexpected blind verdict pairs: ${extra.join(', ')}`)

    return {
        ok: errors.length === 0 && unconfirmed.length === 0,
        errors,
        warnings,
        unconfirmed,
        reviewRequired: warnings.length > 0,
        pairs: results,
    }
}
