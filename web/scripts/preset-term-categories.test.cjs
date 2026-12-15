/* eslint-disable @typescript-eslint/no-require-imports */
// Migration 20261216130000_preset_term_categories_to_custom, on a database built from the real migrations.

const assert = require('node:assert/strict')
const test = require('node:test')

const { dump, insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const BEFORE = '20261216120000_remove_agent_show_reasoning'
const AFTER = '20261216130000_preset_term_categories_to_custom'

const SKILLS = { id: 'preset_skills', label: '技能', icon: { type: 'lucide', name: 'sword' } }
const TALENTS = { id: 'preset_talents', label: 'Talents', icon: { type: 'lucide', name: 'sparkles' } }
const REALMS = { id: 'preset_realms', label: '境界', icon: { type: 'lucide', name: 'milestone' } }

test('a preset category in use becomes one of the author\'s own; nothing else changes', (t) => {
    const db = migrate(openDatabase(), BEFORE)
    t.after(() => db.close())
    insert(db, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
    const sect = { id: 'sect', label: '门派 "甲"', icon: { type: 'image', dataUrl: 'data:image/png;base64,AA==' } }
    const tail = { id: 'tail', label: '其他' }
    const entry = (id, categoryId, rest) => ({ id, categoryId, title: `词条${id}`, ...rest })
    const states = {
        // Realms turned on and empty; skills turned off, yet a term (an archived one) is still in it.
        zh: ['zh-CN', {
            entries: [entry('1', 'characters', { description: '“引号”\n\\ 😀' }), entry('2', 'preset_skills', { archived: true }), entry('3', 'sect')],
            expandedCategoryIds: ['preset_realms'],
            customCategories: [sect, tail],
            enabledPresetCategoryIds: ['preset_realms'],
            sortBy: 'priority',
        }],
        en: ['en', { entries: [entry('1', 'preset_talents')], enabledPresetCategoryIds: ['preset_talents'] }],
        off: ['zh-CN', { entries: [entry('1', 'items')], customCategories: [sect], enabledPresetCategoryIds: [] }],
        none: [null, { entries: [entry('1', 'lore')] }],
        broken: ['zh-CN', null],
    }
    for (const [id, [language, state]] of Object.entries(states)) {
        insert(db, 'Novel', { id, title: id, language, ownerId: 'u1', updatedAt: 1 })
        insert(db, 'NovelTermState', { id, novelId: id, stateJson: state ? JSON.stringify(state) : '{oops', updatedAt: 1 })
    }
    const before = dump(db)

    migrate(db, AFTER)

    const after = dump(db)
    const stateOf = (id) => JSON.parse(after.NovelTermState.find((row) => row.id === id).stateJson)
    const without = ({ enabledPresetCategoryIds: _, ...state }) => state
    assert.deepEqual(stateOf('zh'), { ...without(states.zh[1]), customCategories: [SKILLS, REALMS, sect, tail] })
    assert.deepEqual(stateOf('en'), { ...without(states.en[1]), customCategories: [TALENTS] })
    assert.deepEqual(stateOf('off'), without(states.off[1]))
    const row = (tables, id) => tables.NovelTermState.find((item) => item.id === id)
    assert.deepEqual(row(after, 'none'), row(before, 'none'))
    assert.deepEqual(row(after, 'broken'), row(before, 'broken'))
    assert.deepEqual({ ...after, NovelTermState: null }, { ...before, NovelTermState: null })
})
