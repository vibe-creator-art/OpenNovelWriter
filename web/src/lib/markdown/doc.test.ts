import assert from 'node:assert/strict'
import { test } from 'node:test'

import { docToMarkdown, markdownToDoc, type DocNode } from './doc'

function text(value: string, ...marks: string[]): DocNode {
    return marks.length > 0 ? { type: 'text', text: value, marks: marks.map((type) => ({ type })) } : { type: 'text', text: value }
}

function paragraph(...content: DocNode[]): DocNode {
    return { type: 'paragraph', content }
}

function doc(...content: DocNode[]): DocNode {
    return { type: 'doc', content }
}

const br: DocNode = { type: 'hardBreak' }

/** Markdown in the form the editor writes it must come back unchanged. */
function assertStable(markdown: string) {
    const loaded = markdownToDoc(markdown)
    const written = docToMarkdown(loaded)
    assert.equal(written, markdown)
    assert.deepEqual(markdownToDoc(written), loaded)
}

test('writes back the Markdown it loaded', () => {
    const samples = [
        '第一段\n第二行\n\n第二段',
        '# 标题\n\n## 1. 开端\n\n正文',
        '**粗体**、*斜体*、~~删除~~、`代码` 和 [链接](https://example.com/a)',
        '他说**“很好”**后就走了，**加粗，**然后',
        '- 一\n- 二\n  - 二之一\n  - 二之二\n- 三',
        '1. 一\n2. 二\n3. 三',
        '3. 从三开始\n4. 四',
        '- [ ] 待办\n- [x] 已办',
        '- 一\n\n  第二段\n\n- 二',
        '> 引用\n> 第二行\n>\n> - 列表',
        '```ts\nconst a = `x`\n```',
        '````\n```\ninner\n```\n````',
        '| 角色 | 年龄 | 说明 |\n| --- | :---: | ---: |\n| 张三 | 18 | 第一行<br>第二行 |\n| 李四 | 20 | a \\| b |',
        '---',
        '![图](/uploads/a.png)',
        '见 https://example.com/x。后文',
        '<https://example.com/a>b',
        '[第一章](chapter:abc123) 和 [模型](model:conn_1:openai/gpt-6)',
        '10~20 人，30~40 人',
        'snake_case 和 2 \\* 3 \\* 4',
        '<div>不是 HTML</div> 和 a < b',
        '路径 novel/terms/*.md、{{chapter_title}} 和 $ARGUMENTS',
        '<example>\n用户：续写这一章\n助手：好的\n</example>',
        '放进 <summary> 里\n\n</summary>',
        '第一行<br>\n第三行',
        '见注[1]与 [未定义][ref]\n\n[1]: https://example.com/a "标题"\n[ref]: https://example.com/b',
    ]
    for (const sample of samples) assertStable(sample)
})

test('normalizes other spellings on the first save and is stable after that', () => {
    const cases: Array<[string, string]> = [
        ['* a\n* b', '- a\n- b'],
        ['__粗__ _斜_', '**粗** *斜*'],
        ['标题\n===', '# 标题'],
        ['1. a\n1. b\n1. c', '1. a\n2. b\n3. c'],
        ['1. a\n\n2. b\n\n3. c', '1. a\n2. b\n3. c'],
        ['- [ ] a\n- b', '- [ ] a\n\n* b'],
        ['a  \nb', 'a\nb'],
        ['| a | b |\n|---|---|\n| 1 |', '| a | b |\n| --- | --- |\n| 1 |   |'],
    ]
    for (const [source, expected] of cases) {
        const written = docToMarkdown(markdownToDoc(source))
        assert.equal(written, expected)
        assert.equal(docToMarkdown(markdownToDoc(written)), written)
    }
})

test('escapes typed characters that would otherwise turn into formatting', () => {
    const lines = [
        '# 不是标题',
        '> 不是引用',
        '- 不是列表',
        '+ 也不是',
        '1. 不是编号',
        '1) 不是编号',
        '---',
        '===',
        '- - -',
        '*星号* 和 **两个**',
        '_下划线_ 和 __两个__',
        '`反引号`',
        '~~波浪~~',
        '[文字](https://example.com)',
        '![图](/uploads/a.png)',
        '[定义]: https://example.com',
        '<br> 和 <https://example.com>',
        '&amp; 和 &lt;',
        '反斜杠 \\* 和 C:\\dir\\',
        '| a | b |',
        '|---|---|',
        'a | b',
        '--- | ---',
        '```',
        '~~~',
        '    四个空格开头',
        '[ ] 不是待办',
        '* 不是列表',
        '*',
        '*.md 和 a * b',
        '</example>',
        '<div> 是块标签',
        '</summary>',
        '<!-- 注释 -->',
    ]
    for (const line of lines) {
        const source = doc(paragraph(text('上一行'), br, text(line)), paragraph(text(line)))
        const written = docToMarkdown(source)
        const expected = line.trim()
        const loaded = markdownToDoc(written)
        // A bare address is a link once loaded, so compare those lines by their text.
        if (line.includes('https://')) assert.equal(loaded.content!.map(plain).join('|'), `上一行\n${expected}|${expected}`, `${line} -> ${written}`)
        else assert.deepEqual(loaded, doc(paragraph(text('上一行'), br, text(expected)), paragraph(text(expected))), `${line} -> ${written}`)
    }
    assert.deepEqual(
        markdownToDoc(docToMarkdown(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('[ ] 不是待办'))] }] }))),
        doc({ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('[ ] 不是待办'))] }] }),
    )
})

test('keeps marks intact around spaces, line breaks and each other', () => {
    const cases: DocNode[] = [
        doc(paragraph(text('前 '), text(' 粗体 ', 'bold'), text(' 后'))),
        doc(paragraph(text('粗', 'bold'), text('粗斜', 'bold', 'italic'), text('正常'))),
        doc(paragraph(text('第一行', 'bold'), br, text('第二行'))),
        doc(paragraph(text('第一行', 'bold'), br, text('第二行', 'bold'))),
        doc(paragraph(text('a`b', 'code'), text(' 和 '), text('``', 'code'))),
        doc(paragraph(text('删', 'strike'), text('粗', 'bold'))),
        doc(paragraph({ type: 'text', text: '带*星号*的链接', marks: [{ type: 'link', attrs: { href: 'https://example.com/a(b)' } }] })),
        doc(paragraph({ type: 'text', text: '空格地址', marks: [{ type: 'link', attrs: { href: 'chapter:a b' } }] })),
    ]
    for (const source of cases) {
        const written = docToMarkdown(source)
        const loaded = markdownToDoc(written)
        assert.equal(docToMarkdown(loaded), written, written)
        assert.equal(plain(loaded), plain(source).trim(), written)
    }
})

test('writes one asterisk and a tag of the author\'s own as typed', () => {
    const written = (...content: DocNode[]) => docToMarkdown(doc(paragraph(...content)))
    assert.equal(written(text('novel/terms/*.md')), 'novel/terms/*.md')
    assert.equal(written(text('<example>'), br, text('正文'), br, text('</example>')), '<example>\n正文\n</example>')
    // Two asterisks could pair up, and so could one next to bold or italic.
    assert.equal(written(text('a/*.md 和 b/*.md')), 'a/\\*.md 和 b/\\*.md')
    assert.equal(written(text('*.md '), text('粗', 'bold')), '\\*.md **粗**')
    // A block tag would end the paragraph, and an asterisk before a space would start a list.
    assert.equal(written(text('上一行'), br, text('</div>')), '上一行\n\\</div>')
    assert.equal(written(text('上一行'), br, text('* 项')), '上一行\n\\* 项')
})

function plain(node: DocNode): string {
    if (node.type === 'hardBreak') return '\n'
    if (node.text !== undefined) return node.text
    return (node.content ?? []).map(plain).join('')
}

test('loads tables, task lists, images and nested lists into editor nodes', () => {
    const loaded = markdownToDoc('| a | b |\n| :-- | --: |\n| **1** | 2 |\n\n- [x] 完成\n  - 子项\n\n![图](/uploads/a.png)')
    const [table, tasks, image] = loaded.content!
    assert.equal(table.type, 'table')
    assert.equal(table.content![0].content![0].type, 'tableHeader')
    assert.deepEqual(table.content![0].content![1].attrs, { align: 'right' })
    assert.deepEqual(table.content![1].content![0].content, [paragraph(text('1', 'bold'))])
    assert.equal(tasks.type, 'taskList')
    assert.deepEqual(tasks.content![0].attrs, { checked: true })
    assert.equal(tasks.content![0].content![1].type, 'bulletList')
    assert.deepEqual(image, paragraph({ type: 'image', attrs: { src: '/uploads/a.png', alt: '图' } }))
})

test('drops empty paragraphs, empty list items and line breaks at the end', () => {
    const source = doc(
        paragraph(text('a'), br, br, text('b'), br),
        { type: 'paragraph' },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }, { type: 'listItem', content: [paragraph(text('x'))] }] },
    )
    assert.equal(docToMarkdown(source), 'a<br>\nb\n\n- x')
    assert.equal(docToMarkdown(doc({ type: 'paragraph' })), '')
    assert.deepEqual(markdownToDoc(''), doc({ type: 'paragraph' }))
})

test('survives random text', () => {
    const pool = ['*', '_', '`', '~', '[', ']', '(', ')', '<', '>', '#', '-', '+', '=', '|', ':', '\\', '&', '!', '.', '1', ' ', ' ', 'a', '中', '。', 'https://a.co', '&amp;', '<br>']
    let seed = 20261207
    const random = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        return seed / 0x7fffffff
    }
    for (let round = 0; round < 3000; round += 1) {
        const lines: string[] = []
        const lineCount = 1 + Math.floor(random() * 3)
        for (let line = 0; line < lineCount; line += 1) {
            let value = ''
            const length = 1 + Math.floor(random() * 10)
            for (let index = 0; index < length; index += 1) value += pool[Math.floor(random() * pool.length)]
            lines.push(value)
        }
        const content: DocNode[] = []
        lines.forEach((line, index) => {
            if (index > 0) content.push(br)
            if (line) content.push(text(line))
        })
        const source = doc(paragraph(...content))
        const written = docToMarkdown(source)
        const loaded = markdownToDoc(written)
        const expected = lines.map((line) => line.replace(/^[ \t]+|[ \t]+$/g, '')).join('\n').replace(/^\n+|\n+$/g, '')
        const label = `${JSON.stringify(lines)} -> ${JSON.stringify(written)}`
        assert.equal(plain(loaded).replace(/^\n+|\n+$/g, ''), expected, label)
        assert.equal(loaded.content!.length, 1, label)
        assert.equal(loaded.content![0].type, 'paragraph', label)
        // A bare address becomes a link when loaded, which may change how it is written once.
        const rewritten = docToMarkdown(loaded)
        if (!written.includes('https://')) assert.equal(rewritten, written, label)
        assert.equal(docToMarkdown(markdownToDoc(rewritten)), rewritten, label)
    }
})
