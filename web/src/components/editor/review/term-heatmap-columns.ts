import type { TimelineChapter } from '@/components/editor/review/review-data'

/** One column of the heat map: a chapter, or a few neighbouring chapters of one act. */
export type HeatColumn = {
    key: string
    /** 1-based numbers of the first and last chapter it covers. */
    chapterFrom: number
    chapterTo: number
    actNumber: number
    /** The chapter's title when the column is one chapter, else empty. */
    chapterTitle: string
    /** Left edge and width of its cell, in px inside the grid. */
    x: number
    width: number
}

/** A run of columns of one act. */
export type HeatAct = { key: string; number: number; x: number; width: number }

/** A chapter number under the grid, centred on `x`. */
export type HeatTick = { key: string; x: number; label: string }

export type HeatLayout = {
    columns: HeatColumn[]
    acts: HeatAct[]
    ticks: HeatTick[]
    /** Width of the grid. */
    width: number
    /** How many chapters a column holds at most; above 1 when the manuscript is too long for one each. */
    chaptersPerColumn: number
}

/** Space between neighbouring cells. */
export const HEAT_CELL_GAP = 2
/** Extra space where a new act begins. */
const ACT_GAP = 10
/** Narrowest a column may get; chapters are merged before going under it. */
const MIN_PITCH = 9
/** Widest a column may get, so a short manuscript does not turn into a few long bars. */
const MAX_PITCH = 36
const BIN_SIZES = [1, 2, 3, 5, 10, 20, 50, 100]
/** On a card too narrow for the whole manuscript (a phone), the grid may scroll up to this many widths. */
const SCROLL_WIDTHS = 3
const TICK_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]
const TICK_SPACING = 34
const TICK_CLEARANCE = 6
const TICK_DIGIT_W = 6

export const HEAT_LEVELS = 5
/** The darkest step is never reached by fewer mentions than this, so a quiet manuscript stays pale. */
const MIN_CAP = 8

type Slot = Omit<HeatColumn, 'x' | 'width'> & { gapBefore: number }

/** `size` chapters to a column. A column never reaches across two acts. */
function chapterSlots(timeline: TimelineChapter[], size: number) {
    const slots: Slot[] = []
    let chunk: TimelineChapter[] = []
    const flush = () => {
        if (chunk.length === 0) return
        const first = chunk[0]
        const last = chunk[chunk.length - 1]
        const previous = slots[slots.length - 1]
        slots.push({
            key: `${first.number}-${last.number}`,
            chapterFrom: first.number,
            chapterTo: last.number,
            actNumber: first.actNumber,
            chapterTitle: chunk.length === 1 ? first.title : '',
            gapBefore: previous && previous.actNumber !== first.actNumber ? ACT_GAP : 0,
        })
        chunk = []
    }
    for (const chapter of timeline) {
        if (chunk.length === size || (chunk.length > 0 && chunk[0].actNumber !== chapter.actNumber)) flush()
        chunk.push(chapter)
    }
    flush()
    return slots
}

function gapsOf(slots: Slot[]) {
    return slots.reduce((sum, slot) => sum + slot.gapBefore, 0)
}

/**
 * Chapter numbers at a round step, each kept clear of the one before it. The first chapter is
 * numbered as well, unless the step is so small that it would only crowd the number after it.
 */
function axisTicks(columns: HeatColumn[], chapterCount: number, width: number) {
    if (chapterCount === 0) return []
    const step = TICK_STEPS.find((candidate) => candidate * (width / chapterCount) >= TICK_SPACING) ?? TICK_STEPS[TICK_STEPS.length - 1]
    const ticks: HeatTick[] = []
    let taken = -Infinity
    columns.forEach((column, index) => {
        const multiple = Math.ceil(column.chapterFrom / step) * step
        const number = multiple <= column.chapterTo ? multiple : index === 0 && step > 2 ? column.chapterFrom : null
        if (number === null) return
        const label = String(number)
        const labelW = label.length * TICK_DIGIT_W
        // A label is moved inward rather than left hanging over either end of the grid.
        const left = Math.max(0, Math.min(width - labelW, column.x + column.width / 2 - labelW / 2))
        if (left < taken + TICK_CLEARANCE) return
        ticks.push({ key: label, x: left + labelW / 2, label })
        taken = left + labelW
    })
    return ticks
}

/**
 * Lays the manuscript out, chapter by chapter, in columns for a grid `available` px wide. The whole
 * manuscript fits: when a column per chapter would be too narrow, neighbouring chapters share one.
 * Only where even that leaves no readable grid (many acts on a phone) does it come out wider and scroll.
 */
export function layoutHeatColumns(timeline: TimelineChapter[], available: number): HeatLayout {
    let slots: Slot[] = []
    let chaptersPerColumn = 1
    let scrolling: { slots: Slot[]; size: number } | null = null
    let fits = false
    for (const size of BIN_SIZES) {
        slots = chapterSlots(timeline, size)
        chaptersPerColumn = size
        const needed = slots.length * MIN_PITCH + gapsOf(slots)
        if (needed <= available) {
            fits = true
            break
        }
        if (!scrolling && needed <= available * SCROLL_WIDTHS) scrolling = { slots, size }
    }
    if (!fits && scrolling) {
        slots = scrolling.slots
        chaptersPerColumn = scrolling.size
    }
    if (slots.length === 0) return { columns: [], acts: [], ticks: [], width: 0, chaptersPerColumn: 1 }

    const pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, (available - gapsOf(slots)) / slots.length))
    let gaps = 0
    // Edges are rounded one by one, so the leftover of a fractional pitch is spread over the columns.
    const columns: HeatColumn[] = slots.map((slot, index) => {
        gaps += slot.gapBefore
        const x = gaps + Math.round(index * pitch)
        return {
            key: slot.key,
            chapterFrom: slot.chapterFrom,
            chapterTo: slot.chapterTo,
            actNumber: slot.actNumber,
            chapterTitle: slot.chapterTitle,
            x,
            width: gaps + Math.round((index + 1) * pitch) - x - HEAT_CELL_GAP,
        }
    })
    const last = columns[columns.length - 1]
    const width = last.x + last.width

    const acts: HeatAct[] = []
    for (const column of columns) {
        const act = acts[acts.length - 1]
        if (act && act.number === column.actNumber) act.width = column.x + column.width - act.x
        else acts.push({ key: `${column.actNumber}-${column.key}`, number: column.actNumber, x: column.x, width: column.width })
    }

    return { columns, acts, ticks: axisTicks(columns, timeline.length, width), width, chaptersPerColumn }
}

/** A term's mentions column by column, from its mentions chapter by chapter (indexed by timeline). */
export function columnCounts(chapterCounts: number[], columns: HeatColumn[]) {
    return columns.map((column) => {
        let sum = 0
        for (let number = column.chapterFrom; number <= column.chapterTo; number += 1) sum += chapterCounts[number - 1] ?? 0
        return sum
    })
}

/**
 * Where a click on a cell leads, as a timeline index: the column's first chapter that names the
 * term, else its first chapter.
 */
export function firstMentionIndex(chapterCounts: number[], column: HeatColumn) {
    for (let number = column.chapterFrom; number <= column.chapterTo; number += 1) {
        if ((chapterCounts[number - 1] ?? 0) > 0) return number - 1
    }
    return column.chapterFrom - 1
}

/** The column under `x` (px inside the grid); in the space between two columns, the one on the left. */
export function columnAt(columns: HeatColumn[], x: number) {
    if (columns.length === 0) return null
    let lo = 0
    let hi = columns.length - 1
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (columns[mid].x - HEAT_CELL_GAP / 2 <= x) lo = mid
        else hi = mid - 1
    }
    return lo
}

/**
 * The count that gets the darkest colour: the 95th percentile of the cells with any mention, so one
 * crowded chapter does not wash out all the others.
 */
export function heatCap(rows: number[][]) {
    const filled = rows.flat().filter((count) => count > 0).sort((a, b) => a - b)
    if (filled.length === 0) return MIN_CAP
    return Math.max(MIN_CAP, filled[Math.min(filled.length - 1, Math.floor(filled.length * 0.95))])
}

/** 0 for no mention, else 1 to HEAT_LEVELS. A square-root scale: the few-mention cells stay apart. */
export function heatLevel(count: number, cap: number) {
    if (count <= 0) return 0
    return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil(Math.sqrt(count / cap) * HEAT_LEVELS)))
}
