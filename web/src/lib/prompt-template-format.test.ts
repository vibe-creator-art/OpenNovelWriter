import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { formatPromptTemplate, getPromptTemplateSyntaxError } from './prompt-template-format'
import { renderPromptTemplateMessages } from './prompt-template-render'
import type { PromptTemplateInputValue, PromptTemplateRenderContext } from './prompt-template-types'

describe('formatPromptTemplate', () => {
    test('aligns template blocks and standalone XML-like tags while collapsing blank lines', () => {
        const source = [
            '<ResponseGuidance>',
            '',
            '',
            '{% if enabled %}',
            '<Planning>',
            '',
            '',
            'plan text',
            '</Planning>',
            '{% else %}',
            '<Content>',
            'content text',
            '</Content>',
            '{% endif %}',
            '',
            '',
            '</ResponseGuidance>',
            '',
        ].join('\n')

        assert.equal(formatPromptTemplate(source), [
            '<ResponseGuidance>',
            '',
            '\t{% if enabled %}',
            '\t\t<Planning>',
            '',
            '\t\t\tplan text',
            '\t\t</Planning>',
            '\t{% else %}',
            '\t\t<Content>',
            '\t\t\tcontent text',
            '\t\t</Content>',
            '\t{% endif %}',
            '',
            '</ResponseGuidance>',
        ].join('\n'))
    })

    test('keeps explicit whitespace control and is idempotent', () => {
        const source = '<Root>\n\n  {%- if enabled -%}  \nvalue\n  {%- endif -%}\n\n</Root>'
        const formatted = formatPromptTemplate(source)

        assert.equal(formatted, '<Root>\n\n\t{%- if enabled -%}\n\t\tvalue\n\t{%- endif -%}\n\n</Root>')
        assert.equal(formatPromptTemplate(formatted), formatted)
    })

    test('does not rewrite raw block or fenced code contents', () => {
        const source = '{% raw %}\n  {% if untouched %}\n\n\n    raw text  \n{% endraw %}\n```txt\n  code\n\n\n```'

        assert.equal(formatPromptTemplate(source), source)
    })

    test('captures, elif and lines that close one block and open another', () => {
        const source = [
            '<A>',
            '{% set c %}',
            '<B>',
            'x',
            '</B>',
            '{% endset %}',
            '{% if a %}',
            '1',
            '{% elif b %}',
            '2',
            '{% endif %}{% if c %}',
            '3',
            '{% endif %}',
            '{% set d = 1 %}',
            '</A>',
        ].join('\n')
        assert.equal(formatPromptTemplate(source), [
            '<A>',
            '\t{% set c %}',
            '\t\t<B>',
            '\t\t\tx',
            '\t\t</B>',
            '\t{% endset %}',
            '\t{% if a %}',
            '\t\t1',
            '\t{% elif b %}',
            '\t\t2',
            '\t{% endif %}{% if c %}',
            '\t\t3',
            '\t{% endif %}',
            '\t{% set d = 1 %}',
            '</A>',
        ].join('\n'))
    })

    test('XML on a line with text does not change the depth; self-closing tags never do; a line starting with a close is outdented once', () => {
        const source = '<A>\n<b>bold</b> text\n<br/>\n<C><D>\nx\n</D></C>\n</A>'
        assert.equal(formatPromptTemplate(source), '<A>\n\t<b>bold</b> text\n\t<br/>\n\t<C><D>\n\t\t\tx\n\t\t</D></C>\n</A>')
    })

    test('a multi-line tag or comment keeps its inner lines; only its first line is indented', () => {
        const source = '<A>\n{% if a\n      and b %}\n  x\n{% endif %}\n  {# one\n  two #}\n</A>'
        assert.equal(formatPromptTemplate(source), '<A>\n\t{% if a\n      and b %}\n\t\tx\n\t{% endif %}\n\t{# one\n  two #}\n</A>')
    })

    test('block tags inside a code fence still count; the fence itself is left alone', () => {
        const source = '{% if a %}\n```\n  {% if b %}\nkept\n{% endif %}\n```\nafter\n{% endif %}'
        assert.equal(formatPromptTemplate(source), '{% if a %}\n\t```\n  {% if b %}\nkept\n{% endif %}\n```\n\tafter\n{% endif %}')
    })

    test('drops blank lines at the ends and keeps tag text untouched', () => {
        assert.equal(formatPromptTemplate('\n\n  a {{ "  x  " }}  \n\n\n\n  b {{ v }}\n\n'), 'a {{ "  x  " }}\n\nb {{ v }}')
        assert.equal(formatPromptTemplate('a\r\n\r\n\r\nb'), 'a\n\nb')
    })

    test('a template that does not parse is returned unchanged', () => {
        for (const source of ['  {% if a %}\n  x', '  {{ a ', '{# open\n  x', '{% raw %}\n  x', '  a\n\n\n#}  ']) {
            assert.equal(formatPromptTemplate(source), source)
        }
    })
})

describe('getPromptTemplateSyntaxError', () => {
    test('accepts valid templates, including ones with other errors', () => {
        assert.equal(getPromptTemplateSyntaxError('{% if enabled %}ok{% endif %}'), null)
        assert.equal(getPromptTemplateSyntaxError('{% for x in y %}{{ x.constructor }}{% endfor %}{{ chapter.nope }}'), null)
    })

    test('returns the syntax error of a template that does not parse', () => {
        assert.deepEqual(getPromptTemplateSyntaxError('a\n{% if enabled %}missing endif'), {
            type: 'syntax', detail: 'parseIf: expected elif, else, or endif, got end of file', messageIndex: 0, line: 2,
        })
    })
})

// A realistic entry prompt and its components, written loosely, as an author or an Agent would.
const COMPONENTS: Record<string, string> = {
    identity: '<YourExpertise>\n  你是一个顶级的 AI 写作助手。请使用 {{ novel.language }} 输出。\n</YourExpertise>',
    termknowledge: [
        '{% set extra = inputs.额外信息 %}',
        '{% set knowledge = terms(instruction, act.outline, chapter.outline, extra.actOutlines, extra.chapterOutlines, extra) %}',
        '{% if knowledge %}',
        '    <TermKnowledge>',
        '    {{ knowledge }}',
        '    </TermKnowledge>',
        '{% endif %}',
    ].join('\n'),
    additionalinfo: [
        '{% set extra = inputs.额外信息 %}',
        '{% if extra.manuscript or extra.snippets %}',
        '<AdditionalInfo>',
        '以下是作者指定需要重点关注的补充正文或摘要。',
        '  {% if extra.manuscript %}',
        '',
        '  {{ extra.manuscript }}',
        '  {% endif %}',
        '  {% if extra.snippets %}',
        '',
        '<Snippets>',
        '{{ extra.snippets }}',
        '</Snippets>',
        '  {% endif %}',
        '</AdditionalInfo>',
        '{% endif %}',
    ].join('\n'),
    detailedoutline: [
        '{% set actOutlineText %}',
        '  {{ act.outline }}',
        '',
        '  {{ inputs.额外信息.actOutlines }}',
        '{% endset %}',
        '{% set chapterOutlineText %}',
        '  {{ chapter.outline }}',
        '',
        '  {{ inputs.额外信息.chapterOutlines }}',
        '{% endset %}',
        '{% if actOutlineText or chapterOutlineText %}',
        '<DetailedOutline>',
        '  {% if actOutlineText %}',
        '    <ActOutline>',
        '      {{ actOutlineText }}',
        '    </ActOutline>',
        '  {% endif %}',
        '  {% if chapterOutlineText %}',
        '    <ChapterOutline>',
        '      {{ chapterOutlineText }}',
        '    </ChapterOutline>',
        '  {% endif %}',
        '</DetailedOutline>',
        '{% endif %}',
    ].join('\n'),
}

const ENTRY = [
    [
        '{% include "Identity" %}',
        '',
        '',
        '<InformationInterpreting>',
        '  <Instruction>：包含关于你输出“内容”的指令。',
        '     {% if chapter.textBefore %}',
        '        <PreviousText>: 前置叙事文本。',
        '     {% endif %}',
        '     {% if chapter.textAfter %}',
        '        <FollowingText>: 后续叙事文本。',
        '     {% endif %}',
        '  {% if chapter.outline or act.outline or inputs.额外信息.chapterOutlines or inputs.额外信息.actOutlines %}',
        '  <DetailedOutline>：本卷/本章的细纲。',
        '  {% endif %}',
        '</InformationInterpreting>',
        '',
        '<ResponseGuidance>',
        '<General>',
        '你应该尽量接近{{ inputs.目标字数 }}字。',
        '</General>',
        '{% if inputs.启用planning %}',
        '<PlanningGuidance>',
        '  先制定一个计划：',
        '  ```',
        '  • 关键信息',
        '      • 细节',
        '  ```',
        '</PlanningGuidance>',
        '{% endif %}',
        '</ResponseGuidance>   ',
    ].join('\n'),
    [
        '{% include "TermKnowledge" %}',
        '',
        '{% include "AdditionalInfo" %}',
        '',
        '{% include "DetailedOutline" %}',
        '{% if chapter.textBefore %}',
        '',
        '<PreviousText>',
        '{{ chapter.textBefore }}',
        '</PreviousText>',
        '{% endif %}',
        '{% if chapter.textAfter %}',
        '',
        '<FollowingText>',
        '{{ chapter.textAfter }}',
        '</FollowingText>',
        '{% endif %}',
        '',
        '<Instruction>',
        '{{ instruction }}',
        '</Instruction>',
        '',
        '{# 结尾的提醒 #}',
        '现在，请直接切入叙事文本。',
    ].join('\n'),
]

const FULL: { context: PromptTemplateRenderContext; inputs: Record<string, PromptTemplateInputValue> } = {
    context: {
        novelLanguage: 'zh-CN',
        chapterTextBefore: '前文。\n\n\n\n前文第二段。',
        chapterTextAfter: '后文。',
        chapterOutline: '章纲',
        actOutline: '卷纲',
        instruction: '写陆昭进城。',
    },
    inputs: {
        额外信息: {
            kind: 'content', all: 'ALL', manuscript: '第 1 章\n正文', snippets: '片段', actOutlines: '', chapterOutlines: '第 2 章 细纲\n别的章纲', termIds: ['hero'],
        },
        目标字数: { kind: 'text', value: '3000' },
        启用planning: { kind: 'checkbox', checked: true },
    },
}

const EMPTY: typeof FULL = {
    context: {},
    inputs: {
        额外信息: { kind: 'content', all: '', manuscript: '', snippets: '', actOutlines: '', chapterOutlines: '', termIds: [] },
        目标字数: { kind: 'text', value: '' },
        启用planning: { kind: 'checkbox', checked: false },
    },
}

function renderEntry(texts: string[], data: typeof FULL, components: Record<string, string> = COMPONENTS) {
    return renderPromptTemplateMessages({
        texts,
        context: data.context,
        resolvers: {
            resolveInput: (name) => data.inputs[name] ?? null,
            resolveInclude: (name) => components[name.toLowerCase()] ?? null,
            resolveTextTermIds: (text) => (text.includes('陆昭') ? ['hero'] : []),
            applyTermPolicy: (ids) => [...new Set(ids)],
            resolveTermValue: (id) => (id === 'hero' ? '<Term>陆昭</Term>' : null),
        },
    })
}

describe('the format invariant on a realistic prompt', () => {
    const formattedComponents = Object.fromEntries(Object.entries(COMPONENTS).map(([name, source]) => [name, formatPromptTemplate(source)]))
    const formattedEntry = ENTRY.map(formatPromptTemplate)

    test('formatting changes the sources and is idempotent', () => {
        assert.notDeepEqual(formattedEntry, ENTRY)
        for (const source of [...formattedEntry, ...Object.values(formattedComponents)]) {
            assert.equal(formatPromptTemplate(source), source)
        }
    })

    for (const [name, data] of [['full', FULL], ['empty', EMPTY]] as const) {
        test(`rendering is the same before and after formatting (${name} data)`, () => {
            const before = renderEntry(ENTRY, data)
            assert.deepEqual(before.errors, [])
            assert.deepEqual(renderEntry(formattedEntry, data), before)
            assert.deepEqual(renderEntry(ENTRY, data, formattedComponents), before)
            assert.deepEqual(renderEntry(formattedEntry, data, formattedComponents), before)
        })
    }

    test('renders the prompt an author would expect', () => {
        assert.deepEqual(renderEntry(ENTRY, FULL).texts, [
            [
                '<YourExpertise>',
                '你是一个顶级的 AI 写作助手。请使用 zh-CN 输出。',
                '</YourExpertise>',
                '',
                '<InformationInterpreting>',
                '<Instruction>：包含关于你输出“内容”的指令。',
                '<PreviousText>: 前置叙事文本。',
                '<FollowingText>: 后续叙事文本。',
                '<DetailedOutline>：本卷/本章的细纲。',
                '</InformationInterpreting>',
                '',
                '<ResponseGuidance>',
                '<General>',
                '你应该尽量接近3000字。',
                '</General>',
                '<PlanningGuidance>',
                '先制定一个计划：',
                '```',
                '  • 关键信息',
                '      • 细节',
                '  ```',
                '</PlanningGuidance>',
                '</ResponseGuidance>',
            ].join('\n'),
            [
                '<TermKnowledge>',
                '<Term>陆昭</Term>',
                '</TermKnowledge>',
                '',
                '<AdditionalInfo>',
                '以下是作者指定需要重点关注的补充正文或摘要。',
                '',
                '第 1 章',
                '正文',
                '',
                '<Snippets>',
                '片段',
                '</Snippets>',
                '</AdditionalInfo>',
                '',
                '<DetailedOutline>',
                '<ActOutline>',
                '卷纲',
                '</ActOutline>',
                '<ChapterOutline>',
                '章纲',
                '',
                '第 2 章 细纲',
                '别的章纲',
                '</ChapterOutline>',
                '</DetailedOutline>',
                '',
                '<PreviousText>',
                '前文。',
                '',
                '前文第二段。',
                '</PreviousText>',
                '',
                '<FollowingText>',
                '后文。',
                '</FollowingText>',
                '',
                '<Instruction>',
                '写陆昭进城。',
                '</Instruction>',
                '',
                '现在，请直接切入叙事文本。',
            ].join('\n'),
        ])
        assert.deepEqual(renderEntry(ENTRY, EMPTY).texts, [
            [
                '<YourExpertise>',
                '你是一个顶级的 AI 写作助手。请使用  输出。',
                '</YourExpertise>',
                '',
                '<InformationInterpreting>',
                '<Instruction>：包含关于你输出“内容”的指令。',
                '</InformationInterpreting>',
                '',
                '<ResponseGuidance>',
                '<General>',
                '你应该尽量接近字。',
                '</General>',
                '</ResponseGuidance>',
            ].join('\n'),
            '<Instruction>\n</Instruction>\n\n现在，请直接切入叙事文本。',
        ])
    })
})
