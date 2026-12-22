/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner, jiti } = require('./test-harness.cjs')

const { ONW_WRITE_TOOL_NAMES, agentToolNameFromTitle } = jiti('@/lib/agent-tools')

const DIRECT_TOOLS = ['edit_chapter_content', 'get_writing_context', 'query_story_state', 'retrieve_story_context']
const OPTIONAL_SKILLS = ['edit-prompts', 'edit-skills', 'onw-pet-studio']
// Tools whose names say they change the novel; the editor reloads the novel after each one.
const NOVEL_WRITE_NAME = /^(create|update|edit|delete|upsert|add|merge|sync|assert|retract|set|upload)_/

function catalogue(t, mocks = {}) {
    const workspace = createSessionWorkspace(t)
    const refreshed = []
    const load = createLoader({ mocks: {
        '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async (context) => { refreshed.push(context.sessionId) } },
        '@/lib/server/hybrid-retrieval': {},
        ...mocks,
    } })
    const index = load('lib/server/agent/tools/index.ts')
    return { ...workspace, load, index, refreshed }
}

test('the session gets all 46 ONW tools: four direct, the rest deferred with Chinese keywords', (t) => {
    const { index, context } = catalogue(t)
    const specs = index.createOnwToolSpecs(context)
    const tools = index.createOnwTools(context, OPTIONAL_SKILLS)
    const names = specs.map((spec) => spec.name)
    assert.equal(names.length, 46)
    assert.equal(new Set(names).size, 46)
    assert.deepEqual(tools.filter((tool) => tool.exposure === 'direct').map((tool) => tool.name).sort(), [...DIRECT_TOOLS].sort())
    for (const [i, tool] of tools.entries()) {
        const spec = specs[i]
        assert.equal(tool.namespace.name, 'opennovelwriter')
        assert.equal(tool.parameters.type, 'object', tool.name)
        assert.equal(tool.executionMode, spec.readOnly ? 'parallel' : 'sequential', tool.name)
        assert.equal(tool.annotations.readOnlyHint, spec.readOnly === true, tool.name)
        if (tool.exposure === 'deferred') {
            assert.ok(spec.keywords?.trim(), `${tool.name} needs keywords`)
            assert.match(tool.description, /\n\n关键词：\S/, tool.name)
        } else {
            assert.doesNotMatch(tool.description, /关键词/)
        }
        // ONW's own opening replaces Pi's tool list and rules, so a tool's rules live in its description.
        assert.equal(tool.promptSnippet, undefined, tool.name)
        assert.equal(tool.promptGuidelines, undefined, tool.name)
        if (tool.name.startsWith('delete_')) assert.equal(tool.annotations.destructiveHint, true, tool.name)
    }
})

test('no tool takes a novel id: every tool works on the session\'s novel', (t) => {
    const { index, context } = catalogue(t)
    for (const tool of index.createOnwTools(context, OPTIONAL_SKILLS)) {
        assert.equal(Object.hasOwn(tool.parameters.properties ?? {}, 'novelId'), false, tool.name)
        assert.doesNotMatch(JSON.stringify(tool.parameters), /novelId|novel_id/, tool.name)
        assert.doesNotMatch(tool.description, /novelId|novel_id/, tool.name)
    }
})

test('act numbers are integers in every tool that takes one', (t) => {
    const { index, context } = catalogue(t)
    const seen = []
    for (const tool of index.createOnwTools(context, OPTIONAL_SKILLS)) {
        for (const [name, schema] of Object.entries(tool.parameters.properties ?? {})) {
            if (!/actNumber$/i.test(name)) continue
            seen.push(`${tool.name}.${name}`)
            assert.equal(schema.type, 'integer', `${tool.name}.${name}`)
        }
    }
    for (const name of ['update_act_title.actNumber', 'update_act_summary.actNumber', 'create_act.afterActNumber']) {
        assert.ok(seen.includes(name), `${name} not found among ${seen.join(', ')}`)
    }
})

test('the tools of an optional skill are registered only while the author has that skill on', (t) => {
    const { index, context } = catalogue(t)
    const names = (skills) => index.createOnwTools(context, skills).map((tool) => tool.name)
    const all = names(OPTIONAL_SKILLS)
    const gated = { 'edit-prompts': ['apply_prompt_changes'], 'edit-skills': ['export_skill_library', 'apply_skill_changes'], 'onw-pet-studio': ['install_pet'] }
    assert.deepEqual(all.filter((name) => !names([]).includes(name)).sort(), Object.values(gated).flat().sort())
    for (const [skill, tools] of Object.entries(gated)) {
        assert.deepEqual(names([skill]).filter((name) => !names([]).includes(name)).sort(), [...tools].sort(), skill)
    }
    // Continuation reads prompt definitions without the edit-prompts skill.
    assert.equal(names([]).includes('export_prompt'), true)
})

test('the client-side write-tool set matches the tools that change the novel', (t) => {
    const { index, context } = catalogue(t)
    const specs = index.createOnwToolSpecs(context)
    const byName = new Map(specs.map((spec) => [spec.name, spec]))
    for (const name of ONW_WRITE_TOOL_NAMES) {
        assert.ok(byName.has(name), `${name} is not a tool`)
        assert.notEqual(byName.get(name).readOnly, true, `${name} is read-only`)
    }
    assert.deepEqual(specs.filter((spec) => NOVEL_WRITE_NAME.test(spec.name)).map((spec) => spec.name).sort(), [...ONW_WRITE_TOOL_NAMES].sort())
    assert.equal(agentToolNameFromTitle('edit_chapter_content'), 'edit_chapter_content')
    assert.equal(agentToolNameFromTitle('search_content: 重逢'), 'search_content')
})

test('write tools refresh the session projection after they succeed; read tools and failures do not', async (t) => {
    const f = catalogue(t)
    const { defineOnwTool } = f.load('lib/server/agent/tools/context.ts')
    const write = defineOnwTool(f.context, { name: 'create_act', description: 'x', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true }) })
    const read = defineOnwTool(f.context, { name: 'export_prompt', description: 'x', readOnly: true, parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true }) })
    const failing = defineOnwTool(f.context, { name: 'delete_act', description: 'x', parameters: { type: 'object', properties: {} }, run: async () => { throw new Error('Act 9 was not found.') } })
    await write.execute('1', {})
    await read.execute('2', {})
    await assert.rejects(failing.execute('3', {}), /Act 9 was not found/)
    assert.deepEqual(f.refreshed, ['session'])
})

test('results are JSON text cut at 20,000 characters, with the tool\'s own advice on asking for less', async (t) => {
    const f = catalogue(t)
    const { defineOnwTool, MAX_RESULT_CHARS } = f.load('lib/server/agent/tools/context.ts')
    assert.equal(MAX_RESULT_CHARS, 20_000)
    const spec = { name: 'inspect_story_ledger', description: 'x', readOnly: true, parameters: { type: 'object', properties: {} }, run: async () => ({ text: 'x'.repeat(30_000) }) }
    const text = (await defineOnwTool(f.context, spec).execute('1', {})).content[0].text
    assert.equal(text.startsWith('{"text":"xxx'), true)
    assert.match(text, /\[Cut off: the result is 30011 characters and only the first 20000 are shown, so the JSON above is incomplete\. Ask for less in one call\.\]$/)
    assert.ok(text.length < 20_200)
    const hinted = (await defineOnwTool(f.context, { ...spec, narrowHint: 'Pass entityId.' }).execute('1', {})).content[0].text
    assert.match(hinted, /is incomplete\. Pass entityId\.\]$/)
    const short = (await defineOnwTool(f.context, { ...spec, run: async () => ({ ok: true }) }).execute('1', {})).content[0].text
    assert.equal(short, '{"ok":true}')
    // A tool that writes text gets it to the model as it is, line breaks and quotes included.
    const lines = '账本："甲"\n\n- 乙'
    assert.equal((await defineOnwTool(f.context, { ...spec, run: async () => lines }).execute('1', {})).content[0].text, lines)
    const long = (await defineOnwTool(f.context, { ...spec, run: async () => '长'.repeat(30_000) }).execute('1', {})).content[0].text
    assert.match(long, /^长{20000}\n\n\[Cut off: the result is 30000 characters and only the first 20000 are shown, so the text above is incomplete\./)
})

test('a tool can give the interface more than it gives the model', async (t) => {
    const f = catalogue(t)
    const { defineOnwTool, withToolDisplay } = f.load('lib/server/agent/tools/context.ts')
    const base = { name: 'edit_chapter_content', description: 'x', parameters: { type: 'object', properties: {} } }
    const shown = await defineOnwTool(f.context, { ...base, run: async () => withToolDisplay({ ok: true, chars: 3 }, { ok: true, text: 'abc' }) }).execute('1', {})
    assert.equal(shown.content[0].text, '{"ok":true,"chars":3}')
    assert.deepEqual(JSON.parse(shown.details.displayText), { ok: true, text: 'abc' })
    const plain = await defineOnwTool(f.context, { ...base, run: async () => ({ ok: true }) }).execute('2', {})
    assert.equal(plain.details, undefined)
})

test('artifact paths may be relative or absolute but must stay inside this session\'s artifacts/', async (t) => {
    const f = catalogue(t)
    const context = f.load('lib/server/agent/tools/context.ts')
    fs.writeFileSync(path.join(f.artifacts, 'note.md'), 'hello')
    const real = fs.realpathSync(path.join(f.artifacts, 'note.md'))
    assert.equal(await context.resolveArtifactFile(f.context, 'artifacts/note.md', 'mdPath', ['.md']), real)
    assert.equal(await context.resolveArtifactFile(f.context, path.join(f.artifacts, 'note.md'), 'mdPath', ['.md']), real)
    assert.equal(await context.readArtifactMarkdown(f.context, 'artifacts/note.md', 'mdPath'), 'hello')

    fs.writeFileSync(path.join(f.cwd, 'root.md'), 'outside artifacts')
    fs.symlinkSync(path.join(f.cwd, 'root.md'), path.join(f.artifacts, 'escape.md'))
    for (const raw of ['root.md', 'artifacts/../root.md', 'artifacts/escape.md', '/etc/hosts.md']) {
        await assert.rejects(context.resolveArtifactFile(f.context, raw, 'mdPath', ['.md']), /artifacts\/ directory|does not exist/, raw)
    }
    await assert.rejects(context.resolveArtifactFile(f.context, 'artifacts/note.md', 'jsonPath', ['.json']), /\.json file/)
    await assert.rejects(context.resolveArtifactOutputFile(f.context, 'novel/x.md', 'mdPath', '.md'), /artifacts\/ directory/)
    await assert.rejects(context.resolveArtifactOutputFile(f.context, 'artifacts', 'mdPath', '.md'), /\.md file/)
    assert.equal(await context.resolveArtifactOutputFile(f.context, 'artifacts/deep/new.md', 'mdPath', '.md'), path.join(f.artifacts, 'deep', 'new.md'))
    await assert.rejects(context.resolveArtifactNewDirectory(f.context, 'artifacts/deep', 'directoryPath'), /already exists/)
    await assert.rejects(context.resolveArtifactNewDirectory(f.context, 'artifacts', 'directoryPath'), /artifacts\/ directory/)
    assert.equal(await context.artifactLlmRef(f.context, path.join(f.artifacts, 'deep', 'new.md')), 'llm:deep/new.md')
})

test('long-running tools hand Pi\'s abort signal to the work they start', async (t) => {
    const seen = {}
    const f = catalogue(t, {
        '@/lib/db': { prisma: { novel: { findFirst: async () => ({ id: 'novel', language: 'en' }) } } },
        '@/lib/server/model-runner': {
            loadRunnableModel: async () => ({ model: { id: 'm' }, modelName: 'M', connectionName: 'C' }),
            runModel: async (_target, { signal }) => { seen.run_llm = signal; throw new Error('Aborted.') },
        },
        '@/lib/server/hybrid-retrieval': {
            searchNovelChapters: async (_db, { signal }) => { seen.chapters = signal; return { query: 'q', topK: 5, modes: {}, warnings: [], results: [] } },
        },
        '@/lib/server/story-graph-retrieval': {
            searchNovelStoryGraph: async (_db, { signal }) => { seen.graph = signal; return { modes: {}, filters: {}, warnings: [], results: [] } },
        },
        '@/lib/server/gpt-image': {
            normalizeImageDirect: (value) => ({ title: 'T', items: [value] }),
            resolveImageBackend: async ({ backend }) => ({ kind: backend }),
            generateImageArtifacts: async ({ signal, directoryPath }, backend) => {
                seen.images = { signal, directoryPath, backend: backend.kind }
                return { result: { ok: true }, outputs: [] }
            },
        },
    })
    const tools = createToolRunner(f.load, f.context, f.index.createOnwToolSpecs)
    const controller = new AbortController()
    fs.writeFileSync(path.join(f.artifacts, 'chat.md'), '## user\n\nHi\n')
    await assert.rejects(tools.tool('run_llm').execute('1', { mdPath: 'artifacts/chat.md', model: 'conn:m' }, controller.signal), /Aborted/)
    await tools.call('retrieve_story_context', { query: 'q', includeKnowledgeGraph: true }, controller.signal)
    await tools.call('generate_images', { directoryPath: 'artifacts/images/a', prompt: 'A cat' }, controller.signal)
    assert.equal(seen.run_llm, controller.signal)
    assert.equal(seen.chapters, controller.signal)
    assert.equal(seen.graph, controller.signal)
    assert.equal(seen.images.signal, controller.signal)
    assert.equal(seen.images.directoryPath, path.join(f.artifacts, 'images', 'a'))
    assert.equal(seen.images.backend, 'auto')
})

test('run_llm takes a model TOKEN and the conversation file, nothing else, and reports a reply cut at the output limit', async (t) => {
    const loaded = []
    const f = catalogue(t, {
        '@/lib/server/model-runner': {
            loadRunnableModel: async (ownerId, ref) => { loaded.push(ref); return { model: { id: ref.modelId }, modelName: 'Kimi', connectionName: 'Go' } },
            runModel: async () => ({ text: 'Half a sen', truncated: true }),
        },
    })
    const tools = createToolRunner(f.load, f.context, f.index.createOnwToolSpecs)
    const schema = tools.tool('run_llm').parameters
    assert.deepEqual(Object.keys(schema.properties).sort(), ['mdPath', 'model'])
    assert.deepEqual(schema.required, ['mdPath', 'model'])
    fs.writeFileSync(path.join(f.artifacts, 'chat.md'), '## user\n\nHi\n')
    assert.match(await tools.fail('run_llm', { mdPath: 'artifacts/chat.md', model: 'no-colon' }), /not a model TOKEN/)
    const reply = await tools.call('run_llm', { mdPath: 'artifacts/chat.md', model: 'conn:kimi%20k3' })
    assert.deepEqual(loaded, [{ connectionId: 'conn', modelId: 'kimi k3' }])
    assert.equal(reply.truncated, true)
    assert.deepEqual([reply.modelId, reply.modelName, reply.connectionName], ['kimi k3', 'Kimi', 'Go'])
    assert.match(fs.readFileSync(path.join(f.artifacts, 'chat.md'), 'utf8'), /## assistant\n\nHalf a sen\n$/)
})

test('retrieve_story_context gives each chapter its place, file and excerpts, without scores or search internals', async (t) => {
    const f = catalogue(t, {
        '@/lib/db': { prisma: {
            novel: { findFirst: async () => ({ id: 'novel', language: 'zh-CN' }) },
            chapter: { findMany: async () => [{ id: 'c2', title: '夜谈', actNumber: 1, order: 1 }, { id: 'c1', title: '开端', actNumber: 1, order: 0 }] },
        } },
        '@/lib/server/hybrid-retrieval': {
            searchNovelChapters: async () => ({
                query: 'q', topK: 5, modes: { bm25: true, embedding: false }, warnings: ['Embedding index is not ready.'],
                results: [{ chapterId: 'c2', chapterTitle: '夜谈', actNumber: 1, chapterOrder: 1, score: 0.82, bm25Score: 3.1, embeddingScore: null, excerpts: [{ firstLine: 12, lastLine: 12, text: '…林羽推开门。' }, { firstLine: 40, lastLine: 46, text: '掌柜笑了。' }] }],
            }),
        },
        '@/lib/server/story-graph-retrieval': {
            searchNovelStoryGraph: async () => ({ modes: {}, filters: {}, warnings: [], results: [{ kind: 'entity', entity: { id: 'e1', name: '林羽', kind: 'CHARACTER' } }] }),
        },
    })
    const tools = createToolRunner(f.load, f.context, f.index.createOnwToolSpecs)
    assert.match(tools.tool('retrieve_story_context').description, /up to 2 `excerpts`.*about 300 characters each/)
    assert.deepEqual(await tools.call('retrieve_story_context', { query: '林羽回到客栈' }), {
        ok: true,
        results: [{
            chapterId: 'c2', chapterNumber: 2, chapterTitle: '夜谈', file: 'novel/chapters/c2.md',
            excerpts: [{ lines: '12', text: '…林羽推开门。' }, { lines: '40-46', text: '掌柜笑了。' }],
        }],
        warnings: ['Embedding index is not ready.'],
    })
    const withGraph = await tools.call('retrieve_story_context', { query: '林羽回到客栈', includeKnowledgeGraph: true })
    assert.deepEqual(withGraph.storyState, [{ kind: 'entity', entity: { id: 'e1', name: '林羽', kind: 'CHARACTER' } }])
    assert.match(await tools.fail('retrieve_story_context', { query: 'q', topK: 51 }), /topK must not exceed 50/)
})

test('retrieve_story_context hands the Story State search a moment to look at, or one to look after', async (t) => {
    const searches = []
    const f = catalogue(t, {
        '@/lib/db': { prisma: { novel: { findFirst: async () => ({ id: 'novel', language: 'zh-CN' }) } } },
        '@/lib/server/hybrid-retrieval': {
            searchNovelChapters: async () => ({ query: 'q', topK: 5, modes: {}, warnings: [], results: [] }),
        },
        '@/lib/server/story-graph-retrieval': {
            searchNovelStoryGraph: async (_db, input) => { searches.push(input); return { modes: {}, filters: {}, warnings: [], results: [] } },
        },
    })
    const tools = createToolRunner(f.load, f.context, f.index.createOnwToolSpecs)
    const properties = tools.tool('retrieve_story_context').parameters.properties
    assert.deepEqual(Object.keys(properties).sort(), ['afterMomentId', 'atMomentId', 'includeKnowledgeGraph', 'query', 'topK'])
    await tools.call('retrieve_story_context', { query: '洛海瑶在哪', includeKnowledgeGraph: true })
    await tools.call('retrieve_story_context', { query: '洛海瑶在哪', includeKnowledgeGraph: true, atMomentId: 'm3' })
    await tools.call('retrieve_story_context', { query: '洛海瑶在哪', includeKnowledgeGraph: true, afterMomentId: 'm1' })
    assert.deepEqual(searches.map(({ atMomentId, afterMomentId }) => [atMomentId, afterMomentId]), [[null, null], ['m3', null], [null, 'm1']])
    assert.match(await tools.fail('retrieve_story_context', { query: 'q', atMomentId: ' ' }), /atMomentId cannot be empty/)
})
