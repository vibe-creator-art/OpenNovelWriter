const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')
const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })
function load(relative, mocks = {}, emptyServerImports = false) {
    const output = ts.transpileModule(fs.readFileSync(path.join(src, relative), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', output)((name) => {
        if (Object.hasOwn(mocks, name)) return mocks[name]
        if (emptyServerImports && name.startsWith('@/lib/server/') && name !== '@/lib/server/agent-session') return {}
        return name.startsWith('@/') ? jiti(name) : require(name)
    }, module, module.exports)
    return module.exports
}
const { createPromptContentSelectionInput, createPromptInput, createPromptCheckboxInput, renderPromptCustomInputValue, deduplicateContentSelections } = jiti('@/lib/prompt-inputs')
const { parseContinuationInputs } = jiti('@/lib/continuation-inputs')
const { continuationInputsFromValues } = jiti('@/lib/continuation-prompt')
const { parseLlmConversation } = jiti('@/lib/server/llm-conversation')
const { searchContent } = require('./content-search.cjs')
function fixture() {
    const input = createPromptContentSelectionInput()
    input.name = '资料'; input.required = true
    const custom = createPromptInput(); custom.name = '字数'; custom.required = true
    const term = { id: 'term', title: '云依', categoryId: 'characters', description: 'KNOWLEDGE', aliases: '', tags: ['main'], archived: false }
    const chapter = { id: 'chapter', title: 'CHAPTER', actNumber: 1, order: 0, summary: 'SUMMARY', content: '<p>BEFORE</p><p>AFTER</p>', labelIdsJson: '["label"]' }
    const novel = { language: 'zh-CN', termContextIncludesRelations: false, termContextIncludesExperiences: false,
        labels: [{ id: 'label' }], acts: [{ number: 1, title: 'ACT', summary: 'ACTSUMMARY', labelIdsJson: '["label"]' }],
        chapters: [chapter],
    }
    const template = `{% set source = inputs["资料"] %}\n{{ terms(source, chapter.outline, source.snippets) }}\n{{ source.manuscript }}\n{{ source.actOutlines }}\n{{ source.chapterOutlines }}\n{{ source.snippets }}\n{{ chapter.outline }}\n{{ act.outline }}\n{{ chapter.textBefore }}|{{ chapter.textAfter }}\n{{ inputs["字数"] }}`
    const prompt = { id: 'p', name: 'Writer', category: 'chapter_continuation', inputs: [input, custom], messages: [{ role: 'user', content: template }], modelRefs: [{ connectionId: 'c', modelId: 'm2' }, { connectionId: 'c', modelId: 'm1' }] }
    const queries = []
    const db = {
        prompt: { findMany: async () => [prompt] },
        chapter: { findFirst: async (query) => { queries.push(query); return chapter } },
        novel: { findFirst: async (query) => { queries.push(query); return novel } },
        novelTermState: { findUnique: async () => ({ stateJson: JSON.stringify({ entries: [term] }) }) },
        outline: { findMany: async () => [{ type: 'CHAPTER', chapterId: 'chapter', content: '- 云依 CHAPTEROUTLINE\n- [ ] 收尾' }, { type: 'ACT', actNumber: 1, content: '## **ACTOUTLINE**' }] },
        snippet: { findMany: async () => [{ id: 'snippet', title: 'SNIPPET', content: '| 角色 | 备注 |\n| --- | --- |\n| 云依 | NOTE |' }] },
    }
    const service = load('lib/server/continuation-compose.ts', {
        '@/lib/db': { prisma: db },
        '@/lib/server/prompt-helpers': { toPromptDto: (value) => value },
        '@/lib/server/model-runner': { describeBoundModels: async (ownerId, refs) => refs.map((ref) => ({ model: `${ref.connectionId}:${ref.modelId}`, name: ref.modelId })) },
    })
    const compose = (inputs = {}) => service.composeContinuation({ ownerId: 'owner', novelId: 'novel', chapterId: 'chapter', promptName: 'Writer', instruction: 'Write', afterParagraph: 'BEFORE', inputs })
    return { compose, prompt, input, db, queries, service }
}

test('virtual continuation expands every selection kind and extracts outline/snippet terms once', async () => {
    const f = fixture()
    const selections = [{ kind: 'full_novel' }, { kind: 'act', actNumber: 1 }, { kind: 'chapter', chapterId: 'chapter' }, { kind: 'act_outline', actNumber: 1 }, { kind: 'chapter_outline', chapterId: 'chapter' }, { kind: 'snippet', snippetId: 'snippet' }, { kind: 'term', termId: 'term' }, { kind: 'label', labelId: 'label' }, { kind: 'term_tag', tag: 'main' }]
    const result = await f.compose(parseContinuationInputs({ custom: { 字数: { text: '2000' } }, contentSelection: { 资料: selections } }))
    assert.equal(result.ok, true)
    assert.deepEqual(result.result.missingInputs, [])
    assert.deepEqual(result.result.models.map((item) => item.model), ['c:m2', 'c:m1'])
    for (const value of ['KNOWLEDGE', 'ACTSUMMARY', 'CHAPTER', 'BEFORE', 'AFTER', 'ACTOUTLINE', 'CHAPTEROUTLINE', 'NOTE', '2000']) assert.ok(result.result.markdown.includes(value), value)
    // Outlines and snippets reach the prompt as the Markdown they are stored in.
    for (const markdown of ['- 云依 CHAPTEROUTLINE\n- [ ] 收尾', '## **ACTOUTLINE**', '| 角色 | 备注 |\n| --- | --- |\n| 云依 | NOTE |']) assert.ok(result.result.markdown.includes(markdown), markdown)
    assert.equal(result.result.markdown.match(/KNOWLEDGE/g).length, 1)
    assert.deepEqual(f.queries[0].where, { id: 'chapter', novelId: 'novel', novel: { ownerId: 'owner' } })
})

test('virtual continuation uses the same label/full-summary expansion as the panel', async () => {
    const f = fixture()
    f.input.contentSelection.options.chapter.treatAs = 'summary'
    f.prompt.messages = [{ role: 'user', content: '{{ inputs["资料"].manuscript }}' }]
    const result = await f.compose({ contentSelection: { 资料: [{ kind: 'label', labelId: 'label' }, { kind: 'chapter', chapterId: 'chapter' }] } })
    assert.equal(result.result.markdown.match(/\bSUMMARY\b/g).length, 1)
    assert.doesNotMatch(result.result.markdown, /BEFORE|AFTER/)
})

test('content search targets can be passed directly to virtual continuation inputs', async (t) => {
    const f = fixture()
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-search-compose-'))
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
    const base = await f.db.novel.findFirst({})
    const novel = {
        ...base, id: 'novel', title: 'Book',
        acts: base.acts.map((act) => ({ ...act, id: 'act-id' })),
        labels: [{ id: 'label', name: 'Label' }],
        outlines: (await f.db.outline.findMany()).map((outline, index) => ({ ...outline, id: `outline-${index}` })),
        snippets: await f.db.snippet.findMany(),
        termState: await f.db.novelTermState.findUnique(),
    }
    const prisma = { novel: { findFirst: async () => novel } }
    const selections = []
    for (const [kind, query] of [
        ['full_novel', 'Book'], ['act', 'ACT'], ['chapter', 'CHAPTER'],
        ['act_outline', 'ACT'], ['chapter_outline', 'CHAPTER'], ['snippet', 'SNIPPET'],
        ['term', '云依'], ['label', 'Label'], ['term_tag', 'main'],
    ]) {
        const result = await searchContent({ prisma, ownerId: 'owner', novelId: 'novel', workspaceRoot: directory }, { query, kinds: [kind] })
        assert.equal(result.items.length, 1, kind)
        selections.push(result.items[0].target)
    }
    const composed = await f.compose(parseContinuationInputs({ custom: { 字数: { text: '2000' } }, contentSelection: { 资料: selections } }))
    assert.equal(composed.ok, true)
    assert.deepEqual(composed.result.missingInputs, [])
    for (const text of ['KNOWLEDGE', 'ACTSUMMARY', 'CHAPTEROUTLINE', 'ACTOUTLINE', 'NOTE', '2000']) assert.ok(composed.result.markdown.includes(text), text)
})

test('virtual continuation applies inclusion policy to manual, detected and aggregate term output', async () => {
    const f = fixture()
    f.db.novelTermState.findUnique = async () => ({ stateJson: JSON.stringify({ entries: [
        { id: 'term', title: '云依', categoryId: 'characters', aiContextPolicy: 'never', tags: ['main'], description: 'NEVER_KNOWLEDGE' },
        { id: 'always', title: '白帝', categoryId: 'characters', aiContextPolicy: 'always', description: 'ALWAYS_KNOWLEDGE' },
    ] }) })
    for (const expression of ['terms(instruction)', 'terms(inputs["资料"])', 'inputs["资料"].all', 'terms(chapter.outline)', 'terms()']) {
        f.prompt.messages = [{ role: 'user', content: `{{ ${expression} }}` }]
        const result = await f.compose({ contentSelection: { 资料: [{ kind: 'term', termId: 'term' }, { kind: 'term_tag', tag: 'main' }] } })
        assert.match(result.result.markdown, /ALWAYS_KNOWLEDGE/, expression)
        assert.doesNotMatch(result.result.markdown, /NEVER_KNOWLEDGE/, expression)
    }
    f.prompt.messages = [{ role: 'user', content: '{{ chapter.outline }}' }]
    const plain = await f.compose()
    assert.match(plain.result.markdown, /云依/)
    assert.doesNotMatch(plain.result.markdown, /ALWAYS_KNOWLEDGE|NEVER_KNOWLEDGE/)
})

test('missing inputs are reported before generation; invalid, disabled and foreign references are rejected', async () => {
    const f = fixture()
    assert.deepEqual((await f.compose()).result.missingInputs, ['资料', '字数'])
    assert.equal((await f.compose({ checkbox: { 字数: true } })).ok, false)
    assert.equal((await f.compose({ contentSelection: { 资料: [{ kind: 'chapter', chapterId: 'foreign-chapter' }] } })).ok, false)
    f.input.contentSelection.options.chapter.enabled = false
    assert.equal((await f.compose({ contentSelection: { 资料: [{ kind: 'chapter', chapterId: 'chapter' }] } })).ok, false)
    assert.throws(() => parseContinuationInputs({ contentSelection: { 资料: [{ kind: 'chapter' }] } }))
    f.prompt.category = 'component'
    assert.equal((await f.compose()).ok, false)
})

test('required checks ignore unreferenced inputs of every type, including templates with no input references', async () => {
    const f = fixture()
    const checkbox = createPromptCheckboxInput(); checkbox.name = 'Planning'; checkbox.required = true
    f.prompt.inputs.push(checkbox)
    f.prompt.messages = [{ role: 'user', content: '{{ inputs["字数"] }}' }]
    assert.deepEqual((await f.compose()).result.missingInputs, ['字数'])
    assert.deepEqual((await f.compose({ custom: { 字数: { text: '2000' } } })).result.missingInputs, [])
    f.prompt.messages = [{ role: 'user', content: '{{ chapter.textBefore }}' }]
    assert.deepEqual((await f.compose()).result.missingInputs, [])
    f.prompt.messages = []
    assert.deepEqual((await f.compose()).result.missingInputs, [])
})

test('required checks follow nested includes and normalize names without checking unrelated components', async () => {
    const f = fixture()
    const checkbox = createPromptCheckboxInput(); checkbox.name = 'Planning'; checkbox.required = true
    f.prompt.inputs.push(checkbox)
    f.prompt.messages = [{ role: 'user', content: '{%- include "Outer" %}' }]
    const component = (name, content) => ({ id: name, name, category: 'component', inputs: [], messages: [{ role: 'assistant', content }] })
    f.db.prompt.findMany = async () => [
        f.prompt,
        component('Outer', '{%- include "inner" %}'),
        component('Inner', '{{ inputs["字数"] }}{% if inputs.planning %}Plan{% endif %}'),
        component('Unrelated', '{{ inputs["资料"].all }}'),
    ]
    assert.deepEqual((await f.compose()).result.missingInputs, ['字数', 'Planning'])
    assert.deepEqual((await f.compose({ custom: { 字数: { text: '2000' } }, checkbox: { Planning: true } })).result.missingInputs, [])
    f.prompt.messages = [{ role: 'user', content: 'No components.' }]
    assert.deepEqual((await f.compose()).result.missingInputs, [])
})

test('virtual continuation inherits all three input types and defaults from nested components', async () => {
    const f = fixture()
    const custom = f.prompt.inputs[1]
    custom.custom.dropdown.enabled = true
    custom.custom.dropdown.options = [{ id: 'opt', label: 'Label', content: 'WRITING RULE', description: null, color: null }]
    custom.custom.defaultContent = { dropdownOptionIds: ['opt'], text: '' }
    const checkbox = createPromptCheckboxInput(); checkbox.name = '测试'; checkbox.required = true
    checkbox.checkbox = { defaultChecked: true, displayName: 'ENABLED' }
    const unused = createPromptInput(); unused.name = 'Unused'; unused.required = true
    const component = (name, inputs, content) => ({ id: name, name, category: 'component', inputs, messages: [{ role: 'assistant', content }] })
    f.prompt.inputs = []
    f.prompt.messages = [{ role: 'user', content: '{% include "Outer" %}' }]
    f.db.prompt.findMany = async () => [
        f.prompt,
        component('Outer', [checkbox, unused], '{% if inputs["测试"] %}ENABLED{% endif %}{% include "Inner" %}'),
        component('Inner', [f.input, custom], '{{ inputs["字数"] }}\n{{ inputs["资料"].all }}'),
    ]
    const defaults = await f.compose()
    assert.equal(defaults.ok, true)
    assert.match(defaults.result.markdown, /ENABLED/)
    assert.match(defaults.result.markdown, /WRITING RULE/)
    assert.deepEqual(defaults.result.missingInputs, ['资料'])
    const result = await f.compose(parseContinuationInputs({
        custom: { 字数: { text: 'AUTHOR TEXT' } },
        checkbox: { 测试: false },
        contentSelection: { 资料: [{ kind: 'snippet', snippetId: 'snippet' }] },
    }))
    assert.equal(result.ok, true)
    assert.match(result.result.markdown, /AUTHOR TEXT/)
    assert.match(result.result.markdown, /\| 云依 \| NOTE \|/)
    assert.doesNotMatch(result.result.markdown, /ENABLED|WRITING RULE/)
    assert.deepEqual(result.result.missingInputs, ['测试'])
    const byId = await f.compose({ custom: { 字数: { dropdownOptionIds: ['opt'] } }, checkbox: { 测试: true } })
    assert.match(byId.result.markdown, /WRITING RULE/)
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['missing'] } } })).ok, false)
    assert.equal((await f.compose({ checkbox: { 字数: true } })).ok, false)
    f.input.contentSelection.options.snippet.enabled = false
    assert.equal((await f.compose({ contentSelection: { 资料: [{ kind: 'snippet', snippetId: 'snippet' }] } })).ok, false)
})

test('input conflicts use root definitions first, then the first recursively included component', async () => {
    const f = fixture()
    const root = createPromptInput(); root.name = 'Choice'
    root.custom.defaultContent.text = 'ROOT'
    const choice = (text) => {
        const input = createPromptInput(); input.name = ' choice '; input.required = true
        input.custom.defaultContent.text = text
        return input
    }
    const component = (name, inputs, content) => ({ id: name, name, category: 'component', inputs, messages: [{ role: 'assistant', content }] })
    const outer = component('Outer', [], '{% include "Inner" %}')
    const inner = component('Inner', [choice('INNER')], '{{ inputs.Choice }}')
    const later = component('Later', [choice('LATER')], '{{ inputs.Choice }}')
    const unrelated = component('Unrelated', [choice('UNRELATED')], '{{ inputs.Choice }}')
    f.prompt.inputs = [root]
    f.prompt.messages = [{ role: 'user', content: '{% include "Outer" %}|{% include "Later" %}' }]
    f.db.prompt.findMany = async () => [unrelated, later, f.prompt, inner, outer]
    assert.equal((await f.compose()).result.markdown, '## user\n\nROOT|ROOT\n')
    assert.equal((await f.compose({ checkbox: { Choice: true } })).ok, false)
    f.prompt.inputs = []
    assert.equal((await f.compose()).result.markdown, '## user\n\nINNER|INNER\n')
    const empty = await f.compose({ custom: { CHOICE: {} } })
    assert.equal(empty.result.missingInputs.length, 1)
    f.prompt.messages = [{ role: 'user', content: '{% include "Later" %}|{% include "Outer" %}' }]
    assert.equal((await f.compose()).result.markdown, '## user\n\nLATER|LATER\n')
    f.prompt.messages = [{ role: 'user', content: 'No include' }]
    assert.equal((await f.compose({ custom: { Choice: { text: 'Unknown' } } })).ok, false)
})

test('content selections deduplicate every target kind without merging different kinds or changing order', () => {
    const targets = [
        { kind: 'full_novel' }, { kind: 'act', actNumber: 1 }, { kind: 'act_outline', actNumber: 1 },
        { kind: 'chapter', chapterId: 'same-id' }, { kind: 'chapter_outline', chapterId: 'same-id' },
        { kind: 'snippet', snippetId: 'same-id' },
        { kind: 'term', termId: 'same-id' }, { kind: 'label', labelId: 'same-id' }, { kind: 'term_tag', tag: 'same-id' },
    ]
    const repeated = [...targets, ...targets.map((target) => Object.fromEntries(Object.entries(target).reverse()))]
    assert.deepEqual(deduplicateContentSelections(repeated), targets)
    assert.equal(repeated.length, 18)
})

test('content selection deduplication precedes single-select validation and does not cross inputs', async () => {
    const f = fixture()
    const second = createPromptContentSelectionInput(); second.name = 'Other'
    f.prompt.inputs = [f.input, second]
    f.input.contentSelection.allowMultiple = false
    f.prompt.messages = [{ role: 'user', content: '{{ inputs["资料"].all }}\n{{ inputs["Other"].all }}' }]
    const snippet = { kind: 'snippet', snippetId: 'snippet' }
    const duplicate = [snippet, { snippetId: 'snippet', kind: 'snippet' }]
    const result = await f.compose(parseContinuationInputs({ contentSelection: { 资料: duplicate } }))
    assert.equal(result.ok, true)
    assert.deepEqual(result.result.missingInputs, [])
    assert.equal(result.result.markdown.match(/NOTE/g).length, 1)
    const acrossInputs = await f.compose({ contentSelection: { 资料: duplicate, Other: duplicate } })
    assert.equal(acrossInputs.result.markdown.match(/NOTE/g).length, 2)
    assert.equal((await f.compose({ contentSelection: { 资料: [...duplicate, { kind: 'chapter', chapterId: 'chapter' }] } })).ok, false)
    f.input.contentSelection.options.snippet.enabled = false
    assert.equal((await f.compose({ contentSelection: { 资料: duplicate } })).ok, false)
})

function customFixture() {
    const f = fixture()
    const custom = f.prompt.inputs[1]
    custom.custom.dropdown.enabled = true
    custom.custom.dropdown.options = [
        { id: 'short', label: 'Short', content: ' Write 1000 words. ', description: null, color: null },
        { id: 'fallback', label: ' Use dialogue. ', content: ' ', description: null, color: null },
    ]
    custom.custom.defaultContent = { dropdownOptionIds: ['short'], text: 'DEFAULT TEXT' }
    f.prompt.inputs = [custom]
    f.prompt.messages = [{ role: 'user', content: '{{ inputs["字数"] }}' }]
    return { ...f, custom }
}

test('option IDs expand to content with label fallback, preserving panel selection order and free text', async () => {
    const f = customFixture()
    const state = { dropdownOptionIds: ['fallback', 'short'], text: '  Add a closing line.  ' }
    const result = await f.compose(parseContinuationInputs({ custom: { 字数: state } }))
    assert.equal(result.ok, true)
    assert.deepEqual(result.result.missingInputs, [])
    assert.equal(result.result.markdown, '## user\n\nUse dialogue.\n\nWrite 1000 words.\n\nAdd a closing line.\n')
    assert.equal(result.result.markdown, `## user\n\n${renderPromptCustomInputValue(f.custom, state)}\n`)
    assert.doesNotMatch(result.result.markdown, /DEFAULT TEXT|Short/)
})

test('omitting a custom input uses its default, while supplied fields replace it and an empty object clears it', async () => {
    const f = customFixture()
    assert.equal((await f.compose()).result.markdown, '## user\n\nWrite 1000 words.\n\nDEFAULT TEXT\n')
    for (const [value, expected] of [
        [{ text: '2500' }, '2500'],
        [{ dropdownOptionIds: ['fallback'] }, 'Use dialogue.'],
        [{}, ''],
        [{ dropdownOptionIds: [], text: '' }, ''],
    ]) {
        const result = await f.compose(parseContinuationInputs({ custom: { 字数: value } }))
        assert.equal(result.result.markdown, expected ? `## user\n\n${expected}\n` : '\n')
        assert.deepEqual(result.result.missingInputs, expected ? [] : ['字数'])
    }
})

test('custom inputs enforce enabled modes, valid unique IDs, and the panel single-select OR rule', async () => {
    const f = customFixture()
    for (const dropdownOptionIds of [['Short'], ['Write 1000 words.'], ['missing'], ['short', 'short']]) {
        assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds } } })).ok, false)
    }
    f.custom.custom.dropdown.allowMultiple = false
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['short', 'fallback'] } } })).ok, false)
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['short'], text: '2500' } } })).ok, false)
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['short'] } } })).ok, true)
    assert.equal((await f.compose({ custom: { 字数: { text: '2500' } } })).ok, true)
    f.custom.custom.text.enabled = false
    assert.equal((await f.compose({ custom: { 字数: { text: '2500' } } })).ok, false)
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['short'] } } })).ok, true)
    f.custom.custom.dropdown.enabled = false
    assert.equal((await f.compose({ custom: { 字数: { dropdownOptionIds: ['short'] } } })).ok, false)
})

test('the input contract rejects final strings, checkbox strings and unrecognized custom fields', () => {
    for (const inputs of [
        { custom: { 字数: '2000' } },
        { custom: { 字数: { dropdownOptionIds: [''] } } },
        { custom: { 字数: { dropdownOptionIds: 'short' } } },
        { custom: { 字数: { content: 'Write 1000 words.' } } },
        { checkbox: { Planning: 'false' } },
    ]) assert.throws(() => parseContinuationInputs(inputs))
})

test('checkbox defaults, explicit false and required checks match the panel', async () => {
    const f = fixture()
    const checkbox = createPromptCheckboxInput()
    checkbox.name = 'Planning'; checkbox.required = true
    checkbox.checkbox = { displayName: 'Think first', defaultChecked: true }
    f.prompt.inputs = [checkbox]
    f.prompt.messages = [{ role: 'user', content: '{% if inputs["Planning"] %}PLANNING{% else %}NO PLANNING{% endif %}' }]
    assert.equal((await f.compose()).result.markdown, '## user\n\nPLANNING\n')
    const unchecked = await f.compose(parseContinuationInputs({ checkbox: { Planning: false } }))
    assert.equal(unchecked.result.markdown, '## user\n\nNO PLANNING\n')
    assert.deepEqual(unchecked.result.missingInputs, ['Planning'])
    assert.equal((await f.compose({ checkbox: { Planning: true } })).result.markdown, '## user\n\nPLANNING\n')
    checkbox.checkbox.defaultChecked = false
    checkbox.required = false
    assert.deepEqual((await f.compose()).result.missingInputs, [])
})

test('content selection respects cardinality, term categories, archived terms and clearing', async () => {
    const f = fixture()
    f.prompt.inputs = [f.input]
    f.prompt.messages = [{ role: 'user', content: '{{ inputs["资料"].all }}' }]
    const selections = [{ kind: 'chapter', chapterId: 'chapter' }, { kind: 'snippet', snippetId: 'snippet' }]
    assert.equal((await f.compose({ contentSelection: { 资料: selections } })).ok, true)
    f.input.contentSelection.allowMultiple = false
    assert.equal((await f.compose({ contentSelection: { 资料: selections } })).ok, false)
    assert.equal((await f.compose({ contentSelection: { 资料: selections.slice(0, 1) } })).ok, true)
    assert.deepEqual((await f.compose({ contentSelection: { 资料: [] } })).result.missingInputs, ['资料'])
    const term = { contentSelection: { 资料: [{ kind: 'term', termId: 'term' }] } }
    f.input.contentSelection.options.term.allowedTypes.characters = false
    assert.equal((await f.compose(term)).ok, false)
    f.input.contentSelection.options.term.allowedTypes.characters = true
    assert.equal((await f.compose(term)).ok, true)
    f.db.novelTermState.findUnique = async () => ({ stateJson: JSON.stringify({ entries: [{ id: 'term', title: '云依', categoryId: 'characters', archived: true }] }) })
    assert.equal((await f.compose(term)).ok, false)
})

test('panel snapshots preserve the structured input state and compose to the same custom value', async () => {
    const f = customFixture()
    const value = { kind: 'custom', dropdownOptionIds: ['fallback'], text: 'Author text' }
    const inputs = continuationInputsFromValues(f.prompt.inputs, { 字数: value })
    assert.deepEqual(inputs.custom.字数, { dropdownOptionIds: ['fallback'], text: 'Author text' })
    assert.notEqual(inputs.custom.字数.dropdownOptionIds, value.dropdownOptionIds)
    assert.equal((await f.compose(parseContinuationInputs(inputs))).result.markdown, '## user\n\nUse dialogue.\n\nAuthor text\n')
})

/** The Agent gets short ids; here the novel has one chapter and one snippet. */
const CHAPTER = 'cmqwng5xq001xbl970sk9b7cr5'
const SNIPPET = 'cmqwng5xq001xbl970ske4f5a6'
const SHORT_IDS = { loadShortIds: async () => new Map([[CHAPTER, '9b7cr5'], [SNIPPET, 'e4f5a6']]) }

test('initial handoff writes the saved configuration and current draft', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-handoff-'))
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
    const snapshot = { promptName: 'Writer', instruction: 'Write', inputDefinitions: [], inputs: {}, messages: [{ role: 'system', content: 'STYLE' }, { role: 'user', content: 'CONTEXT' }], modelRefs: [{ connectionId: 'c', modelId: 'gpt-x' }], missingInputs: ['资料'] }
    const draft = { panelId: 'panel', novelId: 'novel', chapterId: CHAPTER, agentSessionId: 'session', content: 'AUTHOR DRAFT', planning: 'PLAN', updatedAt: new Date(), promptSnapshotJson: JSON.stringify(snapshot) }
    const queries = []
    const { prepareContinuationHandoff } = load('lib/server/continuation-handoff.ts', {
        '@/lib/db': { prisma: { continuationDraft: { findFirst: async (query) => { queries.push(query); return draft } } } },
        '@/lib/server/agent-session-workspace': { ensureAgentSessionWorkspace: async () => directory },
        '@/lib/server/novel-short-ids': SHORT_IDS,
        '@/lib/server/model-runner': {
            describeBoundModels: async (ownerId, refs) => {
                assert.equal(ownerId, 'owner')
                assert.deepEqual(refs, snapshot.modelRefs)
                return [{ model: 'c:gpt-x', name: 'GPT-X · Relay' }]
            },
        },
    })
    const first = await prepareContinuationHandoff({ ownerId: 'owner', sessionId: 'session', novelId: 'novel', panelId: 'panel' })
    const firstPath = path.join(directory, 'artifacts', first.fileNames[0])
    assert.deepEqual(parseLlmConversation(fs.readFileSync(firstPath, 'utf8')), [
        ...snapshot.messages,
        { role: 'assistant', content: '<Planning>\nPLAN\n</Planning>\n\n<Content>\nAUTHOR DRAFT\n</Content>' },
    ])
    const attachment = JSON.parse(fs.readFileSync(path.join(directory, 'artifacts', first.fileNames[1])))
    assert.deepEqual(attachment.missingInputs, ['资料'])
    assert.deepEqual(attachment.models, [{ model: 'c:gpt-x', name: 'GPT-X · Relay' }])
    assert.equal(Object.hasOwn(attachment, 'modelRefs'), false)
    assert.match(first.instruction, /panelId=panel, chapterId=9b7cr5\./)
    assert.equal(attachment.chapterId, '9b7cr5')
    assert.deepEqual(queries[0].where, { panelId: 'panel', agentSessionId: 'session', novelId: 'novel', novel: { ownerId: 'owner' } })
})

test('handoff refuses a missing or unrelated panel instead of running without its context', async () => {
    const { prepareContinuationHandoff } = load('lib/server/continuation-handoff.ts', { '@/lib/db': { prisma: { continuationDraft: { findFirst: async () => null } } }, '@/lib/server/agent-session-workspace': {}, '@/lib/server/model-runner': {} })
    await assert.rejects(prepareContinuationHandoff({ ownerId: 'owner', sessionId: 'session', novelId: 'novel', panelId: 'foreign' }), /no prompt snapshot/)
})

test('creating a continuation session only links a saved panel; repeated handoff opens its existing session', async () => {
    let created = 0
    let linked = null
    const saved = { id: 'session', category: 'chapter_continuation', continuationPanelId: 'panel', messagesJson: '[]', draftArtifactsJson: '[]', draftAttachmentsJson: '[]', draftContent: '', createdAt: new Date(), updatedAt: new Date() }
    const db = {
        novel: { findFirst: async () => ({ id: 'novel', agentSessionAutoCleanup: false }) },
        continuationDraft: { findFirst: async () => ({ panelId: 'panel', agentSessionId: linked }), update: async ({ data }) => { linked = data.agentSessionId } },
        agentSession: { create: async ({ data }) => { created++; return { ...saved, ...data, id: 'session' } }, findFirst: async () => saved },
    }
    const route = load('app/api/novels/[id]/agent/sessions/route.ts', {
        '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
        '@/lib/db': { getPrismaClient: () => db },
        '@/lib/server/agent/connection-admin': { AgentConnectionError: class extends Error {} },
        '@/lib/server/agent/connections': { resolveNewSessionModel: async () => null },
    }, true)
    const request = () => route.POST(new Request('http://localhost/sessions', { method: 'POST', body: JSON.stringify({ category: 'chapter_continuation', panelId: 'panel' }) }), { params: Promise.resolve({ id: 'novel' }) })
    const first = await request()
    assert.equal(first.status, 201)
    assert.equal((await first.json()).session.continuationPanelId, 'panel')
    assert.equal(linked, 'session')
    const second = await request()
    assert.equal(second.status, 200)
    assert.equal((await second.json()).session.id, 'session')
    assert.equal(created, 1)
})

test('deleting an Agent session detaches its panel while retaining the draft', async () => {
    const draft = { agentSessionId: 'session', content: 'KEEP AUTHOR DRAFT' }
    const { deleteAgentSession } = load('lib/server/agent-session-deletion.ts', {
        '@/lib/db': { prisma: {
            agentSession: { findFirst: async () => ({ id: 'session', ownerId: 'owner' }), deleteMany: async () => ({ count: 1 }) },
            manuscriptEdit: { findMany: async () => [] },
            continuationDraft: { updateMany: async ({ data }) => Object.assign(draft, data) },
        } },
        '@/lib/server/agent/runtime': { stopAgentRun: async () => false, releaseAgentSession: async () => {} },
        '@/lib/server/agent/paths': { deleteAgentSessionState: async () => {} },
        '@/lib/server/agent-session-workspace': { deleteAgentSessionWorkspace: async () => {} },
        '@/lib/server/image-gc': { scheduleImageGcSweep() {} },
        '@/lib/server/manuscript-edit-actions': { resolveManuscriptEdits: async () => assert.fail('the session left nothing to undo') },
    })
    assert.deepEqual(await deleteAgentSession('owner', 'session'), { undoneEdits: 0, keptEdits: 0, chapters: [] })
    assert.equal(draft.agentSessionId, null)
    assert.equal(draft.content, 'KEEP AUTHOR DRAFT')
})


test('continuation sends artifacts only on its first turn; later turns and steering preserve edited files', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-handoff-turns-'))
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
    const now = new Date()
    let row = { id: 'session', ownerId: 'owner', novelId: 'novel', category: 'chapter_continuation', continuationPanelId: 'panel', status: 'idle', messagesJson: '[]', draftAttachmentsJson: '[]', draftArtifactsJson: '[]', createdAt: now, updatedAt: now }
    const snapshot = { promptName: 'Writer', instruction: 'Write', inputDefinitions: [], inputs: {}, messages: [{ role: 'system', content: 'FROZEN STYLE' }], modelRefs: [], missingInputs: [] }
    const draft = { panelId: 'panel', novelId: 'novel', chapterId: CHAPTER, content: 'INITIAL DRAFT', planning: '', updatedAt: now, promptSnapshotJson: JSON.stringify(snapshot) }
    let handoffs = 0
    const db = {
        agentSession: {
            findFirst: async () => row,
            updateMany: async ({ data }) => { row = { ...row, ...data }; return { count: 1 } },
            update: async ({ data }) => { row = { ...row, ...data }; return row },
        },
        continuationDraft: { findFirst: async () => { handoffs++; return draft } },
    }
    const calls = [], steers = []
    const mocks = {
        '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
        '@/lib/db': { prisma: db, getPrismaClient: () => db },
        '@/lib/server/agent-session-workspace': { ensureAgentSessionWorkspace: async () => directory, getAgentSessionWorkspacePath: () => directory },
        '@/lib/server/agent-session-skills': {
            AgentSkillUnavailableError: class extends Error {},
            resolveAgentSessionSkillReferences: async () => [], rewriteAgentSkillReferences: (content) => content,
        },
        '@/lib/server/agent/runtime': {
            reserveAgentRun: () => ({}), finishAgentRun: () => {}, AgentRunStoppedError: class extends Error {},
            runAgentPrompt: async (input) => {
                calls.push(input)
                input.messages.push({ id: `reply-${calls.length}`, role: 'assistant', content: 'Received.', createdAt: now.toISOString() })
                return { recorder: { contextWindow: null }, connectionId: 'connection' }
            },
            steerAgentRun: async (input) => { steers.push(input); return true },
        },
        '@/lib/server/agent/resources': { expandAgentSkillReferences: async (content) => content },
        '@/lib/server/model-runner': { describeBoundModels: async () => [] },
        '@/lib/server/novel-short-ids': SHORT_IDS,
        '@/lib/server/agent/tools/ids': load('lib/server/agent/tools/ids.ts', { '@/lib/server/novel-short-ids': SHORT_IDS }),
        ...Object.fromEntries(['storage', 'agent-artifact-files', 'agent-live-messages', 'agent-message-projection', 'agent/sse-heartbeat'].map((name) => [`@/lib/server/${name}`, jiti(`@/lib/server/${name}`)])),
    }
    mocks['@/lib/server/continuation-handoff'] = load('lib/server/continuation-handoff.ts', mocks)
    const route = load('app/api/agent/sessions/[id]/messages/route.ts', mocks, true)
    const send = async (content, artifactFiles = []) => {
        const response = await route.POST(new Request('http://localhost/messages', { method: 'POST', body: JSON.stringify({ messageId: `message-${calls.length}`, content, artifactFiles }) }), { params: Promise.resolve({ id: 'session' }) })
        assert.equal(response.status, 200)
        assert.doesNotMatch(await response.text(), /event: error/)
    }
    const agentTask = 'Check the prompt for missing inputs'
    await send(agentTask)
    const files = JSON.parse(row.messagesJson).find((message) => message.role === 'user').jsonArtifacts
    assert.equal(files.length, 2)
    assert.match(calls[0].text, /panelId=panel/)
    assert.ok(calls[0].text.startsWith(agentTask))
    assert.ok(calls[0].text.includes(files[0]))
    const markdownPath = path.join(directory, 'artifacts', files[0])
    assert.ok(!fs.readFileSync(markdownPath, 'utf8').includes(agentTask))
    assert.deepEqual(parseLlmConversation(fs.readFileSync(markdownPath, 'utf8')).map((message) => message.role), ['system', 'assistant'])
    fs.writeFileSync(markdownPath, 'AGENT EDIT')
    draft.content = 'AUTHOR EDIT'
    await send('Improve the dialogue')
    assert.equal(calls[1].text, 'Improve the dialogue')
    assert.deepEqual(JSON.parse(row.messagesJson).filter((message) => message.role === 'user')[1].jsonArtifacts, [])
    fs.writeFileSync(path.join(directory, 'artifacts', 'manual.md'), 'AUTHOR NOTES')
    await send('Use my notes', ['manual.md'])
    assert.match(calls[2].text, /artifacts\/manual.md/)
    assert.doesNotMatch(calls[2].text, /continuation-|panelId=/)
    // A link to the panel tells Agent where the result goes.
    await send(`写完[续写](continuation:${CHAPTER}:panel)`)
    assert.equal(calls[3].text, '写完续写 (continuation panel — write your result here with set_continuation_draft: panelId=panel, chapterId=9b7cr5)')
    // Chapters and snippets are named by their short ids, which are also their files' names.
    await send(`看[第一章](chapter:${CHAPTER})和[笔记](snippet:${SNIPPET})`)
    assert.match(calls[4].text, /chapterId 9b7cr5, file novel\/chapters\/9b7cr5\.md; [^)]*get_writing_context[\s\S]*novel\/snippets\/e4f5a6\.md /)
    // The conversation the author sees keeps the full ones.
    assert.ok(JSON.parse(row.messagesJson).findLast((message) => message.role === 'user').content.includes(`(chapter:${CHAPTER})`))
    for (const call of calls) assert.doesNotMatch(call.text, /cmqwng/)
    const steer = load('app/api/agent/sessions/[id]/steer/route.ts', mocks, true)
    row.status = 'running'
    const response = await steer.POST(new Request('http://localhost/steer', { method: 'POST', body: JSON.stringify({ content: `Keep the ending of [第一章](chapter:${CHAPTER})`, artifactFiles: ['manual.md'] }) }), { params: Promise.resolve({ id: 'session' }) })
    assert.equal(response.status, 200)
    assert.equal(steers[0].event.content, `Keep the ending of [第一章](chapter:${CHAPTER})`)
    assert.match(steers[0].text, /^Keep the ending of \[第一章\]\(chapter:9b7cr5\)/)
    assert.deepEqual(steers[0].event.jsonArtifacts, ['manual.md'])
    assert.match(steers[0].text, /artifacts\/manual.md/)
    assert.equal(handoffs, 1)
    assert.equal(fs.readFileSync(markdownPath, 'utf8'), 'AGENT EDIT')
    assert.deepEqual(fs.readdirSync(path.join(directory, 'artifacts')).sort(), [...files, 'manual.md'].sort())
})

test('linked continuation configuration is immutable while its draft remains editable', async () => {
    const row = { panelId: 'panel', novelId: 'novel', chapterId: 'chapter', agentSessionId: 'session', promptSnapshotJson: '{"instruction":"ORIGINAL"}', content: 'BEFORE', planning: '', createdAt: new Date(), updatedAt: new Date() }
    let saves = 0
    const route = load('app/api/continuation-drafts/[panelId]/route.ts', {
        '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
        '@/lib/db': { prisma: {
            novel: { findFirst: async () => ({ id: 'novel' }) }, chapter: { findFirst: async () => ({ id: 'chapter' }) },
            continuationDraft: { findUnique: async () => row, upsert: async ({ update }) => { saves++; Object.assign(row, update); return row } },
        } },
        '@/lib/server/continuation-draft': { serializeContinuationDraft: (draft) => draft },
    }, true)
    const save = (extra) => route.PUT(new Request('http://localhost/draft', { method: 'PUT', body: JSON.stringify({ novelId: 'novel', chapterId: 'chapter', content: 'AFTER', planning: 'NEW PLAN', reasoning: 'WHY', ...extra }) }), { params: Promise.resolve({ panelId: 'panel' }) })
    assert.equal((await save({ promptSnapshotJson: '{"instruction":"CHANGED"}' })).status, 409)
    assert.equal(saves, 0)
    assert.equal((await save({})).status, 200)
    assert.equal(row.content, 'AFTER')
    assert.equal(row.planning, 'NEW PLAN')
    // The run's reasoning is saved with the draft, so a reload of the panel still shows it.
    assert.equal(row.reasoning, 'WHY')
    assert.equal(row.promptSnapshotJson, '{"instruction":"ORIGINAL"}')
})
