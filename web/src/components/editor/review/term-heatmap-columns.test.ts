import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { TimelineChapter } from '@/components/editor/review/review-data'
import {
    HEAT_CELL_GAP,
    HEAT_LEVELS,
    columnAt,
    columnCounts,
    firstMentionIndex,
    heatCap,
    heatLevel,
    layoutHeatColumns,
} from '@/components/editor/review/term-heatmap-columns'

/** A manuscript given as the number of chapters in each act. */
function manuscript(acts: number[]): TimelineChapter[] {
    const timeline: TimelineChapter[] = []
    acts.forEach((count, actIndex) => {
        for (let index = 0; index < count; index += 1) {
            const number = timeline.length + 1
            timeline.push({ id: `c${number}`, title: `Chapter ${number}`, number, actNumber: actIndex + 1, text: '' })
        }
    })
    return timeline
}

/** Checks only the fields that are named. */
function assertFields<T extends object>(value: T, expected: Partial<T>) {
    const named = Object.fromEntries(Object.keys(expected).map((key) => [key, value[key as keyof T]]))
    assert.deepEqual(named, expected)
}

describe('layoutHeatColumns', () => {
    test('gives every chapter a column and fills the width it is given', () => {
        const layout = layoutHeatColumns(manuscript([80]), 1340)
        assert.equal(layout.columns.length, 80)
        assert.equal(layout.chaptersPerColumn, 1)
        assert.equal(layout.width, 1340 - HEAT_CELL_GAP)
        assertFields(layout.columns[0], { chapterFrom: 1, chapterTo: 1, chapterTitle: 'Chapter 1', x: 0 })
        assertFields(layout.columns[79], { chapterFrom: 80, chapterTo: 80 })
        for (let index = 1; index < layout.columns.length; index += 1) {
            const previous = layout.columns[index - 1]
            assert.equal(layout.columns[index].x - (previous.x + previous.width), HEAT_CELL_GAP)
        }
    })

    test('merges chapters when one column each would not fit', () => {
        const layout = layoutHeatColumns(manuscript([300]), 900)
        assert.equal(layout.chaptersPerColumn, 3)
        assert.equal(layout.columns.length, 100)
        assert.ok(layout.width <= 900)
        assertFields(layout.columns[1], { chapterFrom: 4, chapterTo: 6, chapterTitle: '' })
    })

    test('a merged column stops where an act ends', () => {
        const layout = layoutHeatColumns(manuscript([7, 140]), 400)
        assert.equal(layout.chaptersPerColumn, 5)
        assert.deepEqual(layout.columns.slice(0, 3).map((column) => [column.chapterFrom, column.chapterTo]), [[1, 5], [6, 7], [8, 12]])
        assert.deepEqual(layout.acts.map((act) => act.number), [1, 2])
        // The second act starts after a wider gap than the one between cells.
        const [first, second] = layout.acts
        assert.ok(second.x - (first.x + first.width) > HEAT_CELL_GAP)
    })

    test('where no merging fits, the grid scrolls instead of shrinking to a column per act', () => {
        const acts = new Array<number>(11).fill(13)
        const layout = layoutHeatColumns(manuscript(acts), 184)
        assert.equal(layout.chaptersPerColumn, 5)
        assert.equal(layout.columns.length, 33)
        assert.ok(layout.width > 184)
        assert.ok(layout.width <= 184 * 3)
    })

    test('a short manuscript keeps its columns narrow instead of stretching', () => {
        const layout = layoutHeatColumns(manuscript([4]), 1340)
        assert.equal(layout.columns.length, 4)
        assert.ok(layout.width < 200)
    })

    test('chapter numbers under the grid are round and never touch', () => {
        // A column is about 17px wide, so every fifth chapter has room for its number.
        const layout = layoutHeatColumns(manuscript([80]), 1340)
        assert.deepEqual(layout.ticks.map((tick) => Number(tick.label)), [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80])
        const edges = layout.ticks.map((tick) => {
            const labelW = tick.label.length * 6
            return [tick.x - labelW / 2, tick.x + labelW / 2]
        })
        for (let index = 1; index < edges.length; index += 1) assert.ok(edges[index][0] > edges[index - 1][1])
        assert.ok(edges[edges.length - 1][1] <= layout.width)
    })

    test('the first chapter is not numbered next to a 2', () => {
        // Columns of 20px: every second chapter is numbered, and a 1 would crowd the 2.
        const layout = layoutHeatColumns(manuscript([40]), 800)
        assert.deepEqual(layout.ticks.slice(0, 3).map((tick) => tick.label), ['2', '4', '6'])
    })

    test('an empty manuscript has no columns', () => {
        assert.deepEqual(layoutHeatColumns([], 800), { columns: [], acts: [], ticks: [], width: 0, chaptersPerColumn: 1 })
    })
})

describe('columns and counts', () => {
    const { columns } = layoutHeatColumns(manuscript([3]), 600)
    const chapterCounts = [4, 0, 1]

    test('a column of one chapter holds that chapter\'s mentions', () => {
        assert.deepEqual(columnCounts(chapterCounts, columns), [4, 0, 1])
    })

    test('a merged column holds the mentions of all its chapters', () => {
        const merged = layoutHeatColumns(manuscript([300]), 900).columns
        const counts = new Array<number>(300).fill(0)
        counts[3] = 2
        counts[5] = 3
        counts[6] = 1
        assert.deepEqual(columnCounts(counts, merged).slice(0, 3), [0, 5, 1])
    })

    test('a click leads to the first chapter of the column that names the term', () => {
        assert.equal(firstMentionIndex(chapterCounts, columns[0]), 0)
        assert.equal(firstMentionIndex(chapterCounts, columns[2]), 2)
        assert.equal(firstMentionIndex(chapterCounts, columns[1]), 1)
        const merged = layoutHeatColumns(manuscript([300]), 900).columns
        const counts = new Array<number>(300).fill(0)
        counts[5] = 1
        assert.equal(firstMentionIndex(counts, merged[1]), 5)
        assert.equal(firstMentionIndex(counts, merged[0]), 0)
    })

    test('a point belongs to the column it is on, or to the one on its left', () => {
        assert.equal(columnAt(columns, -5), 0)
        assert.equal(columnAt(columns, columns[1].x + 1), 1)
        assert.equal(columnAt(columns, columns[1].x + columns[1].width + 0.5), 1)
        assert.equal(columnAt(columns, 10_000), 2)
        assert.equal(columnAt([], 10), null)
    })
})

describe('colour steps', () => {
    test('no mention is step 0 and any mention at least step 1', () => {
        assert.equal(heatLevel(0, 40), 0)
        assert.equal(heatLevel(1, 40), 1)
        assert.equal(heatLevel(40, 40), HEAT_LEVELS)
        assert.equal(heatLevel(400, 40), HEAT_LEVELS)
    })

    test('steps never go down as mentions go up', () => {
        let previous = 0
        for (let count = 0; count <= 60; count += 1) {
            const level = heatLevel(count, 40)
            assert.ok(level >= previous)
            previous = level
        }
    })

    test('one crowded cell does not set the scale', () => {
        const rows = [new Array<number>(99).fill(3).concat(500)]
        assert.equal(heatCap(rows), 8)
        assert.equal(heatCap([[0, 0]]), 8)
        assert.equal(heatCap([new Array<number>(100).fill(30)]), 30)
    })
})
