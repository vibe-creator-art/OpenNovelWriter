import assert from 'node:assert/strict'
import { createRequire } from 'module'
import { describe, test } from 'node:test'
import { diffManuscriptEdits, placeManuscriptEdits, undoManuscriptEdits, type StoredManuscriptEdit } from './manuscript-edit-records'

const { splitBlocks } = createRequire(import.meta.url)('./manuscript-edit.cjs') as { splitBlocks: (html: string) => string[] }

const p = (...texts: string[]) => texts.map((text) => `<p>${text}</p>`).join('')
const blocksOf = (...texts: string[]) => texts.map((text) => `<p>${text}</p>`)
/** Each edit as `before → after | anchor`, in plain text. */
const brief = (html: string, next: string) => diffManuscriptEdits(html, next).map((edit) => `${edit.beforeText} → ${edit.afterText} | ${edit.afterAnchorHtml.replace(/<\/?p>/g, '')}`)

describe('diffManuscriptEdits', () => {
    test('equal versions have no edits', () => {
        assert.deepEqual(diffManuscriptEdits(p('一。', '二。'), p('一。', '二。')), [])
    })

    test('each rewritten paragraph is an edit of its own, with the HTML and text of both sides', () => {
        const paragraphs = [1, 2, 3, 4, 5].map((n) => `第${n}段写的是早晨的街道。`)
        const rewritten = paragraphs.map((text) => text.replace('早晨', '清晨'))
        const edits = diffManuscriptEdits(p('开头。', ...paragraphs, '结尾。'), p('开头。', ...rewritten, '结尾。'))
        assert.equal(edits.length, 5)
        assert.deepEqual(edits[0], {
            beforeHtml: '<p>第1段写的是早晨的街道。</p>',
            afterHtml: '<p>第1段写的是清晨的街道。</p>',
            beforeText: '第1段写的是早晨的街道。',
            afterText: '第1段写的是清晨的街道。',
            afterAnchorHtml: '<p>第2段写的是清晨的街道。</p>',
        })
        assert.equal(edits[4].afterAnchorHtml, '<p>结尾。</p>')
    })

    test('paragraphs added in a row are one edit, and so is a paragraph replaced by an unrelated one', () => {
        assert.deepEqual(brief(p('一。', '二。'), p('一。', '甲。', '乙。', '丙。', '二。')), [' → 甲。\n\n乙。\n\n丙。 | 二。'])
        assert.deepEqual(brief(p('一。', '屋里没有人。', '二。'), p('一。', '窗外下起了大雨。', '二。')), ['屋里没有人。 → 窗外下起了大雨。 | 二。'])
    })

    test('a removal is anchored to the block it stood in front of, or to nothing at the end of the chapter', () => {
        assert.deepEqual(brief(p('一。', '二。', '三。'), p('一。', '三。')), ['二。 →  | 三。'])
        assert.deepEqual(brief(p('一。', '二。', '三。'), p('一。', '二。')), ['三。 →  | '])
    })

    test('added and removed paragraphs between two rewritten ones make one edit, apart from the rewrites', () => {
        const before = p('林羽推开门。', '旧的一段。', '屋里没有人。')
        const after = p('林羽轻轻推开门。', '窗外下起了大雨。', '院子里很安静。', '屋里没有一个人。')
        assert.deepEqual(brief(before, after), [
            '林羽推开门。 → 林羽轻轻推开门。 | 窗外下起了大雨。',
            '旧的一段。 → 窗外下起了大雨。\n\n院子里很安静。 | 屋里没有一个人。',
            '屋里没有人。 → 屋里没有一个人。 | ',
        ])
    })

    test('a paragraph whose words stay and whose bold or italic changes is an edit', () => {
        assert.deepEqual(diffManuscriptEdits('<p>重要。</p>', '<p><strong>重要</strong>。</p>').map((edit) => [edit.beforeHtml, edit.afterHtml]), [
            ['<p>重要。</p>', '<p><strong>重要</strong>。</p>'],
        ])
    })

    test('prose written into an empty chapter is one edit', () => {
        assert.deepEqual(brief('<p></p>', p('', '新的一场。', '第二段。')), [' → 新的一场。\n\n第二段。 | '])
        assert.deepEqual(brief('', p('新的一场。')), [' → 新的一场。 | '])
    })
})

/** Records the way the tool stores them. */
const records = (html: string, next: string): StoredManuscriptEdit[] => diffManuscriptEdits(html, next).map((edit, index) => ({ id: `e${index + 1}`, ...edit }))

describe('placing and undoing records', () => {
    test('undoing every placed record brings back the text they were made from', () => {
        const before = p('林羽推开门。', '旧的一段。', '屋里没有人。', '桌上有一封信。', '最后一段。')
        const after = p('林羽轻轻推开门。', '窗外下起了大雨。', '屋里没有一个人。', '桌上有一封信。')
        const blocks = blocksOf('林羽轻轻推开门。', '窗外下起了大雨。', '屋里没有一个人。', '桌上有一封信。')
        const placed = placeManuscriptEdits(blocks, records(before, after))
        assert.equal(placed.length, 4)
        assert.equal(undoManuscriptEdits(blocks, placed).join(''), before)
    })

    test('a removal in front of a rewritten paragraph comes back in front of the old paragraph', () => {
        const before = p('一。', '删掉的。', '林羽推开门。')
        const blocks = blocksOf('一。', '林羽轻轻推开门。')
        const placed = placeManuscriptEdits(blocks, records(before, p('一。', '林羽轻轻推开门。')))
        assert.deepEqual(placed.map((edit) => [edit.id, edit.start, edit.end]), [['e1', 1, 1], ['e2', 1, 2]])
        assert.equal(undoManuscriptEdits(blocks, placed).join(''), before)
    })

    test('undoing a removal at the end of the chapter puts the text back at the end', () => {
        const blocks = blocksOf('一。', '二。')
        const placed = placeManuscriptEdits(blocks, records(p('一。', '二。', '三。'), p('一。', '二。')))
        assert.equal(undoManuscriptEdits(blocks, placed).join(''), p('一。', '二。', '三。'))
    })

    test('a short paragraph that also stands elsewhere in the chapter is undone where it was added', () => {
        const blocks = blocksOf('一。', '“嗯。”', '二。', '“嗯。”', '三。')
        const placed = placeManuscriptEdits(blocks, records(p('一。', '“嗯。”', '二。', '三。'), blocks.join('')))
        assert.deepEqual(placed.map((edit) => [edit.start, edit.end]), [[3, 4]])
        assert.equal(undoManuscriptEdits(blocks, placed).join(''), p('一。', '“嗯。”', '二。', '三。'))
    })

    test('a record whose text is gone is not placed', () => {
        const stored = records(p('一。', '林羽推开门。'), p('一。', '林羽轻轻推开门。'))
        assert.deepEqual(placeManuscriptEdits(blocksOf('一。', '作者自己写的。'), stored), [])
    })
})

describe('records among repeated blocks', () => {
    const HR = '<hr>'
    /** Records of the change, placed in the new text and undone: the text they were made from comes back. */
    const roundTrip = (before: string, after: string) => {
        const blocks = splitBlocks(after)
        const placed = placeManuscriptEdits(blocks, records(before, after))
        assert.equal(placed.length, diffManuscriptEdits(before, after).length)
        return undoManuscriptEdits(blocks, placed).join('')
    }

    test('undoing a removal at the end of a middle section puts the text back in that section', () => {
        const before = `${p('甲。')}${HR}${p('乙。', '丙。')}${HR}${p('丁。')}`
        const after = `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`
        // The break alone also stands after 甲, so the anchor goes on to the paragraph after it.
        assert.deepEqual(diffManuscriptEdits(before, after).map((edit) => edit.afterAnchorHtml), [`${HR}${p('丁。')}`])
        assert.equal(roundTrip(before, after), before)
    })

    test('the same holds at the end of the first section, of the last, and of a chapter that ends in a break', () => {
        const first = `${p('甲。', '甲二。')}${HR}${p('乙。')}${HR}${p('丁。')}`
        assert.equal(roundTrip(first, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`), first)
        const last = `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。', '戊。')}`
        assert.equal(roundTrip(last, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`), last)
        const trailing = `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}${HR}`
        assert.equal(roundTrip(trailing, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`), trailing)
        assert.equal(roundTrip(`${trailing}${p('尾。')}`, trailing), `${trailing}${p('尾。')}`)
    })

    test('two breaks in a row, and a removed break among others', () => {
        const between = `${p('甲。')}${HR}${p('夹在中间。')}${HR}${p('乙。')}${HR}${p('丙。')}`
        assert.equal(roundTrip(between, `${p('甲。')}${HR}${HR}${p('乙。')}${HR}${p('丙。')}`), between)
        const doubled = `${p('甲。')}${HR}${HR}${p('乙。')}${HR}${p('丙。')}`
        assert.equal(roundTrip(doubled, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丙。')}`), doubled)
        const added = `${p('甲。')}${HR}${p('乙。')}${HR}${HR}${p('丙。')}`
        assert.equal(roundTrip(`${p('甲。')}${HR}${p('乙。')}${HR}${p('丙。')}`, added), `${p('甲。')}${HR}${p('乙。')}${HR}${p('丙。')}`)
    })

    test('a removal in front of a paragraph that also stands earlier in the chapter', () => {
        const before = p('“嗯。”', '他点头。', '删掉的。', '“嗯。”', '她走了。')
        const after = p('“嗯。”', '他点头。', '“嗯。”', '她走了。')
        assert.deepEqual(diffManuscriptEdits(before, after).map((edit) => edit.afterAnchorHtml), [p('“嗯。”', '她走了。')])
        assert.equal(roundTrip(before, after), before)
    })

    test('several records among breaks are each placed where they were made', () => {
        const before = `${p('甲。', '甲二。')}${HR}${p('乙。', '乙二。')}${HR}${p('丙。', '丙二。')}`
        const after = `${p('甲。')}${HR}${p('乙。')}${HR}${p('丙。')}`
        assert.equal(roundTrip(before, after), before)
    })

    test('an anchor of one empty paragraph is that paragraph', () => {
        const before = p('一。', '删掉的。', '', '二。', '', '三。')
        const after = p('一。', '', '二。', '', '三。')
        assert.deepEqual(diffManuscriptEdits(before, after).map((edit) => edit.afterAnchorHtml), [p('', '二。')])
        const placed = placeManuscriptEdits(splitBlocks(p('一。', '', '二。', '三。')), [{ id: 'e', beforeHtml: p('删掉的。'), afterHtml: '', afterAnchorHtml: '<p></p>' }])
        assert.deepEqual(placed.map((edit) => [edit.start, edit.end]), [[1, 1]])
        assert.equal(roundTrip(before, after), before)
    })
})
