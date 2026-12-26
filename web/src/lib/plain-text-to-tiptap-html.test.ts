import assert from 'node:assert/strict'
import test from 'node:test'

import { plainTextToTiptapHtml } from './plain-text-to-tiptap-html'

test('each non-empty line becomes an escaped paragraph', () => {
    assert.equal(plainTextToTiptapHtml('  第一段。\r\n\r\n<第二段> & "引号"\n'), '<p>第一段。</p><p>&lt;第二段&gt; &amp; &quot;引号&quot;</p>')
    assert.equal(plainTextToTiptapHtml('  \n '), '')
})

test('a thematic-break line becomes a section break', () => {
    for (const line of ['* * *', '***', '---', '___', '  *  *  *  ', '- - - -', '*****']) {
        assert.equal(plainTextToTiptapHtml(`上一节。\n${line}\n下一节。`), '<p>上一节。</p><hr><p>下一节。</p>', line)
    }
})

test('a line that only contains break characters among other text stays a paragraph', () => {
    for (const line of ['**', '--', '*-*', '* * * 完', '——', '＊＊＊']) {
        assert.equal(plainTextToTiptapHtml(line), `<p>${line}</p>`, line)
    }
})

test('text between color tags is colored, over several lines too', () => {
    const red = '<span style="color: rgb(204, 0, 0);">'
    assert.equal(plainTextToTiptapHtml('他说：<span style="color:#c00">危险 & 小心</span>。'), `<p>他说：${red}危险 &amp; 小心</span>。</p>`)
    assert.equal(
        plainTextToTiptapHtml('<span style="color:#c00">\n【系统】\n\n* * *\n  第二行</span>\n后文'),
        `<p>${red}【系统】</span></p><hr><p>${red}第二行</span></p><p>后文</p>`
    )
})

test('a tag that is not closed, or sets no color, stays text', () => {
    assert.equal(plainTextToTiptapHtml('<span style="color:red">甲'), '<p>&lt;span style=&quot;color:red&quot;&gt;甲</p>')
    assert.equal(plainTextToTiptapHtml('<b>甲</b>'), '<p>&lt;b&gt;甲&lt;/b&gt;</p>')
})
