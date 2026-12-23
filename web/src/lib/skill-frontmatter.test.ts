import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseFrontmatter } from '@earendil-works/pi-coding-agent'

import { readFrontmatterField, setFrontmatterField, splitFrontmatter } from '@/lib/skill-frontmatter.cjs'

const skill = (description: string) => `---\nname: 写对话\n${description}\nmetadata:\n  name: 里面的\n  description: 里面的\n---\n\n正文\ndescription: 正文里的\n`
const read = (markdown: string) => readFrontmatterField(markdown, 'description')
const readAsTheAgentDoes = (markdown: string) => parseFrontmatter<{ description: string }>(markdown).frontmatter.description

const DESCRIPTIONS = [
    // On one line.
    ['description: 写一段对话', '写一段对话'],
    ['description: "说\\"好\\"，\\\\ 和 \\u597d\\x21"', '说"好"，\\ 和 好!'],
    [`description: 'it''s "fine"'`, `it's "fine"`],
    // Wrapped.
    ['description: 第一行，\n  第二行。', '第一行， 第二行。'],
    ['description:\n    第一行，\n    第二行。', '第一行， 第二行。'],
    ["description: '第一行，\n  第二行。'", '第一行， 第二行。'],
    ['description:\n  "第一行，\n  第二\\\n  行。\n\n  第二段。"', '第一行， 第二行。\n第二段。'],
    // As a block.
    ['description: >-\n  第一行，\n  第二行。\n\n  第二段。', '第一行， 第二行。\n第二段。'],
    ['description: > # 注释\n    两项：\n      - 甲\n      - 乙\n    完。\n', '两项：\n  - 甲\n  - 乙\n完。'],
    ['description: |\n  第一行，\n    缩进。\n\n  第二段。', '第一行，\n  缩进。\n\n第二段。'],
    ['description: |2+\n   缩进，\n  第二行。\n', '缩进，\n第二行。'],
]

test('a description is read as the Agent reads it, however it is written', () => {
    for (const [lines, text] of DESCRIPTIONS) {
        assert.equal(read(skill(lines)), text)
        assert.equal(readAsTheAgentDoes(skill(lines)).trim(), text)
    }
    assert.equal(read(skill('description:')), '')
    assert.equal(read(skill('license: MIT')), null)
})

test('a new description takes the place of the old one with all its lines', () => {
    for (const [lines] of DESCRIPTIONS) {
        assert.equal(setFrontmatterField(skill(lines.trimEnd()), 'description', '新的'), skill('description: "新的"'))
    }
    assert.equal(setFrontmatterField(skill('description:'), 'description', '新的'), skill('description: "新的"'))
    assert.equal(setFrontmatterField('---\nname: 写对话\n---\n正文', 'description', '新的'), '---\nname: 写对话\ndescription: "新的"\n---\n正文')
})

test('a text comes back as it was written, for the Agent too', () => {
    for (const text of ['', '写对话', '他说"好"', '"', '\\', 'C:\\novel\\', '以反斜杠结尾\\"', "it's", '第一行\n第二行\t缩进', '第一行\u2028第二行', ' 前后有空格 ', '# 不是注释: 也不是键', '>-', '$& $1']) {
        const markdown = setFrontmatterField(skill('description: 旧的'), 'description', text)
        assert.equal(read(markdown), text)
        assert.equal(readAsTheAgentDoes(markdown), text)
    }
})

test('a description that YAML refuses is shown in full, and an edit mends it', () => {
    for (const [lines, text] of [
        ['description: 用法: 见 "说明": 好', '用法: 见 "说明": 好'],
        ['description: "好"和"坏"', '"好"和"坏"'],
        // What the Skills page once made of a block.
        ['description: ">-改"\n  第一行，\n  第二行。', '">-改" 第一行， 第二行。'],
    ]) {
        assert.throws(() => readAsTheAgentDoes(skill(lines)))
        assert.equal(read(skill(lines)), text)
        assert.equal(readAsTheAgentDoes(setFrontmatterField(skill(lines), 'description', text)), text)
    }
    assert.equal(readFrontmatterField('---\nname:写对话\n---\n', 'name'), '写对话')
})

test('a file without frontmatter is all body', () => {
    assert.deepEqual(splitFrontmatter('---\r\nname: 写对话\r\n---\r\n\r\n正文\r\n'), { frontmatter: 'name: 写对话', body: '\n正文\n' })
    for (const markdown of ['name: 写对话\n', '---\nname: 写对话\n', '\n---\nname: 写对话\n---\n']) {
        assert.deepEqual(splitFrontmatter(markdown), { frontmatter: '', body: markdown })
        assert.equal(readFrontmatterField(markdown, 'name'), null)
        assert.equal(setFrontmatterField(markdown, 'name', '新的'), markdown)
    }
})
