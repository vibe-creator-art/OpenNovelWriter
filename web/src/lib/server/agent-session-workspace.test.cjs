// A session's novel/ folder: files of the novel workspace are linked one by one, the materials as
// one folder, and nothing done to the session's links reaches the files they point at.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

const MODULE = 'lib/server/agent-session-workspace.ts'

function setUp(t) {
    const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-session-workspace-')))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const novelPath = path.join(dataDir, 'agent', 'novels', 'owner', 'novel')
    const write = (relative, content = 'x\n') => {
        const file = path.join(novelPath, relative)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, content, { mode: 0o444 })
    }
    write('index.md')
    write('chapters/c1.md', '# 第一章\n')
    write('terms/notes.json')

    const load = createLoader({
        mocks: {
            '@/lib/server/data-dir': { getOpenNovelWriterDataDir: () => dataDir },
            '@/lib/server/novel-workspace': {
                NOVEL_WORKSPACE_MATERIALS_DIR: 'materials',
                ensureNovelWorkspace: async () => novelPath,
                getNovelWorkspacePath: () => novelPath,
            },
        },
        real: ['@/lib/server/managed-symlink'],
    })
    const workspace = load(MODULE)
    const input = { ownerId: 'owner', novelId: 'novel', sessionId: 'session' }
    const sessionNovel = path.join(workspace.getAgentSessionWorkspacePath('owner', 'session'), 'novel')
    const isLink = (relative) => fs.lstatSync(path.join(sessionNovel, relative), { throwIfNoEntry: false })?.isSymbolicLink() ?? false
    return { workspace, input, novelPath, sessionNovel, write, isLink }
}

test('files are linked one by one, the materials as one folder', async (t) => {
    const { workspace, input, sessionNovel, write, isLink } = setUp(t)
    write('materials/index.md', '# 参考资料\n')
    write('materials/m1/index.md')
    write('materials/m1/0001.md', '一八三二年。\n')

    await workspace.ensureAgentSessionWorkspace(input)

    assert.ok(isLink('index.md'))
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
