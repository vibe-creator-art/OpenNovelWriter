/* eslint-disable @typescript-eslint/no-require-imports */
// skill-document.cjs: the folder a skill's name makes, and which folder each of a user's skills gets.

const assert = require('node:assert/strict')
const test = require('node:test')

const { pickSkillDirectoryName, planSkillDirectoryNames, sanitizeSkillDirectoryName } = require('./skill-document.cjs')

const plan = (skills, reserved) => Object.fromEntries(planSkillDirectoryNames(skills, reserved))

test('a name as a folder name', () => {
    assert.equal(sanitizeSkillDirectoryName('预设-总结场景+更新经历/关系'), '预设-总结场景+更新经历-关系')
    assert.equal(sanitizeSkillDirectoryName('  My  skill: v2?  '), 'My-skill-v2')
    assert.equal(sanitizeSkillDirectoryName('a\\b|c*d"e<f>g'), 'a-b-c-d-e-f-g')
    assert.equal(sanitizeSkillDirectoryName('-- 标题 --'), '标题')
    // Never hidden, never `.` or `..`, and no dot at the end for Windows.
    assert.equal(sanitizeSkillDirectoryName('.env helper.'), 'env-helper')
    assert.equal(sanitizeSkillDirectoryName('..'), '')
    assert.equal(sanitizeSkillDirectoryName('v1.0'), 'v1.0')
    assert.equal(sanitizeSkillDirectoryName('x'.repeat(80)).length, 64)
    assert.equal(sanitizeSkillDirectoryName(`${'x'.repeat(63)}. tail`), 'x'.repeat(63))
})

test('the folder for one skill', () => {
    assert.equal(pickSkillDirectoryName('剧情规划', '新技能', ['新技能-2', '卷总结']), '剧情规划')
    assert.equal(pickSkillDirectoryName('剧情规划', '剧情规划', ['卷总结']), '剧情规划')
    // Another skill has the folder: the next free number.
    assert.equal(pickSkillDirectoryName('a b', '新技能', ['a-b']), 'a-b-2')
    assert.equal(pickSkillDirectoryName('a b', '新技能', ['a-b', 'a-b-2']), 'a-b-3')
    // Already in one of its numbered folders: it stays, even when a lower number is free.
    assert.equal(pickSkillDirectoryName('a b', 'a-b-3', ['a-b']), 'a-b-3')
    // The folder its name makes came free: it takes it.
    assert.equal(pickSkillDirectoryName('a b', 'a-b-3', ['other']), 'a-b')
    // Folders are compared without case.
    assert.equal(pickSkillDirectoryName('Plot', '新技能', ['plot']), 'Plot-2')
    assert.equal(pickSkillDirectoryName('plot', 'Plot', ['other']), 'plot')
    // A name with nothing a folder can be called.
    assert.equal(pickSkillDirectoryName('???', '新技能', []), 'skill')
    assert.equal(pickSkillDirectoryName('..', '新技能', ['skill']), 'skill-2')
})

test('the folders for all skills of a user', () => {
    assert.deepEqual(plan([
        { folder: '新技能', name: '预设-修复过期来源' },
        { folder: '新技能-2', name: '预设-总结场景+更新经历/关系+同步故事状态' },
        { folder: '预设-全书总结', name: '预设-全书初始化' },
        { folder: '预设-总结场景+更新经历', name: '预设-总结场景+更新经历/关系' },
        { folder: '预设-剧情规划', name: '预设-剧情规划' },
    ]), {
        '新技能': '预设-修复过期来源',
        '新技能-2': '预设-总结场景+更新经历-关系+同步故事状态',
        '预设-全书总结': '预设-全书初始化',
        '预设-总结场景+更新经历': '预设-总结场景+更新经历-关系',
        '预设-剧情规划': '预设-剧情规划',
    })
})

test('skills whose names make the same folder', () => {
    // The one already in the folder keeps it, whatever order they are read in.
    assert.deepEqual(plan([{ folder: '新技能', name: 'a/b' }, { folder: 'a-b', name: 'a b' }]), { 'a-b': 'a-b', '新技能': 'a-b-2' })
    assert.deepEqual(plan([{ folder: 'a-b', name: 'a b' }, { folder: '新技能', name: 'a/b' }]), { 'a-b': 'a-b', '新技能': 'a-b-2' })
    // One in a numbered folder comes before a newcomer: it takes the folder that is free, as it would at its next save.
    assert.deepEqual(plan([{ folder: '新技能', name: 'a/b' }, { folder: 'a-b-2', name: 'a b' }]), { 'a-b-2': 'a-b', '新技能': 'a-b-2' })
    assert.deepEqual(plan([{ folder: '新技能', name: 'a/b' }, { folder: 'a-b-2', name: 'a b' }, { folder: 'a-b', name: 'a:b' }]), { 'a-b': 'a-b', 'a-b-2': 'a-b-2', '新技能': 'a-b-3' })
    // Neither is in place: by folder name.
    assert.deepEqual(plan([{ folder: '新技能-2', name: 'a/b' }, { folder: '新技能', name: 'a b' }]), { '新技能': 'a-b', '新技能-2': 'a-b-2' })
})

test('skills that trade folders, and folders that are not skills', () => {
    assert.deepEqual(plan([{ folder: 'a', name: 'b' }, { folder: 'b', name: 'a' }]), { a: 'b', b: 'a' })
    assert.deepEqual(plan([{ folder: '新技能', name: 'notes' }], ['notes', '.x.backup-1']), { '新技能': 'notes-2' })
    // Planning the result again changes nothing.
    const skills = [{ folder: '新技能', name: 'a/b' }, { folder: '新技能-2', name: 'a b' }, { folder: 'c', name: 'c' }, { folder: 'a-b-5', name: 'a:b' }]
    const first = planSkillDirectoryNames(skills)
    const moved = skills.map((skill) => ({ folder: first.get(skill.folder), name: skill.name }))
    assert.deepEqual(plan(moved), Object.fromEntries(moved.map((skill) => [skill.folder, skill.folder])))
    // And so does saving any one of them: the app picks the folder a skill is planned to have.
    for (const skill of moved) {
        assert.equal(pickSkillDirectoryName(skill.name, skill.folder, moved.filter((other) => other !== skill).map((other) => other.folder)), skill.folder)
    }
})
