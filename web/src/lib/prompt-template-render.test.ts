import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { formatPromptTemplate } from './prompt-template-format'
import { renderPromptTemplateMessages } from './prompt-template-render'
import type {
    PromptTemplateInputValue,
    PromptTemplateRenderContext,
    PromptTemplateRenderResolvers,
    PromptTemplateRenderResult,
} from './prompt-template-types'

const INPUTS: Record<string, PromptTemplateInputValue> = {
    a: { kind: 'checkbox', checked: true },
    b: { kind: 'checkbox', checked: false },
    v: { kind: 'text', value: 'V' },
    e: { kind: 'text', value: '' },
    w: { kind: 'text', value: ' \n\t ' },
    m: { kind: 'text', value: 'L1\nL2' },
    nl: { kind: 'text', value: '\n\nV\n' },
    gap: { kind: 'text', value: 'P\n\n\n\nQ' },
    ind: { kind: 'text', value: ' \n\n  I1 \n\n    I2\t\n \n' },
}

const COMPONENTS: Record<string, string> = {
    none: '{# renders nothing #}\n{% if b %}\nB\n{% endif %}',
    one: 'c',
    trailing: 'c\n\n\n',
    lines: '\n\n  c1\n\n\n  c2\n\n',
}

// The variables the whitespace rows use, set in a message of their own.
const PRELUDE = Object.keys(INPUTS).map((name) => `{% set ${name} = inputs.${name} %}`).join('\n')

const resolvers: PromptTemplateRenderResolvers = {
    resolveInput: (name) => INPUTS[name] ?? null,
    resolveInclude: (name) => COMPONENTS[name.toLowerCase()] ?? null,
}

function renderTexts(texts: string[], context: PromptTemplateRenderContext = {}, overrides: Partial<PromptTemplateRenderResolvers> = {}) {
    return renderPromptTemplateMessages({ texts, context, resolvers: { ...resolvers, ...overrides } })
}

function renderRow(template: string) {
    const result = renderTexts([PRELUDE, template])
    assert.deepEqual(result.errors, [])
    assert.deepEqual(result.warnings, [])
    assert.equal(result.texts[0], '')
    return result.texts[1]
}

// [what, template, → expected]; '·' is an empty output.
const WHITESPACE: Array<[string, string, string]> = [
    ['if taken', 'X\n{% if a %}\nA\n{% endif %}\nY', 'X\nA\nY'],
    ['if not taken', 'X\n{% if b %}\nA\n{% endif %}\nY', 'X\nY'],
    ['elif taken', '{% if b %}\nB\n{% elif a %}\nA\n{% else %}\nE\n{% endif %}', 'A'],
    ['else taken', 'X\n{% if b %}\nB\n{% elif b %}\nC\n{% else %}\nE\n{% endif %}\nY', 'X\nE\nY'],
    ['nested', 'X\n{% if a %}\n{% if b %}\nB\n{% else %}\nNB\n{% endif %}\nA\n{% endif %}\nY', 'X\nNB\nA\nY'],
    ['nested, outer not taken', 'X\n{% if b %}\n{% if a %}\nA\n{% endif %}\n{% endif %}\nY', 'X\nY'],
    ['body on the if line, taken', 'X\n{% if a %}A\n{% endif %}\nY', 'X\nA\nY'],
    ['body on the if line, not taken', 'X\n{% if b %}A\n{% endif %}\nY', 'X\nY'],
    ['body on the endif line, taken', 'X\n{% if a %}\nA{% endif %}\nY', 'X\nA\nY'],
    ['a line whose tags render nothing goes, even with text in a skipped branch', 'X\n{% if b %}A{% endif %}\nY', 'X\nY'],
    ['the same, taken', 'X\n{% if a %}A{% endif %}\nY', 'X\nA\nY'],
    ['empty values and a skipped branch on one line', 'X\n {{ e }} {% if b %}A{% endif %} {{ w }} {# c #}\nY', 'X\nY'],
    ['text before a skipped branch stays', 'X\n前{% if b %}A{% endif %}\nY', 'X\n前\nY'],
    ['text after a skipped branch stays', 'X\n{% if b %}A{% endif %}后\nY', 'X\n后\nY'],
    ['else on a line with text', 'X\n{% if b %}B{% else %}E{% endif %}\nY', 'X\nE\nY'],
    ['branch opening after text, closing on a later line, not taken', 'X\n前{% if b %}A\nB{% endif %}\nY', 'X\n前\nY'],
    ['branch opening after text, closing on a later line, taken', 'X\n前{% if a %}A\nB{% endif %}\nY', 'X\n前A\nB\nY'],
    ['branch closing before text, not taken', 'X\n{% if b %}A\nB{% endif %}后\nY', 'X\n后\nY'],
    ['branch closing before text, taken', 'X\n{% if a %}A\nB{% endif %}后\nY', 'X\nA\nB后\nY'],
    ['branch with text on both ends, not taken', 'X\n前{% if b %}\nA\n\nB\n{% endif %}后\nY', 'X\n前后\nY'],
    ['branch with text on both ends, taken', 'X\n前{% if a %}\nA\n{% endif %}后\nY', 'X\n前\nA\n后\nY'],
    ['else opening after text', 'X\n{% if b %}\nB\n{% else %}E\n{% endif %}\nY', 'X\nE\nY'],
    ['elif opening after text, skipped', 'X\n{% if a %}\nA\n{% elif b %}B\n{% endif %}\nY', 'X\nA\nY'],
    ['set on a line with text', 'X\n前{% set s = "S" %}\n{{ s }}{% set t = "" %}\nY{{ t }}', 'X\n前\nS\nY'],
    ['capture opening and closing next to text', 'X\n前{% set c %}A\n\nB{% endset %}后\n[{{ c }}]', 'X\n前后\n[A\n\nB]'],
    ['an include of nothing next to a skipped branch', 'X\n{% include "none" %}{% if b %}B{% endif %}\nY', 'X\nY'],
    ['author blank lines stay between tag lines', 'X\n{% if a %}\n\n{% endif %}\nY', 'X\n\nY'],
    ['inline if', 'X {% if a %}A{% endif %} Y', 'X A Y'],
    ['inline if, not taken', 'X {% if b %}A{% endif %} Y', 'X  Y'],
    ['old idiom, taken', 'X\n{% if a %}\n\n<T>\n{{ v }}\n</T>\n{% endif %}\n\nY', 'X\n\n<T>\nV\n</T>\n\nY'],
    ['old idiom, not taken', 'X\n{% if b %}\n\n<T>\n{{ v }}\n</T>\n{% endif %}\n\nY', 'X\n\nY'],
    ['empty value line', 'X\n{{ e }}\nY', 'X\nY'],
    ['whitespace value line', 'X\n{{ w }}\nY', 'X\nY'],
    ['value line', 'X\n{{ v }}\nY', 'X\nV\nY'],
    ['multi-line value line', 'X\n{{ m }}\nY', 'X\nL1\nL2\nY'],
    ['a value loses its leading blank lines and trailing whitespace', 'X\n{{ nl }}\nY', 'X\nV\nY'],
    ['a value keeps the indentation of its first line and its inside', 'X\n{{ ind }}\nY', 'X\n  I1 \n\n    I2\nY'],
    ['a whitespace-only value is empty and falsy', '{% if w %}yes{% else %}no{% endif %}|{{ w | length }}', 'no|0'],
    ['a value is inserted as it is after text', 'X\n[{{ ind }}]\nY', 'X\n[  I1 \n\n    I2]\nY'],
    ['two empty values', 'X\n{{ e }}{{ w }}\nY', 'X\nY'],
    ['an empty and a full value', 'X\n{{ e }} {{ v }}\nY', 'X\n V\nY'],
    ['empty value next to text', 'X\n[{{ e }}]\nY', 'X\n[]\nY'],
    ['include of nothing', 'X\n{% include "none" %}\nY', 'X\nY'],
    ['include of something', 'X\n{% include "one" %}\nY', 'X\nc\nY'],
    ['include ending in newlines', 'X\n{% include "trailing" %}\nY', 'X\nc\nY'],
    ['include with blank lines around and inside', 'X\n{% include "lines" %}\nY', 'X\nc1\n\nc2\nY'],
    ['adjacent includes', 'X\n{% include "one" %}\n{% include "trailing" %}\n{% include "none" %}\n{% include "one" %}\nY', 'X\nc\nc\nc\nY'],
    ['inline include', 'X {% include "trailing" %} Y', 'X c Y'],
    ['inline include of nothing', 'X {% include "none" %} Y', 'X  Y'],
    ['include in an if', 'X\n{% if a %}\n\t{% include "trailing" %}\n{% endif %}\nY', 'X\nc\nY'],
    ['indented text', '\tX\n    Y  \n\t\tZ\t', 'X\nY\nZ'],
    ['indented tags and body', 'X\n\t{% if a %}\n\t\tA {{ v }}\n\t{% endif %}\nY', 'X\nA V\nY'],
    ['inner whitespace stays', 'X  Y\tZ', 'X  Y\tZ'],
    ['tag lines with trailing spaces', 'X\n{% if a %}   \nA\n  {% endif %}  \nY', 'X\nA\nY'],
    ['code fence', 'X\n```md\n\tcode\n  {{ v }}  \n```\nY', 'X\n```md\n\tcode\n  V  \n```\nY'],
    ['tilde fence, closed by a longer one', 'X\n~~~\n  a\n````\n  b\n~~~~\n  Y', 'X\n~~~\n  a\n````\n  b\n~~~~\nY'],
    ['fence inside an if', 'X\n{% if a %}\n  ```\n    {% if a %}\n  in\n    {% endif %}\n  ```\n{% endif %}\nY', 'X\n```\n  in\n  ```\nY'],
    ['raw block', 'X\n{% raw %}\n\t{{ v }}\n  {% if %}\n{% endraw %}\nY', 'X\n\t{{ v }}\n  {% if %}\nY'],
    ['inline raw', 'X {% raw %} {{ v }} {% endraw %} Y', 'X  {{ v }}  Y'],
    ['set line', 'X\n{% set s = "S" %}\nY{{ s }}', 'X\nYS'],
    ['capture', 'X\n{% set c %}\n\tfoo\n\n\n\n\tbar  \n{% endset %}\n[{{ c }}]\nY', 'X\n[foo\n\nbar]\nY'],
    ['capture of nothing is falsy', '{% set c %}\n\t{% if b %}B{% endif %}\n{{ e }}\n{{ w }}\n{% endset %}\n{% if c %}yes{% else %}no{% endif %}|{{ c | length }}', 'no|0'],
    ['capture length', '{% set c %}\n  ab  \n{% endset %}\n{{ c | length }}', '2'],
    ['capture with an include', '{% set c %}\n{% include "lines" %}\n{% endset %}\n[{{ c }}]', '[c1\n\nc2]'],
    ['nested captures', '{% set c %}\n{% set d %}\n x \n{% endset %}\n[{{ d }}]\n{% endset %}\n{{ c }}', '[x]'],
    ['multi-line tag', 'X\n{% if a\n   and a %}\nA\n{% endif %}\nY', 'X\nA\nY'],
    ['multi-line variable', 'X\n{{\n  v\n}}\nY', 'X\nV\nY'],
    ['multi-line comment', 'X\n{# a\nb\n#}\nY', 'X\nY'],
    ['comment alone', 'X\n{# #}\nY', 'X\nY'],
    ['comment before text', 'X\n{# c #} T\nY', 'X\n T\nY'],
    ['minus on tag-only lines, taken', 'X\n{%- if a -%}\nA\n{%- endif -%}\nY', 'X\nA\nY'],
    ['minus on tag-only lines, not taken', 'X\n{%- if b -%}\nA\n{%- endif -%}\nY', 'X\nY'],
    ['minus on a value line', 'X\n{{- v -}}\nY', 'X\nV\nY'],
    ['inline minus on a value', 'X {{- v -}} Y', 'XVY'],
    ['inline minus on tags', 'X {%- if a -%} A {%- endif %}', 'XA'],
    ['message is trimmed', '\n\n  X  \n\n', 'X'],
    ['blank source lines collapse', 'X\n\n\n\nY', 'X\n\nY'],
    ['whitespace-only source line', 'X\n\t\nY', 'X\n\nY'],
    ['blank lines in a value collapse', 'X\n{{ gap }}\nY', 'X\nP\n\nQ\nY'],
    ['empty message', '{% if b %}\nx\n{% endif %}', '·'],
]

describe('whitespace', () => {
    for (const [what, template, expected] of WHITESPACE) {
        test(`${what}: ${JSON.stringify(template)} → ${JSON.stringify(expected)}`, () => {
            assert.equal(renderRow(template), expected === '·' ? '' : expected)
        })
    }

    test('the format invariant holds on every row', () => {
        for (const [, template] of WHITESPACE) {
            const formatted = formatPromptTemplate(template)
            assert.deepEqual(renderTexts([PRELUDE, formatted]), renderTexts([PRELUDE, template]), template)
            assert.equal(formatPromptTemplate(formatted), formatted, template)
        }
    })

    test('a set in one message can be read in a later one', () => {
        assert.deepEqual(renderTexts(['{% set s = "S" %}', '{{ s }}', '{{ s }}{{ s }}']).texts, ['', 'S', 'SS'])
    })

    test('a block opened in one message cannot be closed in the next', () => {
        const result = renderTexts(['{% if true %}', 'a{% endif %}'])
        assert.deepEqual(result.texts, [])
        assert.deepEqual(result.errors.map((error) => error.type), ['syntax', 'syntax'])
    })

    test('text that contains the private-use characters the engine works with stays as it is', () => {
        const odd = ''
        const result = renderTexts([`${odd}\n{{ instruction }}\n{% include "odd" %}`], { instruction: `${odd}` }, {
            resolveInclude: () => `${odd}`,
        })
        assert.deepEqual(result.texts, [`${odd}\n${odd}\n${odd}`])
    })
})

describe('names and data', () => {
    const context: Required<PromptTemplateRenderContext> = {
        novelLanguage: 'zh-CN',
        novelStorySoFar: 'SO_FAR',
        novelFullSummary: 'FULL',
        chapterTextBefore: 'BEFORE',
        chapterTextAfter: 'AFTER',
        chapterOutline: 'CHAPTER_OUTLINE',
        actOutline: 'ACT_OUTLINE',
        instruction: 'INSTRUCTION',
    }
    const rows: Array<[string, string]> = [
        ['novel.language', 'zh-CN'],
        ['novel.storySoFar', 'SO_FAR'],
        ['novel["fullSummary"]', 'FULL'],
        ['chapter.textBefore', 'BEFORE'],
        ['chapter.textAfter', 'AFTER'],
        ['chapter.outline', 'CHAPTER_OUTLINE'],
        ['act.outline', 'ACT_OUTLINE'],
        ['instruction', 'INSTRUCTION'],
        ['range(3) | join(",")', '0,1,2'],
        ['range(1, 8, 3) | join(",")', '1,4,7'],
        ['range(5, 0, -2) | join(",")', '5,3,1'],
        ['range(1000) | length', '1000'],
    ]
    for (const [expression, expected] of rows) {
        test(`{{ ${expression} }} → ${expected}`, () => {
            assert.deepEqual(renderTexts([`{{ ${expression} }}`], context), { texts: [expected], errors: [], warnings: [] })
        })
    }

    test('every context string is empty when nothing is passed', () => {
        const source = '{{ novel.language }}{{ novel.storySoFar }}{{ novel.fullSummary }}{{ chapter.textBefore }}{{ chapter.textAfter }}{{ chapter.outline }}{{ act.outline }}{{ instruction }}'
        assert.deepEqual(renderTexts([source], { chapterOutline: null }).texts, [''])
        assert.deepEqual(renderTexts(['{% if chapter.outline %}yes{% else %}no{% endif %}']).texts, ['no'])
    })

    test('inputs by kind', () => {
        const content: PromptTemplateInputValue = {
            kind: 'content', all: 'ALL', manuscript: 'MS', snippets: 'SN', actOutlines: 'AO', chapterOutlines: 'CO', termIds: [],
        }
        const kinds: Record<string, PromptTemplateInputValue> = {
            字数: { kind: 'text', value: '3000' },
            开关: { kind: 'checkbox', checked: true },
            关: { kind: 'checkbox', checked: false },
            资料: content,
        }
        const result = renderTexts([
            '{{ inputs.字数 }}|{{ inputs["字数"] | int + 1 }}|{{ inputs.开关 }}|{% if inputs.关 %}on{% else %}off{% endif %}',
            '{{ inputs.资料.all }}|{{ inputs.资料.manuscript }}|{{ inputs.资料.snippets }}|{{ inputs.资料.actOutlines }}|{{ inputs["资料"].chapterOutlines }}',
            '{% set r = inputs.资料 %}{% set s = r %}{{ r.all }}|{{ s.manuscript }}',
        ], {}, { resolveInput: (name) => kinds[name] ?? null })
        assert.deepEqual(result, { texts: ['3000|3001|true|off', 'ALL|MS|SN|AO|CO', 'ALL|MS'], errors: [], warnings: [] })
    })

    test('a content selection printed through a name validation cannot pin down prints as .all', () => {
        const result = renderTexts(['{% if inputs.开 %}{% set r = inputs.资料 %}{% else %}{% set r = "none" %}{% endif %}{{ r }}|{{ r ~ "!" }}'], {}, {
            resolveInput: (name) => (name === '开'
                ? { kind: 'checkbox', checked: true }
                : { kind: 'content', all: 'ALL', manuscript: '', snippets: '', actOutlines: '', chapterOutlines: '', termIds: [] }),
        })
        assert.deepEqual(result, { texts: ['ALL|ALL!'], errors: [], warnings: [] })
    })

    test('every string value loses its leading blank lines and trailing whitespace; a blank one is empty', () => {
        const wrapped = '{% if instruction %}<T>\n{{ instruction }}\n</T>{% endif %}'
        assert.deepEqual(renderTexts([wrapped], { instruction: ' \n ' }).texts, [''])
        assert.deepEqual(renderTexts([wrapped], { instruction: '\n \n  first \n\n  second\t\n\n' }).texts, ['<T>\n  first \n\n  second\n</T>'])
        const context: Required<PromptTemplateRenderContext> = {
            novelLanguage: ' ', novelStorySoFar: '\n', novelFullSummary: '\t\n', chapterTextBefore: '\n\nB\n',
            chapterTextAfter: ' A ', chapterOutline: '\r', actOutline: '\n\n', instruction: '',
        }
        const fields = '{{ novel.language }}|{{ novel.storySoFar }}|{{ novel.fullSummary }}|{{ chapter.textBefore }}|{{ chapter.textAfter }}|{{ chapter.outline }}|{{ act.outline }}'
        assert.deepEqual(renderTexts([fields], context).texts, ['|||B| A||'])
        const content: PromptTemplateInputValue = {
            kind: 'content', all: ' \n ', manuscript: '\n\nM\n\n', snippets: '\t', actOutlines: '\n  AO\n', chapterOutlines: '', termIds: [],
        }
        const inputs: Record<string, PromptTemplateInputValue> = { 资料: content, 字数: { kind: 'text', value: '\n 3000 \n' } }
        const result = renderTexts(['{% set r = inputs.资料 %}{% if r.all %}all{% endif %}|{{ r.manuscript }}|{{ r.snippets }}|{{ r.actOutlines }}|{{ inputs.字数 }}'], {}, {
            resolveInput: (name) => inputs[name] ?? null,
        })
        assert.deepEqual(result.texts, ['|M||  AO| 3000'])
    })

    test('an input with no definition reads as empty and warns once', () => {
        const result = renderTexts(['[{{ inputs.gone }}]', '{% if inputs.gone.all %}x{% endif %}[{{ inputs.gone }}]'], {}, { resolveInput: () => null })
        assert.deepEqual(result, {
            texts: ['[]', '[]'],
            errors: [],
            warnings: [{ type: 'missing_input', detail: 'gone', messageIndex: 0, line: 1 }],
        })
    })

    test('inputs are looked up once each, across the entry and its components', () => {
        const asked: string[] = []
        renderTexts(['{{ inputs.a }}{{ inputs["a"] }}{% include "c" %}'], {}, {
            resolveInput: (name) => {
                asked.push(name)
                return { kind: 'text', value: name }
            },
            resolveInclude: () => '{{ inputs.b }}',
        })
        assert.deepEqual(asked.sort(), ['a', 'b'])
    })

    test('a component reads the includer\'s sets and data; the includer reads the component\'s sets only through from … import', () => {
        const result = renderTexts(['{% set who = "W" %}{% include " Part " %}|{% from "part" import fromPart as alias %}{{ alias }}'], { instruction: 'I' }, {
            resolveInclude: (name) => (name === 'Part' || name === 'part' ? '{{ who }}{{ instruction }}{% set fromPart = "P" %}' : null),
        })
        assert.deepEqual(result, { texts: ['WI|P'], errors: [], warnings: [] })
    })

    test('an imported component sees what its importer has set, as an included one does, and keeps its own sets', () => {
        const run = (entry: string, components: Record<string, string>) =>
            renderTexts([entry], {}, { resolveInclude: (name) => components[name] ?? null })
        const lib = { c: '{% set w = mine ~ "!" %}' }
        assert.deepEqual(run('{% set mine = "M" %}{% from "c" import w %}{{ w }}', lib).texts, ['M!'])
        assert.deepEqual(run('{% set mine = "M" %}{% from "c" import w with context %}{{ w }}', lib).texts, ['M!'])
        const overwriting = { c: '{% set mine = "X" %}{% set w = mine ~ "!" %}' }
        assert.deepEqual(run('{% set mine = "M" %}{% from "c" import w %}{{ w }}|{{ mine }}', overwriting).texts, ['X!|M'])
        assert.deepEqual(run('{% set mine = "M" %}{% include "c" %}{{ mine }}', overwriting).texts, ['M'])
        const chain = {
            mid: '{% set b = "B" %}{% from "leaf" import l %}{% set m = a ~ b ~ l %}{% include "leaf" %}',
            leaf: '{% set l = a ~ b ~ "L" %}[{{ a }}{{ b }}]',
        }
        assert.deepEqual(run('{% set a = "A" %}{% from "mid" import m %}{{ m }}|{% include "mid" %}', chain).texts, ['ABABL|[AB]'])
    })

    test('includes are found by trimmed name, case-insensitively, and the resolver gets the trimmed spelling', () => {
        const asked: string[] = []
        const result = renderTexts(['{% include "  Part  " %}{% include "PART" %}'], {}, {
            resolveInclude: (name) => {
                asked.push(name)
                return 'p'
            },
        })
        assert.deepEqual(result.texts, ['pp'])
        assert.deepEqual(asked, ['Part'])
    })

    test('a component rendered on its own may use names its includers define', () => {
        const result = renderPromptTemplateMessages({
            texts: ['[{{ fromIncluder }}]'],
            context: {},
            resolvers,
            options: { component: true },
        })
        assert.deepEqual(result, { texts: ['[]'], errors: [], warnings: [] })
    })
})

describe('terms()', () => {
    const blocks: Record<string, string> = { hero: 'HERO', city: 'CITY', always: 'ALWAYS', picked: 'PICKED', hidden: 'HIDDEN' }
    const names: Record<string, string> = { 陆昭: 'hero', 雁回城: 'city', 隐者: 'hidden' }
    const termResolvers: Partial<PromptTemplateRenderResolvers> = {
        resolveTextTermIds: (text) => Object.entries(names).filter(([name]) => text.includes(name)).map(([, id]) => id),
        applyTermPolicy: (ids) => [...ids.filter((id) => id !== 'hidden'), ...(ids.includes('always') ? [] : ['always'])],
        resolveTermValue: (id) => blocks[id],
        resolveInput: (name) => (name === '资料'
            ? { kind: 'content', all: '', manuscript: '陆昭', snippets: '', actOutlines: '', chapterOutlines: '', termIds: ['picked', 'hero'] }
            : null),
    }
    const run = (source: string, context: PromptTemplateRenderContext = {}) => {
        const result = renderTexts([source], context, termResolvers)
        assert.deepEqual(result.errors, [])
        return result.texts[0]
    }

    test('detects terms in strings, keeps first-seen order, dedups across arguments and applies the policy', () => {
        assert.equal(run('{{ terms(instruction, chapter.outline, "陆昭") }}', { instruction: '雁回城', chapterOutline: '陆昭与隐者' }), 'CITY\n\nHERO\n\nALWAYS')
    })

    test('with nothing to detect it still returns the always-included terms', () => {
        assert.equal(run('{{ terms() }}'), 'ALWAYS')
        assert.equal(run('{{ terms("", instruction, 3, true) }}'), 'ALWAYS')
    })

    test('a content-selection input contributes its picked terms, not the terms its text mentions', () => {
        assert.equal(run('{{ terms(inputs.资料) }}'), 'PICKED\n\nHERO\n\nALWAYS')
        assert.equal(run('{% set r = inputs.资料 %}{{ terms([r, ["雁回城"]], r.manuscript) }}'), 'PICKED\n\nHERO\n\nCITY\n\nALWAYS')
        assert.equal(run('{{ terms(inputs.资料.manuscript) }}'), 'HERO\n\nALWAYS')
    })

    test('reads captured text, and its result can be tested and measured', () => {
        assert.equal(run('{% set c %}\n陆昭\n{% endset %}\n{% set k = terms(c) %}\n{% if k %}{{ k | length }}{% endif %}'), String('HERO\n\nALWAYS'.length))
    })

    test('each term block loses its leading blank lines and trailing whitespace; a blank one is left out', () => {
        const values: Record<string, string> = { hero: '\n \n  HERO \n\n', city: ' \n\t', always: 'ALWAYS\n' }
        const result = renderTexts(['[{{ terms("陆昭", "雁回城") }}]'], {}, { ...termResolvers, resolveTermValue: (id) => values[id] })
        assert.deepEqual(result.texts, ['[  HERO\n\nALWAYS]'])
    })

    test('without term resolvers it returns nothing', () => {
        assert.deepEqual(renderTexts(['[{{ terms("陆昭") }}]']).texts, ['[]'])
    })
})

describe('render errors', () => {
    const only = (result: PromptTemplateRenderResult) => {
        assert.deepEqual(result.texts, [])
        assert.equal(result.errors.length, 1, JSON.stringify(result.errors))
        return result.errors[0]
    }

    test('carry the message and line of the failing statement', () => {
        assert.deepEqual(only(renderTexts(['a', 'x\n\n{{ range(2000) | length }}'])), {
            type: 'render_error', detail: 'range() makes at most 1000 numbers', messageIndex: 1, line: 3,
        })
        assert.deepEqual(only(renderTexts(['a\n{% set n = 5 %}\n{{ n | join(",") }}'])), {
            type: 'render_error', detail: 'arr.join is not a function', messageIndex: 0, line: 3,
        })
        assert.deepEqual(only(renderTexts(['a', 'b', '{% if "a" in 5 %}{% endif %}'])).messageIndex, 2)
    })

    test('in a component, carry the component and its line', () => {
        const result = renderTexts(['x\n{% include "outer" %}'], {}, {
            resolveInclude: (name) => (name === 'outer' ? 'o\n{% include "Inner" %}' : 'i\ni\n{{ [1] | batch(5000) }}'),
        })
        assert.deepEqual(only(result), { type: 'render_error', detail: 'The batch filter makes at most 1000 groups', component: 'Inner', line: 3 })
    })

    test('importing a name the component does not set is located', () => {
        const components = { lib: '{% if false %}\n{% set later = 1 %}\n{% endif %}', outer: 'o\n\n{%- from "lib" import later %}' }
        assert.deepEqual(only(renderTexts(['a', 'b\n\n{% from "lib" import later %}{{ later }}'], {}, { resolveInclude: (name) => components[name as 'lib'] })), {
            type: 'render_error', detail: 'cannot import \'later\'', messageIndex: 1, line: 3,
        })
        assert.deepEqual(only(renderTexts(['{% include "outer" %}'], {}, { resolveInclude: (name) => components[name as 'lib' | 'outer'] })), {
            type: 'render_error', detail: 'cannot import \'later\'', component: 'outer', line: 3,
        })
        assert.deepEqual(renderTexts(['a {%- from "lib" import x %} b'], {}, { resolveInclude: () => '{% set x = 1 %}' }).texts, ['a b'])
    })

    test('an error after an include or an import is not put in the component', () => {
        const components: Record<string, string> = { one: '\n\n{{ "c" }}', lib: '{% set y = 1 %}' }
        const run = (texts: string[]) => only(renderTexts(texts, {}, { resolveInclude: (name) => components[name] }))
        assert.deepEqual(run(['x\n{% include "one" %}\n\n{{ range(5000) }}']), {
            type: 'render_error', detail: 'range() makes at most 1000 numbers', messageIndex: 0, line: 4,
        })
        assert.deepEqual(run(['x\n{% include "one" %}', 'a\n\n{{ [1] | batch(5000) }}']), {
            type: 'render_error', detail: 'The batch filter makes at most 1000 groups', messageIndex: 1, line: 3,
        })
        assert.deepEqual(run(['{% from "lib" import y %}\n\n{% if range(5000) %}{% endif %}']), {
            type: 'render_error', detail: 'range() makes at most 1000 numbers', messageIndex: 0, line: 3,
        })
    })

    test('a filter error in a capture or an if test is located', () => {
        assert.deepEqual(only(renderTexts(['{% set c %}\n\n{{ "x" | center(20000000) }}\n{% endset %}'])).line, 3)
        assert.deepEqual(only(renderTexts(['\n{% if [1] | slice(2000) %}{% endif %}'])).line, 2)
    })
})
