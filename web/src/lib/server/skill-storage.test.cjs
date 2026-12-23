/* eslint-disable @typescript-eslint/no-require-imports */
// skill-storage.ts: a skill's folder, which is its id, follows the skill's name.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { createJiti } = require('jiti')

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-skill-storage-'))
process.env.OPENNOVELWRITER_DATA_DIR = dataDir
test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') } })
const storage = jiti('@/lib/server/skill-storage')

const rename = (content, name) => content.replace(/^name: .*$/m, `name: ${name}`)
const folders = (ownerId) => fs.readdirSync(storage.getUserSkillsRoot(ownerId)).filter((name) => !name.startsWith('.')).sort()
const list = (ownerId, name) => JSON.parse(fs.readFileSync(path.join(storage.getUserSkillsRoot(ownerId), name), 'utf8'))

test('saving a skill under a new name moves its folder, and its id with it', async () => {
    const created = await storage.createSkill({ ownerId: 'u1', name: '新技能', category: 'ai_chat' })
    assert.equal(created.id, '新技能')
    fs.writeFileSync(path.join(storage.getOwnedSkillDirectory('u1', created.id), 'references', 'note.md'), 'note\n')
    await storage.setSkillEnabled('u1', created.id, false)
    await storage.setSkillPresetOrigin('u1', created.id, { presetId: 'skill-a', revision: 1 })

    // The same name: nothing moves.
    const same = await storage.updateSkill({ ownerId: 'u1', skillId: created.id, content: `${created.content}\n更多内容\n`, category: 'ai_chat' })
    assert.equal(same.id, '新技能')

    const renamed = await storage.updateSkill({ ownerId: 'u1', skillId: same.id, content: rename(same.content, '总结/场景'), category: 'chapter_action' })
    assert.equal(renamed.id, '总结-场景')
    assert.equal(renamed.name, '总结/场景')
    assert.equal(renamed.category, 'chapter_action')
    assert.equal(renamed.enabled, false)
    assert.deepEqual([renamed.sourcePresetId, renamed.sourcePresetRevision], ['skill-a', 1])
    assert.deepEqual(folders('u1'), ['总结-场景'])
    assert.equal(fs.readFileSync(path.join(storage.getOwnedSkillDirectory('u1', renamed.id), 'references', 'note.md'), 'utf8'), 'note\n')
    assert.deepEqual(list('u1', '.disabled-skills.json'), ['总结-场景'])
    assert.deepEqual(list('u1', '.preset-origins.json'), { '总结-场景': { presetId: 'skill-a', revision: 1 } })
    await assert.rejects(storage.readSkill('u1', '新技能'))

    // A second skill whose name makes the same folder gets a number, and keeps it over later saves.
    const second = await storage.createSkill({ ownerId: 'u1', name: '新技能', category: 'ai_chat' })
    const numbered = await storage.updateSkill({ ownerId: 'u1', skillId: second.id, content: rename(second.content, '总结 场景'), category: 'ai_chat' })
    assert.equal(numbered.id, '总结-场景-2')
    assert.equal(numbered.enabled, true)
    assert.equal(numbered.sourcePresetId, null)
    assert.equal((await storage.updateSkill({ ownerId: 'u1', skillId: numbered.id, content: `${numbered.content}\n改动\n`, category: 'ai_chat' })).id, '总结-场景-2')
    assert.deepEqual(folders('u1'), ['总结-场景', '总结-场景-2'])
    assert.deepEqual((await storage.listSkills('u1')).map((skill) => [skill.id, skill.name]).sort(), [['总结-场景', '总结/场景'], ['总结-场景-2', '总结 场景']])

    // A name that only differs in case, and one that would be a hidden folder.
    const cased = await storage.createSkill({ ownerId: 'u1', name: 'Plot', category: 'ai_chat' })
    assert.equal((await storage.updateSkill({ ownerId: 'u1', skillId: cased.id, content: rename(cased.content, 'plot'), category: 'ai_chat' })).id, 'plot')
    assert.equal((await storage.updateSkill({ ownerId: 'u1', skillId: 'plot', content: rename(cased.content, '..plot notes.'), category: 'ai_chat' })).id, 'plot-notes')
    assert.deepEqual(folders('u1'), ['plot-notes', '总结-场景', '总结-场景-2'])
})

test('replacing a skill with a folder that names it differently moves it too', async (t) => {
    const created = await storage.createSkill({ ownerId: 'u2', name: '旧名字', category: 'ai_chat' })
    await storage.setSkillPresetOrigin('u2', created.id, { presetId: 'skill-b', revision: 2 })
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-skill-source-'))
    t.after(() => fs.rmSync(source, { recursive: true, force: true }))
    fs.cpSync(storage.getOwnedSkillDirectory('u2', created.id), source, { recursive: true })
    fs.writeFileSync(path.join(source, 'SKILL.md'), rename(created.content, '新名字'))

    const replaced = await storage.replaceSkillFromDirectory({ ownerId: 'u2', skillId: created.id, sourceDirectory: source })
    assert.equal(replaced.id, '新名字')
    assert.equal(replaced.name, '新名字')
    assert.deepEqual([replaced.sourcePresetId, replaced.sourcePresetRevision], ['skill-b', 2])
    assert.deepEqual(fs.readdirSync(storage.getUserSkillsRoot('u2')).sort(), ['.preset-origins.json', '新名字'])
})

test('a description over several lines is read in full, and a copy of the skill keeps it as it is written', async () => {
    const created = await storage.createSkill({ ownerId: 'u5', name: '写对话', category: 'ai_chat' })
    const content = created.content.replace('description: ""', 'description: >-\n  第一行，\n  第二行。')
    const saved = await storage.updateSkill({ ownerId: 'u5', skillId: created.id, content, category: 'ai_chat' })
    assert.equal(saved.description, '第一行， 第二行。')

    const copy = await storage.cloneSkill({ ownerId: 'u5', skillId: saved.id })
    assert.equal(copy.description, '第一行， 第二行。')
    assert.equal(copy.content, content.replace('写对话', copy.name))
})

test('the built-in skill list names every folder in agent-core/skills, as its SKILL.md names it', () => {
    const { BUILTIN_SKILLS } = jiti('@/lib/skills')
    const root = path.resolve(__dirname, 'agent-core/skills')
    const shipped = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    assert.deepEqual([...BUILTIN_SKILLS].sort(), shipped.sort())
    for (const name of shipped) {
        assert.match(fs.readFileSync(path.join(root, name, 'SKILL.md'), 'utf8'), new RegExp(`^name: ${name}$`, 'm'), name)
    }
})

test('a user skill may not take a built-in skill\'s name, in any case, however it is saved', async (t) => {
    const builtin = /Skill name `[^`]+` belongs to a built-in skill\. Pick another name\./
    const isReserved = (error) => error instanceof storage.ReservedSkillNameError && builtin.test(error.message)
    await assert.rejects(storage.createSkill({ ownerId: 'u3', name: 'edit-terms', category: 'ai_chat' }), isReserved)

    const created = await storage.createSkill({ ownerId: 'u3', name: '我的技能', category: 'chapter_action' })
    // The optional built-in skills count too, whether or not the author has them on.
    for (const name of ['Story-State', ' edit-skills ']) {
        await assert.rejects(storage.updateSkill({ ownerId: 'u3', skillId: created.id, content: rename(created.content, name), category: 'chapter_action' }), isReserved)
    }

    // A folder brought in whole (presets, the Agent's skill changes) is checked the same way.
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-skill-source-'))
    t.after(() => fs.rmSync(source, { recursive: true, force: true }))
    fs.cpSync(storage.getOwnedSkillDirectory('u3', created.id), source, { recursive: true })
    fs.writeFileSync(path.join(source, 'SKILL.md'), rename(created.content, 'onw-imagegen'))
    await assert.rejects(storage.createSkillFromDirectory({ ownerId: 'u3', sourceDirectory: source }), isReserved)
    await assert.rejects(storage.replaceSkillFromDirectory({ ownerId: 'u3', skillId: created.id, sourceDirectory: source }), isReserved)

    // A name that only contains a built-in one is fine.
    const kept = await storage.updateSkill({ ownerId: 'u3', skillId: created.id, content: rename(created.content, 'edit-terms-plus'), category: 'chapter_action' })
    assert.equal(kept.name, 'edit-terms-plus')
    assert.deepEqual(folders('u3'), ['edit-terms-plus'])
})

test('onw.json names one of the current skill categories, or the folder is not a skill', () => {
    const metadata = (category) => JSON.stringify({ schema: storage.ONW_SKILL_SCHEMA, version: storage.ONW_SKILL_VERSION, category })
    assert.equal(storage.parseSkillOnwMetadataText(metadata('chapter_action')).category, 'chapter_action')
    assert.equal(storage.parseSkillOnwMetadataText(metadata('chapter_continuation')).category, 'chapter_continuation')
    for (const category of ['scene_action', 'scene_continuation', 'other']) {
        assert.throws(() => storage.parseSkillOnwMetadataText(metadata(category)), /must include a valid `category`/)
    }
})
