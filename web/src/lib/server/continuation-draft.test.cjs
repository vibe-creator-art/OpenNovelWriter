/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createJiti } = require('jiti')
const { parseLlmConversation } = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') } })('@/lib/server/llm-conversation')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./agent/tools/test-harness.cjs')

function fixture(t, runModel = async () => { throw new Error('Unexpected model call') }) {
    const workspace = createSessionWorkspace(t)
    const draft = { panelId: 'panel', novelId: 'novel', chapterId: 'chapter', agentSessionId: 'session', content: '第一段。\n\n第二段。', planning: '保留人物动机。', updatedBy: 'user' }
    const writes = []
    let owned = true
    const prisma = {
        novel: { findFirst: async ({ where }) => owned && where.id === draft.novelId && where.ownerId === 'owner' ? { id: draft.novelId, language: 'zh-CN' } : null },
        continuationDraft: {
            // A panel is looked up inside the session's novel.
            findFirst: async ({ where }) => where.panelId === draft.panelId && where.novelId === draft.novelId ? draft : null,
            update: async ({ where, data }) => {
                assert.equal(where.panelId, draft.panelId)
                writes.push(data)
                Object.assign(draft, data)
                return draft
            },
        },
    }
    const load = createLoader({ mocks: {
        '@/lib/db': { prisma },
        '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
        '@/lib/server/model-runner': {
            loadRunnableModel: async (ownerId, ref) => {
                assert.equal(ownerId, 'owner')
                assert.deepEqual(ref, { connectionId: 'conn', modelId: 'vendor/writer model' })
                return { model: { id: 'vendor/writer model' }, modelName: 'Writer', connectionName: 'Relay' }
            },
            runModel,
        },
    } })
    const continuation = load('lib/server/agent/tools/continuation.ts')
    const media = load('lib/server/agent/tools/media.ts')
    const tools = createToolRunner(load, workspace.context, (context) => [
        ...continuation.createContinuationTools(context),
        ...media.createMediaTools(context),
    ])
    return { ...workspace, draft, writes, ...tools, denyAccess: () => { owned = false } }
}

test('export refreshes the draft file from author edits and commits file edits with planning intact', async (t) => {
    const f = fixture(t)
    const first = await f.call('get_continuation_draft', { panelId: 'panel' })
    assert.equal(first.isEmpty, false)
    assert.equal(Object.hasOwn(first, 'content'), false)
    assert.equal(Object.hasOwn(first, 'planning'), false)
    assert.equal(path.dirname(first.mdPath), 'artifacts')
    const mdPath = path.join(f.cwd, first.mdPath)
    assert.deepEqual(parseLlmConversation(fs.readFileSync(mdPath, 'utf8')), [
        { role: 'assistant', content: `<Planning>\n${f.draft.planning}\n</Planning>\n\n<Content>\n${f.draft.content}\n</Content>` },
    ])
    assert.equal(f.writes.length, 0)

    f.draft.content = '作者修改。\n\n第二段。'
    const latest = await f.call('get_continuation_draft', { panelId: 'panel' })
    assert.equal(latest.mdPath, first.mdPath)
    const markdown = fs.readFileSync(mdPath, 'utf8')
    assert.ok(markdown.includes('作者修改。'))
    fs.writeFileSync(mdPath, markdown.replace('第二段。', '修改后的第二段，保留字面符号 \\n。'))
    // Relative (session-root) and absolute paths name the same artifact.
    const saved = await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath: latest.mdPath } })
    assert.equal(saved.panelId, 'panel')
    await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath } })
    assert.deepEqual(f.writes, Array(2).fill({ content: '作者修改。\n\n修改后的第二段，保留字面符号 \\n。', planning: '保留人物动机。', updatedBy: 'agent' }))
})

test('an empty draft can submit the latest run_llm reply directly from the continuation file', async (t) => {
    const f = fixture(t, async (target, input) => {
        assert.equal(target.modelName, 'Writer')
        assert.equal(input.sessionId, 'session')
        assert.deepEqual(input.messages, [{ role: 'system', content: '写作要求' }, { role: 'user', content: '已拼装的上下文' }])
        return { text: '<Planning>生成规划</Planning>\n\n<Content>第一段。\n\n第二段。</Content>', truncated: false }
    })
    f.draft.content = ''
    f.draft.planning = ''
    const empty = await f.call('get_continuation_draft', { panelId: 'panel' })
    assert.equal(empty.isEmpty, true)
    fs.writeFileSync(path.join(f.artifacts, 'continuation.md'), '## system\n\n写作要求\n\n## user\n\n已拼装的上下文\n')
    const reply = await f.call('run_llm', { mdPath: 'artifacts/continuation.md', model: 'conn:vendor/writer%20model' })
    assert.deepEqual(reply, {
        ok: true, ref: 'llm:continuation.md', suggestedLink: '[模型回复](llm:continuation.md)',
        assistantIndex: 0, modelId: 'vendor/writer model', modelName: 'Writer', connectionName: 'Relay',
    })
    await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath: 'artifacts/continuation.md' } })
    assert.equal(f.draft.content, '第一段。\n\n第二段。')
    assert.equal(f.draft.planning, '生成规划')
    assert.deepEqual(fs.readdirSync(f.artifacts).sort(), [path.basename(empty.mdPath), 'continuation.md'].sort())
    assert.ok(!fs.readFileSync(path.join(f.cwd, empty.mdPath), 'utf8').includes('第一段'))

    fs.appendFileSync(path.join(f.artifacts, 'continuation.md'), '\n## assistant\n\n最终版本。\n')
    await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath: 'artifacts/continuation.md' } })
    assert.equal(f.draft.content, '最终版本。')
    assert.equal(f.draft.planning, '')
})

test('empty tagged sections stay empty when the exported draft is submitted', async (t) => {
    const f = fixture(t)
    f.draft.content = ''
    const exported = await f.call('get_continuation_draft', { panelId: 'panel' })
    assert.equal(exported.isEmpty, true)
    await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath: exported.mdPath } })
    assert.equal(f.draft.content, '')
    assert.equal(f.draft.planning, '保留人物动机。')
    fs.writeFileSync(path.join(f.cwd, exported.mdPath), '## assistant\n\n<Content>\n\n</Content>\n')
    await f.call('set_continuation_draft', { panelId: 'panel', source: { mdPath: exported.mdPath } })
    assert.equal(f.draft.content, '')
    assert.equal(f.draft.planning, '')
})

test('draft tools require a file source inside this session and retain panel ownership checks', async (t) => {
    const f = fixture(t)
    const schema = f.tool('set_continuation_draft').parameters
    assert.deepEqual(schema.required, ['panelId', 'source'])
    assert.equal(Object.hasOwn(schema.properties, 'text'), false)
    assert.equal(Object.hasOwn(schema.properties, 'planning'), false)
    await f.fail('set_continuation_draft', { panelId: 'panel', text: 'Literal text' })
    const outside = path.join(path.dirname(f.cwd), `${path.basename(f.cwd)}-outside.md`)
    fs.writeFileSync(outside, '## assistant\n\nOutside.\n')
    t.after(() => fs.rmSync(outside, { force: true }))
    assert.match(await f.fail('set_continuation_draft', { panelId: 'panel', source: { mdPath: outside } }), /artifacts\/ directory/)
    assert.match(await f.fail('set_continuation_draft', { panelId: 'panel', source: { mdPath: `../${path.basename(outside)}` } }), /artifacts\/ directory/)
    assert.equal(f.writes.length, 0)
    const exported = await f.call('get_continuation_draft', { panelId: 'panel' })
    // A panel that belongs to another novel is not reachable from this session.
    f.draft.novelId = 'another-novel'
    assert.match(await f.fail('get_continuation_draft', { panelId: 'panel' }), /No continuation panel with id panel was found/)
    assert.match(await f.fail('set_continuation_draft', { panelId: 'panel', source: { mdPath: exported.mdPath } }), /No continuation panel with id panel was found/)
    f.draft.novelId = 'novel'
    f.denyAccess()
    assert.match(await f.fail('get_continuation_draft', { panelId: 'panel' }), /This novel no longer exists/)
    assert.match(await f.fail('set_continuation_draft', { panelId: 'panel', source: { mdPath: exported.mdPath } }), /This novel no longer exists/)
    assert.equal(f.writes.length, 0)
})
