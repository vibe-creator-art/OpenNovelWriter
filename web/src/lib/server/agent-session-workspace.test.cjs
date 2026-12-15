// A session's folder: files of the novel workspace are linked one by one under novel/, the materials
// as one folder, nothing done to the session's links reaches the files they point at, and the
// generated index.md at the root follows the novel.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

const MODULE = 'lib/server/agent-session-workspace.ts'

/** The row agent-workspace-index.ts reads, as Prisma answers its select. */
function novelRow(chapters) {
    return {
        title: '剑起星河',
        language: 'zh-CN',
        acts: [{ number: 1, title: '风起宁州' }],
        chapters: chapters.map((chapter, index) => ({
            id: chapter.id,
            title: chapter.title,
            actNumber: 1,
            order: index,
            wordCount: chapter.wordCount,
            summary: null,
        })),
        materials: [],
        termState: null,
    }
}

function setUp(t) {
    const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-session-workspace-')))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const novelPath = path.join(dataDir, 'agent', 'novels', 'owner', 'novel')
    const write = (relative, content = 'x\n') => {
        const file = path.join(novelPath, relative)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, content, { mode: 0o444 })
    }
    write('chapters.md')
    write('outline.md', '# 剑起星河\n')
    write('chapters/c1.md', '# 第一章\n')
    write('terms/notes.json')

    const database = { novel: novelRow([{ id: 'c1', title: '少年', wordCount: 1200 }]) }
    const mocks = {
        '@/lib/server/data-dir': { getOpenNovelWriterDataDir: () => dataDir },
        '@/lib/server/novel-workspace': {
            NOVEL_WORKSPACE_MATERIALS_DIR: 'materials',
            ensureNovelWorkspace: async () => novelPath,
            getNovelWorkspacePath: () => novelPath,
            getNovelWorkspaceOutlinePath: () => path.join(novelPath, 'outline.md'),
            getNovelWorkspaceDetailedOutlinesPath: () => path.join(novelPath, 'DetailedOutline'),
        },
        '@/lib/db': {
            prisma: {
                novel: {
                    findFirst: async () => {
                        if (database.error) throw database.error
                        return database.novel
                    },
                },
                snippet: { count: async () => 0 },
                storyEntity: { count: async () => 0 },
                storyFact: { count: async () => 0 },
                storyEpisode: { findMany: async () => [] },
            },
        },
    }
    const load = createLoader({
        mocks,
        real: ['@/lib/server/managed-symlink', '@/lib/server/material-stats', '@/lib/server/novel-workspace-projection.cjs', '@/lib/server/novel-workspace-terms.cjs'],
    })
    // The index module itself is real; only its database and the novel workspace are stand-ins.
    mocks['@/lib/server/agent-workspace-index'] = load('lib/server/agent-workspace-index.ts')
    const workspace = load(MODULE)
    const input = { ownerId: 'owner', novelId: 'novel', sessionId: 'session' }
    const sessionPath = workspace.getAgentSessionWorkspacePath('owner', 'session')
    const sessionNovel = path.join(sessionPath, 'novel')
    const indexPath = path.join(sessionPath, workspace.AGENT_WORKSPACE_INDEX_FILE_NAME)
    const isLink = (relative) => fs.lstatSync(path.join(sessionNovel, relative), { throwIfNoEntry: false })?.isSymbolicLink() ?? false
    return { workspace, input, database, novelPath, sessionNovel, indexPath, write, isLink }
}

test('files are linked one by one, the materials as one folder', async (t) => {
    const { workspace, input, sessionNovel, write, isLink } = setUp(t)
    write('materials/index.md', '# 参考资料\n')
    write('materials/m1/index.md')
    write('materials/m1/0001.md', '一八三二年。\n')

    await workspace.ensureAgentSessionWorkspace(input)

    assert.ok(isLink('chapters.md'))
    assert.ok(isLink('chapters/c1.md'))
    assert.ok(!isLink('chapters'))
    assert.ok(!fs.existsSync(path.join(sessionNovel, 'terms', 'notes.json')))
    assert.ok(isLink('materials'))
    assert.ok(!isLink('materials/m1/0001.md'))
    assert.equal(fs.readFileSync(path.join(sessionNovel, 'materials', 'm1', '0001.md'), 'utf8'), '一八三二年。\n')
    assert.ok(fs.existsSync(path.join(path.dirname(sessionNovel), 'artifacts')))
})

test('a refresh links new files and drops links to deleted ones; new materials need no link', async (t) => {
    const { workspace, input, novelPath, sessionNovel, write, isLink } = setUp(t)
    write('materials/index.md')
    await workspace.ensureAgentSessionWorkspace(input)

    write('chapters/c2.md', '# 第二章\n')
    write('materials/m2/0001.md', '新导入的资料。\n')
    fs.rmSync(path.join(novelPath, 'chapters', 'c1.md'), { force: true })
    await workspace.refreshAgentSessionNovelContext(input)

    assert.ok(isLink('chapters/c2.md'))
    assert.equal(fs.lstatSync(path.join(sessionNovel, 'chapters', 'c1.md'), { throwIfNoEntry: false }), undefined)
    assert.ok(isLink('materials'))
    assert.equal(fs.readFileSync(path.join(sessionNovel, 'materials', 'm2', '0001.md'), 'utf8'), '新导入的资料。\n')
})

test('the materials link appears with the folder and goes with it', async (t) => {
    const { workspace, input, novelPath, write, isLink } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)
    assert.ok(!isLink('materials'))

    write('materials/index.md')
    await workspace.refreshAgentSessionNovelContext(input)
    assert.ok(isLink('materials'))

    fs.rmSync(path.join(novelPath, 'materials'), { recursive: true, force: true })
    await workspace.refreshAgentSessionNovelContext(input)
    assert.ok(!isLink('materials'))
})

test('rebuilding or deleting a session leaves the novel workspace as it was', async (t) => {
    const { workspace, input, novelPath, write, isLink } = setUp(t)
    write('materials/index.md')
    write('materials/m1/0001.md', '一八三二年。\n')
    await workspace.ensureAgentSessionWorkspace(input)

    await workspace.ensureAgentSessionWorkspace(input)
    assert.ok(isLink('materials'))
    assert.equal(fs.readFileSync(path.join(novelPath, 'materials', 'm1', '0001.md'), 'utf8'), '一八三二年。\n')

    await workspace.deleteAgentSessionWorkspace('owner', 'session')
    assert.ok(!fs.existsSync(workspace.getAgentSessionWorkspacePath('owner', 'session')))
    assert.deepEqual(fs.readdirSync(path.join(novelPath, 'materials', 'm1')), ['0001.md'])
    assert.equal(fs.readFileSync(path.join(novelPath, 'chapters', 'c1.md'), 'utf8'), '# 第一章\n')
})

test('a new session gets index.md at its root: a real read-only file, not a link', async (t) => {
    const { workspace, input, indexPath } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)

    const stat = fs.lstatSync(indexPath)
    assert.ok(stat.isFile())
    assert.equal(stat.mode & 0o777, 0o444)
    const text = fs.readFileSync(indexPath, 'utf8')
    assert.match(text, /^<!-- 由 OpenNovelWriter 生成/)
    assert.match(text, /《剑起星河》：1 卷，1 章，1,200 字。正文写到第 1 章「少年」。/)
    assert.match(text, /`novel\/outline\.md`：卷摘要和各章摘要，7 字符，/)
    // Nothing but the map and the two folders sits at the root.
    assert.deepEqual(fs.readdirSync(path.dirname(indexPath)).sort(), ['artifacts', 'index.md', 'novel'])
})

test('a refresh writes index.md again when the novel changed, and leaves it alone when it did not', async (t) => {
    const { workspace, input, database, write, indexPath } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)
    const longAgo = new Date('2020-01-01T00:00:00Z')
    fs.utimesSync(indexPath, longAgo, longAgo)

    await workspace.refreshAgentSessionNovelContext(input)
    assert.equal(fs.statSync(indexPath).mtimeMs, longAgo.getTime(), 'same content, no write')

    database.novel = novelRow([{ id: 'c1', title: '少年', wordCount: 1200 }, { id: 'c2', title: '渡河', wordCount: 0 }])
    write('chapters/c2.md', '# 第二章\n')
    await workspace.refreshAgentSessionNovelContext(input)

    const text = fs.readFileSync(indexPath, 'utf8')
    assert.match(text, /《剑起星河》：1 卷，2 章，1,200 字。正文写到第 1 章「少年」，之后的第 2 章还没有正文。/)
    assert.match(text, /\| 第 1 卷：风起宁州 \| 1–2 \| 2 \| 1,200 \|/)
    assert.equal(fs.lstatSync(indexPath).mode & 0o777, 0o444)
    assert.deepEqual(fs.readdirSync(path.dirname(indexPath)).sort(), ['artifacts', 'index.md', 'novel'], 'no partial file left')
})

test('index.md made writable, replaced or removed by a command is put back', async (t) => {
    const { workspace, input, indexPath } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)
    const original = fs.readFileSync(indexPath, 'utf8')

    fs.chmodSync(indexPath, 0o644)
    await workspace.refreshAgentSessionNovelContext(input)
    assert.equal(fs.statSync(indexPath).mode & 0o777, 0o444)

    fs.rmSync(indexPath, { force: true })
    fs.writeFileSync(path.join(path.dirname(indexPath), 'artifacts', 'copy.md'), original)
    fs.symlinkSync(path.join('artifacts', 'copy.md'), indexPath)
    await workspace.refreshAgentSessionNovelContext(input)
    assert.ok(fs.lstatSync(indexPath).isFile())
    assert.equal(fs.readFileSync(indexPath, 'utf8'), original)

    fs.rmSync(indexPath, { force: true })
    await workspace.refreshAgentSessionNovelContext(input)
    assert.equal(fs.readFileSync(indexPath, 'utf8'), original)
})

test('index.md goes when the novel is not found', async (t) => {
    const { workspace, input, database, indexPath } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)
    assert.ok(fs.existsSync(indexPath))

    database.novel = null
    await workspace.refreshAgentSessionNovelContext(input)
    assert.equal(fs.lstatSync(indexPath, { throwIfNoEntry: false }), undefined)
    await workspace.refreshAgentSessionNovelContext(input)
    assert.equal(fs.lstatSync(indexPath, { throwIfNoEntry: false }), undefined)
})

test('a failure to write index.md fails nothing and leaves no file with old numbers', async (t) => {
    const { workspace, input, database, indexPath, isLink } = setUp(t)
    await workspace.ensureAgentSessionWorkspace(input)
    assert.ok(fs.existsSync(indexPath))

    database.error = new Error('database is locked')
    t.mock.method(console, 'error', () => {})
    await workspace.refreshAgentSessionNovelContext(input)

    assert.ok(!fs.existsSync(indexPath))
    assert.ok(isLink('chapters.md'))

    database.error = null
    await workspace.refreshAgentSessionNovelContext(input)
    assert.match(fs.readFileSync(indexPath, 'utf8'), /1 章/)
})
