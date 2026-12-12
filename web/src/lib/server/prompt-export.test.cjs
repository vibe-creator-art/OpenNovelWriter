const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./agent/tools/test-harness.cjs')

const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })

function loadTs(relativePath, mocks = {}) {
    const code = ts.transpileModule(fs.readFileSync(path.join(src, relativePath), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', code)((name) => mocks[name] ?? (name.startsWith('@/') ? jiti(name) : require(name)), module, module.exports)
    return module.exports
}

function record(id, name, category, content) {
    return {
        id, name, category, ownerId: 'owner', description: `${name} description`,
        messagesJson: JSON.stringify([{ id: `${id}-message`, role: category === 'component' ? 'assistant' : 'user', content }]),
        inputsJson: '[]', modelRefsJson: '[{"connectionId":"conn","modelId":"private-model"}]', historyJson: '[]',
        agentCallMode: 'generate_then_agent', isNsfw: false,
        sortOrder: 0, sourcePresetId: null, sourcePresetRevision: null,
        createdAt: new Date('2026-09-25T00:00:00Z'), updatedAt: new Date('2026-09-25T01:00:00Z'),
    }
}

function fixture() {
    const records = [
        record('root', '预设-通用续写', 'chapter_continuation', '{% include "Style" %}{% include "Shared" %}{{ instruction }}'),
        record('style', 'Style', 'component', '{% include "shared" %}STYLE'),
        record('shared', 'Shared', 'component', 'SHARED'),
        record('other', 'Other', 'chapter_continuation', '{% include "Style" %}{{ instruction }}'),
    ]
    const queries = []
    let builtinReads = 0
    let builtinDescription
    const presets = loadTs('presets/index.ts', {
        'server-only': {},
        'node:fs': {
            ...fs,
            readFileSync(file, ...args) {
                builtinReads++
                const text = fs.readFileSync(file, ...args)
                if (!builtinDescription) return text
                const preset = JSON.parse(text)
                preset.metadata.description = builtinDescription
                return JSON.stringify(preset)
            },
        },
    })
    const service = loadTs('lib/server/prompt-authoring.ts', {
        '@/lib/db': { prisma: {
            prompt: { findMany: async (query) => { queries.push(query); return records } },
            promptDefault: { findMany: async (query) => { queries.push(query); return [{ category: 'chapter_continuation', promptId: 'root' }] } },
        } },
        '@/presets': presets,
    })
    return {
        records, queries, service,
        export: (options = {}) => service.buildPromptExport({ ownerId: 'owner', ...options }),
        builtinReads: () => builtinReads,
        changeBuiltinDescription: (value) => { builtinDescription = value },
    }
}

test('default export contains only the owner library, descriptions and edit identifiers', async () => {
    const f = fixture()
    const result = await f.export()
    assert.equal(result.ok, true)
    const { manifest, prompts, examples } = result.data
    assert.equal(manifest.source, 'library')
    assert.equal(manifest.entry, null)
    assert.equal(prompts.length, 4)
    assert.deepEqual(examples, [])
    assert.deepEqual(manifest.examples, [])
    assert.equal(f.builtinReads(), 0)
    for (const query of f.queries) assert.deepEqual(query.where, { ownerId: 'owner' })
    assert.equal(manifest.prompts[0].description, f.records[0].description)
    assert.equal(prompts[0].id, 'root')
    assert.equal(prompts[0].updatedAt, '2026-09-25T01:00:00.000Z')
    assert.equal('boundSkills' in manifest.prompts[0], false)
    assert.deepEqual(manifest.prompts[0].defaultFor, ['chapter_continuation'])
    assert.equal('modelRefs' in prompts[0], false)
    assert.equal('history' in prompts[0], false)
})

test('named export follows nested includes once and reports reverse usages outside the exported files', async () => {
    const f = fixture()
    const { data } = await f.export({ name: '  预设-通用续写  ' })
    assert.deepEqual(data.prompts.map((prompt) => prompt.id), ['root', 'style', 'shared'])
    assert.deepEqual(data.manifest.entry, { name: '预设-通用续写', fileName: 'prompts/root.json' })
    assert.deepEqual(data.manifest.prompts.find((prompt) => prompt.id === 'style').includedBy, ['预设-通用续写', 'Other'])
    assert.deepEqual(data.manifest.prompts.find((prompt) => prompt.id === 'shared').includedBy, ['预设-通用续写', 'Style'])
    assert.equal(f.builtinReads(), 0)
})

test('components can be exported directly by case-insensitive exact name', async () => {
    const { data } = await fixture().export({ name: ' stYLE ' })
    assert.deepEqual(data.prompts.map((prompt) => prompt.id), ['style', 'shared'])
    assert.deepEqual(data.manifest.entry, { name: 'Style', fileName: 'prompts/style.json' })
})

test('builtin export reads the current asset packages without reading the user library', async () => {
    const f = fixture()
    const { data } = await f.export({ source: 'builtin' })
    const assetCount = fs.readdirSync(path.join(src, 'presets/assets')).filter((name) => name.endsWith('.json')).length
    assert.equal(data.examples.length, assetCount)
    assert.deepEqual(data.prompts, [])
    assert.deepEqual(f.queries, [])
    assert.equal(f.builtinReads(), assetCount)
    const descriptions = new Map()
    for (const example of data.examples) {
        const index = data.manifest.examples.find((entry) => entry.presetId === example.preset.metadata.presetId)
        assert.equal(index.category, example.preset.bundle.prompts[0].category)
        assert.equal(index.description, example.preset.metadata.description)
        assert.equal('revision' in index, false)
        assert.ok(example.preset.metadata.revision > 0)
        for (const prompt of example.preset.bundle.prompts) {
            assert.ok(prompt.description?.trim(), prompt.name)
            if (descriptions.has(prompt.name)) assert.equal(prompt.description, descriptions.get(prompt.name))
            descriptions.set(prompt.name, prompt.description)
        }
    }
    f.changeBuiltinDescription('Updated asset description')
    const fresh = await f.export({ source: 'builtin', name: '  预设-通用续写  ' })
    assert.equal(fresh.data.examples.length, 1)
    assert.equal(fresh.data.examples[0].preset.metadata.description, 'Updated asset description')
    assert.equal(fresh.data.manifest.entry.fileName, `examples/${fresh.data.examples[0].fileName}`)
    assert.ok(fresh.data.examples[0].preset.bundle.prompts.some((prompt) => prompt.name === 'CommonAIMistakes'))
    assert.equal(f.builtinReads(), assetCount * 2)
    assert.deepEqual(f.queries, [])
})

test('missing names do not use fuzzy matching or fall back to the other source', async () => {
    const f = fixture()
    const renamed = fixture()
    renamed.records[0].name = 'Renamed'
    for (const [service, options] of [
        [renamed, { name: '预设-通用续写' }],
        [f, { name: '预设-通用续' }],
        [f, { name: 'Style', source: 'builtin' }],
    ]) {
        const result = await service.export(options)
        assert.equal(result.ok, false)
        assert.equal(result.status, 404)
        assert.ok(result.detail.includes(options.name))
    }
})

function composeService(f) {
    return loadTs('lib/server/continuation-compose.ts', { '@/lib/db': { prisma: {
        prompt: { findMany: async () => f.records },
        chapter: { findFirst: async () => ({ id: 'chapter', content: '', actNumber: 1 }) },
        novel: { findFirst: async () => ({ language: 'en', acts: [], chapters: [], labels: [], outlineActSummaryCollapsesChapters: true }) },
        novelTermState: { findUnique: async () => null },
        outline: { findMany: async () => [] },
        snippet: { findMany: async () => [{ id: 'snippet', title: 'Note', content: 'REFERENCE CONTENT' }] },
    } }, '@/lib/server/model-runner': { describeBoundModels: async () => [] } })
}

function promptTools(t, f, compose, novelId = 'novel') {
    const workspace = createSessionWorkspace(t)
    workspace.context.novelId = novelId
    const load = createLoader({ mocks: {
        '@/lib/server/prompt-authoring': f.service,
        '@/lib/server/continuation-compose': compose ?? {},
        '@/lib/db': { prisma: { novel: { findFirst: async ({ where }) => where.id === 'novel' && where.ownerId === 'owner' ? { id: 'novel', language: 'en' } : null } } },
    } })
    const library = load('lib/server/agent/tools/library.ts')
    const continuation = load('lib/server/agent/tools/continuation.ts')
    return { ...workspace, ...createToolRunner(load, workspace.context, (context) => [
        ...library.createLibraryTools(context),
        ...continuation.createContinuationTools(context),
    ]) }
}

test('export_prompt writes the selected definitions into artifacts and returns only paths and metadata', async (t) => {
    const f = fixture()
    const tools = promptTools(t, f)
    assert.deepEqual(tools.tool('export_prompt').parameters.required, ['directoryPath'])
    for (const [index, options] of [{}, { name: '预设-通用续写' }, { source: 'builtin' }, { source: 'builtin', name: '预设-通用续写' }].entries()) {
        const payload = await tools.call('export_prompt', { directoryPath: `artifacts/export-${index}`, ...options })
        assert.equal(payload.directoryPath, `artifacts/export-${index}`)
        const directoryPath = path.join(tools.cwd, payload.directoryPath)
        const manifest = JSON.parse(fs.readFileSync(path.join(tools.cwd, payload.manifestPath), 'utf8'))
        assert.equal(manifest.source, options.source ?? 'library')
        assert.equal(payload.entryPath, manifest.entry ? path.join(payload.directoryPath, manifest.entry.fileName) : null)
        for (const entry of [...manifest.prompts, ...manifest.examples]) {
            const exported = JSON.parse(fs.readFileSync(path.join(directoryPath, entry.fileName), 'utf8'))
            assert.equal(exported.name ?? exported.metadata.name, entry.name)
        }
        assert.equal(fs.existsSync(path.join(directoryPath, 'examples')), options.source === 'builtin')
        assert.equal(fs.existsSync(path.join(directoryPath, 'prompts')), options.source !== 'builtin')
        assert.equal('prompts' in payload, false)
        assert.equal('examples' in payload, false)
    }
    assert.match(await tools.fail('export_prompt', { directoryPath: 'artifacts/missing', name: 'missing' }), /missing/)
    assert.equal(fs.existsSync(path.join(tools.artifacts, 'missing')), false)
    assert.match(await tools.fail('export_prompt', { directoryPath: 'artifacts/export-0' }), /already exists/)
    assert.match(await tools.fail('export_prompt', { directoryPath: 'outside' }), /artifacts\/ directory/)
})

test('exported component inputs round-trip through composition with option IDs, checkboxes and deduplicated selections', async (t) => {
    const { createPromptInput, createPromptCheckboxInput, createPromptContentSelectionInput } = jiti('@/lib/prompt-inputs')
    const custom = createPromptInput(); custom.name = 'Tone'
    custom.custom.dropdown.enabled = true
    custom.custom.dropdown.options = [{ id: 'option-id', label: 'Visible name', content: 'Actual writing requirements.', description: null, color: null }]
    custom.custom.defaultContent = { dropdownOptionIds: ['option-id'], text: '' }
    const checkbox = createPromptCheckboxInput(); checkbox.name = 'Planning'; checkbox.checkbox.defaultChecked = true
    const selection = createPromptContentSelectionInput(); selection.name = 'References'
    const f = fixture()
    f.records[0].messagesJson = JSON.stringify([{ id: 'message', role: 'user', content: '{% include "Style" %}' }])
    f.records[1].inputsJson = JSON.stringify([custom, checkbox, selection])
    f.records[1].messagesJson = JSON.stringify([{ id: 'component-message', role: 'assistant', content: '{{ inputs["Tone"] }}\n{% if inputs["Planning"] %}Make a plan.{% endif %}\n{{ inputs["References"].all }}' }])
    const composition = composeService(f)
    const tools = promptTools(t, f, composition)
    const exported = await tools.call('export_prompt', { directoryPath: 'artifacts/export', name: '预设-通用续写' })
    const definition = JSON.parse(fs.readFileSync(path.join(tools.cwd, exported.entryPath), 'utf8'))
    assert.deepEqual(definition.inputs, [])
    const component = JSON.parse(fs.readFileSync(path.join(tools.artifacts, 'export/prompts/style.json'), 'utf8'))
    assert.deepEqual(component.inputs[0].custom, custom.custom)
    const [option] = component.inputs[0].custom.dropdown.options
    const mdPath = path.join(tools.artifacts, 'continuation.md')
    const args = { promptName: definition.name, chapterId: 'chapter', instruction: 'Continue', mdPath: 'artifacts/continuation.md' }
    assert.equal(Object.hasOwn(tools.tool('compose_chapter_continuation').parameters.properties, 'novelId'), false)
    const defaults = await tools.call('compose_chapter_continuation', args)
    assert.equal(defaults.mdPath, 'artifacts/continuation.md')
    assert.equal(fs.readFileSync(mdPath, 'utf8'), '## user\n\nActual writing requirements.\nMake a plan.\n')
    await tools.call('compose_chapter_continuation', { ...args, inputs: {
        custom: { Tone: { dropdownOptionIds: [option.id], text: 'Author requirement.' } },
        checkbox: { Planning: false },
        contentSelection: { References: [{ kind: 'snippet', snippetId: 'snippet' }, { kind: 'snippet', snippetId: 'snippet' }] },
    } })
    const text = fs.readFileSync(mdPath, 'utf8')
    assert.match(text, /Actual writing requirements\.\n\nAuthor requirement\./)
    assert.equal(text.match(/REFERENCE CONTENT/g).length, 1)
    assert.doesNotMatch(text, /Visible name|Make a plan\./)
    // The novel is the session's; a session whose novel is gone composes nothing.
    assert.match(await promptTools(t, f, composition, 'foreign').fail('compose_chapter_continuation', args), /This novel no longer exists/)
    assert.match(await tools.fail('compose_chapter_continuation', { ...args, mdPath: 'artifacts/continuation.txt' }), /\.md file/)
})

test('compose_chapter_continuation writes nothing for a template with errors and names every issue', async (t) => {
    const f = fixture()
    f.records[0].messagesJson = JSON.stringify([
        { id: 'system', role: 'system', content: 'Rules' },
        { id: 'user', role: 'user', content: '{% include "Style" %}\n{{ instruction.text }}' },
    ])
    f.records[1].messagesJson = JSON.stringify([{ id: 'component-message', role: 'assistant', content: '{{ chapter.text }}\n{% include "Shared" %}' }])
    const tools = promptTools(t, f, composeService(f))
    const args = { promptName: '预设-通用续写', chapterId: 'chapter', instruction: 'Continue', mdPath: 'artifacts/continuation.md' }
    const message = await tools.fail('compose_chapter_continuation', args)
    assert.match(message, /Nothing was composed: the template of prompt "预设-通用续写" has 2 errors\./)
    assert.ok(message.includes('- Prompt "预设-通用续写", messages[1], line 2: invalid_member: instruction.text'), message)
    assert.ok(message.includes('- Prompt "预设-通用续写", component "Style", line 1: invalid_member: chapter.text'), message)
    assert.equal(fs.existsSync(path.join(tools.artifacts, 'continuation.md')), false)
})
