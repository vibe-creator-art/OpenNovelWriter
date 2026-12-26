import assert from 'node:assert/strict'
import { test } from 'node:test'
import { colorEachLine, colorStyle, findColorTags, parseColor, splitColors } from './text-color.cjs'

test('a color is read in every way CSS writes one, and kept as a hex color', () => {
    const colors: Array<[string, string]> = [
        ['#c00', '#cc0000'],
        ['#CC0000', '#cc0000'],
        ['#cc000080', '#cc0000'],
        [' Red ', '#ff0000'],
        ['rgb(204, 0, 0)', '#cc0000'],
        ['rgba(204 0 0 / 50%)', '#cc0000'],
        ['rgb(100%, 0%, 0%)', '#ff0000'],
        ['hsl(120, 100%, 25%)', '#008000'],
        ['hsl(-120deg, 100%, 50%)', '#0000ff'],
        ['red !important', '#ff0000'],
    ]
    for (const [value, hex] of colors) assert.equal(parseColor(value), hex, value)
    for (const value of ['', 'transparent', 'inherit', 'var(--x)', 'url(x)', '#12', 'rgb(1, 2)', 'constructor', null, undefined]) {
        assert.equal(parseColor(value), null, String(value))
    }
    assert.equal(colorStyle('#cc0000'), 'color: rgb(204, 0, 0);')
    assert.equal(parseColor('rgb(204, 0, 0)'), '#cc0000')
})

test('of a tag only the color counts, and a tag that sets none is text', () => {
    assert.deepEqual(splitColors(`甲<SPAN class="x" style='font-weight:bold; color : Red'>乙</SPAN>丙`), [
        { text: '甲', color: null },
        { text: '乙', color: '#ff0000' },
        { text: '丙', color: null },
    ])
    for (const text of [
        '<span>甲</span>',
        '<span class="red">甲</span>',
        '<span style="background-color:red">甲</span>',
        '<span style="color:nope">甲</span>',
        '<span style="color:red">没有关上',
        '没有打开</span>',
        '3 < 5 > 2',
    ]) assert.deepEqual(splitColors(text), [{ text, color: null }], text)
})

test('an inner color takes its text over, and a tag of another kind keeps its own closing tag', () => {
    assert.deepEqual(splitColors('<span style="color:red">外<span style="color:blue">内</span>外</span>'), [
        { text: '外', color: '#ff0000' },
        { text: '内', color: '#0000ff' },
        { text: '外', color: '#ff0000' },
    ])
    assert.deepEqual(splitColors('<span style="color:red">a<span>b</span>c</span>'), [{ text: 'a<span>b</span>c', color: '#ff0000' }])
})

test('behind a backslash a tag is text, where backslashes escape', () => {
    const text = '\\<span style="color:red">甲\\</span>'
    assert.deepEqual(findColorTags(text, { escapes: true }), [])
    assert.equal(findColorTags(text).length, 2)
})

test('a color over several lines is set on each of them, but not on blank lines, breaks or lines of tags alone', () => {
    const red = '<span style="color:#ff0000">'
    assert.equal(
        colorEachLine('<span style="color:red">\n一\n\n* * *\n二</span>尾\n三', { isPlain: (line) => line === '* * *' }),
        `${red}一</span>\n\n* * *\n${red}二</span>尾\n三`
    )
    const untouched = '没有标签\n\n的文字'
    assert.equal(colorEachLine(untouched), untouched)
})
