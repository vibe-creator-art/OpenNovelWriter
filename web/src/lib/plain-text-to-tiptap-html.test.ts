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
