import assert from 'node:assert/strict'
import { test } from 'node:test'

import { flattenIncludesInText } from './prompt-bundle'
import { renderPromptTemplateMessages } from './prompt-template-render'

const components: Record<string, string> = {
    outline: '\n{% if novel.storySoFar %}\n<Outline>\n{{ novel.storySoFar }}\n</Outline>\n{% endif %}\n\n',
    style: 'Style\n{% include "Outline" %}',
    words: '{% set wordTarget = "2000" %}',
}
const resolveInclude = (name: string) => components[name.trim().toLowerCase()] ?? null

test('flattening writes each include as the component text and renders the same messages', () => {
    const source = 'Intro\n\n{% include "Style" %}\n\nEnd'
    const flattened = flattenIncludesInText({ text: source, resolveInclude })
    assert.deepEqual([flattened.missing, flattened.cycles, flattened.imports, flattened.depthExceeded], [[], [], [], false])
    assert.doesNotMatch(flattened.text, /include/)
    for (const storySoFar of ['', 'So far.']) {
        const render = (text: string) => renderPromptTemplateMessages({
            texts: [text],
            context: { novelStorySoFar: storySoFar },
            resolvers: { resolveInput: () => null, resolveInclude },
        })
        assert.deepEqual(render(flattened.text), render(source), storySoFar)
    }
})

test('flattening reads only tags, and reports what it cannot write in place', () => {
    const quoted = flattenIncludesInText({
        text: '{# {% include "Style" %} #}{% raw %}{% include "Style" %}{% endraw %}{{ "{% include \\"Style\\" %}" }}',
        resolveInclude,
    })
    assert.equal(quoted.text, '{# {% include "Style" %} #}{% raw %}{% include "Style" %}{% endraw %}{{ "{% include \\"Style\\" %}" }}')
    const imported = flattenIncludesInText({ text: '{% from "Words" import wordTarget %}{{ wordTarget }}', resolveInclude })
    assert.deepEqual(imported.imports, ['Words'])
    assert.deepEqual(flattenIncludesInText({ text: '{% include "Nope" %}', resolveInclude }).missing, ['Nope'])
})
