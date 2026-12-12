const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./agent/tools/test-harness.cjs')

const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })
const { createPromptInput, createPromptContentSelectionInput } = jiti('@/lib/prompt-inputs')

function loadTs(relativePath, mocks = {}) {
    const code = ts.transpileModule(fs.readFileSync(path.join(src, relativePath), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', code)((name) => mocks[name] ?? (name.startsWith('@/') ? jiti(name) : require(name)), module, module.exports)
    return module.exports
}

const UPDATED_AT = '2026-09-25T01:00:00.000Z'

function record(id, name, category, messages, inputs = []) {
    return {
        id, name, category, ownerId: 'owner', description: null,
        messagesJson: JSON.stringify(messages.map((message, index) => ({ id: `${id}-${index}`, ...message }))),
        inputsJson: JSON.stringify(inputs), modelRefsJson: '[]', historyJson: '[]',
        agentCallMode: 'generate_then_agent', isNsfw: false,
        sortOrder: 0, sourcePresetId: null, sourcePresetRevision: null,
        createdAt: new Date('2026-09-25T00:00:00Z'), updatedAt: new Date(UPDATED_AT),
    }
}

const entryMessages = (user) => [{ role: 'system', content: 'Rules' }, { role: 'user', content: user }]
const componentMessages = (content) => [{ role: 'assistant', content }]

function fixture() {
    const tone = createPromptInput(); tone.name = 'Tone'
    const records = [
        // `mood` was never defined: an error the library already had before any change-set.
        record('writer', 'Writer', 'chapter_continuation', entryMessages('{% include "Outline" %}\n{{ inputs.Tone }}\n{{ mood }}'), [tone]),
        record('outline', 'Outline', 'component', componentMessages('{% if novel.storySoFar %}\n<Outline>\n{{ novel.storySoFar }}\n</Outline>\n{% endif %}')),
    ]
    const service = loadTs('lib/server/prompt-authoring.ts', {
        '@/lib/db': { prisma: {
            prompt: { findMany: async () => records },
            promptDefault: { findMany: async () => [] },
        } },
        '@/presets': { listBuiltinPromptPresetRegistryEntries: () => [] },
    })
    const validate = (...operations) => service.processPromptChangeSet({
        ownerId: 'owner',
        mode: 'validate',
        changeSet: { schema: 'open-novel-writer/prompt-change-set', version: 1, operations },
    })
    return { records, service, validate }
}

const create = (name, category, messages, inputs = []) => ({ action: 'create', prompt: { name, category, messages, inputs } })
const update = (id, set) => ({ action: 'update', id, expectedUpdatedAt: UPDATED_AT, set })
const brokenWriter = (issue) =>
    `Unchanged prompt broken by this change-set: Prompt "Writer", ${issue}. "Writer" is not part of the change-set: update it in the same change-set, or keep the component compatible with it.`

test('a created or updated prompt with template errors blocks the change-set; a valid one passes', async () => {
    const f = fixture()
    const created = await f.validate(create('New', 'chapter_continuation', entryMessages('{% include "Outline" %}\n{{ chapter.outlin }}')))
    assert.equal(created.ok, false)
    assert.deepEqual(created.errors, ['Prompt "New", messages[1], line 2: invalid_member: chapter.outlin'])

    const updated = await f.validate(update('outline', { messages: componentMessages('Story:\n{{ novel.outline }}') }))
    assert.equal(updated.ok, false)
    assert.deepEqual(updated.errors, [
        'Prompt "Outline", messages[0], line 2: invalid_member: novel.outline',
        brokenWriter('component "Outline", line 2: invalid_member: novel.outline'),
    ])

    const valid = await f.validate(
        create('New', 'chapter_continuation', entryMessages('{% include "Outline" %}\n{{ chapter.outline }}')),
        update('outline', { messages: componentMessages('{{ novel.storySoFar }}') }),
    )
    assert.equal(valid.ok, true)
    assert.deepEqual(valid.plan.warnings, [])
})

test('an entry is checked with its components as the change-set leaves them', async () => {
    const f = fixture()
    const broken = await f.validate(
        create('New', 'chapter_continuation', entryMessages('{% include "Fresh" %}')),
        create('Fresh', 'component', componentMessages('{% include "New Part" %}')),
    )
    assert.equal(broken.ok, false)
    assert.deepEqual(broken.errors.sort(), [
        'Prompt "Fresh", messages[0], line 1: missing_include: New Part',
        'Prompt "New", component "Fresh", line 1: missing_include: New Part',
    ])
    const fixed = await f.validate(
        create('New', 'chapter_continuation', entryMessages('{% include "Fresh" %}')),
        create('Fresh', 'component', componentMessages('{% include "New Part" %}')),
        create('New Part', 'component', componentMessages('{{ chapter.textBefore }}')),
    )
    assert.equal(fixed.ok, true)
})

test('a component is checked on its own: names an includer may set are not errors, everything else is', async () => {
    const f = fixture()
    const own = await f.validate(create('Part', 'component', componentMessages('{{ wordTarget }}\n{{ chapter.outlin }}\n{% for x in y %}{% endfor %}')))
    assert.equal(own.ok, false)
    assert.deepEqual(own.errors, [
        'Prompt "Part", messages[0], line 2: invalid_member: chapter.outlin',
        'Prompt "Part", messages[0], line 3: unsupported_syntax: for',
    ])
    assert.equal((await f.validate(create('Part', 'component', componentMessages('{{ wordTarget }}')))).ok, true)
    // Through an entry the same name is checked: nothing in the entry sets it.
    const entry = await f.validate(
        create('Part', 'component', componentMessages('{{ wordTarget }}')),
        create('New', 'chapter_continuation', entryMessages('{% include "Part" %}')),
    )
    assert.deepEqual(entry.errors, ['Prompt "New", component "Part", line 1: unknown_variable: wordTarget'])
})

test('a component change that adds an error to an untouched entry is refused', async () => {
    const f = fixture()
    const changed = await f.validate(update('outline', { messages: componentMessages('Before\n{{ novel.storySoFar }}\n{{ wordTarget }}') }))
    assert.equal(changed.ok, false)
    // `mood` was wrong before the change and is not reported; the component's lines moved and its new name is.
    assert.deepEqual(changed.errors, [brokenWriter('component "Outline", line 3: unknown_variable: wordTarget')])

    const deleted = await f.validate({ action: 'delete', id: 'outline', expectedUpdatedAt: UPDATED_AT })
    assert.equal(deleted.ok, false)
    assert.deepEqual(deleted.errors, [brokenWriter('messages[1], line 1: missing_include: Outline')])
    const renamed = await f.validate(update('outline', { name: 'Summary' }))
    assert.equal(renamed.ok, false)
    assert.deepEqual(renamed.errors, [brokenWriter('messages[1], line 1: missing_include: Outline')])
    const renamedWithEntry = await f.validate(
        update('outline', { name: 'Summary' }),
        update('writer', { messages: entryMessages('{% include "Summary" %}\n{{ inputs.Tone }}') }),
    )
    assert.equal(renamedWithEntry.ok, true)

    // Five includes are fine from the component, one too many from the entry above it.
    const deeper = await f.validate(
        update('outline', { messages: componentMessages('{% include "D1" %}') }),
        ...[1, 2, 3, 4].map((n) => create(`D${n}`, 'component', componentMessages(`{% include "D${n + 1}" %}`))),
        create('D5', 'component', componentMessages('end')),
    )
    assert.equal(deeper.ok, false)
    assert.equal(deeper.errors.length, 1)
    assert.match(deeper.errors[0], /^Unchanged prompt broken by this change-set: Prompt "Writer", .*include_depth_exceeded/)
})

test('an untouched entry\'s new warnings and old errors do not block a component change', async () => {
    const f = fixture()
    const warned = await f.validate(update('outline', { messages: componentMessages('{{ inputs.Mood }}') }))
    assert.equal(warned.ok, true)
    assert.deepEqual(warned.plan.warnings, [
        'Unchanged prompt affected by this change-set: Prompt "Writer", component "Outline", line 1: missing_input: Mood',
    ])
    // Writer already reads the undefined `mood`; a compatible change to its component, or an unrelated one, still passes.
    const compatible = await f.validate(update('outline', { messages: componentMessages('{{ novel.storySoFar }}') }))
    assert.equal(compatible.ok, true)
    assert.deepEqual(compatible.plan.warnings, [])
    const unrelated = await f.validate(create('Other', 'component', componentMessages('x')))
    assert.equal(unrelated.ok, true)
    assert.deepEqual(unrelated.plan.warnings, [])
})

test('a written component\'s inputs are judged by the entries that use it', async () => {
    const f = fixture()
    // Writer defines Tone: the component reads it without a warning of its own.
    const provided = await f.validate(update('outline', { messages: componentMessages('{{ inputs.Tone }}') }))
    assert.equal(provided.ok, true)
    assert.deepEqual(provided.plan.warnings, [])
    // A new entry that does not define it gets the warning, where the component reads it.
    const lacking = await f.validate(
        update('outline', { messages: componentMessages('{{ inputs.Tone }}') }),
        create('New', 'chapter_continuation', entryMessages('{% include "Outline" %}')),
    )
    assert.equal(lacking.ok, true)
    assert.deepEqual(lacking.plan.warnings, ['Prompt "New", component "Outline", line 1: missing_input: Tone'])
})

test('a written component no prompt includes gets one line naming the inputs it leaves to its includer', async () => {
    const f = fixture()
    const spare = await f.validate(create('Spare', 'component', componentMessages('{{ inputs.额外信息.all }}\n{{ inputs.Tone }}\n{{ inputs.tone }}')))
    assert.equal(spare.ok, true)
    assert.deepEqual(spare.plan.warnings, [
        'Component "Spare" is not included by any prompt yet. It reads inputs it does not define: "额外信息", "Tone". The prompt that includes it must define them.',
    ])
    const tone = createPromptInput(); tone.name = 'Tone'
    const defined = await f.validate(create('Spare', 'component', componentMessages('{{ inputs.Tone }}'), [tone]))
    assert.deepEqual(defined.plan.warnings, [])
})

test('missing_input is a warning, and input kinds follow the entry first, then its components in include order', async () => {
    const f = fixture()
    const missing = await f.validate(create('New', 'chapter_continuation', entryMessages('{{ inputs.Nope }}\n{% include "Outline" %}')))
    assert.equal(missing.ok, true)
    assert.deepEqual(missing.plan.warnings, ['Prompt "New", messages[1], line 1: missing_input: Nope'])

    const refs = createPromptContentSelectionInput(); refs.name = 'Refs'
    const text = createPromptInput(); text.name = ' refs '
    const defined = await f.validate(
        create('Part', 'component', componentMessages('{{ inputs.refs }}'), [text]),
        create('New', 'chapter_continuation', entryMessages('{% include "Part" %}\n{{ inputs.REFS.all }}'), [refs]),
    )
    // The entry defines Refs as a content selection, so the component's bare use is wrong there and `.all` is right.
    assert.deepEqual(defined.errors, ['Prompt "New", component "Part", line 1: object_needs_field: inputs.refs'])
    const fromComponent = await f.validate(
        create('Part', 'component', componentMessages('{{ inputs.refs }}'), [text]),
        create('New', 'chapter_continuation', entryMessages('{% include "Part" %}\n{{ inputs.Refs }}')),
    )
    assert.equal(fromComponent.ok, true)
    assert.deepEqual(fromComponent.plan.warnings, [])
})

test('apply_prompt_changes names every template issue on its own line', async (t) => {
    const f = fixture()
    const workspace = createSessionWorkspace(t)
    const load = createLoader({ mocks: { '@/lib/server/prompt-authoring': f.service } })
    const library = load('lib/server/agent/tools/library.ts')
    const tools = createToolRunner(load, workspace.context, (context) => library.createLibraryTools(context))
    fs.writeFileSync(path.join(workspace.artifacts, 'changes.json'), JSON.stringify({
        schema: 'open-novel-writer/prompt-change-set',
        version: 1,
        operations: [create('New', 'chapter_continuation', entryMessages('{{ inputs.Nope }}\n{{ chapter.outlin }}\n{{ roll("1d6") }}'))],
    }))
    const message = await tools.fail('apply_prompt_changes', { jsonPath: 'artifacts/changes.json', mode: 'validate' })
    assert.deepEqual(message.split('\n'), [
        'The change-set is not valid:',
        '- Prompt "New", messages[1], line 2: invalid_member: chapter.outlin',
        '- Prompt "New", messages[1], line 3: forbidden_call: roll',
        '- warning: Prompt "New", messages[1], line 1: missing_input: Nope',
    ])
})
