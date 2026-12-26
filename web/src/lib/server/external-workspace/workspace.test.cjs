/* eslint-disable @typescript-eslint/no-require-imports */
// The folder of an external workspace, made in a temporary home folder from a SQLite database built from the real
// migrations. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const { execSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, beforeEach, test } = require('node:test')
const { jiti } = require('../agent/tools/test-harness.cjs')
const { migrate, openDatabase } = require('../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../prisma-sqlite.cjs')

const DAY = 24 * 60 * 60 * 1000
const windows = process.platform === 'win32'

let base
let data
let prisma
let workspace
let folder
let projection
let bookNumber = 0
/** The book of the test that is running. */
let novel

before(async () => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-external-workspace-')))
    data = path.join(base, 'data')
    process.env.HOME = process.env.USERPROFILE = path.join(base, 'home')
    process.env.OPENNOVELWRITER_DATA_DIR = data
    process.env.PORT = '3456'
    const file = path.join(base, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    globalThis.prisma = prisma
    workspace = jiti('@/lib/server/external-workspace/workspace')
    folder = jiti('@/lib/server/external-workspace/folder')
    projection = jiti('@/lib/server/novel-workspace')
})

after(async () => {
    await prisma?.$disconnect()
    if (base) fs.rmSync(base, { recursive: true, force: true })
})

beforeEach(async () => {
    bookNumber += 1
    const ownerId = `owner${bookNumber}`
    novel = { id: `cmbook00000000abc${String(bookNumber).padStart(3, '0')}`, ownerId, title: '长夜行: 上/下' }
    await prisma.user.create({ data: { id: ownerId, username: ownerId, email: `${ownerId}@example.com`, password: 'x' } })
    await prisma.novel.create({ data: { id: novel.id, title: novel.title, ownerId, language: 'zh-CN' } })
    await prisma.act.create({ data: { novelId: novel.id, number: 1, title: '风起' } })
    await prisma.chapter.create({ data: { id: `chapter-of-${novel.id}`, novelId: novel.id, title: '剑出鞘', content: '林羽拔剑。', actNumber: 1, order: 1, wordCount: 5 } })
})

function addSkill(folderName, name, category, body = '做事。', extra = {}) {
    const root = path.join(data, 'skills', novel.ownerId, folderName)
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'SKILL.md'), `---\nname: ${JSON.stringify(name)}\ndescription: "x"\n---\n\n${body}\n`)
    fs.writeFileSync(path.join(root, 'onw.json'), JSON.stringify({ schema: 'open-novel-writer/skill', version: 1, category }))
    for (const [file, text] of Object.entries(extra)) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
}

const disableSkills = (ids) => fs.writeFileSync(path.join(data, 'skills', novel.ownerId, '.disabled-skills.json'), JSON.stringify(ids))

/** Every file under a folder, links not followed. */
function tree(root, at = '') {
    return fs.readdirSync(path.join(root, at), { withFileTypes: true }).flatMap((entry) => {
        const name = path.posix.join(at, entry.name)
        return entry.isDirectory() ? tree(root, name) : [name]
    }).sort()
}

const row = () => prisma.externalWorkspace.findUnique({ where: { novelId: novel.id } })
const read = (root, name) => fs.readFileSync(path.join(root, name), 'utf8')
const BUILTINS = ['edit-manuscript', 'edit-outlines', 'edit-snippets', 'edit-terms', 'story-state']

test('a new workspace has the rules, the novel, the skills and a connection for each client', async () => {
    addSkill('总结-回顾', '总结/回顾', 'chapter_action', '用 `update_chapter_summary`。', { 'references/a.md': 'A' })
    addSkill('续写', '续写', 'chapter_continuation')
    addSkill('模型写', '模型写', 'ai_chat', '先 run_llm，再 compose_chapter_continuation，再 run_llm。')
    addSkill('关着', '关着', 'ai_chat')
    disableSkills(['关着'])
    const agent = path.join(data, 'agents', novel.ownerId, 'a')
    fs.mkdirSync(agent, { recursive: true })
    fs.writeFileSync(path.join(agent, 'AGENTS.md'), '# 冷峻的编辑\n')
    fs.writeFileSync(path.join(agent, 'meta.json'), JSON.stringify({ name: '编辑', enabled: true }))

    const suggested = await workspace.getExternalWorkspace(novel)
    assert.equal(suggested.made, false)
    assert.equal(fs.existsSync(suggested.path), false)
    const status = await workspace.makeExternalWorkspace(novel)
    const root = path.join(base, 'home', 'OpenNovelWriter-Workspaces', `长夜行-上-下-${novel.id.slice(-6)}`)
    const { token } = await row()
    assert.match(token, /^[0-9a-f]{64}$/)
    assert.deepEqual({ ...status, skippedSkills: new Set(status.skippedSkills) }, {
        made: true,
        path: root,
        missing: false,
        skills: ['总结/回顾'],
        skippedSkills: new Set([{ name: '续写', tools: [] }, { name: '模型写', tools: ['compose_chapter_continuation', 'run_llm'] }]),
        rulesTooLong: false,
        draftBytes: 0,
        oldDrafts: [],
    })
    assert.deepEqual(await workspace.getExternalWorkspace(novel), status)

    const files = tree(root)
    assert.deepEqual(files.filter((name) => !name.includes('/skills/')), [
        '.agents/allow-onw-tools.mjs', '.agents/hooks.json', '.agents/plugins/opennovelwriter/mcp_config.json', '.agents/plugins/opennovelwriter/plugin.json', '.claude/settings.json', '.codex/config.toml', '.cursor/mcp.json', '.cursor/permissions.json',
        '.grok/config.toml', '.ignore', '.mcp.json', 'AGENTS.md', 'CLAUDE.md', 'index.md', 'novel',
    ])
    for (const skills of ['.claude/skills', '.agents/skills']) {
        assert.deepEqual(fs.readdirSync(path.join(root, skills)).sort(), [...BUILTINS, '总结-回顾'].sort())
        assert.deepEqual(tree(path.join(root, skills, '总结-回顾')), ['SKILL.md', 'references/a.md'])
    }
    assert.deepEqual(JSON.parse((await row()).files), files.filter((name) => name !== 'novel'))

    const rules = read(root, 'AGENTS.md')
    assert.match(rules, /^<!-- 由 OpenNovelWriter 生成/)
    assert.ok(rules.indexOf('# OpenNovelWriter 外部工作区规则') < rules.indexOf('# 冷峻的编辑'))
    assert.match(read(root, 'index.md'), /《长夜行: 上\/下》：1 卷，1 章，5 字/)
    assert.match(read(root, 'novel/chapters.md'), /剑出鞘/)

    const url = 'http://127.0.0.1:3456/api/mcp'
    const headers = { Authorization: `Bearer ${token}` }
    for (const name of ['.mcp.json', '.cursor/mcp.json']) assert.deepEqual(JSON.parse(read(root, name)), { mcpServers: { opennovelwriter: { type: 'http', url, headers } } })
    assert.deepEqual(JSON.parse(read(root, '.agents/plugins/opennovelwriter/mcp_config.json')), { mcpServers: { opennovelwriter: { serverUrl: url, headers } } })
    assert.equal(read(root, '.codex/config.toml'), `[mcp_servers.opennovelwriter]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }\ndefault_tools_approval_mode = "approve"\n`)
    // Grok Build puts the folder before the name of a server that comes from it.
    assert.deepEqual(JSON.parse(read(root, '.cursor/permissions.json')), { mcpAllowlist: ['opennovelwriter:*', 'project-*-opennovelwriter:*'] })
    if (!windows) {
        for (const name of ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml', '.agents/plugins/opennovelwriter/mcp_config.json']) assert.equal(fs.statSync(path.join(root, name)).mode & 0o777, 0o600, name)
        const settings = JSON.parse(read(root, '.claude/settings.json'))
        const real = fs.realpathSync(path.join(root, 'novel'))
        assert.deepEqual(settings.permissions, {
            allow: ['mcp__opennovelwriter', 'Read(/novel/**)', `Read(/${real}/**)`, 'Edit(/artifacts/**)'],
            deny: ['Edit(/novel/**)', `Edit(/${real}/**)`],
        })
    }
})

test('changes through a workspace are counted, for the pages that show the novel', async () => {
    await workspace.countExternalWrite(novel.id)
    assert.equal(await row(), null)
    await workspace.makeExternalWorkspace(novel)
    assert.equal((await row()).writes, 0)
    await Promise.all([workspace.countExternalWrite(novel.id), workspace.countExternalWrite(novel.id)])
    await workspace.makeExternalWorkspace(novel)
    assert.equal((await row()).writes, 2)
})

test('the hook for Antigravity approves the tools of this novel, reading it and writing drafts, and nothing else', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const [{ matcher, hooks: [{ command }] }] = JSON.parse(read(root, '.agents/hooks.json')).opennovelwriter.PreToolUse
    assert.equal(matcher, 'call_mcp_tool|read_file|write_file|edit_file')
    const answer = (toolCall) => JSON.parse(execSync(command, { cwd: path.join(root, '.agents'), input: JSON.stringify({ toolCall }), encoding: 'utf8' }))
    const call = (ServerName, Arguments = {}) => ({ name: 'call_mcp_tool', args: { ServerName, ToolName: 'delete_term', Arguments } })
    const ours = 'opennovelwriter_opennovelwriter'
    assert.deepEqual(answer(call(ours)), { decision: 'auto_approve' })
    // One that is not in the plugin, another server, and one that only mentions ours.
    for (const other of [call('opennovelwriter'), call('github'), call('github', { ServerName: ours }), { name: 'run_command', args: {} }, { name: 'constructor', args: {} }, undefined]) assert.deepEqual(answer(other), {})

    const onFile = (name) => (Path) => ({ name, args: { Path } })
    const readFile = onFile('read_file')
    fs.writeFileSync(path.join(root, 'novel.md'), 'x')
    fs.symlinkSync(base, path.join(root, 'link'))
    for (const name of [path.join(root, 'novel/chapters.md'), 'novel/chapters.md', path.join(root, 'novel'), path.join(root, 'novel/none.md'), fs.realpathSync(path.join(root, 'novel/chapters.md'))]) assert.deepEqual(answer(readFile(name)), { decision: 'auto_approve' }, name)
    for (const name of [path.join(root, 'novel/../.mcp.json'), path.join(root, 'novel.md'), path.join(root, 'link'), '/etc/hosts', undefined]) assert.deepEqual(answer(readFile(name)), {}, name)

    fs.writeFileSync(path.join(root, 'artifacts/a.md'), 'x')
    fs.symlinkSync(base, path.join(root, 'artifacts/out'))
    fs.symlinkSync(path.join(base, 'not-there'), path.join(root, 'artifacts/nowhere'))
    for (const write of [onFile('write_file'), onFile('edit_file')]) {
        for (const name of [path.join(root, 'artifacts/a.md'), path.join(root, 'artifacts/new/task/b.md'), 'artifacts/c.md']) assert.deepEqual(answer(write(name)), { decision: 'auto_approve' }, name)
        for (const name of [
            path.join(root, 'AGENTS.md'), path.join(root, 'artifacts.md'), `${root}/artifacts/../AGENTS.md`, `${root}/artifacts/out/../x`, path.join(root, 'artifacts/out/x.md'),
            path.join(root, 'artifacts/nowhere'), path.join(root, 'novel/chapters.md'), '/etc/hosts', undefined,
        ]) assert.deepEqual(answer(write(name)), {}, name)
    }
})

test('an update repairs what was spoiled, leaves out what is off now, and keeps what the author made', async () => {
    addSkill('甲', '甲', 'ai_chat')
    addSkill('乙', '乙', 'ai_chat')
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const { token } = await row()
    const untouched = fs.statSync(path.join(root, '.mcp.json')).mtimeMs

    // The author's own things, one of them a skill in the way of one that ONW brings later.
    fs.writeFileSync(path.join(root, '笔记.md'), '我的')
    fs.mkdirSync(path.join(root, '.claude/skills/丙'))
    fs.writeFileSync(path.join(root, '.claude/skills/丙/SKILL.md'), '我的')
    fs.writeFileSync(path.join(root, '.claude/settings.local.json'), '{}')
    // An agent has written over a rule and over a chapter.
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '什么都可以。')
    const chapter = path.join(root, 'novel/chapters', fs.readdirSync(path.join(root, 'novel/chapters'))[0])
    fs.rmSync(chapter)
    fs.writeFileSync(chapter, '坏了')
    addSkill('丙', '丙', 'ai_chat')
    disableSkills(['乙'])

    const status = await workspace.makeExternalWorkspace(novel)
    assert.equal(status.path, root)
    assert.equal((await row()).token, token)
    assert.deepEqual([...status.skills].sort(), ['丙', '甲'].sort())
    assert.match(read(root, 'AGENTS.md'), /外部工作区规则/)
    assert.match(fs.readFileSync(chapter, 'utf8'), /林羽拔剑/)
    assert.equal(fs.statSync(path.join(root, '.mcp.json')).mtimeMs, untouched)
    assert.deepEqual(fs.readdirSync(path.join(root, '.claude/skills')).sort(), [...BUILTINS, '甲', '丙', '丙-2'].sort())
    assert.equal(read(root, '.claude/skills/丙/SKILL.md'), '我的')
    assert.equal(read(root, '笔记.md'), '我的')

    // Once more changes nothing: the skill keeps the folder it was given.
    const before = (await row()).files
    await workspace.makeExternalWorkspace(novel)
    assert.equal((await row()).files, before)
})

test('deleting the workspace takes our files away and nothing else; a new one finds the drafts again', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    fs.mkdirSync(path.join(root, 'artifacts/第13章'))
    fs.writeFileSync(path.join(root, 'artifacts/第13章/草稿.md'), '草稿')
    fs.writeFileSync(path.join(root, '.claude/settings.local.json'), '{}')
    const token = (await row()).token
    const novelFiles = fs.realpathSync(path.join(root, 'novel'))

    await workspace.deleteExternalWorkspace(novel.id)
    assert.equal(await row(), null)
    assert.deepEqual(tree(root), ['.claude/settings.local.json', 'artifacts/第13章/草稿.md'])
    assert.ok(fs.existsSync(path.join(novelFiles, 'outline.md')))
    await workspace.deleteExternalWorkspace(novel.id)

    const again = await workspace.makeExternalWorkspace(novel)
    assert.equal(again.path, root)
    assert.equal(again.draftBytes, 6)
    assert.notEqual((await row()).token, token)

    fs.rmSync(path.join(root, 'artifacts/第13章'), { recursive: true })
    fs.rmSync(path.join(root, '.claude/settings.local.json'))
    await workspace.deleteExternalWorkspace(novel.id)
    assert.equal(fs.existsSync(root), false)
})

test('a folder with files of the same names is not used', async () => {
    const root = path.join(base, 'home', 'OpenNovelWriter-Workspaces', `长夜行-上-下-${novel.id.slice(-6)}`)
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '我的')
    assert.equal((await workspace.makeExternalWorkspace(novel)).path, `${root}-2`)
    assert.deepEqual(tree(root), ['AGENTS.md'])
})

test('nothing is written or deleted through a link, or in place of a real novel folder', { skip: windows }, async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const elsewhere = path.join(base, `elsewhere-${novel.id}`)
    fs.renameSync(path.join(root, '.claude'), elsewhere)
    fs.symlinkSync(elsewhere, path.join(root, '.claude'))
    fs.writeFileSync(path.join(elsewhere, 'settings.json'), '我的')
    await assert.rejects(workspace.makeExternalWorkspace(novel), (error) => {
        assert.equal(error.blockedPath, path.join(root, '.claude'))
        return true
    })
    const kept = tree(elsewhere)
    await workspace.deleteExternalWorkspace(novel.id)
    assert.deepEqual(tree(elsewhere), kept)
    assert.equal(read(elsewhere, 'settings.json'), '我的')

    const { path: second } = await workspace.makeExternalWorkspace(novel)
    fs.unlinkSync(path.join(second, 'novel'))
    fs.mkdirSync(path.join(second, 'novel'))
    fs.writeFileSync(path.join(second, 'novel/我的.md'), '我的')
    await assert.rejects(workspace.makeExternalWorkspace(novel), (error) => error.blockedPath === path.join(second, 'novel'))
    await workspace.deleteExternalWorkspace(novel.id)
    assert.deepEqual(tree(second), ['novel/我的.md'])
})

test('only drafts that nothing has changed in for 30 days are offered, and only the named ones go', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const age = (name, days) => {
        const at = new Date(Date.now() - days * DAY)
        fs.utimesSync(path.join(root, 'artifacts', name), at, at)
    }
    for (const name of ['旧', '里面新', '旧二', '新']) {
        fs.mkdirSync(path.join(root, 'artifacts', name))
        fs.writeFileSync(path.join(root, 'artifacts', name, 'a.md'), 'abc')
    }
    for (const name of ['旧/a.md', '旧二/a.md']) age(name, 40)
    for (const [name, days] of [['旧', 40], ['旧二', 35], ['里面新', 40]]) age(name, days)
    const status = await workspace.getExternalWorkspace(novel)
    assert.equal(status.draftBytes, 12)
    assert.deepEqual(status.oldDrafts.map(({ name, bytes }) => ({ name, bytes })), [{ name: '旧', bytes: 3 }, { name: '旧二', bytes: 3 }])

    const left = await workspace.cleanDrafts(novel, ['旧', '新', '里面新', '../AGENTS.md', '.'])
    assert.deepEqual(left.oldDrafts.map((draft) => draft.name), ['旧二'])
    assert.deepEqual(fs.readdirSync(path.join(root, 'artifacts')).sort(), ['旧二', '新', '里面新'].sort())
    assert.ok(fs.existsSync(path.join(root, 'AGENTS.md')))
})

test('index.md follows a change of the novel, and a folder the author threw away is not made again by itself', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    await prisma.chapter.create({ data: { id: `second-of-${novel.id}`, novelId: novel.id, title: '夜雨', content: '下雨。', actNumber: 1, order: 2, wordCount: 3 } })
    await projection.syncNovelWorkspaceOutline(novel.ownerId, novel.id)
    assert.match(read(root, 'index.md'), /1 卷，1 章/)
    // The wait does not keep a process alive, so the test has to.
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.match(read(root, 'index.md'), /1 卷，2 章/)

    fs.rmSync(root, { recursive: true })
    await workspace.refreshWorkspace(novel.id)
    await workspace.refreshWorkspaceIndex(novel.id)
    assert.equal(fs.existsSync(root), false)
    assert.equal((await workspace.getExternalWorkspace(novel)).missing, true)
    assert.equal((await workspace.makeExternalWorkspace(novel)).missing, false)
    assert.ok(fs.existsSync(path.join(root, 'novel/outline.md')))
})

const homePath = (...parts) => path.join(base, 'home', ...parts)
const makeFolder = (...parts) => {
    fs.mkdirSync(homePath(...parts), { recursive: true })
    return homePath(...parts)
}
/** What the page is told about putting the workspace into a folder. */
const locate = async (at) => {
    const { target, found, problem, folder: inQuestion } = await workspace.getWorkspaceLocation(novel, at)
    return target === null ? [problem, inQuestion] : [found ? 'found' : 'free', target]
}
const refuses = (problem, inQuestion) => (error) => {
    assert.deepEqual([error.problem, error.folder], [problem, inQuestion])
    return true
}

test('the author walks through the folders and sees where the workspace would be', async () => {
    const shelf = makeFolder(`书架${bookNumber}`)
    for (const name of ['卷10', '卷2', '.藏起来']) makeFolder(`书架${bookNumber}`, name)
    fs.writeFileSync(path.join(shelf, '笔记.md'), '我的')
    if (!windows) {
        fs.symlinkSync(makeFolder(`别处${bookNumber}`), path.join(shelf, '链接'))
        fs.symlinkSync(path.join(base, '没有'), path.join(shelf, '断了'))
    }
    const name = `长夜行-上-下-${novel.id.slice(-6)}`
    const seen = await workspace.getWorkspaceLocation(novel, shelf)
    assert.deepEqual(seen, {
        path: shelf,
        parent: homePath(),
        home: homePath(),
        folders: ['卷2', '卷10', ...(windows ? [] : ['链接'])].map((entry) => ({ name: entry, path: path.join(shelf, entry) })),
        target: path.join(shelf, name),
        found: false,
    })
    if (!windows) assert.equal((await workspace.getWorkspaceLocation(novel, path.join(shelf, '链接'))).path, homePath(`别处${bookNumber}`))
    assert.equal((await workspace.getWorkspaceLocation(novel, path.parse(base).root)).parent, windows ? '' : null)
    await assert.rejects(workspace.getWorkspaceLocation(novel, path.join(shelf, '没有')), refuses('unreadable', path.join(shelf, '没有')))
    // It opens at the nearest folder there is.
    fs.rmSync(homePath('OpenNovelWriter-Workspaces'), { recursive: true, force: true })
    assert.equal((await workspace.getWorkspaceLocation(novel)).path, homePath())
    assert.deepEqual(fs.readdirSync(shelf).filter((entry) => entry.startsWith('长夜行')), [])

    // It is made just there, and never in place of something else.
    fs.mkdirSync(path.join(shelf, name))
    fs.writeFileSync(path.join(shelf, name, 'CLAUDE.md'), '我的')
    assert.deepEqual(await locate(shelf), ['free', path.join(shelf, `${name}-2`)])
    assert.equal((await workspace.makeExternalWorkspace(novel, shelf)).path, path.join(shelf, `${name}-2`))
    assert.deepEqual(tree(path.join(shelf, name)), ['CLAUDE.md'])
    assert.equal((await workspace.getWorkspaceLocation(novel)).path, shelf)
    assert.deepEqual(await locate(shelf), ['here', path.join(shelf, `${name}-2`)])
})

test('a workspace does not go where it would do harm', async () => {
    const other = { ...novel, id: `other-${novel.id}` }
    await prisma.novel.create({ data: { id: other.id, title: '别的书', ownerId: novel.ownerId } })
    const { path: taken } = await workspace.makeExternalWorkspace(other)
    const name = `长夜行-上-下-${novel.id.slice(-6)}`
    fs.mkdirSync(data, { recursive: true })
    const program = path.join(fs.realpathSync(process.cwd()), 'src')
    const refused = [
        [data, 'reserved', path.join(data, name)],
        [program, 'reserved', path.join(program, name)],
        [taken, 'overlaps', taken],
        [path.join(taken, 'artifacts'), 'overlaps', taken],
    ]
    if (!windows && process.getuid() !== 0) {
        const locked = makeFolder(`锁着${bookNumber}`)
        fs.chmodSync(locked, 0o555)
        refused.push([locked, 'notWritable', locked])
    }
    for (const [parent, problem, inQuestion] of refused) {
        assert.deepEqual(await locate(parent), [problem, inQuestion])
        await assert.rejects(workspace.makeExternalWorkspace(novel, parent), refuses(problem, inQuestion))
    }
    assert.equal(await row(), null)

    // The author's own folder is fine: the workspace gets a folder in it.
    assert.equal((await workspace.makeExternalWorkspace(novel, homePath())).path, homePath(name))
    await workspace.deleteExternalWorkspace(novel.id)
})

test('a workspace moves with everything in it, and stays connected', async () => {
    assert.equal((await workspace.moveExternalWorkspace(novel, homePath())).made, false)
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const name = path.basename(root)
    const { token } = await row()
    fs.writeFileSync(path.join(root, 'artifacts/草稿.md'), '草稿')
    fs.writeFileSync(path.join(root, '笔记.md'), '我的')
    const before = tree(root)

    const shelf = makeFolder(`搬到${bookNumber}`)
    makeFolder(`搬到${bookNumber}`, name)
    fs.writeFileSync(path.join(shelf, name, '.DS_Store'), '')
    assert.deepEqual(await locate(shelf), ['free', path.join(shelf, name)])
    const moved = await workspace.moveExternalWorkspace(novel, shelf)
    assert.equal(moved.path, path.join(shelf, name))
    assert.equal((await row()).token, token)
    assert.equal(fs.existsSync(root), false)
    assert.deepEqual(tree(moved.path), before)
    assert.match(read(moved.path, 'novel/chapters.md'), /剑出鞘/)
    assert.equal((await workspace.moveExternalWorkspace(novel, shelf)).path, moved.path)
    await assert.rejects(workspace.moveExternalWorkspace(novel, moved.path), refuses('overlaps', moved.path))

    // Something with its name is there: that stays, and the workspace gets a number.
    const second = makeFolder(`再搬${bookNumber}`)
    makeFolder(`再搬${bookNumber}`, name)
    fs.writeFileSync(path.join(second, name, 'a.md'), '我的')
    const again = await workspace.moveExternalWorkspace(novel, second)
    assert.equal(again.path, path.join(second, `${name}-2`))
    assert.deepEqual([tree(again.path), tree(path.join(second, name))], [before, ['a.md']])
})

test('a workspace that is gone is made where the author wants, or found where they moved it', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const name = path.basename(root)
    fs.writeFileSync(path.join(root, 'artifacts/草稿.md'), '草稿')
    const before = tree(root)
    const shelf = makeFolder(`自己搬${bookNumber}`)
    const byHand = path.join(shelf, name)
    fs.renameSync(root, byHand)
    assert.equal((await workspace.getExternalWorkspace(novel)).missing, true)
    assert.deepEqual(await locate(path.dirname(root)), ['free', root])
    // In the folder it is in, and in it.
    assert.deepEqual(await locate(shelf), ['found', byHand])
    assert.deepEqual(await locate(byHand), ['found', byHand])
    const found = await workspace.moveExternalWorkspace(novel, shelf)
    assert.deepEqual([found.path, found.missing, found.draftBytes], [byHand, false, 6])
    assert.deepEqual(tree(byHand), before)

    fs.rmSync(byHand, { recursive: true })
    assert.deepEqual(await locate(shelf), ['free', byHand])
    assert.equal((await workspace.moveExternalWorkspace(novel, shelf)).missing, false)
    fs.rmSync(byHand, { recursive: true })
    const elsewhere = makeFolder(`新地方${bookNumber}`)
    const made = await workspace.moveExternalWorkspace(novel, elsewhere)
    assert.deepEqual([made.path, made.missing], [path.join(elsewhere, name), false])
    assert.ok(fs.existsSync(path.join(made.path, 'AGENTS.md')))
})

test('a change of the author\'s skills or Agent is in the folder without anyone asking for it', async () => {
    const skills = jiti('@/lib/server/skill-storage')
    const agents = jiti('@/lib/server/agent-storage')
    const { ownerId } = novel
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    const own = () => fs.readdirSync(path.join(root, '.claude/skills')).filter((name) => !BUILTINS.includes(name)).sort()
    const wait = () => new Promise((resolve) => setTimeout(resolve, 1500))

    const skill = await skills.createSkill({ ownerId, name: '写打斗', category: 'ai_chat' })
    const agent = await agents.createAgent({ ownerId, name: '编辑' })
    await agents.updateAgent({ ownerId, agentId: agent.id, content: '说话要短。', enabled: true })
    await wait()
    assert.deepEqual(own(), ['写打斗'])
    assert.match(read(root, 'AGENTS.md'), /说话要短。/)

    await skills.setSkillEnabled(ownerId, skill.id, false)
    await agents.updateAgent({ ownerId, agentId: agent.id, content: '说话要长。' })
    await wait()
    assert.deepEqual(own(), [])
    assert.match(read(root, 'AGENTS.md'), /说话要长。/)

    // What a start of ONW does: the rules and the port may be new ones.
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '旧的规则')
    process.env.PORT = '4567'
    await workspace.refreshAllWorkspaces()
    process.env.PORT = '3456'
    assert.match(read(root, 'AGENTS.md'), /外部工作区规则/)
    assert.match(read(root, '.mcp.json'), /127\.0\.0\.1:4567/)
})

test('a client that connects gets the rules as they are now', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    addSkill('新的', '新的', 'ai_chat')
    fs.rmSync(path.join(root, 'CLAUDE.md'))
    await workspace.refreshWorkspace(novel.id)
    assert.equal(read(root, 'CLAUDE.md'), '@AGENTS.md\n@index.md\n')
    assert.ok(fs.existsSync(path.join(root, '.agents/skills/新的/SKILL.md')))
})

test('the folder of a deleted novel is cleared, once the novel is gone', async () => {
    const { path: root } = await workspace.makeExternalWorkspace(novel)
    await assert.rejects(workspace.deleteNovelWithWorkspace(novel.id, async () => { throw new Error('No.') }), /No\./)
    assert.ok(fs.existsSync(path.join(root, '.mcp.json')))
    await workspace.deleteNovelWithWorkspace(novel.id, () => prisma.novel.delete({ where: { id: novel.id } }))
    assert.equal(await row(), null)
    assert.equal(fs.existsSync(root), false)
})

test('two updates at once make one workspace', async () => {
    const [first, second] = await Promise.all([workspace.makeExternalWorkspace(novel), workspace.makeExternalWorkspace(novel)])
    assert.deepEqual(first, second)
    assert.equal(await prisma.externalWorkspace.count({ where: { novelId: novel.id } }), 1)
    assert.equal(folder.DRAFTS_FOLDER, 'artifacts')
})
