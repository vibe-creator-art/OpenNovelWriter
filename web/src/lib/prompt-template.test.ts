import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PromptMessage } from './prompts'
import {
    collectIncludedComponentPrompts,
    countStringArgCallsFromMessages,
    extractNunjucksIncludeNamesFromText,
    extractStringArgCallsFromMessages,
} from './prompt-template'

const messages = (...contents: string[]): PromptMessage[] => contents.map((content, index) => ({ id: `m${index}`, role: 'user', content }))

test('include names come from include and from … import tags, in order, trimmed', () => {
    assert.deepEqual(
        extractNunjucksIncludeNamesFromText('{% include " A " %}text{%- from "B" import x %}{% include \'C\' %}{% include "" %}{% include name %}'),
        ['A', 'B', 'C'],
    )
})

test('include names are not read from text, comments, strings or raw blocks', () => {
    const source = [
        'include "T" and {% include',
        '{# {% include "Comment" %} #}',
        '{{ \'{% include "String" %}\' }}',
        '{% raw %}{% include "Raw" %}{% endraw %}',
        '{% verbatim %}{% include "Verbatim" %}{% endverbatim %}',
        '{% include "Real" %}',
    ].join('\n')
    assert.deepEqual(extractNunjucksIncludeNamesFromText(source), ['Real'])
})

test('include names are found in templates that do not parse', () => {
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %}{% if %}{% include "B" %}{% for %}'), ['A', 'B'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %} stray #} {% include "B" %}'), ['A', 'B'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %}{# open comment {% include "B" %}'), ['A'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %}{% raw %}{% include "B" %}'), ['A'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %}{{ "unclosed {% include "B" %}'), ['A'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A" %}{% include "B" '), ['A'])
    assert.deepEqual(extractNunjucksIncludeNamesFromText('{% include "A'), [])
})

test('input names come from inputs.name and inputs["name"] only', () => {
    const source = [
        '{{ inputs.字数 }}{{ inputs["额外 信息"].manuscript }}{% if inputs[" 开关 "] %}{% endif %}',
        '{{ x.inputs.no }}{{ inputs }}{{ inputs[name] }}{{ inputs[""] }}{{ inputs["a" ~ "b"] }}',
        'inputs.text {# inputs.comment #} {{ "inputs.string" }} {% raw %}{{ inputs.raw }}{% endraw %}',
        '{{ terms(inputs.资料) }}{% set e = inputs.字数 %}',
    ].join('\n')
    assert.deepEqual(extractStringArgCallsFromMessages(messages(source), 'input'), ['字数', '额外 信息', '开关', '资料', '字数'])
    assert.deepEqual(extractStringArgCallsFromMessages(messages('{{ inputs.a }}{% if %}', '{{ inputs.b }} {{ inputs.c'), 'input'), ['a', 'b'])
})

test('reads every message and counts repeats', () => {
    const counts = countStringArgCallsFromMessages(messages('{% include "A" %}{% include "a" %}', '{% include "A" %}{% include "B" %}'), 'include')
    assert.deepEqual([...counts], [['A', 2], ['a', 1], ['B', 1]])
})

test('collects components transitively, once each, and reports missing and cyclic ones', () => {
    const prompts: Record<string, { name: string; messages: PromptMessage[] }> = {
        outer: { name: 'Outer', messages: messages('{% include "Inner" %}{% include "Missing" %}') },
        inner: { name: 'Inner', messages: messages('{% from "outer" import x %}{% include "Leaf" %}') },
        leaf: { name: 'Leaf', messages: messages('leaf') },
    }
    const keys: string[] = []
    const result = collectIncludedComponentPrompts({
        rootMessages: messages('{% include " OUTER " %}', '{% include "leaf" %}{# {% include "Commented" %} #}'),
        resolveComponentByNameKey: (key) => {
            keys.push(key)
            return prompts[key] ?? null
        },
    })
    assert.deepEqual(result.included.map((entry) => entry.name), ['Outer', 'Inner', 'Leaf'])
    assert.deepEqual(result.invalidIncludes, ['outer', 'Missing'])
    assert.ok(keys.every((key) => key === key.trim().toLowerCase()))
})

test('stops below the depth limit', () => {
    const chain = Object.fromEntries([1, 2, 3].map((level) => [`c${level}`, { name: `C${level}`, messages: messages(`{% include "c${level + 1}" %}`) }]))
    const result = collectIncludedComponentPrompts({
        rootMessages: messages('{% include "c1" %}'),
        resolveComponentByNameKey: (key) => chain[key] ?? null,
        maxDepth: 1,
    })
    assert.deepEqual(result.included.map((entry) => entry.name), ['C1', 'C2'])
    assert.deepEqual(result.invalidIncludes, [])
})
