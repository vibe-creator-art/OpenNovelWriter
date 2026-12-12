/* eslint-disable @typescript-eslint/no-require-imports */

// node --test scripts/rename-story-repair-skill.test.cjs

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { finishStoryRepairSkillRename } = require('./rename-story-repair-skill.cjs')
const { dump, insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const OLD = '预设-修复过期来源'
const NEW = '预设-修复剧情状态'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-story-repair-skill-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** A skill folder the way a preset import writes it. */
function addCopy(dataDir, ownerId, folder, name, body) {
    const directory = path.join(dataDir, 'skills', ownerId, folder)
    fs.mkdirSync(path.join(directory, 'references'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'SKILL.md'), `---\nname: "${name}"\ndescription: "关于${name}"\n---\n\n${body}\n`)
    fs.writeFileSync(path.join(directory, 'onw.json'), `${JSON.stringify({ schema: 'open-novel-writer/skill', version: 1, category: 'ai_chat' }, null, 2)}\n`)
    fs.writeFileSync(path.join(directory, 'references', 'note.md'), 'note\n')
}

const writeList = (dataDir, ownerId, name, value) => fs.writeFileSync(path.join(dataDir, 'skills', ownerId, name), `${JSON.stringify(value, null, 2)}\n`)
const readList = (dataDir, ownerId, name) => JSON.parse(fs.readFileSync(path.join(dataDir, 'skills', ownerId, name), 'utf8'))
const readSkillFile = (dataDir, ownerId, folder) => fs.readFileSync(path.join(dataDir, 'skills', ownerId, folder, 'SKILL.md'), 'utf8')

/** Folder -> name, for every folder of a user. */
function skillNames(dataDir, ownerId) {
    const root = path.join(dataDir, 'skills', ownerId)
    return Object.fromEntries(fs.readdirSync(root).filter((folder) => !folder.startsWith('.')).sort().map((folder) => [folder, /^name: "(.*)"$/m.exec(readSkillFile(dataDir, ownerId, folder))[1]]))
}

/** Every file under a folder with its content. */
function snapshot(root) {
    const files = {}
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const absolute = path.join(directory, entry.name)
            if (entry.isDirectory()) visit(absolute)
            else files[path.relative(root, absolute)] = fs.readFileSync(absolute, 'utf8')
        }
    }
    if (fs.existsSync(root)) visit(root)
    return files
}

/**
 * u1: a disabled copy under the old name, a copy of a shipped preset that mentions it, and a skill of u1's own
 * that does too. u2: a copy it renamed itself. u3: a copy under the old name and a skill of its own that already
 * has the new name.
 */
function presetFolder(dir) {
    const dataDir = path.join(dir, 'data')
    addCopy(dataDir, 'u1', OLD, OLD, `用 \`/${OLD}\` 调用本技能。`)
    addCopy(dataDir, 'u1', '预设-按卷回填故事状态', '预设-按卷回填故事状态', `回填后用「${OLD}」修复。`)
    addCopy(dataDir, 'u1', '我的技能', '我的技能', `先跑「${OLD}」。`)
    writeList(dataDir, 'u1', '.disabled-skills.json', [OLD])
    writeList(dataDir, 'u1', '.preset-origins.json', {
        [OLD]: { presetId: 'skill-duq4w8', revision: 1.4 },
        '预设-按卷回填故事状态': { presetId: 'skill-11girdc', revision: 1.3 },
    })
    addCopy(dataDir, 'u2', '我的修复', '我的修复', '修复。')
    writeList(dataDir, 'u2', '.preset-origins.json', { '我的修复': { presetId: 'skill-duq4w8', revision: 1.4 } })
    addCopy(dataDir, 'u3', OLD, OLD, '修复。')
    addCopy(dataDir, 'u3', '剧情修复', NEW, '我自己的。')
    writeList(dataDir, 'u3', '.preset-origins.json', { [OLD]: { presetId: 'skill-duq4w8', revision: 1.4 } })
    return dataDir
}

const U1_DRAFT = `[${OLD}](skill:${OLD}) 再 /${OLD}，以及 /${OLD}2 与 [${OLD}](skill:别的)`
const U3_DRAFT = `/${OLD} 修一下`

function presetDatabase() {
    const db = migrate(openDatabase())
    for (const id of ['u1', 'u2', 'u3']) {
        insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
        insert(db, 'Novel', { id: `n-${id}`, title: id, ownerId: id, updatedAt: 1 })
    }
    const session = (id, ownerId, draftContent) => insert(db, 'AgentSession', { id, category: 'general', novelId: `n-${ownerId}`, ownerId, draftContent, messagesJson: JSON.stringify([{ content: U1_DRAFT }]), updatedAt: 8 })
    session('p1', 'u1', U1_DRAFT)
    session('p3', 'u3', U3_DRAFT)
    return db
}

/** skill-storage.ts, skill-preset-helpers.ts and the built-in presets as the app runs them, on `dataDir`. */
function loadApp(t, dir, dataDir) {
    const previous = process.env.OPENNOVELWRITER_DATA_DIR
    process.env.OPENNOVELWRITER_DATA_DIR = dataDir
    t.after(() => {
        if (previous === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = previous
    })
    const { createJiti } = require('jiti')
    const root = path.resolve(__dirname, '..')
    // `server-only` only guards the bundle: an empty module stands in for it.
    const serverOnly = path.join(dir, 'server-only.cjs')
    fs.writeFileSync(serverOnly, '')
    const jiti = createJiti(__filename, { alias: { '@': path.join(root, 'src'), 'server-only': serverOnly } })
    const cwd = process.cwd()
    process.chdir(root)
    try {
        return { storage: jiti('@/lib/server/skill-storage'), helpers: jiti('@/lib/server/skill-preset-helpers'), presets: jiti('@/skill-presets') }
    } finally {
        process.chdir(cwd)
    }
}

test('installed copies of the repair preset take its new name, and what refers to them follows', async (t) => {
    const dir = tempDir(t)
    const dataDir = presetFolder(dir)
    const db = presetDatabase()
    const own = readSkillFile(dataDir, 'u1', '我的技能')
    const u2Copy = readSkillFile(dataDir, 'u2', '我的修复')

    const summary = finishStoryRepairSkillRename(db, dataDir)
    const clash = `Story repair skill: these copies keep the name ${OLD} because another skill already has the name ${NEW}, so updating the preset would replace that skill instead; rename one of them by hand: u3/${OLD} (u3/剧情修复 is ${NEW}).`
    assert.equal(summary, [
        `Story repair skill: gave 1 installed copy of ${OLD} the preset's new name ${NEW}, pointed 1 unsent draft(s) at the renamed skill, wrote the new name into 2 preset skill(s) that mention it.`,
        clash,
    ].join('\n'))

    assert.deepEqual(skillNames(dataDir, 'u1'), { [NEW]: NEW, '我的技能': '我的技能', '预设-按卷回填故事状态': '预设-按卷回填故事状态' })
    // Only the name line changes in the front matter; the body names the copy by its new name.
    assert.equal(readSkillFile(dataDir, 'u1', NEW), `---\nname: "${NEW}"\ndescription: "关于${OLD}"\n---\n\n用 \`/${NEW}\` 调用本技能。\n`)
    assert.equal(fs.readFileSync(path.join(dataDir, 'skills', 'u1', NEW, 'references', 'note.md'), 'utf8'), 'note\n')
    assert.match(readSkillFile(dataDir, 'u1', '预设-按卷回填故事状态'), new RegExp(`回填后用「${NEW}」修复。`))
    // A skill of the user's own, a copy its owner renamed and the copy that clashes stay as they were.
    assert.equal(readSkillFile(dataDir, 'u1', '我的技能'), own)
    assert.equal(readSkillFile(dataDir, 'u2', '我的修复'), u2Copy)
    assert.deepEqual(skillNames(dataDir, 'u3'), { [OLD]: OLD, '剧情修复': NEW })

    // The lists follow the folder: the copy stays disabled and keeps its preset and revision.
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json'), [NEW])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), {
        [NEW]: { presetId: 'skill-duq4w8', revision: 1.4 },
        '预设-按卷回填故事状态': { presetId: 'skill-11girdc', revision: 1.3 },
    })

    // The unsent draft names the copy by its new name; a longer name, a link to another folder, the sent messages
    // and the time of the last change stay. u3 still has a skill of the old name: its command is left alone.
    const session = (id) => db.prepare('SELECT draftContent, messagesJson, updatedAt FROM "AgentSession" WHERE id = ?').get(id)
    assert.deepEqual(session('p1'), {
        draftContent: `[${NEW}](skill:${NEW}) 再 /${NEW}，以及 /${OLD}2 与 [${OLD}](skill:别的)`,
        messagesJson: JSON.stringify([{ content: U1_DRAFT }]),
        updatedAt: 8,
    })
    assert.equal(session('p3').draftContent, U3_DRAFT)

    // A second start changes nothing and reports only the clash.
    const before = { db: dump(db), files: snapshot(dataDir) }
    assert.equal(finishStoryRepairSkillRename(db, dataDir), clash)
    assert.deepEqual({ db: dump(db), files: snapshot(dataDir) }, before)

    // The app loads the renamed copy, and updating the preset lands on it.
    const { storage, helpers, presets } = loadApp(t, dir, dataDir)
    const listed = async () => (await storage.listSkills('u1')).map((skill) => skill.id).sort()
    const skillsBefore = await listed()
    const entry = presets.loadBuiltinSkillPresetRegistryEntry('skill-duq4w8')
    assert.equal(entry.skills[0].name, NEW)
    const updated = await helpers.importSkillPresetForOwner({ ownerId: 'u1', entry, overwriteExisting: true })
    assert.ok(updated.ok)
    assert.deepEqual(updated.skills.map((skill) => [skill.id, skill.sourcePresetId]), [[NEW, 'skill-duq4w8']])
    assert.deepEqual(await listed(), skillsBefore)
    assert.equal((await storage.readSkill('u1', NEW)).enabled, false)
})

test('without skills or copies there is nothing to do', (t) => {
    const dir = tempDir(t)
    const db = presetDatabase()
    assert.equal(finishStoryRepairSkillRename(db, path.join(dir, 'data')), null)
    const dataDir = path.join(dir, 'other')
    addCopy(dataDir, 'u1', '我的技能', '我的技能', '无关。')
    assert.equal(finishStoryRepairSkillRename(db, dataDir), null)
})
