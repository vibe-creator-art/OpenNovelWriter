/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/skill-folder-names.cjs: skill folders named after their skills, on a data folder and a database
// file built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { finish } = require('./data-migration.cjs')
const { finishSkillFolderNames } = require('./skill-folder-names.cjs')
const { insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const SUMMARY = (count) => `Skill folders: renamed ${count} skill folder(s) to match the skill's name.`

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-skill-folders-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

function addSkill(dataDir, ownerId, folder, name, category = 'ai_chat') {
    const directory = path.join(dataDir, 'skills', ownerId, folder)
    fs.mkdirSync(path.join(directory, 'references'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: about ${name}\n---\n\nBody of ${name}\n`)
    fs.writeFileSync(path.join(directory, 'onw.json'), `${JSON.stringify({ schema: 1, version: '1.0.0', category })}\n`)
    fs.writeFileSync(path.join(directory, 'references', 'note.md'), `note of ${name}\n`)
}

function writeLists(dataDir, ownerId, { disabled, origins }) {
    const root = path.join(dataDir, 'skills', ownerId)
    fs.mkdirSync(root, { recursive: true })
    if (disabled) fs.writeFileSync(path.join(root, '.disabled-skills.json'), JSON.stringify(disabled))
    if (origins) fs.writeFileSync(path.join(root, '.preset-origins.json'), JSON.stringify(origins))
}

/** Folder -> name of the skill in it, for every folder of a user that holds a SKILL.md. */
function skillsOf(dataDir, ownerId) {
    const root = path.join(dataDir, 'skills', ownerId)
    const result = {}
    for (const folder of fs.readdirSync(root).sort()) {
        const file = path.join(root, folder, 'SKILL.md')
        if (fs.existsSync(file)) result[folder] = /^name: (.*)$/m.exec(fs.readFileSync(file, 'utf8'))[1]
    }
    return result
}

const readList = (dataDir, ownerId, name) => JSON.parse(fs.readFileSync(path.join(dataDir, 'skills', ownerId, name), 'utf8'))

/** Every file under a folder with its content, to see that nothing but the folder names changed. */
function snapshot(root) {
    const files = {}
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const absolute = path.join(directory, entry.name)
            if (entry.isDirectory()) visit(absolute)
            else files[path.relative(root, absolute)] = fs.readFileSync(absolute, 'utf8')
        }
    }
    visit(root)
    return files
}

function database(dir) {
    const databasePath = path.join(dir, 'dev.db')
    const db = migrate(openDatabase(databasePath))
    for (const id of ['u1', 'u2']) {
        insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
        insert(db, 'Novel', { id: `n-${id}`, title: 'Novel', ownerId: id, updatedAt: 1 })
    }
    return { db, databasePath }
}

function addSession(db, id, ownerId, draftContent, messagesJson = '[]') {
    insert(db, 'AgentSession', { id, category: 'general', novelId: `n-${ownerId}`, ownerId, draftContent, messagesJson, createdAt: 5, updatedAt: 5 })
}

test('folders take the names of their skills, and what points at a folder follows', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    addSkill(dataDir, 'u1', '新技能', '预设-修复过期来源')
    addSkill(dataDir, 'u1', '新技能-2', '预设-总结场景+更新经历/关系+同步故事状态', 'scene_action')
    addSkill(dataDir, 'u1', '预设-总结场景+更新经历', '预设-总结场景+更新经历/关系', 'scene_action')
    addSkill(dataDir, 'u1', '预设-剧情规划', '预设-剧情规划')
    // Not skills: a folder without a SKILL.md, and what an interrupted replace leaves behind.
    fs.mkdirSync(path.join(dataDir, 'skills', 'u1', 'scratch'), { recursive: true })
    addSkill(dataDir, 'u1', '.新技能.backup-0c8f6f0e-6a7b-4c58-9d0b-6f0d9a3c1b11', '旧版本')
    writeLists(dataDir, 'u1', {
        disabled: ['新技能-2', '预设-剧情规划', 'gone'],
        origins: { '新技能': { presetId: 'skill-a', revision: 1 }, '预设-总结场景+更新经历': { presetId: 'skill-b', revision: 1.5 }, '预设-剧情规划': { presetId: 'skill-c', revision: 2 }, gone: { presetId: 'skill-d', revision: 1 } },
    })
    // Another user with a folder of the same name, and nothing to do.
    addSkill(dataDir, 'u2', '新技能', '新技能')
    writeLists(dataDir, 'u2', { disabled: ['新技能'] })
    const untouched = snapshot(path.join(dataDir, 'skills', 'u2'))

    const { db, databasePath } = database(dir)
    const sent = JSON.stringify([{ role: 'user', content: '[修复](skill:新技能)' }])
    addSession(db, 's-draft', 'u1', '先 [预设-修复过期来源](skill:新技能)，再 [x](skill:新技能-2) 和 [规划](skill:预设-剧情规划)，[链接](https://example.com)', sent)
    addSession(db, 's-plain', 'u1', '没有技能')
    addSession(db, 's-other', 'u2', '[新技能](skill:新技能)')
    db.close()

    // The scene removal's step runs after this one and moves the two scene_action skills to chapter_action.
    assert.deepEqual(await finish({ databasePath, dataDir }), [SUMMARY(3), 'Scene removal: moved 2 skill(s) to the chapter categories.'])

    assert.deepEqual(skillsOf(dataDir, 'u1'), {
        '.新技能.backup-0c8f6f0e-6a7b-4c58-9d0b-6f0d9a3c1b11': '旧版本',
        '预设-修复过期来源': '预设-修复过期来源',
        '预设-剧情规划': '预设-剧情规划',
        '预设-总结场景+更新经历-关系': '预设-总结场景+更新经历/关系',
        '预设-总结场景+更新经历-关系+同步故事状态': '预设-总结场景+更新经历/关系+同步故事状态',
    })
    assert.ok(fs.existsSync(path.join(dataDir, 'skills', 'u1', 'scratch')))
    // Everything in a folder went with it, and nothing was left in it.
    const moved = path.join(dataDir, 'skills', 'u1', '预设-修复过期来源')
    assert.deepEqual(fs.readdirSync(moved).sort(), ['SKILL.md', 'onw.json', 'references'])
    assert.equal(fs.readFileSync(path.join(moved, 'references', 'note.md'), 'utf8'), 'note of 预设-修复过期来源\n')
    // The lists follow, and what pointed at no folder is gone from them.
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['预设-剧情规划', '预设-总结场景+更新经历-关系+同步故事状态'].sort())
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), {
        '预设-修复过期来源': { presetId: 'skill-a', revision: 1 },
        '预设-剧情规划': { presetId: 'skill-c', revision: 2 },
        '预设-总结场景+更新经历-关系': { presetId: 'skill-b', revision: 1.5 },
    })
    assert.deepEqual(snapshot(path.join(dataDir, 'skills', 'u2')), untouched)

    const after = openDatabase(databasePath)
    t.after(() => after.close())
    const session = (id) => after.prepare('SELECT draftContent, messagesJson, updatedAt FROM "AgentSession" WHERE id = ?').get(id)
    // The draft not sent yet follows; the message already sent and the time of the last change stay.
    assert.deepEqual(session('s-draft'), {
        draftContent: '先 [预设-修复过期来源](skill:预设-修复过期来源)，再 [x](skill:预设-总结场景+更新经历-关系+同步故事状态) 和 [规划](skill:预设-剧情规划)，[链接](https://example.com)',
        messagesJson: sent,
        updatedAt: 5,
    })
    assert.equal(session('s-plain').draftContent, '没有技能')
    assert.equal(session('s-other').draftContent, '[新技能](skill:新技能)')

    // Running it again finds nothing to do and writes nothing.
    const before = snapshot(path.join(dataDir, 'skills'))
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
    assert.deepEqual(snapshot(path.join(dataDir, 'skills')), before)
})

test('skills that have to trade folders', (t) => {
    const dataDir = tempDir(t)
    // Two that swap, and three in a ring.
    addSkill(dataDir, 'u1', 'a', 'b')
    addSkill(dataDir, 'u1', 'b', 'a')
    addSkill(dataDir, 'u1', 'x', 'y')
    addSkill(dataDir, 'u1', 'y', 'z')
    addSkill(dataDir, 'u1', 'z', 'x')
    writeLists(dataDir, 'u1', { disabled: ['a', 'y'], origins: { b: { presetId: 'skill-b', revision: 1 }, z: { presetId: 'skill-z', revision: 3 } } })
    const db = migrate(openDatabase())
    t.after(() => db.close())
    insert(db, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n-u1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    addSession(db, 's1', 'u1', '[b](skill:a) [a](skill:b) [x](skill:z)')

    assert.equal(finishSkillFolderNames(db, dataDir), SUMMARY(5))

    assert.deepEqual(skillsOf(dataDir, 'u1'), { a: 'a', b: 'b', x: 'x', y: 'y', z: 'z' })
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'skills', 'u1')).sort(), ['.disabled-skills.json', '.preset-origins.json', 'a', 'b', 'x', 'y', 'z'])
    // Was disabled in `a` (the skill named b) and in `y` (the skill named z).
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['b', 'z'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), { a: { presetId: 'skill-b', revision: 1 }, x: { presetId: 'skill-z', revision: 3 } })
    assert.equal(db.prepare('SELECT draftContent FROM "AgentSession" WHERE id = ?').get('s1').draftContent, '[b](skill:b) [a](skill:a) [x](skill:x)')
    assert.equal(finishSkillFolderNames(db, dataDir), null)
})

test('skills whose names make the same folder', (t) => {
    const dataDir = tempDir(t)
    addSkill(dataDir, 'u1', '新技能', '总结 场景')
    addSkill(dataDir, 'u1', '总结-场景', '总结/场景')
    addSkill(dataDir, 'u1', '新技能-2', '.笔记.')
    fs.mkdirSync(path.join(dataDir, 'skills', 'u1', '笔记'), { recursive: true })

    assert.equal(finishSkillFolderNames(null, dataDir), SUMMARY(2))
    assert.deepEqual(skillsOf(dataDir, 'u1'), { '总结-场景': '总结/场景', '总结-场景-2': '总结 场景', '笔记-2': '.笔记.' })
    assert.equal(finishSkillFolderNames(null, dataDir), null)
})

test('a run that was stopped is finished by the next one', (t) => {
    const dataDir = tempDir(t)
    // `one` had moved; `新技能-2` had its note written and was waiting; the lists were not rewritten yet.
    addSkill(dataDir, 'u1', 'one', 'one')
    fs.writeFileSync(path.join(dataDir, 'skills', 'u1', 'one', '.onw-moving.json'), JSON.stringify({ from: '新技能', disabled: true, origin: { presetId: 'skill-1', revision: 1 } }))
    addSkill(dataDir, 'u1', '新技能-2', 'two')
    fs.writeFileSync(path.join(dataDir, 'skills', 'u1', '新技能-2', '.onw-moving.json'), JSON.stringify({ from: '新技能-2', disabled: false, origin: { presetId: 'skill-2', revision: 2 } }))
    // One folder had stepped aside for a trade.
    const aside = '.c.moving-0c8f6f0e-6a7b-4c58-9d0b-6f0d9a3c1b11'
    addSkill(dataDir, 'u1', aside, 'd')
    fs.writeFileSync(path.join(dataDir, 'skills', 'u1', aside, '.onw-moving.json'), JSON.stringify({ from: 'c', disabled: true, origin: null }))
    addSkill(dataDir, 'u1', 'still', 'still')
    writeLists(dataDir, 'u1', {
        disabled: ['新技能', 'c', 'still'],
        // The list still says the old folder; the note of `新技能-2` is what counts for it.
        origins: { '新技能': { presetId: 'skill-1', revision: 1 }, '新技能-2': { presetId: 'skill-2', revision: 2 }, still: { presetId: 'skill-3', revision: 3 } },
    })
    const db = migrate(openDatabase())
    t.after(() => db.close())
    insert(db, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n-u1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    addSession(db, 's1', 'u1', '[one](skill:新技能) [two](skill:新技能-2) [d](skill:c) [still](skill:still)')

    assert.equal(finishSkillFolderNames(db, dataDir), SUMMARY(3))

    assert.deepEqual(skillsOf(dataDir, 'u1'), { d: 'd', one: 'one', still: 'still', two: 'two' })
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['d', 'one', 'still'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), {
        one: { presetId: 'skill-1', revision: 1 },
        still: { presetId: 'skill-3', revision: 3 },
        two: { presetId: 'skill-2', revision: 2 },
    })
    assert.equal(db.prepare('SELECT draftContent FROM "AgentSession" WHERE id = ?').get('s1').draftContent, '[one](skill:one) [two](skill:two) [d](skill:d) [still](skill:still)')
    for (const folder of ['one', 'two', 'd']) assert.equal(fs.existsSync(path.join(dataDir, 'skills', 'u1', folder, '.onw-moving.json')), false)
    assert.equal(finishSkillFolderNames(db, dataDir), null)
})

test('a folder that cannot be moved stays, with what waits for its name, until the next start', (t) => {
    const dataDir = tempDir(t)
    // `locked` cannot move; `chained` wants its name; `free` and the pair that swaps are not held up.
    addSkill(dataDir, 'u1', 'locked', 'elsewhere')
    addSkill(dataDir, 'u1', 'chained', 'locked')
    addSkill(dataDir, 'u1', 'further', 'chained')
    addSkill(dataDir, 'u1', '新技能', 'free')
    addSkill(dataDir, 'u1', 'a', 'b')
    addSkill(dataDir, 'u1', 'b', 'a')
    writeLists(dataDir, 'u1', { disabled: ['locked', 'chained', '新技能', 'a'], origins: { locked: { presetId: 'skill-l', revision: 1 }, further: { presetId: 'skill-f', revision: 2 } } })
    const db = migrate(openDatabase())
    t.after(() => db.close())
    insert(db, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n-u1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    addSession(db, 's1', 'u1', '[elsewhere](skill:locked) [locked](skill:chained) [free](skill:新技能) [b](skill:a)')

    const renameSync = fs.renameSync
    const warn = console.warn
    const warnings = []
    fs.renameSync = (from, to) => {
        if (path.basename(from) === 'locked') throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
        return renameSync(from, to)
    }
    console.warn = (message) => warnings.push(message)
    t.after(() => { fs.renameSync = renameSync; console.warn = warn })

    assert.equal(finishSkillFolderNames(db, dataDir), SUMMARY(3))
    assert.deepEqual(warnings, ['Skill folders: could not rename "locked" (EPERM); it is tried again at the next start.'])
    assert.deepEqual(skillsOf(dataDir, 'u1'), { a: 'a', b: 'b', chained: 'locked', free: 'free', further: 'chained', locked: 'elsewhere' })
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'skills', 'u1')).sort(), ['.disabled-skills.json', '.preset-origins.json', 'a', 'b', 'chained', 'free', 'further', 'locked'])
    // What stayed keeps its entries; what moved took its entries along.
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['b', 'chained', 'free', 'locked'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), { further: { presetId: 'skill-f', revision: 2 }, locked: { presetId: 'skill-l', revision: 1 } })
    assert.equal(db.prepare('SELECT draftContent FROM "AgentSession" WHERE id = ?').get('s1').draftContent, '[elsewhere](skill:locked) [locked](skill:chained) [free](skill:free) [b](skill:b)')
    for (const folder of ['locked', 'chained', 'further']) assert.equal(fs.existsSync(path.join(dataDir, 'skills', 'u1', folder, '.onw-moving.json')), false)

    // The folder is free again at the next start: the three that stayed move.
    fs.renameSync = renameSync
    assert.equal(finishSkillFolderNames(db, dataDir), SUMMARY(3))
    assert.deepEqual(skillsOf(dataDir, 'u1'), { a: 'a', b: 'b', chained: 'chained', elsewhere: 'elsewhere', free: 'free', locked: 'locked' })
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['b', 'elsewhere', 'free', 'locked'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), { chained: { presetId: 'skill-f', revision: 2 }, elsewhere: { presetId: 'skill-l', revision: 1 } })
    assert.equal(db.prepare('SELECT draftContent FROM "AgentSession" WHERE id = ?').get('s1').draftContent, '[elsewhere](skill:elsewhere) [locked](skill:locked) [free](skill:free) [b](skill:b)')
    assert.equal(finishSkillFolderNames(db, dataDir), null)
})

test('nothing to do without skills', (t) => {
    const dataDir = tempDir(t)
    assert.equal(finishSkillFolderNames(null, dataDir), null)
    fs.mkdirSync(path.join(dataDir, 'skills', 'u1'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'skills', 'README.txt'), 'not a user')
    assert.equal(finishSkillFolderNames(null, dataDir), null)
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'skills', 'u1')), [])
})
