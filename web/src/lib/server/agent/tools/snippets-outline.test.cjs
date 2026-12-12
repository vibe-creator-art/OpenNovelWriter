/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner, jiti } = require('./test-harness.cjs')

const { countMarkdownWords } = jiti('@/lib/markdown/plain-text')

const NOTE = '# 人物关系\n\n| 角色 | 立场 |\n| --- | --- |\n| 云依 | 主角 |\n\n- [x] 定下结局\n- [ ] 补完支线'

/** Snippet and outline tools over an in-memory prisma; `writes` records every content write. */
function notes(t) {
    const workspace = createSessionWorkspace(t)
    const writes = []
    const snippetLookups = []
    const outlines = new Map()
    const at = new Date('2026-12-01T00:00:00Z')
    const outlineKey = (where) => where.chapterId ?? `act:${where.novelId_type_actNumber?.actNumber}`
    const outlineRow = (row) => ({ id: row.id, type: row.type, actNumber: row.actNumber, chapterId: row.chapterId, wordCount: row.wordCount })
    const prisma = {
        novel: { findFirst: async () => ({ id: 'novel', language: 'zh-CN' }) },
        chapter: { findFirst: async () => ({ id: 'chapter' }) },
        act: { findUnique: async () => ({ id: 'act' }) },
        snippet: {
            // A snippet is looked up inside the session's novel, so one from another novel is not found.
            findFirst: async ({ where }) => {
                snippetLookups.push(where)
                return where.id === 'snippet' ? { id: where.id, title: 'Old', novelId: 'novel' } : null
            },
            create: async ({ data }) => {
                writes.push({ table: 'snippet', data })
                return { id: 'snippet', title: data.title, pinned: data.pinned, novelId: data.novelId, createdAt: at, updatedAt: at }
            },
            update: async ({ where, data }) => {
                writes.push({ table: 'snippet', data })
                return { id: where.id, title: data.title ?? 'Old', pinned: data.pinned ?? false, novelId: 'novel', createdAt: at, updatedAt: at }
            },
        },
        outline: {
            findFirst: async ({ where }) => outlines.get(outlineKey(where)) ?? null,
            findUnique: async ({ where }) => outlines.get(outlineKey(where)) ?? null,
            create: async ({ data }) => {
                writes.push({ table: 'outline', data })
                const row = { id: 'outline', ...data }
                outlines.set(row.chapterId ?? `act:${row.actNumber}`, row)
                return outlineRow(row)
            },
            update: async ({ where, data }) => {
                writes.push({ table: 'outline', data })
                const row = [...outlines.values()].find((item) => item.id === where.id)
                Object.assign(row, data)
                return outlineRow(row)
            },
        },
    }
    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma },
            '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
            '@/lib/server/novel-workspace': {
                syncNovelWorkspaceSnippets: async () => {},
                removeNovelWorkspaceSnippet: async () => {},
                syncNovelWorkspaceDetailedOutlines: async () => {},
            },
        },
        real: ['@/lib/markdown/plain-text'],
    })
    const createSpecs = (context) => [
        ...load('lib/server/agent/tools/snippets.ts').createSnippetTools(context),
        ...load('lib/server/agent/tools/outline.ts').createOutlineTools(context),
    ]
    return { ...workspace, writes, snippetLookups, tools: createToolRunner(load, workspace.context, createSpecs) }
}

test('snippet tools store the Agent\'s Markdown as written and count its words', async (t) => {
    const f = notes(t)
    fs.writeFileSync(path.join(f.artifacts, '人物关系.md'), `\r\n${NOTE}\r\n\r\n`)
    const created = await f.tools.call('create_snippet', { mdPath: 'artifacts/人物关系.md' })
    assert.equal(created.snippetFile, 'novel/snippets/snippet.md')
    assert.deepEqual(Object.keys(created.snippet), ['id', 'title', 'pinned', 'createdAt', 'updatedAt'])
    assert.deepEqual(f.writes.at(-1).data, { novelId: 'novel', title: '人物关系', content: NOTE, pinned: false, wordCount: countMarkdownWords(NOTE) })
    assert.equal(f.writes.at(-1).data.wordCount, 20)

    await f.tools.call('edit_snippet', { snippetId: 'snippet', content: '  **重点**：云依\r\n- 线索一\n' })
    assert.deepEqual(f.writes.at(-1).data, { content: '**重点**：云依\n- 线索一', wordCount: 8 })

    fs.writeFileSync(path.join(f.artifacts, 'rewrite.md'), NOTE)
    await f.tools.call('edit_snippet', { snippetId: 'snippet', mdPath: 'artifacts/rewrite.md', title: '  新标题 ' })
    assert.deepEqual(f.writes.at(-1).data, { title: '新标题', content: NOTE, wordCount: 20 })
    assert.match(await f.tools.fail('edit_snippet', { snippetId: 'snippet', content: '  \n' }), /content is empty/)
    assert.match(await f.tools.fail('edit_snippet', { snippetId: 'elsewhere', title: 'x' }), /was not found in this novel/)
    assert.deepEqual(f.snippetLookups.at(-1), { id: 'elsewhere', novelId: 'novel', novel: { ownerId: 'owner' } })
})

test('create_snippet takes a title and Markdown content directly; a file stays for long notes', async (t) => {
    const f = notes(t)
    await f.tools.call('create_snippet', { title: ' 第三卷伏笔 ', content: `\r\n${NOTE}\r\n` })
    assert.deepEqual(f.writes.at(-1).data, { novelId: 'novel', title: '第三卷伏笔', content: NOTE, pinned: false, wordCount: 20 })

    // Without a title the content's first heading names it; with a file, its name does unless a title is given.
    await f.tools.call('create_snippet', { content: NOTE, pinned: true })
    assert.equal(f.writes.at(-1).data.title, '人物关系')
    assert.equal(f.writes.at(-1).data.pinned, true)
    fs.writeFileSync(path.join(f.artifacts, '人物-关系.md'), NOTE)
    await f.tools.call('create_snippet', { mdPath: 'artifacts/人物-关系.md' })
    assert.equal(f.writes.at(-1).data.title, '人物 关系')
    await f.tools.call('create_snippet', { mdPath: 'artifacts/人物-关系.md', title: '关系表' })
    assert.equal(f.writes.at(-1).data.title, '关系表')

    const count = f.writes.length
    assert.match(await f.tools.fail('create_snippet', { title: '空' }), /Provide exactly one of content or mdPath\./)
    assert.match(await f.tools.fail('create_snippet', { content: NOTE, mdPath: 'artifacts/人物-关系.md' }), /Provide exactly one of content or mdPath\./)
    assert.match(await f.tools.fail('create_snippet', { title: '空', content: ' \n ' }), /The snippet content is empty\./)
    assert.equal(f.writes.length, count)
})

test('outline tools store the Agent\'s Markdown as written and count its words', async (t) => {
    const f = notes(t)
    const created = await f.tools.call('create_outline', { chapterId: 'chapter', content: `\n${NOTE}\n` })
    assert.equal(created.outlineFile, 'novel/DetailedOutline/chapters/chapter.md')
    assert.equal(created.outline.wordCount, 20)
    assert.deepEqual(f.writes.at(-1).data, { novelId: 'novel', type: 'CHAPTER', chapterId: 'chapter', actNumber: null, content: NOTE, wordCount: 20 })

    fs.writeFileSync(path.join(f.artifacts, 'outline.md'), '## 第一幕\n\n1. 相遇\n2. 分别\n')
    const edited = await f.tools.call('edit_outline', { chapterId: 'chapter', mdPath: 'artifacts/outline.md' })
    assert.deepEqual(f.writes.at(-1).data, { content: '## 第一幕\n\n1. 相遇\n2. 分别', wordCount: 7 })
    assert.equal(edited.outline.wordCount, 7)
    assert.match(await f.tools.fail('create_outline', { chapterId: 'chapter', content: 'x' }), /already exists/)
})

test('snippet and outline tool descriptions say the content is Markdown kept as written', (t) => {
    const f = notes(t)
    for (const name of ['create_snippet', 'edit_snippet', 'create_outline', 'edit_outline']) {
        const { description } = f.tools.tool(name)
        assert.match(description, /Markdown and is stored and shown as written/, name)
        assert.doesNotMatch(description, /HTML/, name)
    }
})
