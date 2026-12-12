/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/export-story-fact-predicates.cjs: the backup before the migration that gives Story State facts categories
// writes every fact out as Markdown with its predicate, on a database file built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { REMOVE_SCENES, STORY_FACT_CATEGORIES, backup } = require('./data-migration.cjs')
const { exportStoryFactPredicates } = require('./export-story-fact-predicates.cjs')
const { MIGRATIONS, insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const BEFORE_CATEGORIES = MIGRATIONS[MIGRATIONS.indexOf(STORY_FACT_CATEGORIES) - 1]
const BEFORE_SCENE_REMOVAL = MIGRATIONS[MIGRATIONS.indexOf(REMOVE_SCENES) - 1]
const BEFORE_STORY_STATE = MIGRATIONS[MIGRATIONS.indexOf('20260812120000_add_story_state') - 1]

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-story-facts-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** 2026-11-25 14:mm, local time like the export. */
const at = (minute) => new Date(2026, 10, 25, 14, minute).getTime()

/** A writer with two novels and a reader with one; the facts are in 「药堂/旧事」 and the reader's novel. */
function fillUsersAndNovels(db) {
    insert(db, 'User', { id: 'u1', username: 'writer', email: 'writer@example.com', password: 'x' })
    insert(db, 'User', { id: 'u2', username: 'reader', email: 'reader@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: '药堂/旧事', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Novel', { id: 'n-empty', title: '空', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Novel', { id: 'n2', title: '第二本', ownerId: 'u2', updatedAt: 1 })
    insert(db, 'Chapter', { id: 'c1', title: '雨夜', order: 0, novelId: 'n1', updatedAt: 1 })
    for (const [id, label, storyOrder] of [['m1', '甲', 0], ['m2', '乙', 1], ['m3', '丙', 2]]) insert(db, 'StoryMoment', { id, novelId: 'n1', label, storyOrder })
    insert(db, 'StoryEntity', { id: 'e-hero', novelId: 'n1', name: '洛海瑶', normalizedName: '洛海瑶', kind: 'CHARACTER', updatedAt: 1 })
    insert(db, 'StoryEntity', { id: 'e-shop', novelId: 'n1', name: '草药堂', normalizedName: '草药堂', kind: 'LOCATION', updatedAt: 1 })
    insert(db, 'StoryEntity', { id: 'e-other', novelId: 'n2', name: '林叔', normalizedName: '林叔', kind: 'CHARACTER', updatedAt: 1 })
}

/** The facts, on sources made by `episode` (whose source columns differ before and after the scene removal). */
function fillFacts(db, episode) {
    episode({ id: 'ep-old', content: '旧摘要', inactiveAt: at(5), inactiveReason: 'SUPERSEDED', createdAt: at(1) })
    episode({ id: 'ep-now', content: '新摘要', replacesEpisodeId: 'ep-old', createdAt: at(5) })
    insert(db, 'StoryEpisode', { id: 'ep-manual', novelId: 'n1', sourceKind: 'MANUAL', content: '作者说', contentHash: 'h', createdAt: at(6) })
    insert(db, 'StoryEpisode', { id: 'ep-gone', novelId: 'n1', sourceKind: 'MANUAL', content: '收回', contentHash: 'h', inactiveAt: at(8), inactiveReason: 'MANUAL_RETRACTED', createdAt: at(7) })
    insert(db, 'StoryEpisode', { id: 'ep-n2', novelId: 'n2', sourceKind: 'MANUAL', content: 'x', contentHash: 'h', createdAt: at(1) })
    const fact = (row) => insert(db, 'StoryFact', { novelId: 'n1', subjectEntityId: 'e-hero', createdAt: at(1), ...row })
    const evidence = (factId, episodeId, role) => insert(db, 'StoryFactEvidence', { factId, episodeId, role, createdAt: at(9) })
    fact({ id: 'f-trait', predicateKey: 'TRAIT', objectValue: '怕冷', factText: '洛海瑶怕冷。' })
    fact({ id: 'f-lives', predicateKey: 'LIVES_IN', objectEntityId: 'e-shop', factText: '洛海瑶住在草药堂，\n白天看店。', validFromMomentId: 'm1', validToMomentId: 'm3' })
    fact({ id: 'f-event', predicateKey: 'EVENT', objectValue: '出走', factText: '洛海瑶离开草药堂。', validFromMomentId: 'm2', validToMomentId: 'm3' })
    fact({ id: 'f-dead', predicateKey: 'STATUS', objectValue: '受伤', factText: '洛海瑶受伤。', validToMomentId: 'm2' })
    fact({ id: 'f-retracted', predicateKey: 'BELIEVES', objectValue: '师父还活着', factText: '洛海瑶相信师父还活着。' })
    fact({ id: 'f-shop', subjectEntityId: 'e-shop', predicateKey: 'LOCATION', objectValue: '东街', factText: '草药堂在东街。' })
    insert(db, 'StoryFact', { id: 'f-n2', novelId: 'n2', subjectEntityId: 'e-other', predicateKey: 'OTHER', objectValue: 'x', factText: '林叔在。', createdAt: at(1) })
    evidence('f-trait', 'ep-now', 'SUPPORTS')
    evidence('f-lives', 'ep-old', 'SUPPORTS')
    evidence('f-lives', 'ep-now', 'SUPPORTS')
    evidence('f-event', 'ep-now', 'SUPPORTS')
    evidence('f-dead', 'ep-old', 'SUPPORTS')
    evidence('f-dead', 'ep-manual', 'INVALIDATES')
    evidence('f-retracted', 'ep-now', 'SUPPORTS')
    evidence('f-retracted', 'ep-gone', 'INVALIDATES')
    evidence('f-shop', 'ep-manual', 'SUPPORTS')
    evidence('f-n2', 'ep-n2', 'SUPPORTS')
}

test('the backup before the category migration writes every fact with its predicate, and the migration does what it says', async (t) => {
    const dir = tempDir(t)
    const databasePath = path.join(dir, 'dev.db')
    const db = openDatabase(databasePath)
    migrate(db, BEFORE_CATEGORIES)
    fillUsersAndNovels(db)
    fillFacts(db, (row) => insert(db, 'StoryEpisode', { novelId: 'n1', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c1', contentHash: 'h', ...row }))
    db.close()

    const result = await backup({ databasePath, dataDir: path.join(dir, 'data'), backupDir: path.join(dir, 'backup'), uploadsDir: path.join(dir, 'uploads') })
    const root = path.join(result.target, 'story-facts')
    assert.deepEqual(result.summaries, [`Story facts: exported 7 fact(s) of 2 novel(s) with their predicates as Markdown to ${root}; the migration deletes 1 of them, which a source that still counted invalidated.`])
    assert.deepEqual(fs.readdirSync(root).sort(), ['reader', 'writer'])
    assert.deepEqual(fs.readdirSync(path.join(root, 'writer')), ['药堂-旧事.md'])
    assert.equal(fs.readFileSync(path.join(root, 'writer', '药堂-旧事.md'), 'utf8'), [
        '# 药堂/旧事: Story State facts before the category migration',
        '',
        '- Facts: 6, of which 1 were deleted by the migration because a source that still counted invalidated them.',
        '- After the migration a fact\'s category is its old predicate when that is one of LOCATION, POSSESSION, CONDITION, IDENTITY, RELATION, ABILITY, KNOWLEDGE, BELIEF, INTENT, TRAIT, EVENT, OTHER (an EVENT with an end excepted), and UNCATEGORIZED otherwise.',
        '- Sources no longer have a role: a fact counts while one of its sources counts.',
        '',
        '## 洛海瑶 (CHARACTER)',
        '',
        '- 洛海瑶住在草药堂， 白天看店。',
        '  - Predicate: LIVES_IN → UNCATEGORIZED',
        '  - Object: 草药堂 (LOCATION)',
        '  - Holds: from 甲 until 丙',
        '  - Sources:',
        '    - supports, the summary of 「雨夜」 (no longer counts: replaced by a later version of the summary, 2026-11-25 14:01)',
        '    - supports, the summary of 「雨夜」 (counts, 2026-11-25 14:05)',
        '  - Id: f-lives',
        '- 洛海瑶离开草药堂。',
        '  - Predicate: EVENT → UNCATEGORIZED',
        '  - Value: 出走',
        '  - Holds: from 乙 until 丙',
        '  - Sources:',
        '    - supports, the summary of 「雨夜」 (counts, 2026-11-25 14:05)',
        '  - Id: f-event',
        '- 洛海瑶受伤。',
        '  - Predicate: STATUS → deleted by the migration (a source that still counted invalidated it)',
        '  - Value: 受伤',
        '  - Holds: until 乙',
        '  - Sources:',
        '    - supports, the summary of 「雨夜」 (no longer counts: replaced by a later version of the summary, 2026-11-25 14:01)',
        '    - invalidates, the author\'s note (counts, 2026-11-25 14:06)',
        '  - Id: f-dead',
        '- 洛海瑶相信师父还活着。',
        '  - Predicate: BELIEVES → UNCATEGORIZED',
        '  - Value: 师父还活着',
        '  - Holds: no moments given',
        '  - Sources:',
        '    - supports, the summary of 「雨夜」 (counts, 2026-11-25 14:05)',
        '    - invalidates, the author\'s note (no longer counts: retracted, 2026-11-25 14:07)',
        '  - Id: f-retracted',
        '- 洛海瑶怕冷。',
        '  - Predicate: TRAIT → TRAIT',
        '  - Value: 怕冷',
        '  - Holds: no moments given',
        '  - Sources:',
        '    - supports, the summary of 「雨夜」 (counts, 2026-11-25 14:05)',
        '  - Id: f-trait',
        '',
        '## 草药堂 (LOCATION)',
        '',
        '- 草药堂在东街。',
        '  - Predicate: LOCATION → LOCATION',
        '  - Value: 东街',
        '  - Holds: no moments given',
        '  - Sources:',
        '    - supports, the author\'s note (counts, 2026-11-25 14:06)',
        '  - Id: f-shop',
        '',
    ].join('\n'))
    assert.match(fs.readFileSync(path.join(root, 'reader', '第二本.md'), 'utf8'), /## 林叔 \(CHARACTER\)\n\n- 林叔在。\n {2}- Predicate: OTHER → OTHER\n/)

    // What the export says the migration does is what it does.
    const migrated = openDatabase(databasePath)
    t.after(() => migrated.close())
    migrate(migrated)
    const categories = Object.fromEntries(migrated.prepare('SELECT id, category FROM "StoryFact"').all().map((row) => [row.id, row.category]))
    assert.deepEqual(categories, {
        'f-trait': 'TRAIT', 'f-lives': 'UNCATEGORIZED', 'f-event': 'UNCATEGORIZED', 'f-retracted': 'UNCATEGORIZED', 'f-shop': 'LOCATION', 'f-n2': 'OTHER',
    })
    // f-dead's two links go with it, and so does the retracted invalidation of f-retracted.
    assert.equal(migrated.prepare('SELECT count(*) AS n FROM "StoryFactEvidence"').get().n, 7)
})

test('a database from before the scene removal names the chapter and the scene of a source', (t) => {
    const dir = tempDir(t)
    const db = migrate(openDatabase(), BEFORE_SCENE_REMOVAL)
    t.after(() => db.close())
    fillUsersAndNovels(db)
    insert(db, 'Scene', { id: 's2', order: 1, chapterId: 'c1', updatedAt: 1 })
    fillFacts(db, (row) => insert(db, 'StoryEpisode', { novelId: 'n1', sourceKind: 'SCENE_SUMMARY', sourceSceneId: 's2', contentHash: 'h', ...row }))
    db.prepare(`UPDATE "StoryEpisode" SET sourceSceneId = NULL WHERE id = 'ep-old'`).run()

    assert.match(exportStoryFactPredicates(db, { targetDir: dir }), /^Story facts: exported 7 fact\(s\) of 2 novel\(s\)/)
    const text = fs.readFileSync(path.join(dir, 'story-facts', 'writer', '药堂-旧事.md'), 'utf8')
    assert.match(text, /- supports, the summary of a chapter that no longer exists \(no longer counts: replaced by a later version of the summary, 2026-11-25 14:01\)\n {4}- supports, the summary of 「雨夜」, scene 2 \(counts, 2026-11-25 14:05\)\n {2}- Id: f-lives/)
})

test('nothing to export without facts or without the Story State', (t) => {
    const dir = tempDir(t)
    const empty = migrate(openDatabase(), BEFORE_CATEGORIES)
    fillUsersAndNovels(empty)
    assert.equal(exportStoryFactPredicates(empty, { targetDir: dir }), null)
    assert.equal(exportStoryFactPredicates(migrate(openDatabase(), BEFORE_STORY_STATE), { targetDir: dir }), null)
    assert.deepEqual(fs.readdirSync(dir), [])
})
