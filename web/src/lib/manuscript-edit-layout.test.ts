import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { anchorLength, diffBlocks, locateEdits, rebaseEdits, type EditContent, type PlacedEdit } from './manuscript-edit-layout'

const key = (block: string) => block
/** An edit whose anchor is the blocks given: one, several, or null for none (it ends the chapter). */
const edit = (id: string, before: string[], after: string[], anchor: string | string[] | null): EditContent<string> => ({
    id,
    before,
    after,
    anchor: anchor === null ? [] : typeof anchor === 'string' ? [anchor] : anchor,
})
const placed = (id: string, start: number, end: number, before: string[] = []): PlacedEdit<string> => ({ id, start, end, before })
const brief = (edits: Array<{ id: string; start: number; end: number }>) => edits.map(({ id, start, end }) => `${id}:${start}-${end}`).join(' ')

describe('diffBlocks', () => {
    test('equal versions have no changes', () => {
        assert.deepEqual(diffBlocks(['a', 'b'], ['a', 'b']), [])
    })

    test('a replaced block, an added one and a removed one are three changes', () => {
        assert.deepEqual(diffBlocks(['a', 'b', 'c', 'd', 'e'], ['a', 'B', 'c', 'x', 'd']), [
            { start: 1, end: 2, nextStart: 1, nextEnd: 2 },
            { start: 3, end: 3, nextStart: 3, nextEnd: 4 },
            { start: 4, end: 5, nextStart: 5, nextEnd: 5 },
        ])
    })

    test('a block added among equal ones is placed after them', () => {
        assert.deepEqual(diffBlocks(['r', 'b'], ['r', 'r', 'b']), [{ start: 1, end: 1, nextStart: 1, nextEnd: 2 }])
    })
})

describe('locateEdits', () => {
    test('finds a rewritten paragraph, added paragraphs and a removal', () => {
        const blocks = ['a', 'B', 'c', 'x', 'y', 'd']
        const found = locateEdits(blocks, [
            edit('change', ['b'], ['B'], 'c'),
            edit('add', [], ['x', 'y'], 'd'),
            edit('remove', ['gone'], [], 'd'),
        ], key)
        assert.deepEqual(brief(found), 'change:1-2 add:3-5 remove:5-5')
        assert.deepEqual(found[0].before, ['b'])
    })

    test('a removal at the end of the chapter sits after the last block', () => {
        assert.deepEqual(brief(locateEdits(['a', 'b'], [edit('remove', ['gone'], [], null)], key)), 'remove:2-2')
    })

    test('the same short line elsewhere does not take the edit: the anchor picks the right one', () => {
        const blocks = ['嗯。', 'a', '嗯。', 'b']
        assert.deepEqual(brief(locateEdits(blocks, [edit('add', [], ['嗯。'], 'b')], key)), 'add:2-3')
    })

    test('two edits with the same text and anchor are found in the order they were made', () => {
        const blocks = ['嗯。', 'a', '嗯。', 'a', 'b']
        const found = locateEdits(blocks, [edit('first', [], ['嗯。'], 'a'), edit('second', [], ['嗯。'], 'a')], key)
        assert.deepEqual(brief(found), 'first:0-1 second:2-3')
    })

    test('a removal anchored to a break and the block after it is found before that break, not the first one', () => {
        // 甲 * * * 乙 [丙 removed] * * * 丁
        const blocks = ['甲', '---', '乙', '---', '丁']
        assert.deepEqual(brief(locateEdits(blocks, [edit('remove', ['丙'], [], ['---', '丁'])], key)), 'remove:3-3')
        // With only the break to go by it would take the first one.
        assert.deepEqual(brief(locateEdits(blocks, [edit('remove', ['丙'], [], '---')], key)), 'remove:1-1')
    })

    test('an anchor that runs to the end of the chapter is found where it ends the chapter', () => {
        const blocks = ['a', '---', 'b', '---', 'a', '---']
        assert.deepEqual(brief(locateEdits(blocks, [edit('remove', ['gone'], [], ['---'])], key)), 'remove:5-5')
        assert.deepEqual(brief(locateEdits(blocks, [edit('add', [], ['a'], ['---'])], key)), 'add:4-5')
    })

    test('when the blocks after it have changed, the place that follows most of the anchor wins', () => {
        const blocks = ['甲', '---', '乙', '---', '丁改']
        assert.deepEqual(brief(locateEdits(blocks, [edit('remove', ['丙'], [], ['---', '丁', '戊'])], key)), 'remove:1-1')
        const typed = ['甲', '---', '乙', '---', '丁', '新']
        assert.deepEqual(brief(locateEdits(typed, [edit('remove', ['丙'], [], ['---', '丁', '戊'])], key)), 'remove:3-3')
    })

    test('an edit whose anchor has changed is still found by its own text', () => {
        assert.deepEqual(brief(locateEdits(['a', 'B', 'changed'], [edit('change', ['b'], ['B'], 'c')], key)), 'change:1-2')
    })

    test('an edit whose text is gone is left out, and so is a removal whose anchor is gone', () => {
        const found = locateEdits(['a', 'c'], [edit('change', ['b'], ['B'], 'c'), edit('remove', ['gone'], [], 'z')], key)
        assert.deepEqual(found, [])
    })

    test('edits made at different times need not be in reading order', () => {
        const blocks = ['a', 'X', 'b', 'Y', 'c']
        assert.deepEqual(brief(locateEdits(blocks, [edit('late', [], ['Y'], 'c'), edit('early', [], ['X'], 'b')], key)), 'early:1-2 late:3-4')
    })
})

describe('anchorLength', () => {
    test('one block when it tells the place apart, none at the end of the chapter', () => {
        assert.equal(anchorLength(['a', 'X', 'b', 'c'], 1, 2), 1)
        assert.equal(anchorLength(['a', 'b'], 2, 2), 0)
        assert.equal(anchorLength(['a', 'X'], 1, 2), 0)
    })

    test('a removal in front of one of several breaks takes blocks after the break until the place is unique', () => {
        // 甲 * * * 乙 | * * * 丁: the break alone also stands after 甲.
        assert.equal(anchorLength(['甲', '---', '乙', '---', '丁'], 3, 3), 2)
        // Two breaks in a row: in front of the second, the first is no help.
        assert.equal(anchorLength(['甲', '---', '---', '乙', '---', '丙'], 2, 2), 2)
        // In front of the first break: the other one is followed by 丁, not 乙.
        assert.equal(anchorLength(['甲', '---', '乙', '---', '丁'], 1, 1), 2)
    })

    test('runs to the end of the chapter when nothing before it tells the place apart', () => {
        // The removal stood in front of the last "---": the blocks after it, "---", also follow two other places.
        assert.equal(anchorLength(['a', '---', 'b', '---', 'a', '---'], 5, 5), 1)
        assert.equal(anchorLength(['x', 'a', 'b', 'a', 'b'], 3, 3), 2)
    })

    test('every place, among blocks that repeat a lot, is found again by its own text and anchor', () => {
        const alphabet = ['a', 'b', '---']
        const chapters: string[][] = [[]]
        for (let size = 1; size <= 6; size += 1) {
            for (const shorter of chapters.filter((chapter) => chapter.length === size - 1)) {
                for (const block of alphabet) chapters.push([...shorter, block])
            }
        }
        for (const blocks of chapters) {
            for (let start = 0; start <= blocks.length; start += 1) {
                for (let end = start; end <= blocks.length; end += 1) {
                    const anchor = blocks.slice(end, end + anchorLength(blocks, start, end))
                    const found = locateEdits(blocks, [edit('e', ['old'], blocks.slice(start, end), anchor)], key)
                    assert.deepEqual(found.map((place) => [place.start, place.end]), [[start, end]], `${blocks.join(' ')} @ ${start}-${end}`)
                }
            }
        }
    })
})

describe('rebaseEdits', () => {
    test('typing elsewhere shifts an edit without changing it', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['new', 'a', 'B', 'c', 'tail'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 2, end: 3, before: ['b'], absorbed: [], settled: false, replaced: ['B'] })
    })

    test('typing inside an edit keeps the edit on the changed paragraph', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'B!', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['b'], absorbed: [], settled: false, replaced: ['B'] })
    })

    test('splitting an edited paragraph keeps both halves in the edit', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'B1', 'B2', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(brief([moved]), 'e:1-3')
        assert.deepEqual(moved.settled, false)
    })

    test('a paragraph added right after an edit is not part of it', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'B', 'mine', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(brief([moved]), 'e:1-2')
    })

    test('a paragraph added right before an edit pushes it down', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'mine', 'B', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(brief([moved]), 'e:2-3')
    })

    test('putting the old paragraph back settles the edit', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'b', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['b'], absorbed: [], settled: true, replaced: ['B'] })
    })

    test('deleting added paragraphs settles the edit', () => {
        const [moved] = rebaseEdits(['a', 'x', 'y', 'c'], ['a', 'c'], [placed('e', 1, 3)], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 1, before: [], absorbed: [], settled: true, replaced: ['x', 'y'] })
    })

    test('putting removed paragraphs back in front of the removal settles it, on the blocks that came back', () => {
        const [moved] = rebaseEdits(['a', 'c'], ['a', 'gone', 'c'], [placed('e', 1, 1, ['gone'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['gone'], absorbed: [], settled: true, replaced: [] })
    })

    test('another paragraph added at a removal leaves it in front of the block it was anchored to', () => {
        const [moved] = rebaseEdits(['a', 'c'], ['a', 'mine', 'c'], [placed('e', 1, 1, ['gone'])], key)
        assert.deepEqual(moved, { id: 'e', start: 2, end: 2, before: ['gone'], absorbed: [], settled: false, replaced: [] })
    })

    test('rewriting the block a removal was anchored to keeps the removal in front of it', () => {
        const [moved] = rebaseEdits(['a', 'c'], ['a', 'C'], [placed('e', 1, 1, ['gone'])], key)
        assert.deepEqual(brief([moved]), 'e:1-1')
        assert.deepEqual(moved.settled, false)
    })

    test('joining an edited paragraph with the next one takes that one into the edit', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c', 'd'], ['a', 'Bc', 'd'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['b', 'c'], absorbed: [], settled: false, replaced: ['B', 'c'] })
    })

    test('a change across two edits makes them one', () => {
        const [moved, ...rest] = rebaseEdits(
            ['a', 'B', 'c', 'D', 'e'],
            ['a', 'BcD', 'e'],
            [placed('first', 1, 2, ['b']), placed('second', 3, 4, ['d'])],
            key
        )
        assert.deepEqual(rest, [])
        assert.deepEqual(moved, { id: 'first', start: 1, end: 2, before: ['b', 'c', 'd'], absorbed: ['second'], settled: false, replaced: ['B', 'c', 'D'] })
    })

    test('a removal inside a rewritten stretch joins the edit, with its text among what comes back', () => {
        const [moved] = rebaseEdits(
            ['a', 'b', 'c'],
            ['a', 'bc'],
            [placed('gone', 2, 2, ['x'])],
            key
        )
        assert.deepEqual(moved, { id: 'gone', start: 1, end: 2, before: ['b', 'x', 'c'], absorbed: [], settled: false, replaced: ['b', 'c'] })
    })

    test('undoing an edit and taking the undo back round-trips', () => {
        // Undo: the rewritten paragraph goes back to the old one.
        const [undone] = rebaseEdits(['a', 'B', 'c'], ['a', 'b', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(undone.settled, true)
        // The same edit seen from the other side: its place holds the old text, and what "undoing" brings back is the new.
        const [redone] = rebaseEdits(['a', 'b', 'c'], ['a', 'B', 'c'], [placed('e', undone.start, undone.end, ['B'])], key)
        assert.deepEqual(redone, { id: 'e', start: 1, end: 2, before: ['B'], absorbed: [], settled: true, replaced: ['b'] })
    })

    test('edits untouched by a change elsewhere all keep their order', () => {
        const moved = rebaseEdits(
            ['a', 'B', 'c', 'x', 'd'],
            ['a', 'B', 'c!', 'x', 'd'],
            [placed('change', 1, 2, ['b']), placed('add', 3, 4), placed('remove', 5, 5, ['gone'])],
            key
        )
        assert.deepEqual(brief(moved), 'change:1-2 add:3-4 remove:5-5')
        assert.deepEqual(moved.every((item) => !item.settled), true)
    })

    /** Each edit as `id:start-end`, with `=` in front when it is settled and what it took in after `+`. */
    const outcome = (moved: ReturnType<typeof rebaseEdits<string>>) => moved
        .map((item) => `${item.settled ? '=' : ''}${item.id}:${item.start}-${item.end}${item.absorbed.length ? `+${item.absorbed.join('+')}` : ''}`)
        .join(' ')

    test('paragraphs typed in side by side stay two edits', () => {
        const moved = rebaseEdits(['a', 'B', 'C', 'd'], ['a', 'B!', 'C!', 'd'], [placed('first', 1, 2, ['b']), placed('second', 2, 3, ['c'])], key)
        assert.equal(outcome(moved), 'first:1-2 second:2-3')
        assert.deepEqual(moved.map((item) => [item.before, item.replaced]), [[['b'], ['B']], [['c'], ['C']]])
    })

    test('a paragraph typed in next to an edit is not taken into it', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'B!', 'c!'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['b'], absorbed: [], settled: false, replaced: ['B'] })
    })

    test('edits side by side undone together are each settled, on their own blocks', () => {
        const moved = rebaseEdits(
            ['a', 'B', 'C', 'x', 'y', 'd'],
            ['a', 'b', 'c', 'd'],
            [placed('first', 1, 2, ['b']), placed('second', 2, 3, ['c']), placed('added', 3, 5)],
            key
        )
        assert.equal(outcome(moved), '=first:1-2 =second:2-3 =added:3-3')
        assert.deepEqual(moved.map((item) => item.replaced), [['B'], ['C'], ['x', 'y']])
    })

    test('one of two edits side by side undone, the other typed in', () => {
        const moved = rebaseEdits(['a', 'B', 'C', 'd'], ['a', 'b', 'C!', 'd'], [placed('first', 1, 2, ['b']), placed('second', 2, 3, ['c'])], key)
        assert.equal(outcome(moved), '=first:1-2 second:2-3')
        assert.deepEqual(moved[1].before, ['c'])
    })

    test('added paragraphs and a removal right after them undone together', () => {
        const edits = [placed('added', 1, 3), placed('removed', 3, 3, ['gone'])]
        const moved = rebaseEdits(['a', 'x', 'y', 'd'], ['a', 'gone', 'd'], edits, key)
        assert.equal(outcome(moved), '=added:1-1 =removed:1-2')
        // Seen from the other side, taking both undos back in one step.
        const back = rebaseEdits(['a', 'gone', 'd'], ['a', 'x', 'y', 'd'], [placed('added', 1, 1, ['x', 'y']), placed('removed', 1, 2)], key)
        assert.equal(outcome(back), '=added:1-3 =removed:3-3')
    })

    test('undoing an edit leaves a removal right after it waiting', () => {
        const moved = rebaseEdits(['a', 'B', 'd'], ['a', 'b', 'd'], [placed('e', 1, 2, ['b']), placed('removed', 2, 2, ['gone'])], key)
        assert.equal(outcome(moved), '=e:1-2 removed:2-2')
    })

    test('undoing a removal leaves the edit after it waiting', () => {
        const moved = rebaseEdits(['a', 'B', 'd'], ['a', 'gone', 'B', 'd'], [placed('removed', 1, 1, ['gone']), placed('e', 1, 2, ['b'])], key)
        assert.equal(outcome(moved), '=removed:1-2 e:2-3')
    })

    test('an added paragraph equal to the one after it is the one that goes', () => {
        const [moved] = rebaseEdits(['a', 'x', 'x', 'd'], ['a', 'x', 'd'], [placed('e', 1, 2)], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 1, before: [], absorbed: [], settled: true, replaced: ['x'] })
        const [second] = rebaseEdits(['a', 'x', 'x', 'd'], ['a', 'x', 'd'], [placed('e', 2, 3)], key)
        assert.equal(outcome([second]), '=e:2-2')
    })

    test('two added paragraphs before an equal pair are the ones that go', () => {
        const moved = rebaseEdits(['a', 'x', 'y', 'x', 'y', 'd'], ['a', 'x', 'y', 'd'], [placed('e', 1, 3)], key)
        assert.equal(outcome(moved), '=e:1-1')
        const later = rebaseEdits(['a', 'x', 'y', 'x', 'y', 'd'], ['a', 'x', 'y', 'd'], [placed('e', 2, 4)], key)
        assert.equal(outcome(later), '=e:2-2')
    })

    test('a removed paragraph equal to the one it stood before comes back in its place', () => {
        const [moved] = rebaseEdits(['a', 'c'], ['a', 'c', 'c'], [placed('e', 1, 1, ['c'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 2, before: ['c'], absorbed: [], settled: true, replaced: [] })
    })

    test('a paragraph removed among equal ones that undoes nothing leaves the edits alone', () => {
        const moved = rebaseEdits(['x', 'x', 'B', 'd'], ['x', 'B', 'd'], [placed('e', 2, 3, ['b'])], key)
        assert.equal(outcome(moved), 'e:1-2')
    })

    test('deleting a rewritten paragraph leaves nothing of the edit to review', () => {
        const [moved] = rebaseEdits(['a', 'B', 'c'], ['a', 'c'], [placed('e', 1, 2, ['b'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 1, before: ['b'], absorbed: [], settled: true, replaced: ['B'] })
    })

    test('two changes inside one edit are read as one', () => {
        const [moved] = rebaseEdits(['a', 'X', 'y', 'Z', 'd'], ['a', 'X!', 'y', 'd'], [placed('e', 1, 4, ['x', 'z'])], key)
        assert.deepEqual(moved, { id: 'e', start: 1, end: 3, before: ['x', 'z'], absorbed: [], settled: false, replaced: ['X', 'y', 'Z'] })
    })

    test('many edits side by side undone at once', () => {
        const count = 12
        const prev = ['a', ...Array.from({ length: count }, (_value, index) => `N${index}`), 'z']
        const next = ['a', ...Array.from({ length: count }, (_value, index) => `o${index}`), 'gone', 'z']
        const edits = [
            ...Array.from({ length: count }, (_value, index) => placed(`e${index}`, index + 1, index + 2, [`o${index}`])),
            placed('removed', count + 1, count + 1, ['gone']),
        ]
        const moved = rebaseEdits(prev, next, edits, key)
        assert.equal(moved.length, count + 1)
        assert.equal(moved.every((item) => item.settled && item.absorbed.length === 0), true)
        assert.deepEqual(moved.at(-1), { id: 'removed', start: count + 1, end: count + 2, before: ['gone'], absorbed: [], settled: true, replaced: [] })
    })
})
