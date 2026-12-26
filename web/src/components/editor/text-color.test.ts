import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getSchema } from '@tiptap/core'
import { Transform } from '@tiptap/pm/transform'
import StarterKit from '@tiptap/starter-kit'
import { Fragment, Slice, type Node as ProseMirrorNode } from 'prosemirror-model'
import { convertColorTags, convertColorTagsInSlice, dropForeignColors, TextColor } from './text-color'

const schema = getSchema([StarterKit, TextColor])
const { paragraph, doc: docType, codeBlock, horizontalRule } = schema.nodes
const text = (value: string, ...marks: string[]) => schema.text(value, marks.map((name) => schema.marks[name].create()))
const p = (...content: Array<string | ProseMirrorNode>) => paragraph.create(null, content.map((item) => (typeof item === 'string' ? text(item) : item)))

/** Blocks as lists of `text|mark,mark`, a color as its hex value. */
function read(content: Fragment) {
    const blocks: string[][] = []
    content.forEach((block) => {
        const pieces: string[] = []
        const nodes = block.isText ? [block] : block.children
        for (const node of nodes) {
            const marks = node.marks.map((mark) => mark.attrs.color ?? mark.type.name)
            pieces.push([node.text ?? node.type.name, ...(marks.length > 0 ? [marks.join(',')] : [])].join('|'))
        }
        blocks.push(pieces)
    })
    return blocks
}

function convert(...blocks: ProseMirrorNode[]) {
    const tr = new Transform(docType.create(null, blocks))
    const found = convertColorTags(tr)
    tr.doc.check()
    return found ? read(tr.doc.content) : null
}

test('a color is written inside bold and italic, as the server writes it', () => {
    const names = Object.keys(schema.marks)
    assert.ok(names.indexOf('textColor') > names.indexOf('bold') && names.indexOf('textColor') > names.indexOf('italic'))
})

test('tags in the text become a color, across marks inside them', () => {
    assert.deepEqual(convert(p('他说：<span style="color:#c00">危', text('险', 'bold'), '</span>，快走。')), [
        ['他说：', '危|#cc0000', '险|bold,#cc0000', '，快走。'],
    ])
})

test('an inner color takes its text over', () => {
    assert.deepEqual(convert(p('<span style="color:red">外<span style="color:blue">内</span>外</span>')), [
        ['外|#ff0000', '内|#0000ff', '外|#ff0000'],
    ])
})

test('a color runs over paragraphs, and lines of tags alone go', () => {
    assert.deepEqual(convert(p('<span style="color:red">'), p('甲'), horizontalRule.create(), p('乙'), p('</span>'), p(), p('丙')), [
        ['甲|#ff0000'], [], ['乙|#ff0000'], [], ['丙'],
    ])
    // The only paragraph stays, empty.
    assert.deepEqual(convert(p('<span style="color:red"></span>')), [[]])
})

test('tags in code, broken ones and those without a color stay text', () => {
    const tagged = '<span style="color:red">甲</span>'
    assert.equal(convert(codeBlock.create(null, text(tagged))), null)
    assert.equal(convert(p(text(tagged, 'code'))), null)
    assert.equal(convert(p('<span style="color:red">甲')), null)
    assert.equal(convert(p('<span style="col'), p('or:red">甲</span>')), null)
    assert.equal(convert(p('<span>甲</span>')), null)
})

test('only the given range is read', () => {
    const tagged = '<span style="color:red">甲</span>'
    const tr = new Transform(docType.create(null, [p(tagged), p(tagged)]))
    const second = tr.doc.child(0).nodeSize
    assert.equal(convertColorTags(tr, second + 1, second + 1 + tagged.length), true)
    assert.deepEqual(read(tr.doc.content), [[tagged], ['甲|#ff0000']])
})

test('pasted text is converted, whether it comes with its paragraphs or without', () => {
    const tagged = '<span style="color:red">甲</span>乙'
    const lines = convertColorTagsInSlice(new Slice(Fragment.from([p(tagged), p('丙')]), 1, 1), schema)
    assert.deepEqual([read(lines.content), lines.openStart, lines.openEnd], [[['甲|#ff0000', '乙'], ['丙']], 1, 1])
    const inline = convertColorTagsInSlice(new Slice(Fragment.from(text(tagged)), 0, 0), schema)
    assert.deepEqual([read(inline.content), inline.openStart, inline.openEnd], [[['甲|#ff0000'], ['乙']], 0, 0])
    // Where the first line held only a tag, the paste may begin with a section break.
    const cut = convertColorTagsInSlice(new Slice(Fragment.from([p('<span style="color:red">'), horizontalRule.create(), p('甲</span>')]), 1, 1), schema)
    assert.deepEqual([read(cut.content), cut.openStart, cut.openEnd], [[[], ['甲|#ff0000']], 0, 1])

    const untouched = new Slice(Fragment.from(p('没有标签')), 1, 1)
    assert.equal(convertColorTagsInSlice(untouched, schema), untouched)
})

test('text pasted from elsewhere loses its colors and nothing else', () => {
    assert.equal(
        dropForeignColors('<p style="color: rgb(0, 0, 0); font-weight: bold">甲</p><span style="background-color: red; color:#000">color: 乙</span>'),
        '<p style=" font-weight: bold">甲</p><span style="background-color: red; ">color: 乙</span>'
    )
    const own = '<p data-pm-slice="1 1 []"><span style="color: rgb(204, 0, 0);">甲</span></p>'
    assert.equal(dropForeignColors(own), own)
})
