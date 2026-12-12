import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { decodeModelRefToken, encodeModelRefToken } from '../model-refs'
import { markdownToPlainText, countMarkdownWords } from './plain-text'
import { renderInlineMarkdown, renderMarkdown, renderWebReferenceList, type MarkdownRenderOptions } from './render'
import { prepareStreamingMarkdown } from './streaming'
import { collectWebReferences, createWebReferenceIndex } from './web-references'

function html(source: string, options: MarkdownRenderOptions = {}) {
    return renderToStaticMarkup(createElement('div', null, renderMarkdown(source, options)))
}

/** An AI reply: web links as numbered marks, with the list of pages at the end. */
function replyHtml(source: string) {
    const refs = collectWebReferences(source)
    return renderToStaticMarkup(createElement('div', null, renderMarkdown(source, { references: createWebReferenceIndex(refs) }), renderWebReferenceList(refs)))
}

test('renders annotation directives in prose while preserving code examples', () => {
    const indices: number[] = []
    const content = 'First. :agent-annotation{index="1"}\n\n**Second :agent-annotation{index="2"}**\n\n`:agent-annotation{index="3"}`\n\n```text\n:agent-annotation{index="4"}\n```'
    const output = html(content, {
        renderAnnotationRef: (index, key) => {
            indices.push(index)
            return createElement('button', { key, 'data-annotation': index }, index)
        },
    })
    assert.deepEqual(indices, [1, 2])
    assert.match(output, /data-annotation="1"/)
    assert.match(output, /data-annotation="2"/)
    assert.match(output, /<code>:agent-annotation\{index=&quot;3&quot;\}<\/code>/)
    assert.match(output, /index=&quot;4&quot;/)
})

test('renders a titled web link in a reply as text plus a citation mark', () => {
    const output = replyHtml('见[任天堂官网](https://www.nintendo.com/hk/news)')
    assert.match(output, /见任天堂官网<sup/)
    assert.match(output, />\[1\]<\/a><\/sup>/)
    assert.match(output, /参考链接/)
    assert.match(output, /<li id="onw-ref-1"><span[^>]*>\[1\] <\/span><a href="https:\/\/www.nintendo.com\/hk\/news"/)
    assert.match(output, />任天堂官网<\/a>/)
})

test('renders numbered citations as superscripts and lists them at the bottom', () => {
    const output = replyHtml('正式公布。[[1]](https://www.nintendo.com/hk/topics/article/abc?srsltid=longtoken)')
    assert.match(output, /正式公布。<sup/)
    assert.match(output, />\[1\]<\/a><\/sup>/)
    assert.equal(output.includes('[[1]]'), false)
    assert.match(output, /<li id="onw-ref-1"><span[^>]*>\[1\] <\/span><a href="https:\/\/www.nintendo.com\/hk\/topics\/article\/abc\?srsltid=longtoken"/)
})

test('maps bare [1] [2] marks onto later titled links', () => {
    const output = replyHtml('Direct 公布。[1]\n\n补充说明。[2]\n\n- [任天堂香港](https://www.nintendo.com/hk/news)\n- [巴哈姆特](https://gnn.gamer.com.tw/detail.php?sn=306391)')
    assert.match(output, /公布。<sup/)
    assert.match(output, /说明。<sup/)
    assert.match(output, /<li id="onw-ref-1"><span[^>]*>\[1\] <\/span><a href="https:\/\/www.nintendo.com\/hk\/news"/)
    assert.match(output, /<li id="onw-ref-2"><span[^>]*>\[2\] <\/span><a href="https:\/\/gnn.gamer.com.tw\/detail.php\?sn=306391"/)
})

test('collects numbered and titled links without duplicating the same URL', () => {
    const refs = collectWebReferences('公布。[[1]](https://example.com/a) 另见[官网](https://example.com/a)')
    assert.equal(refs.length, 1)
    assert.equal(refs[0]?.number, '1')
    assert.equal(refs[0]?.href, 'https://example.com/a')
    assert.equal(refs[0]?.title, '官网')
})

test('does not link URLs inside inline code', () => {
    const output = replyHtml('用 `https://example.com/path` 即可')
    assert.match(output, /<code>https:\/\/example.com\/path<\/code>/)
    assert.equal(output.includes('参考链接'), false)
})

test('dedupes numbered citations when the reply body is repeated', () => {
    const reply = [
        '查到了。火焰纹章系列最新作是《Fire Emblem: Fortune\'s Weave》，将于 2026 年 9 月 17 日发售。[[3]](https://www.nintendo.com/tw/topics/article/6Tmi)[[4]](https://www.nintendo.com/ph/news/article/4KShZr)',
        '',
        '几个可参考的链接：',
        '- [3] 任天堂官网（繁中）',
        '- [4] 任天堂新闻（菲律宾）',
        '- [5] IGN',
        '',
        '测试完毕，搜索功能正常。',
    ].join('\n')
    const refs = collectWebReferences(`${reply}\n\n${reply}\n\n[[5]](https://www.ign.com/articles/nintendo-confirms-fire-emblem)`)
    assert.deepEqual(refs.map((ref) => ref.number), ['3', '4', '5'])
    assert.equal(new Set(refs.map((ref) => ref.number)).size, refs.length)
})

test('renders model mentions whose token holds colons, slashes and escapes as chips', () => {
    const token = encodeModelRefToken({ connectionId: 'conn_1', modelId: 'openai/gpt-6 (beta):free' })
    const tokens: string[] = []
    const content = `用 [GPT-6 (beta)（Zenmux）](model:${token}) 写`
    const output = html(content, {
        renderModelRef: (target, label, key) => {
            tokens.push(target)
            return createElement('span', { key, 'data-model': target }, label)
        },
    })
    assert.deepEqual(tokens, [token])
    assert.deepEqual(decodeModelRefToken(tokens[0]), { connectionId: 'conn_1', modelId: 'openai/gpt-6 (beta):free' })
    assert.match(output, />GPT-6 \(beta\)（Zenmux）</)
    assert.match(html(content), /@GPT-6 \(beta\)（Zenmux）/)
})

test('renders emphasis next to CJK punctuation, and leaves single tildes and snake_case alone', () => {
    assert.match(html('他说**“很好”**后就走了'), /他说<strong>“很好”<\/strong>后就走了/)
    assert.match(html('**加粗，**然后'), /<strong>加粗，<\/strong>然后/)
    assert.equal(html('10~20 人，30~40 人').includes('<del>'), false)
    assert.match(html('~~删除~~'), /<del>删除<\/del>/)
    assert.equal(html('snake_case_name 和 2 * x * 3').includes('<em>'), false)
})

test('renders lists the way they are numbered and nested', () => {
    assert.equal((html('1. 一\n\n2. 二\n\n3. 三').match(/<ol/g) ?? []).length, 1)
    assert.match(html('3. 三\n4. 四'), /<ol start="3">/)
    assert.match(html('- [x] 完成\n- [ ] 未完成'), /<li class="onw-md-task"><input type="checkbox" disabled="" readOnly="" checked=""\/><div>完成<\/div><\/li>/)
    assert.match(html('> 引用\n> - 列表'), /<blockquote><p>引用<\/p><ul><li>列表<\/li><\/ul><\/blockquote>/)
    assert.match(html('- 一\n  - 二'), /<ul><li>一<ul><li>二<\/li><\/ul><\/li><\/ul>/)
})

test('renders tables with line breaks in cells and marks short columns', () => {
    const output = html('| 角色 | 说明 |\n| --- | :---: |\n| 张三 | 第一行<br>第二行，这一格的内容很长很长很长很长很长 |')
    assert.match(output, /<div class="onw-table-scroll"><table>/)
    assert.match(output, /<th class="onw-md-nowrap">角色<\/th>/)
    assert.match(output, /<td style="text-align:center" class="onw-md-wrap">第一行<br\/>第二行/)
})

test('shows HTML as text and only loads images from allowed places', () => {
    const output = html('<script>alert(1)</script> <b>x</b>\n\n<div onclick="x">块</div>\n\n![a](javascript:alert(1)) ![b](/uploads/b.png)\n\n[点我](javascript:alert(1))')
    assert.equal(output.includes('<script>'), false)
    assert.equal(output.includes('<b>'), false)
    assert.match(output, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &lt;b&gt;x&lt;\/b&gt;/)
    assert.match(output, /&lt;div onclick=&quot;x&quot;&gt;块&lt;\/div&gt;/)
    assert.match(output, /<img alt="b" src="\/uploads\/b.png"/)
    assert.equal(output.includes('javascript:'), true)
    assert.equal(/(href|src)="javascript:/.test(output), false)
})

test('links only the address when text follows a bare URL', () => {
    assert.match(html('见 https://a.com/x。后文'), /<a href="https:\/\/a.com\/x"[^>]*>https:\/\/a.com\/x<\/a>。后文/)
    assert.match(html('(https://a.com/x_(y))'), /\(<a href="https:\/\/a.com\/x_\(y\)"/)
    assert.match(html('[第一章](chapter:abc)'), /<a role="button" tabindex="0" class="cursor-pointer" data-onw-nav="chapter" data-onw-nav-id="abc">第一章<\/a>/)
})

test('shows link definitions as written instead of hiding them', () => {
    const output = html('见注[1]\n\n[1]: https://a.com/x "标题"')
    assert.match(output, /<p>见注\[1\]<\/p>/)
    assert.match(output, /<p>\[1\]: <a href="https:\/\/a.com\/x"[^>]*>https:\/\/a.com\/x<\/a> &quot;标题&quot;<\/p>/)
    assert.deepEqual(collectWebReferences('原文[1]\n\n[1]: https://a.com/x'), [{ number: '1', href: 'https://a.com/x', title: 'a.com/x' }])
})

test('renders one line of Markdown without block elements', () => {
    const output = renderToStaticMarkup(createElement('span', null, renderInlineMarkdown('先**改写**第 3 章，再看 `outline.md`\n- 不是列表')))
    assert.equal(output, '<span>先<strong>改写</strong>第 3 章，再看 <code>outline.md</code> - 不是列表</span>')
})

test('fences with four backticks or tildes hold three backticks', () => {
    assert.match(html('````md\n```js\nx\n```\n````'), /<pre><code class="language-md">```js\nx\n```<\/code><\/pre>/)
    assert.match(html('~~~\ncode\n~~~'), /<pre><code>code<\/code><\/pre>/)
})

test('gives plain text and word counts for notes', () => {
    const note = '# 标题\n\n**粗体**和[链接](https://a.com)\n\n- 一\n- 二\n\n| a | b |\n| - | - |\n| 1 | 2 |'
    assert.equal(markdownToPlainText(note), '标题\n粗体和链接\n一\n二\na b\n1 2')
    assert.equal(countMarkdownWords('你好 world **再见**'), 5)
    assert.equal(countMarkdownWords(''), 0)
})

test('closes marks and holds back half-written links and tables while streaming', () => {
    assert.equal(prepareStreamingMarkdown('他说**很好'), '他说**很好**')
    assert.equal(prepareStreamingMarkdown('他说**'), '他说')
    assert.equal(prepareStreamingMarkdown('他说*'), '他说')
    assert.equal(prepareStreamingMarkdown('**完整** 和 ~~删'), '**完整** 和 ~~删~~')
    assert.equal(prepareStreamingMarkdown('用 `code'), '用 `code`')
    assert.equal(prepareStreamingMarkdown('见[官网](https://exa'), '见官网')
    assert.equal(prepareStreamingMarkdown('见[官网](https://example.com)'), '见[官网](https://example.com)')
    assert.equal(prepareStreamingMarkdown('前文\n\n| a | b |'), '前文\n')
    assert.equal(prepareStreamingMarkdown('前文\n\n| a | b |\n| --- |'), '前文\n')
    assert.equal(prepareStreamingMarkdown('| a | b |\n| --- | --- |'), '| a | b |\n| --- | --- |')
    assert.equal(prepareStreamingMarkdown('| a | b |\n| --- | --- |\n| **1'), '| a | b |\n| --- | --- |\n| **1**')
    assert.equal(prepareStreamingMarkdown('```js\nconst a = **'), '```js\nconst a = **')
    assert.equal(prepareStreamingMarkdown('- **一**\n- **二'), '- **一**\n- **二**')
    assert.equal(prepareStreamingMarkdown('**跨行\n加粗'), '**跨行\n加粗**')
})
