/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./test-harness.cjs')

// Stored with Windows line breaks and two blank lines; the term file shows one blank line.
const DESCRIPTION = '白帝楼创始人，九州第一剑仙。\r\n\r\n\r\n性格孤傲清冷，护短。出剑极快，从不出第二剑。'

/** Term tools over one stored term state; `saved` holds every state written. */
function terms(t, entries) {
    const workspace = createSessionWorkspace(t)
    let stateJson = JSON.stringify({ entries })
    let updatedAt = new Date()
    const saved = []
    const prisma = {
        novel: { findFirst: async () => ({ id: 'novel', language: 'zh-CN' }) },
        novelTermState: {
            findUnique: async () => ({ stateJson, updatedAt }),
            upsert: async ({ update }) => {
                ({ stateJson, updatedAt } = update)
                saved.push(JSON.parse(stateJson))
            },
        },
        $transaction: (run) => run(prisma),
    }
    const mocks = {
        '@/lib/db': { prisma },
        '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
        '@/lib/server/image-gc': { scheduleImageGcSweep: () => {} },
        '@/lib/server/novel-workspace': { syncNovelWorkspaceTerms: async () => {} },
    }
    mocks['@/lib/server/novel-terms'] = createLoader({ mocks })('lib/server/novel-terms.ts')
    const load = createLoader({ mocks })
    const tools = createToolRunner(load, workspace.context, (context) => load('lib/server/agent/tools/terms.ts').createTermTools(context))
    const term = (id) => JSON.parse(stateJson).entries.find((entry) => entry.id === id)
    /** What the author writes in the app meanwhile. */
    const write = (id, fields) => {
        const { entries } = JSON.parse(stateJson)
        stateJson = JSON.stringify({ entries: entries.map((entry) => (entry.id === id ? { ...entry, ...fields } : entry)) })
    }
    return { saved, term, tools, workspace, write }
}

const CHU = { id: 'chu', title: '楚天歌', categoryId: 'characters', description: DESCRIPTION }

test('edit_term changes part of a description in place, matching it as the term file shows it', async (t) => {
    const f = terms(t, [CHU])
    await f.tools.call('edit_term', {
        termId: 'chu',
        descriptionEdits: [
            { old_text: '护短。', new_text: '护短，对门下弟子「$&」极严。' },
            // Copied from the term file, where the two blank lines show as one.
            { old_text: '剑仙。\n\n性格孤傲', new_text: '剑仙。\n\n性格孤高' },
            { old_text: '', new_text: '\n后期揭晓他败过一次。\n' },
        ],
    })
    assert.equal(
        f.term('chu').description,
        '白帝楼创始人，九州第一剑仙。\n\n性格孤高清冷，护短，对门下弟子「$&」极严。出剑极快，从不出第二剑。\n\n后期揭晓他败过一次。'
    )

    // Deleting the only text clears the field, as an empty description does.
    await f.tools.call('edit_term', { termId: 'chu', descriptionEdits: [{ old_text: f.term('chu').description, new_text: '' }] })
    assert.equal(Object.hasOwn(f.term('chu'), 'description'), false)
})

test('a description hunk that does not match saves nothing and says where to copy from', async (t) => {
    const f = terms(t, [CHU])
    const missing = await f.tools.fail('edit_term', {
        termId: 'chu',
        title: '楚白帝',
        descriptionEdits: [{ old_text: '护短。', new_text: '护短，' }, { old_text: '护短。', new_text: 'x' }],
    })
    assert.match(missing, /descriptionEdits\[1\]\.old_text was not found in the description as the earlier hunks left it\./)
    assert.match(missing, /Copy it exactly from the description in novel\/terms\/楚天歌\.md\. Nothing was saved\./)
    assert.match(await f.tools.fail('edit_term', { termId: 'chu', descriptionEdits: [{ old_text: '剑', new_text: '刀' }] }), /appears more than once in the description/)
    assert.match(
        await f.tools.fail('edit_term', { termId: 'chu', description: 'x', descriptionEdits: [{ old_text: '', new_text: 'y' }] }),
        /Provide only one of description, descriptionMdPath or descriptionEdits\./
    )
    assert.equal(f.saved.length, 0)
    assert.equal(f.term('chu').title, '楚天歌')
})

test('aliases are a list of names, stored as the comma-separated field the app reads', async (t) => {
    const f = terms(t, [CHU])
    const aliases = f.tools.tool('create_term').parameters.properties.aliases
    assert.equal(aliases.type, 'array')
    assert.equal(f.tools.tool('edit_term').parameters.properties.aliases.type, 'array')

    // A name list typed into one item is split the way the app splits the field.
    const created = await f.tools.call('create_term', { title: '林晚秋', aliases: ['晚秋', ' 林 姑娘 ', '小秋，秋儿', '晚秋', ' '] })
    assert.equal(f.term(created.term.id).aliases, '晚秋, 林 姑娘, 小秋, 秋儿')

    await f.tools.call('edit_term', { termId: 'chu', aliases: ['白帝', '楚前辈'] })
    assert.equal(f.term('chu').aliases, '白帝, 楚前辈')
    await f.tools.call('edit_term', { termId: 'chu', aliases: [] })
    assert.equal(Object.hasOwn(f.term('chu'), 'aliases'), false)
    assert.match(await f.tools.fail('edit_term', { termId: 'chu', aliases: '白帝, 楚前辈' }), /aliases must be an array of strings, one name per item\./)
})

test('delete_term takes the term out, and the relations other terms have to it', async (t) => {
    const relation = (id, otherId) => ({ id, otherId, direction: 'outgoing', label: '' })
    const f = terms(t, [
        CHU,
        { id: 'lin', title: '林晚秋', categoryId: 'characters', relations: [relation('r1', 'chu'), relation('r2', 'sword')] },
        { id: 'sword', title: '锈剑', categoryId: 'items', relations: [relation('r3', 'chu')] },
    ])
    assert.deepEqual((await f.tools.call('delete_term', { termId: 'chu' })).deleted, { id: 'chu', title: '楚天歌' })
    assert.equal(f.term('chu'), undefined)
    assert.deepEqual(f.term('lin').relations.map((item) => item.id), ['r2'])
    assert.equal(Object.hasOwn(f.term('sword'), 'relations'), false)
    assert.match(await f.tools.fail('delete_term', { termId: 'chu' }), /Term chu was not found in this novel\./)
})

test('what the author writes while a description is read from its file stays', async (t) => {
    const f = terms(t, [CHU, { id: 'lin', title: '林晚秋', categoryId: 'characters' }])
    const file = path.join(f.workspace.artifacts, 'chu.md')
    fs.writeFileSync(file, 'Agent 写的描述。')
    const { readFile } = fs.promises
    t.mock.method(fs.promises, 'readFile', async (...args) => {
        f.write('lin', { description: '作者写的描述。' })
        return readFile(...args)
    })
    await f.tools.call('edit_term', { termId: 'chu', descriptionMdPath: file })
    assert.equal(f.term('chu').description, 'Agent 写的描述。')
    assert.equal(f.term('lin').description, '作者写的描述。')
})
