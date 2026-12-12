import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import nunjucks from 'nunjucks'
import { renderPromptTemplateMessages } from './prompt-template-render'
import { createTemplateEnvironment } from './prompt-template-runtime'
import type { PromptTemplateInputKind, PromptTemplateIssue } from './prompt-template-types'
import { validatePromptTemplate } from './prompt-template-validate'

type Options = {
    components?: Record<string, string>
    kinds?: Record<string, PromptTemplateInputKind>
    component?: boolean
    withoutKinds?: boolean
}

function validate(texts: string | string[], options: Options = {}) {
    return validatePromptTemplate({
        texts: [texts].flat(),
        resolveInclude: (name) => options.components?.[name.toLowerCase()] ?? null,
        ...(options.withoutKinds ? {} : { resolveInputKind: (name: string) => options.kinds?.[name] ?? null }),
        component: options.component,
    })
}

function issues(texts: string | string[], options: Options = {}) {
    return validate(texts, options).errors.map(({ type, detail }) => `${type}: ${detail}`)
}

function only(texts: string | string[], options: Options = {}) {
    const { errors } = validate(texts, options)
    assert.equal(errors.length, 1, JSON.stringify(errors))
    return errors[0]
}

const PWN = 'globalThis.__pwned = 1'
const pwned = () => (globalThis as { __pwned?: unknown }).__pwned

function assertBlocked(texts: string | string[], components: Record<string, string> = {}) {
    delete (globalThis as { __pwned?: unknown }).__pwned
    const result = renderPromptTemplateMessages({
        texts: [texts].flat(),
        context: { instruction: 'abc' },
        resolvers: {
            resolveInput: () => ({ kind: 'text', value: 'x' }),
            resolveInclude: (name) => components[name.toLowerCase()] ?? null,
        },
    })
    assert.deepEqual(result.texts, [], JSON.stringify(texts))
    assert.ok(result.errors.length > 0, JSON.stringify(texts))
    assert.equal(pwned(), undefined, JSON.stringify(texts))
    return result.errors
}

describe('security', () => {
    const payloads = [
        `{{ range.constructor("${PWN}")() }}`,
        `{{ "".constructor.constructor("${PWN}")() }}`,
        `{{ terms.constructor("${PWN}")() }}`,
        `{% set k = "constr" ~ "uctor" %}{{ ""[k][k]("${PWN}")() }}`,
        '{{ inputs["constructor"] }}',
        '{% set x = "a" %}{{ x.__proto__ }}',
        '{{ instruction.toUpperCase() }}',
        '{% set f = range %}{{ f(3) }}',
        `{{ 1 is eq("", ["constr" ~ "uctor"], ["constr" ~ "uctor"], ("${PWN}"), ()) }}`,
        String.raw`{{ a"&&Function${'`'}globalThis\x2e__pwned\x3d1${'`'}${'`'}${'`'}&&" }}`,
        `{{ 1 is "defined\\").call(context, 1) && (${PWN}) && env.getTest(\\"defined" }}`,
        `{% set "a\\", 1); ${PWN}; frame.set(\\"b" = 1 %}`,
        String.raw`{{ 1 | x"&&Function${'`'}globalThis\x2e__pwned\x3d1${'`'}${'`'}${'`'}&&" }}`,
        `{% set s = "ab" %}{{ ["x"] | groupby(s.constructor.constructor("${PWN}")) }}`,
        '{% set s = "ab" %}{{ ["x"] | groupby(s.toUpperCase) }}',
        '{{ ["x"] | select("constructor") }}',
        '{% set t = "defined" %}{{ ["x"] | reject(t) }}',
        '{{ ["x"] | select("__defineGetter__", "y") }}',
        '{{ constructor }}',
        '{{ toString }}',
        '{{ x.prototype }}',
        '{{ inputs.a["__proto__"] }}',
        '{{ __onw_clean("x") }}',
        '{{ __onw_check("x") }}',
        '{{ cycler(1) }}',
        '{{ joiner }}',
        '{{ "x" is lower(1, 2) }}',
        '{{ "x" is r/x/ }}',
        '{{ "abc" | replace(r/b/g, "x") }}',
    ]
    for (const payload of payloads) {
        test(`blocked: ${payload}`, () => {
            assertBlocked(payload)
        })
    }

    test('the same payloads are blocked inside a component, a set value, an if test, a filter argument and an imported component', () => {
        // [statements the payload needs, the payload expression]
        const expressions: Array<[string, string]> = [
            ['', `range.constructor("${PWN}")()`],
            ['', `"".constructor.constructor("${PWN}")()`],
            ['', `terms.constructor("${PWN}")()`],
            ['{% set k = "constr" ~ "uctor" %}', `""[k][k]("${PWN}")()`],
            ['', 'inputs["constructor"]'],
            ['{% set x = "a" %}', 'x.__proto__'],
            ['', 'instruction.toUpperCase()'],
            ['{% set f = range %}', 'f(3)'],
            ['', `1 is eq("", ["constr" ~ "uctor"], ["constr" ~ "uctor"], ("${PWN}"), ())`],
        ]
        const places: Array<(expression: string) => [string, Record<string, string>]> = [
            (expression) => ['{% include "evil" %}', { evil: `{{ ${expression} }}` }],
            (expression) => [`{% set y = ${expression} %}`, {}],
            (expression) => [`{% if ${expression} %}x{% endif %}`, {}],
            (expression) => [`{% if false %}{% elif ${expression} %}x{% endif %}`, {}],
            (expression) => [`{{ "a" | replace("a", ${expression}) }}`, {}],
            (expression) => [`{{ "a" if ${expression} else "b" }}`, {}],
            (expression) => [`{{ [1, ${expression}] | length }}`, {}],
            (expression) => [`{{ 1 is sameas(${expression}) }}`, {}],
            (expression) => [`{{ terms(${expression}) }}`, {}],
            (expression) => ['{% from "lib" import y %}{{ y }}', { lib: `{% set y = ${expression} %}` }],
            (expression) => ['{% from "lib" import y with context %}{{ y }}', { lib: `{% set y = ${expression} %}` }],
        ]
        for (const [statements, expression] of expressions) {
            for (const place of places) {
                const [source, components] = place(expression)
                const withStatements = Object.keys(components).length > 0
                    ? [source, Object.fromEntries(Object.entries(components).map(([name, text]) => [name, statements + text]))] as const
                    : [statements + source, components] as const
                assertBlocked(withStatements[0], withStatements[1])
            }
        }
        assertBlocked(`{% from "lib" import x as "y\\"); ${PWN}; (\\"" %}`, { lib: '{% set x = 1 %}' })
        assertBlocked(`{% from "lib" import "x\\"); ${PWN}; (\\"" %}`, { lib: '{% set x = 1 %}' })
        const [error] = assertBlocked('{% include "outer" %}', { outer: 'a\n{% include "inner" %}', inner: `\n\n{{ ${expressions[0][1]} }}` })
        assert.deepEqual(error, { type: 'forbidden_call', detail: 'range.constructor(…)', component: 'inner', line: 3 })
    })

    test('a huge range is a render error, not an allocation', () => {
        const started = Date.now()
        const errors = assertBlocked('{{ range(0, 100000000) }}')
        assert.equal(errors[0].type, 'render_error')
        assert.ok(Date.now() - started < 1000)
        assertBlocked('{{ range(0, 1, 0.000000001) | length }}')
        assertBlocked('{{ range(1001) | length }}')
    })

    test('filters that make large outputs from small inputs are limited', () => {
        for (const source of [
            '{{ "x" | center(1000000000) }}',
            '{{ "x\nx" | indent(1000000000) }}',
            '{{ [1] | batch(100000000, "x") }}',
            '{{ [1] | slice(100000000) }}',
            '{{ range(1000) | join(range(1000) | join("xxxxxxxxxxxxxxxxxxxxxx")) }}',
            `{% set a = "xxxxxxxxxx"${' | replace("", "xxxxxxxxxx")'.repeat(5)} %}{{ a | replace("", "xxxxxxxxxx") }}`,
            `{% set a = "xxxxxxxxxxxxxxxx" %}${'\n{% set a = a ~ a %}'.repeat(40)}\n{{ a }}`,
            `{% set a = "xxxxxxxxxxxxxxxx" %}${'\n{% set a = a + a %}'.repeat(40)}\n{% if a %}{% endif %}`,
            `{% set a = "xxxxxxxxxxxxxxxx" %}${'\n{% set a = a ~ a %}'.repeat(19)}\n{% set c %}${'{{ a }}'.repeat(40)}{% endset %}`,
            `{% set a = "xxxxxxxxxxxxxxxx" %}${'\n{% set a = a ~ a %}'.repeat(19)}\n${'{{ a }}'.repeat(40)}`,
        ]) {
            assert.equal(assertBlocked(source)[0].type, 'render_error', source)
        }
    })

    test('a method read from a string reaches no function: it cannot be called, printed, kept or tested, and filters refuse it', () => {
        for (const source of [
            '{{ "abc".big }}',
            '{% set f = "".big %}',
            '{% set f = ["a", ["".big]] %}',
            '{% if "".big %}{% endif %}',
            '{{ "".big | string }}',
            '{{ "a" | replace("a", "".big) }}',
            '{% set f = "".big %}{{ ["a"] | sort(false, false, f) }}',
            '{% set f = "".big %}{{ "a" | default(f) | replace("a", f) }}',
        ]) {
            assert.equal(assertBlocked(source)[0].type, 'render_error', source)
        }
    })

    test('at run time, filters refuse functions and the registries have no prototype', () => {
        const environment = createTemplateEnvironment({ getComponent: () => null, globals: { f: () => 'k' } })
        const render = (source: string) => new nunjucks.Template(source, environment, 'm').render({})
        assert.throws(() => render('{{ [1] | groupby(f) }}'), /cannot take a function/)
        assert.throws(() => render('{{ ["x"] | select("constructor") }}'), /test not found/)
        assert.throws(() => render('{{ 1 | constructor }}'), /filter not found/)
        assert.throws(() => render('{% include "constructor" %}'), /template not found/)
    })

    test('a component may be named like an Object.prototype member', () => {
        const result = renderPromptTemplateMessages({
            texts: ['{% include "constructor" %}|{% include "toString" %}'],
            context: {},
            resolvers: { resolveInput: () => null, resolveInclude: (name) => `<${name}>` },
        })
        assert.deepEqual(result, { texts: ['<constructor>|<toString>'], errors: [], warnings: [] })
    })
})

describe('validation errors', () => {
    test('syntax errors keep the Nunjucks message and line', () => {
        assert.deepEqual(only('a\n{% if x %}\n{% endfor %}', { component: true }), {
            type: 'syntax', detail: 'unknown block tag: endfor', messageIndex: 0, line: 3,
        })
        assert.equal(only('a\nb #} c').type, 'syntax')
        assert.deepEqual(only('a\n{# open'), { type: 'syntax', detail: 'expected end of comment, got end of file', messageIndex: 0, line: 2 })
        assert.deepEqual(only('a\n{% raw %}\nb'), { type: 'syntax', detail: 'expected endraw, got end of file', messageIndex: 0, line: 2 })
        assert.equal(only('{% raw %}a{%- endraw %}').type, 'syntax')
        assert.equal(only('{{ instruction').type, 'syntax')
    })

    test('a block opened in one message and closed in the next is an error in both', () => {
        const { errors } = validate(['{% if instruction %}', 'a{% endif %}'])
        assert.deepEqual(errors.map((error) => [error.type, error.messageIndex]), [['syntax', 0], ['syntax', 1]])
    })

    test('constructs outside the language are unsupported_syntax', () => {
        for (const [source, detail] of [
            ['{% for x in [1] %}{{ x }}{% endfor %}', 'for'],
            ['{% macro m() %}x{% endmacro %}', 'macro'],
            ['{% call m() %}x{% endcall %}', 'call'],
            ['{% block b %}x{% endblock %}', 'block'],
            ['{% extends "a" %}', 'extends'],
            ['{% import "a" as b %}', 'import'],
            ['{% filter upper %}x{% endfilter %}', 'filter'],
            ['{% switch instruction %}{% case "a" %}x{% endswitch %}', 'switch'],
            ['{% if instruction %}a{% elseif instruction %}b{% endif %}', 'elseif'],
            ['{% ifAsync instruction %}a{% endif %}', 'ifAsync'],
            ['{% set x = {"a": 1} %}', 'dict'],
            ['{{ range(stop=3) }}', 'keyword arguments'],
            ['{{ "abc" | truncate(length=1) }}', 'keyword arguments'],
            ['{% include "a" ignore missing %}', 'ignore missing'],
            ['{{ (1, 2) }}', 'tuple'],
            ['{% set "a" = 1 %}', 'set "a"'],
            ['{{ r/x/ }}', 'regex'],
            ['{{ 1 is upper(1, 2) }}', 'is upper(…)'],
            ['{{ 1 is foo }}', 'is foo'],
            ['{{ 1 is true }}', 'is true'],
            ['{{ ["a"] | select("bogus") }}', 'select("bogus")'],
            ['{{ ["a"] | groupby(instruction) }}', 'groupby(instruction)'],
            ['{% from "a" import x without context %}', 'without context'],
        ]) {
            const errors = validate(source, { components: { a: 'x' }, component: true }).errors.filter((error) => error.type === 'unsupported_syntax')
            assert.deepEqual(errors.map((error) => error.detail), [detail], source)
        }
    })

    test('calls, members, includes and filters', () => {
        assert.deepEqual(issues('{{ instruction.upper() }}'), ['forbidden_call: instruction.upper'])
        assert.deepEqual(issues('{% set s = "a" %}{{ s() }}'), ['forbidden_call: s'])
        assert.deepEqual(issues('{{ range }}{{ terms | length }}'), ['forbidden_call: range', 'forbidden_call: terms'])
        assert.deepEqual(issues('{% set s = "a" %}{{ s.constructor }}{{ s["prototype"] }}{{ s.__x }}'), [
            'forbidden_member: constructor', 'forbidden_member: prototype', 'forbidden_member: __x',
        ])
        assert.deepEqual(issues('{% set s = "a" %}{% set i = 0 %}{{ s[i] }}'), ['dynamic_member: s[i]'])
        assert.deepEqual(issues('{% set n = "a" %}{% include n %}'), ['dynamic_include: n'])
        assert.deepEqual(issues('{% from instruction import x %}'), ['dynamic_include: instruction'])
        assert.deepEqual(issues('{{ instruction | shout }}{{ instruction | a.b }}'), ['unknown_filter: shout', 'unknown_filter: a.b'])
    })

    test('context names and functions cannot be assigned', () => {
        assert.deepEqual(issues([
            '{% set novel = 1 %}{% set chapter, act = 1 %}{% set instruction %}x{% endset %}',
            '{% from "c" import inputs %}{% from "c" import a as terms, b as range %}',
        ], { components: { c: '{% set a = 1 %}{% set b = 1 %}' } }), [
            'reserved_name: novel', 'reserved_name: chapter', 'reserved_name: act', 'reserved_name: instruction',
            'reserved_name: inputs', 'reserved_name: terms', 'reserved_name: range',
        ])
    })

    test('names must be known: context names, functions, or set / imported where the source can see them', () => {
        assert.deepEqual(issues('{{ x }}{{ instruction }}'), ['unknown_variable: x'])
        assert.deepEqual(issues(['{{ later }}', '{% set later = 1 %}']), [])
        assert.deepEqual(issues('{% if instruction %}{% set inner = 1 %}{% endif %}{{ inner }}'), [])
        assert.deepEqual(issues('{% set captured %}x{% endset %}{{ captured }}'), [])
        assert.deepEqual(issues('{% include "c" %}', { components: { c: '{{ fromIncluder }}' } }), ['unknown_variable: fromIncluder'])
        assert.deepEqual(issues('{% set fromIncluder = 1 %}{% include "c" %}', { components: { c: '{{ fromIncluder }}' } }), [])
        assert.deepEqual(issues('{% from "c" import a, b as 别名 %}{{ a }}{{ 别名 }}', { components: { c: '{% set a = 1 %}{% set b = 2 %}' } }), [])
        assert.deepEqual(issues('{{ x.y.z }}{{ loop.index }}'), ['unknown_variable: x', 'unknown_variable: loop'])
    })

    test('a name only an included component sets is unknown in the includer, until it is imported', () => {
        const components = { c: '{% set fromComponent = 1 %}{% set other = 2 %}' }
        assert.deepEqual(issues('{% include "c" %}{{ fromComponent }}\n{{ other.x }}', { components }), [
            'unknown_variable: fromComponent', 'unknown_variable: other',
        ])
        assert.deepEqual(issues('{% from "c" import fromComponent %}{{ fromComponent }}', { components }), [])
        assert.deepEqual(issues('{% from "c" import fromComponent as mine %}{{ mine }}{{ fromComponent }}', { components }), [
            'unknown_variable: fromComponent',
        ])
    })

    test('a name is visible in the source that defines it and in every component reached from there', () => {
        const where = (texts: string[], components: Record<string, string>) =>
            validate(texts, { components }).errors.map((error) => `${error.component ?? `message ${error.messageIndex}`}: ${error.type} ${error.detail}`)
        // entry → component → component
        const chain = {
            mid: '{{ e }}{% set m = 1 %}{% include "leaf" %}{{ l }}',
            leaf: '{{ e }}{{ m }}{% set l = 1 %}{{ l }}',
        }
        assert.deepEqual(where(['{% set e = 1 %}{% include "mid" %}{{ m }}{{ l }}'], chain), [
            'message 0: unknown_variable m', 'message 0: unknown_variable l', 'mid: unknown_variable l',
        ])
        // the entry's messages are one source: a later message's set is visible to a component an earlier one includes
        assert.deepEqual(where(['{% include "c" %}', '{% set late = 1 %}{% include "c" %}'], { c: '{{ late }}' }), [])
        // a component reached from several places sees the union; a sibling sees only its own includers
        const shared = { x: '{{ a }}{{ b }}', y: '{% set b = 1 %}{% include "x" %}', z: '{{ a }}{{ b }}' }
        assert.deepEqual(where(['{% set a = 1 %}{% include "x" %}{% include "y" %}{% include "z" %}'], shared), ['z: unknown_variable b'])
        // what an import binds is visible in the importer and in the components it reaches
        const imported = { lib: '{% set v = 1 %}', user: '{{ v }}{{ alias }}' }
        assert.deepEqual(where(['{% from "lib" import v %}{% from "lib" import v as alias %}{% include "user" %}'], imported), [])
        // an imported component sees its importer's names, through another component too
        const importChain = { mid: '{% from "leaf" import w %}{% set m = w %}', leaf: '{% set w = mine ~ "!" %}' }
        assert.deepEqual(where(['{% set mine = "M" %}{% from "mid" import m %}{{ m }}'], importChain), [])
        assert.deepEqual(where(['{% from "mid" import m %}{{ m }}'], importChain), ['leaf: unknown_variable mine'])
    })

    test('a component checked on its own may use names its includers define', () => {
        assert.deepEqual(issues('{{ x }}{{ y.z }}', { component: true }), [])
        assert.deepEqual(issues('{{ x }}', { component: true, components: {} }), [])
        assert.deepEqual(issues('{{ chapter.outlin }}{{ x() }}{{ x.constructor }}', { component: true }), [
            'invalid_member: chapter.outlin', 'forbidden_call: x', 'forbidden_member: constructor',
        ])
    })

    test('members of the context objects', () => {
        assert.deepEqual(issues([
            '{{ novel.language }}{{ novel.storySoFar }}{{ novel.fullSummary }}{{ chapter.textBefore }}',
            '{{ chapter.textAfter }}{{ chapter.outline }}{{ act.outline }}{{ instruction }}',
        ]), [])
        assert.deepEqual(issues('{{ chapter.outlin }}\n{{ novel.outline }}\n{{ novel.outline.full }}\n{{ instruction.text }}\n{{ chapter.outline.length }}\n{{ act["outline"].x }}\n{{ novel[0] }}'), [
            'invalid_member: chapter.outlin', 'invalid_member: novel.outline', 'invalid_member: novel.outline',
            'invalid_member: instruction.text', 'invalid_member: chapter.outline.length', 'invalid_member: act.outline.x',
            'invalid_member: novel[0]',
        ])
        assert.deepEqual(issues('{{ novel }}{{ chapter | length }}{% set a = act %}{{ terms(inputs) }}'), [
            'object_needs_field: novel', 'object_needs_field: chapter', 'object_needs_field: act', 'object_needs_field: inputs',
        ])
    })

    test('inputs by kind', () => {
        const kinds = { 字数: 'text', flag: 'checkbox', 资料: 'content' } as const
        assert.deepEqual(issues('{{ inputs.字数 }}{{ inputs["flag"] }}{{ inputs.资料.all }}{{ inputs["资料"].chapterOutlines }}', { kinds }), [])
        assert.deepEqual(issues('{{ inputs.字数.value }}{{ inputs.flag.checked }}{{ inputs.资料.value }}{{ inputs.资料.all.x }}{{ inputs.资料.term }}', { kinds }), [
            'invalid_member: inputs.字数.value', 'invalid_member: inputs.flag.checked', 'invalid_member: inputs.资料.value',
            'invalid_member: inputs.资料.all.x', 'invalid_member: inputs.资料.term',
        ])
    })

    test('a content-selection input needs a field except as a terms() argument or a whole set value', () => {
        const kinds = { 资料: 'content' } as const
        assert.deepEqual(issues([
            '{% set e = inputs.资料 %}{% set a, b = inputs["资料"] %}{{ e.all }}{{ b.snippets }}',
            '{{ terms(inputs.资料) }}{{ terms([inputs.资料, instruction]) }}{{ terms((inputs.资料)) }}',
        ], { kinds }), [])
        assert.deepEqual(issues('{{ inputs.资料 }}\n{% set x = inputs.资料 | trim %}\n{% if inputs.资料 %}{% endif %}\n{{ inputs.资料 ~ "" }}', { kinds }), [
            'object_needs_field: inputs.资料', 'object_needs_field: inputs.资料', 'object_needs_field: inputs.资料', 'object_needs_field: inputs.资料',
        ])
    })

    test('an alias of an input is checked like the input', () => {
        const kinds = { 资料: 'content', 其他: 'content', 字数: 'text', flag: 'checkbox' } as const
        assert.deepEqual(issues('{% set e = inputs.资料 %}{{ e.snipets }}\n{% if e %}{% endif %}\n{{ e }}\n{{ e.all.x }}\n{{ e ~ "" }}\n{{ e | trim }}\n{{ terms(e | trim) }}', { kinds }), [
            'invalid_member: e.snipets', 'object_needs_field: e', 'object_needs_field: e', 'invalid_member: e.all.x',
            'object_needs_field: e', 'object_needs_field: e', 'object_needs_field: e',
        ])
        assert.deepEqual(issues('{% set e = inputs["资料"] %}{% set f = e %}{{ terms(e, [f], (e)) }}{{ e.all }}{{ f["manuscript"] }}{{ f.chapterOutlines }}', { kinds }), [])
        assert.deepEqual(issues('{% set n = inputs.字数 %}{% set on = inputs.flag %}{{ n }}{% if on %}{{ n.value }}{% endif %}{{ on.checked }}', { kinds }), [
            'invalid_member: n.value', 'invalid_member: on.checked',
        ])
        // an alias of an alias
        assert.deepEqual(issues('{% set e = inputs.资料 %}{% set f = e %}{% set g = f %}{{ g }}{{ g.snipets }}', { kinds }), [
            'object_needs_field: g', 'invalid_member: g.snipets',
        ])
        // aliases of different inputs of one kind
        assert.deepEqual(issues('{% if inputs.flag %}{% set e = inputs.资料 %}{% else %}{% set e = inputs.其他 %}{% endif %}{{ e }}', { kinds }), [
            'object_needs_field: e',
        ])
        // any other definition, inputs of different kinds, a missing input or no kinds at all: an ordinary variable
        const ordinary = [
            '{% set e = inputs.资料 %}{% set e = "s" %}{{ e }}{{ e.x }}',
            '{% set e = inputs.资料 %}{% set e = inputs.字数 %}{{ e }}{{ e.x }}',
            '{% set e = inputs.资料 %}{% set e = inputs.gone %}{{ e }}{{ e.x }}',
            '{% set e = inputs.资料 %}{% set e %}x{% endset %}{{ e }}{{ e.x }}',
            '{% set e = inputs.资料.all %}{{ e.x }}',
            '{% set e = inputs.资料 %}{% set e = f %}{% set f = e %}{{ e }}{{ f.x }}',
        ]
        for (const source of ordinary) assert.deepEqual(issues(source, { kinds }), [], source)
        assert.deepEqual(issues('{% set e = inputs.资料 %}{{ e }}{{ e.x }}', { withoutKinds: true }), [])
    })

    test('an alias is checked by the definitions the reading source can see', () => {
        const kinds = { 资料: 'content' } as const
        const where = (texts: string[], components: Record<string, string>, component?: boolean) =>
            validate(texts, { kinds, components, component }).errors.map((error) => `${error.component ?? `message ${error.messageIndex}`}: ${error.type} ${error.detail}`)
        // set in the entry, read in a component
        assert.deepEqual(where(['{% set e = inputs.资料 %}{% include "c" %}'], { c: '{{ e.snipets }}\n{{ e }}\n{{ e.all }}' }), [
            'c: invalid_member e.snipets', 'c: object_needs_field e',
        ])
        // an alias in the entry, a string in the component: the component sees both, the entry only the alias
        assert.deepEqual(where(['{% set e = inputs.资料 %}{% include "c" %}{{ e }}'], { c: '{% set e = "s" %}{{ e }}{{ e.x }}' }), [
            'message 0: object_needs_field e',
        ])
        // an alias of an alias the includer set
        assert.deepEqual(where(['{% set e = inputs.资料 %}{% include "c" %}'], { c: '{% set f = e %}{{ f.x }}' }), ['c: invalid_member f.x'])
        // a component checked on its own still checks its own aliases
        assert.deepEqual(where(['{% set e = inputs.资料 %}{{ e }}{{ x }}'], {}, true), ['message 0: object_needs_field e'])
    })

    test('an input no definition provides is a warning, read as empty, its members unchecked', () => {
        const { errors, warnings } = validate(['a', '\n{{ inputs.nope.whatever.deeper }}{{ inputs.nope }}'])
        assert.deepEqual(errors, [])
        assert.deepEqual(warnings, [{ type: 'missing_input', detail: 'nope', messageIndex: 1, line: 2 }])
    })

    test('without input kinds, a member of an input must still be a content field', () => {
        assert.deepEqual(issues('{{ inputs.a }}{{ inputs.b.all }}{{ inputs.c.value }}{{ inputs.d.all.x }}', { withoutKinds: true }), [
            'invalid_member: inputs.c.value', 'invalid_member: inputs.d.all.x',
        ])
        assert.deepEqual(validate('{{ inputs.a }}', { withoutKinds: true }).warnings, [])
    })

    test('includes: missing, cycles and depth', () => {
        assert.deepEqual(only('\n{% include "Nope" %}'), { type: 'missing_include', detail: 'Nope', messageIndex: 0, line: 2 })
        assert.deepEqual(issues('{% from "nope" import x %}{{ x }}'), ['missing_include: nope'])
        assert.deepEqual(only('{% include " A " %}', { components: { a: '{% include "b" %}', b: '\n{% include "A" %}' } }), {
            type: 'include_cycle', detail: 'A', component: 'b', line: 2,
        })
        assert.deepEqual(issues('{% include "self" %}', { components: { self: '{% include "self" %}' } }), ['include_cycle: self'])
        const chain = Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`c${level}`, level < 6 ? `{% include "c${level + 1}" %}` : 'end']))
        assert.deepEqual(only('{% include "c1" %}', { components: chain }), { type: 'include_depth_exceeded', detail: 'c6', component: 'c5', line: 1 })
        assert.deepEqual(issues('{% include "c2" %}', { components: chain }), [])
    })

    test('every error is reported in one pass, with its place', () => {
        const { errors } = validate([
            'ok\n{{ x }}\n{{ chapter.nope }}',
            '{% for a in b %}{% endfor %}\n\n{% include "comp" %}',
        ], { components: { comp: 'line 1\n{{ y | nope }}\n{{ "".constructor }}' } })
        assert.deepEqual(errors, [
            { type: 'unknown_variable', detail: 'x', messageIndex: 0, line: 2 },
            { type: 'invalid_member', detail: 'chapter.nope', messageIndex: 0, line: 3 },
            { type: 'unsupported_syntax', detail: 'for', messageIndex: 1, line: 1 },
            { type: 'unknown_filter', detail: 'nope', component: 'comp', line: 2 },
            { type: 'unknown_variable', detail: 'y', component: 'comp', line: 2 },
            { type: 'forbidden_member', detail: 'constructor', component: 'comp', line: 3 },
        ] satisfies PromptTemplateIssue[])
    })

    test('names are not checked against definitions while a source of the prompt does not parse', () => {
        assert.deepEqual(issues(['{{ fromBroken }}', '{% set fromBroken = 1 %}{% if %}']).map((issue) => issue.split(':')[0]), ['syntax'])
    })
})
