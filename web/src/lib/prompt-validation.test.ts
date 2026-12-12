import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createPromptContentSelectionInput, type PromptInputDefinition } from './prompt-inputs'
import {
    componentInputsFromUsers,
    hasPromptTemplateErrors,
    validatePromptDefinition,
    validatePromptLibrary,
    type CheckablePrompt,
    type PromptLibraryIssues,
} from './prompt-validation'

function extraInput(name = '额外信息'): PromptInputDefinition {
    const input = createPromptContentSelectionInput()
    input.name = name
    return input
}

const entry = (name: string, content: string, inputs: PromptInputDefinition[] = []): CheckablePrompt => ({
    name,
    category: 'chapter_continuation',
    messages: [{ id: `${name}-system`, role: 'system', content: 'Rules' }, { id: `${name}-user`, role: 'user', content }],
    inputs,
})
const component = (name: string, content: string, inputs: PromptInputDefinition[] = []): CheckablePrompt => ({
    name,
    category: 'component',
    messages: [{ id: `${name}-message`, role: 'assistant', content }],
    inputs,
})

function check(...prompts: CheckablePrompt[]) {
    const components = new Map<string, CheckablePrompt>()
    for (const prompt of prompts) {
        const key = prompt.name.trim().toLowerCase()
        if (prompt.category === 'component' && !components.has(key)) components.set(key, prompt)
    }
    const issues = validatePromptLibrary({
        prompts: new Map(prompts.map((prompt) => [prompt.name, prompt])),
        resolveComponent: (key) => components.get(key) ?? null,
    })
    return (name: string): PromptLibraryIssues => {
        const found = issues.get(name)
        assert.ok(found, name)
        return found
    }
}

const READS_EXTRA = 'Info:\n{{ inputs.额外信息.snippets }}'

test('an input the entry defines gives the component no issue', () => {
    const issues = check(entry('Writer', '{% include "Info" %}', [extraInput()]), component('Info', READS_EXTRA))
    assert.deepEqual(issues('Info'), {
        errors: [],
        warnings: [],
        inEntries: { errors: [], warnings: [] },
        users: ['Writer'],
        unprovidedInputs: ['额外信息'],
    })
    // On its own the component has nothing to report either.
    assert.deepEqual(validatePromptDefinition({ prompt: component('Info', READS_EXTRA), resolveComponent: () => null }), { errors: [], warnings: [] })
})

test('entries that lack the input are named on the component, once per issue', () => {
    const one = check(entry('Writer', '{% include "Info" %}'), entry('Other', '{% include "Info" %}', [extraInput()]), component('Info', READS_EXTRA))
    assert.deepEqual(one('Info').warnings, [])
    assert.deepEqual(one('Info').inEntries, {
        errors: [],
        warnings: [{ type: 'missing_input', detail: '额外信息', line: 2, entries: ['Writer'] }],
    })
    assert.deepEqual(one('Info').users, ['Writer', 'Other'])
    // The entry's own view is unchanged: it reports the input where the component reads it.
    assert.deepEqual(one('Writer').warnings, [{ type: 'missing_input', detail: '额外信息', component: 'Info', line: 2 }])

    const two = check(entry('Writer', '{% include "Info" %}'), entry('Other', '{% include "info" %}'), component('Info', READS_EXTRA))
    assert.deepEqual(two('Info').inEntries.warnings, [{ type: 'missing_input', detail: '额外信息', line: 2, entries: ['Writer', 'Other'] }])
})

test('a component reached through another component is judged by the entry above both', () => {
    const issues = check(
        entry('Writer', '{% include "Outer" %}'),
        component('Outer', 'Before\n{% include "Info" %}'),
        component('Info', READS_EXTRA),
    )
    assert.deepEqual(issues('Info').users, ['Writer'])
    assert.deepEqual(issues('Info').inEntries.warnings, [{ type: 'missing_input', detail: '额外信息', line: 2, entries: ['Writer'] }])
    assert.deepEqual(issues('Outer').inEntries, { errors: [], warnings: [] })
    assert.deepEqual(issues('Outer').users, ['Writer'])
})

test('a missing input the entry reads first still shows on the component that reads it too', () => {
    const issues = check(entry('Writer', '{{ inputs.额外信息.all }}\n{% include "Info" %}'), component('Info', READS_EXTRA))
    assert.deepEqual(issues('Writer').warnings, [{ type: 'missing_input', detail: '额外信息', messageIndex: 1, line: 1 }])
    assert.deepEqual(issues('Info').inEntries.warnings, [{ type: 'missing_input', detail: '额外信息', line: 2, entries: ['Writer'] }])
})

test('what only the entry can tell shows on the component in context, as an error', () => {
    const issues = check(
        entry('Writer', '{% include "Info" %}', [extraInput()]),
        entry('Planner', '{% set wordTarget = "2000" %}\n{% include "Info" %}', [extraInput()]),
        component('Info', '{{ inputs.额外信息.snipets }}\n{{ wordTarget }}'),
    )
    const info = issues('Info')
    assert.deepEqual(info.errors, [])
    assert.deepEqual(info.inEntries.errors, [
        { type: 'invalid_member', detail: 'inputs.额外信息.snipets', line: 1, entries: ['Writer', 'Planner'] },
        { type: 'unknown_variable', detail: 'wordTarget', line: 2, entries: ['Writer'] },
    ])
    assert.equal(hasPromptTemplateErrors(info), true)
})

test('a component no entry uses has no warning, only the inputs it leaves to its includer', () => {
    const issues = check(component('Info', `${READS_EXTRA}\n{{ inputs.Tone }}\n{% include "Words" %}`), component('Words', '{{ inputs.Count }}'))
    assert.deepEqual(issues('Info').warnings, [])
    assert.deepEqual(issues('Info').inEntries, { errors: [], warnings: [] })
    assert.deepEqual(issues('Info').users, [])
    assert.deepEqual(issues('Info').unprovidedInputs, ['额外信息', 'Tone', 'Count'])
    const defined = check(component('Info', READS_EXTRA, [extraInput()]))
    assert.deepEqual(defined('Info').unprovidedInputs, [])
})

test('a component\'s own errors show without any user, and are not repeated in context', () => {
    const alone = check(component('Loop', '{% for x in y %}{% endfor %}\n{{ chapter.outlin }}'))
    assert.deepEqual(alone('Loop').errors.map((issue) => [issue.type, issue.detail, issue.line]), [
        ['unsupported_syntax', 'for', 1],
        ['invalid_member', 'chapter.outlin', 2],
    ])
    assert.equal(hasPromptTemplateErrors(alone('Loop')), true)

    const used = check(entry('Writer', '{% include "Loop" %}'), component('Loop', '{{ chapter.outlin }}'))
    assert.deepEqual(used('Loop').errors.map((issue) => issue.type), ['invalid_member'])
    assert.deepEqual(used('Loop').inEntries, { errors: [], warnings: [] })
    assert.deepEqual(used('Writer').errors, [{ type: 'invalid_member', detail: 'chapter.outlin', component: 'Loop', line: 1 }])
})

test('a component\'s input list counts an input as missing only where an entry using it lacks it', () => {
    const reads = 'A: {{ inputs.额外信息.snippets }}\nB: {{ inputs.语气 }}\nAgain: {{ inputs.语气 }}'
    const tone = extraInput('语气')
    tone.type = 'custom'

    // Every entry defines both: nothing is missing, both are left to the entries.
    const defined = check(entry('Writer', '{% include "Info" %}', [extraInput(), tone]), component('Info', reads))
    assert.deepEqual(componentInputsFromUsers(defined('Info')), { missing: [], rest: ['额外信息', '语气'] })

    // One entry lacks one of them, another lacks both: each input names the entries that lack it.
    const lacking = check(
        entry('Writer', '{% include "Info" %}', [extraInput()]),
        entry('Planner', '{% include "Info" %}'),
        entry('Editor', '{% include "Info" %}', [extraInput(), tone]),
        component('Info', reads)
    )
    assert.deepEqual(componentInputsFromUsers(lacking('Info')), {
        missing: [{ name: '额外信息', entries: ['Planner'] }, { name: '语气', entries: ['Writer', 'Planner'] }],
        rest: [],
    })

    // No entry uses it: nothing is missing, whatever it reads.
    assert.deepEqual(componentInputsFromUsers(check(component('Info', reads))('Info')), { missing: [], rest: ['额外信息', '语气'] })

    // An input the component defines itself is its own, not one left to the entries.
    const own = check(entry('Writer', '{% include "Info" %}'), component('Info', reads, [extraInput(), tone]))
    assert.deepEqual(componentInputsFromUsers(own('Info')), { missing: [], rest: [] })

    // An entry has none of this.
    assert.deepEqual(componentInputsFromUsers(lacking('Planner')), { missing: [], rest: [] })
})
