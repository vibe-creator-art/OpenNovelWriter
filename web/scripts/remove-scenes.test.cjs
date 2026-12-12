/* eslint-disable @typescript-eslint/no-require-imports */
// Migration 20261212120000_remove_scenes and its finish step (scripts/remove-scenes.cjs), on databases built
// from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { finishSceneRemoval, hashStoryContent } = require('./remove-scenes.cjs')
const { finishSkillFolderNames } = require('./skill-folder-names.cjs')
const { calculateManuscriptWordCount } = require('../src/lib/server/manuscript-word-count.cjs')
const { dump, insert, migrate, openDatabase, tableNames } = require('../src/lib/server/migration-test-db.cjs')

const BEFORE = '20261211130000_remove_ai_chat_components'
/** The scene removal itself: later migrations change the story tables these tests read. */
const REMOVE_SCENES = '20261212120000_remove_scenes'
const PANEL = '<onw-scene-continuation data-panel-id="p1"></onw-scene-continuation>'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-remove-scenes-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** Runs with foreign keys off, for rows whose scene or chapter is already gone. */
function withoutForeignKeys(db, fill) {
    db.pragma('foreign_keys = OFF')
    fill()
    db.pragma('foreign_keys = ON')
}

function addChapter(db, novelId, id, order, scenes) {
    insert(db, 'Chapter', { id, title: id, order, novelId, wordCount: 0, updatedAt: 1 })
    let total = 0
    for (const scene of scenes) {
        const wordCount = calculateManuscriptWordCount(scene.content ?? '')
        total += wordCount
        insert(db, 'Scene', { chapterId: id, updatedAt: 1, wordCount, ...scene })
    }
    db.prepare('UPDATE "Chapter" SET wordCount = ? WHERE id = ?').run(total, id)
}

function addEpisode(db, row) {
    insert(db, 'StoryEpisode', { novelId: 'n1', sourceKind: 'SCENE_SUMMARY', contentHash: hashStoryContent(row.content), createdAt: 10, ...row })
}

/** Facts an active source supports and none invalidates: the facts that counted when the scenes were removed. */
function credibleFacts(db) {
    const facts = new Map()
    const rows = db.prepare(`SELECT v.factId, v.role FROM "StoryFactEvidence" v JOIN "StoryEpisode" e ON e.id = v.episodeId WHERE e.inactiveAt IS NULL`).all()
    for (const row of rows) {
        const fact = facts.get(row.factId) ?? { supported: false, invalidated: false }
        if (row.role === 'INVALIDATES') fact.invalidated = true
        if (row.role === 'SUPPORTS') fact.supported = true
        facts.set(row.factId, fact)
    }
    return [...facts].filter(([, fact]) => fact.supported && !fact.invalidated).map(([id]) => id).sort()
}

/**
 * Two users. Novel n1:
 * - c1: one scene with prose, a continuation panel and a summary with spaces around it;
 * - c2: three scenes (s2a, an empty s2b and s2c; s2b and s2c share an order, so their ids decide);
 * - c3: no scene; c4: two empty scenes;
 * plus edits, drafts, retrieval rows, story state and stored names that point at them.
 * Novel n2 (user u2): one chapter of one scene.
 */
function buildDatabase(file = ':memory:') {
    const db = migrate(openDatabase(file), BEFORE)
    for (const id of ['u1', 'u2']) insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: 'One', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Novel', { id: 'n2', title: 'Two', ownerId: 'u2', updatedAt: 1 })

    addChapter(db, 'n1', 'c1', 1, [
        { id: 's1', order: 0, content: `<p>一二三 three words here</p>${PANEL}<p></p>`, summary: '  总结一  ', labelIdsJson: '["l1","l2"]', termIdsJson: 'not json' },
    ])
    addChapter(db, 'n1', 'c2', 2, [
        { id: 's2c', order: 2, content: '<p>乙</p><p>two words</p>', summary: ' 乙总结\n', labelIdsJson: '["l3","l2",5]', termIdsJson: '["t2","t1"]' },
        { id: 's2a', order: 1, content: '<p>甲</p>', summary: '甲总结', labelIdsJson: '["l1","l3"]', termIdsJson: '["t1"]' },
        { id: 's2b', order: 2, content: '<p></p>\n<p><br></p>', summary: '   ', labelIdsJson: 'oops', termIdsJson: '{"t9":1}' },
    ])
    addChapter(db, 'n1', 'c3', 3, [])
    addChapter(db, 'n1', 'c4', 4, [
        { id: 's4a', order: 0, content: '' },
        { id: 's4b', order: 1, content: '<p><br /></p>' },
    ])
    addChapter(db, 'n2', 'c5', 1, [{ id: 's5', order: 0, content: '<p>other user</p>', summary: '别人的' }])

    const edit = (row) => insert(db, 'SceneEdit', { novelId: 'n1', updatedAt: 7, createdAt: 6, beforeHtml: '<p>a</p>', afterHtml: '<p>b</p>', ...row })
    edit({ id: 'e-single', sceneId: 's1', chapterId: 'c1', status: 'pending', afterHtml: `<p>b</p>${PANEL}`, afterAnchorHtml: '' })
    edit({ id: 'e-multi', sceneId: 's2a', chapterId: 'c2', status: 'pending', afterAnchorHtml: '' })
    edit({ id: 'e-multi-anchor', sceneId: 's2a', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '<p>x</p>' })
    edit({ id: 'e-last', sceneId: 's2c', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '' })
    edit({ id: 'e-empty-scene', sceneId: 's2b', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '' })
    edit({ id: 'e-scene-gone', sceneId: 'gone', chapterId: 'c3', status: 'pending' })
    edit({ id: 'e-chapter-gone', sceneId: 'gone', chapterId: 'gone', status: 'accepted' })

    insert(db, 'SceneContinuationDraft', { panelId: 'p1', novelId: 'n1', sceneId: 's1', chapterId: 'c1', content: 'draft', reasoning: 'why', updatedAt: 3 })
    insert(db, 'SceneContinuationDraft', { panelId: 'p2', novelId: 'n1', sceneId: 's2c', chapterId: 'c2', updatedAt: 3 })
    insert(db, 'SceneContinuationDraft', { panelId: 'p3', novelId: 'n1', sceneId: 'gone', chapterId: 'c3', updatedAt: 3 })

    insert(db, 'SceneRetrievalIndex', { sceneId: 's1', novelId: 'n1', searchText: 'one', contentHash: 'h1', embeddingJson: '[1]', updatedAt: 4 })
    insert(db, 'SceneRetrievalIndex', { sceneId: 's2a', novelId: 'n1', searchText: 'two', contentHash: 'h2', updatedAt: 4 })

    insert(db, 'StoryMoment', { id: 'm1', novelId: 'n1', sourceSceneId: 's1', label: 'one', storyOrder: 1 })
    insert(db, 'StoryMoment', { id: 'm2', novelId: 'n1', sourceSceneId: 's2c', label: 'two', storyOrder: 2 })
    insert(db, 'StoryMoment', { id: 'm3', novelId: 'n1', sourceSceneId: 's2a', label: 'three', storyOrder: 3 })
    insert(db, 'StoryMoment', { id: 'm4', novelId: 'n1', label: 'free', storyOrder: 4 })
    withoutForeignKeys(db, () => insert(db, 'StoryMoment', { id: 'm5', novelId: 'n1', sourceSceneId: 'gone', label: 'gone', storyOrder: 5 }))

    addEpisode(db, { id: 'ep1', sourceSceneId: 's1', content: '总结一', referenceMomentId: 'm1' })
    addEpisode(db, { id: 'ep2-old', sourceSceneId: 's2a', content: '甲的旧总结', inactiveAt: 5, inactiveReason: 'SUPERSEDED' })
    addEpisode(db, { id: 'ep2a', sourceSceneId: 's2a', content: '甲总结', referenceMomentId: 'm3', replacesEpisodeId: 'ep2-old' })
    addEpisode(db, { id: 'ep2c', sourceSceneId: 's2c', content: '乙总结', referenceMomentId: 'm2' })
    // Revises ep2a already, so the merged source revises ep2c.
    addEpisode(db, { id: 'ep-retracted', sourceKind: 'MANUAL', content: '改过的', replacesEpisodeId: 'ep2a', inactiveAt: 5, inactiveReason: 'MANUAL_RETRACTED' })
    addEpisode(db, { id: 'ep-manual', sourceKind: 'MANUAL', content: '手写', referenceMomentId: 'm4' })
    addEpisode(db, { id: 'ep-deleted', content: '删掉的', inactiveAt: 5, inactiveReason: 'SOURCE_DELETED' })
    withoutForeignKeys(db, () => addEpisode(db, { id: 'ep-gone', sourceSceneId: 'gone', content: '场景没了' }))
    addEpisode(db, { id: 'ep5', sourceSceneId: 's5', content: '别人的', novelId: 'n2' })

    insert(db, 'StoryEntity', { id: 'who', novelId: 'n1', name: 'who', normalizedName: 'who', kind: 'CHARACTER', updatedAt: 1 })
    for (const id of ['f-both', 'f-mixed', 'f-invalid', 'f-single', 'f-manual', 'f-old']) {
        insert(db, 'StoryFact', { id, novelId: 'n1', subjectEntityId: 'who', predicateKey: 'is', objectValue: id, factText: id })
    }
    const evidence = (factId, episodeId, role, createdAt = 20) => insert(db, 'StoryFactEvidence', { factId, episodeId, role, createdAt })
    evidence('f-both', 'ep2a', 'SUPPORTS', 21)
    evidence('f-both', 'ep2c', 'SUPPORTS', 22)
    evidence('f-mixed', 'ep2a', 'SUPPORTS')
    evidence('f-mixed', 'ep2c', 'INVALIDATES', 19)
    evidence('f-invalid', 'ep2c', 'INVALIDATES')
    evidence('f-single', 'ep1', 'SUPPORTS')
    evidence('f-manual', 'ep2c', 'SUPPORTS')
    evidence('f-manual', 'ep-manual', 'SUPPORTS')
    evidence('f-old', 'ep2-old', 'SUPPORTS')

    insert(db, 'Prompt', { id: 'pr1', name: 'continue', category: 'scene_continuation', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Prompt', { id: 'pr2', name: 'part', category: 'component', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'PromptDefault', { id: 'pd1', category: 'scene_continuation', promptId: 'pr1', ownerId: 'u1', updatedAt: 1 })
    const link = '[乙](scene:c2:s2c) [续写](continuation:c2:s2a:p9) [没了](scene:c9:gone) [网页](https://example.com)'
    for (const [id, category] of [['a1', 'scene_operation'], ['a2', 'scene_continuation'], ['a3', 'general']]) {
        insert(db, 'AgentSession', { id, category, novelId: 'n1', ownerId: 'u1', draftContent: id === 'a1' ? link : '', messagesJson: JSON.stringify([{ content: link }]), updatedAt: 8 })
    }
    insert(db, 'AgentConnection', { id: 'conn', name: 'conn', providerType: 'deepseek', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'AgentDefaultModel', { id: 'dm1', ownerId: 'u1', category: 'scene_operation', connectionId: 'conn', modelId: 'm', thinkingLevel: 'off', updatedAt: 1 })
    insert(db, 'AgentDefaultModel', { id: 'dm2', ownerId: 'u1', category: 'general', connectionId: 'conn', modelId: 'm', thinkingLevel: 'off', updatedAt: 1 })
    for (const toolName of ['edit_scene_content', 'sync_scene_story_episode', 'read']) {
        insert(db, 'AgentToolUsageDay', { id: `t-${toolName}`, novelId: 'n1', dateKey: '2026-12-01', toolName, calls: 2 })
    }
    insert(db, 'Snippet', { id: 'sn1', novelId: 'n1', content: link, historyJson: JSON.stringify([{ ts: 1, value: link }]), updatedAt: 9 })
    insert(db, 'Outline', { id: 'o1', type: 'chapter', chapterId: 'c2', novelId: 'n1', content: '没有链接', updatedAt: 9 })
    return db
}

const chapter = (db, id) => db.prepare('SELECT content, summary, labelIdsJson, termIdsJson, wordCount FROM "Chapter" WHERE id = ?').get(id)
const rows = (db, sql, ...params) => db.prepare(sql).all(...params)

test('chapters take the prose, summary, labels and terms of their scenes', () => {
    const db = buildDatabase()
    const credibleBefore = credibleFacts(db)
    migrate(db, REMOVE_SCENES)

    assert.deepEqual(chapter(db, 'c1'), {
        content: '<p>一二三 three words here</p><onw-continuation data-panel-id="p1"></onw-continuation><p></p>',
        summary: '总结一',
        labelIdsJson: '["l1","l2"]',
        termIdsJson: '[]',
        wordCount: 6,
    })
    assert.deepEqual(chapter(db, 'c2'), {
        content: '<p>甲</p><hr><p>乙</p><p>two words</p>',
        summary: '甲总结\n\n乙总结',
        labelIdsJson: '["l1","l3","l2"]',
        termIdsJson: '["t1","t2"]',
        wordCount: 4,
    })
    assert.deepEqual(chapter(db, 'c3'), { content: '', summary: null, labelIdsJson: '[]', termIdsJson: '[]', wordCount: 0 })
    assert.deepEqual(chapter(db, 'c4'), { content: '', summary: null, labelIdsJson: '[]', termIdsJson: '[]', wordCount: 0 })
    assert.equal(chapter(db, 'c5').content, '<p>other user</p>')
    for (const row of rows(db, 'SELECT content, wordCount FROM "Chapter"')) assert.equal(calculateManuscriptWordCount(row.content), row.wordCount)

    assert.deepEqual(rows(db, 'SELECT sceneId, chapterId FROM "_SceneChapterMap" ORDER BY sceneId'), [
        { sceneId: 's1', chapterId: 'c1' }, { sceneId: 's2a', chapterId: 'c2' }, { sceneId: 's2b', chapterId: 'c2' },
        { sceneId: 's2c', chapterId: 'c2' }, { sceneId: 's4a', chapterId: 'c4' }, { sceneId: 's4b', chapterId: 'c4' }, { sceneId: 's5', chapterId: 'c5' },
    ])
    assert.equal(credibleBefore.join(), credibleFacts(db).join())
})

test('edits, drafts and retrieval rows move to chapters', () => {
    const db = migrate(buildDatabase())
    assert.deepEqual(rows(db, 'SELECT id, chapterId, status, afterAnchorHtml, afterHtml, createdAt, updatedAt FROM "ManuscriptEdit" ORDER BY id'), [
        { id: 'e-empty-scene', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '', afterHtml: '<p>b</p>', createdAt: 6, updatedAt: 7 },
        { id: 'e-last', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '', afterHtml: '<p>b</p>', createdAt: 6, updatedAt: 7 },
        // An edit at the end of s2a is followed by the <hr> and all of s2c's prose, to the end of the chapter, which
        // tells its place apart even where the <hr> alone stands more than once.
        { id: 'e-multi', chapterId: 'c2', status: 'accepted', afterAnchorHtml: '<hr><p>乙</p><p>two words</p>', afterHtml: '<p>b</p>', createdAt: 6, updatedAt: 7 },
        { id: 'e-multi-anchor', chapterId: 'c2', status: 'rejected', afterAnchorHtml: '<p>x</p>', afterHtml: '<p>b</p>', createdAt: 6, updatedAt: 7 },
        { id: 'e-scene-gone', chapterId: 'c3', status: 'accepted', afterAnchorHtml: '', afterHtml: '<p>b</p>', createdAt: 6, updatedAt: 7 },
        { id: 'e-single', chapterId: 'c1', status: 'pending', afterAnchorHtml: '', afterHtml: '<p>b</p><onw-continuation data-panel-id="p1"></onw-continuation>', createdAt: 6, updatedAt: 7 },
    ])
    assert.deepEqual(rows(db, 'SELECT panelId, chapterId, content, reasoning FROM "ContinuationDraft" ORDER BY panelId'), [
        { panelId: 'p1', chapterId: 'c1', content: 'draft', reasoning: 'why' },
        { panelId: 'p2', chapterId: 'c2', content: '', reasoning: '' },
        { panelId: 'p3', chapterId: 'c3', content: '', reasoning: '' },
    ])
    // Only the chapter of one scene keeps its row: its text did not change.
    assert.deepEqual(rows(db, 'SELECT chapterId, searchText, contentHash, embeddingJson FROM "ChapterRetrievalIndex"'), [
        { chapterId: 'c1', searchText: 'one', contentHash: 'h1', embeddingJson: '[1]' },
    ])
})

test('story sources move to chapters, and the sources of one chapter merge with their evidence', () => {
    const db = buildDatabase()
    const before = credibleFacts(db)
    migrate(db, REMOVE_SCENES)

    assert.deepEqual(rows(db, 'SELECT id, sourceChapterId FROM "StoryMoment" ORDER BY id'), [
        { id: 'm1', sourceChapterId: 'c1' }, { id: 'm2', sourceChapterId: 'c2' }, { id: 'm3', sourceChapterId: 'c2' },
        { id: 'm4', sourceChapterId: null }, { id: 'm5', sourceChapterId: null },
    ])
    const episodes = rows(db, 'SELECT * FROM "StoryEpisode" ORDER BY createdAt, id')
    const byId = Object.fromEntries(episodes.map((episode) => [episode.id, episode]))
    assert.deepEqual(
        episodes.filter((episode) => episode.id.startsWith('ep')).map(({ id, sourceKind, sourceChapterId, inactiveReason, replacesEpisodeId }) => ({ id, sourceKind, sourceChapterId, inactiveReason, replacesEpisodeId })),
        [
            { id: 'ep-deleted', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: null, inactiveReason: 'SOURCE_DELETED', replacesEpisodeId: null },
            { id: 'ep-gone', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: null, inactiveReason: null, replacesEpisodeId: null },
            { id: 'ep-manual', sourceKind: 'MANUAL', sourceChapterId: null, inactiveReason: null, replacesEpisodeId: null },
            { id: 'ep-retracted', sourceKind: 'MANUAL', sourceChapterId: null, inactiveReason: 'MANUAL_RETRACTED', replacesEpisodeId: 'ep2a' },
            { id: 'ep1', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c1', inactiveReason: null, replacesEpisodeId: null },
            { id: 'ep2-old', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c2', inactiveReason: 'SUPERSEDED', replacesEpisodeId: null },
            { id: 'ep2a', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c2', inactiveReason: 'SUPERSEDED', replacesEpisodeId: 'ep2-old' },
            { id: 'ep2c', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c2', inactiveReason: 'SUPERSEDED', replacesEpisodeId: null },
            { id: 'ep5', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c5', inactiveReason: null, replacesEpisodeId: null },
        ],
    )
    assert.ok(byId.ep2a.inactiveAt > 0 && byId.ep2c.inactiveAt > 0)
    // The single-scene source still matches its chapter's summary.
    assert.equal(byId.ep1.contentHash, hashStoryContent(chapter(db, 'c1').summary))

    const [merged, ...more] = episodes.filter((episode) => !episode.id.startsWith('ep'))
    assert.equal(more.length, 0)
    assert.deepEqual({ ...merged, id: undefined, createdAt: undefined }, {
        id: undefined,
        novelId: 'n1',
        sourceKind: 'CHAPTER_SUMMARY',
        sourceChapterId: 'c2',
        content: '甲总结\n\n乙总结',
        contentHash: '',
        // The later of m3 (s2a) and m2 (s2c) in story time.
        referenceMomentId: 'm3',
        replacesEpisodeId: 'ep2c',
        inactiveAt: null,
        inactiveReason: null,
        createdAt: undefined,
    })
    assert.deepEqual(rows(db, 'SELECT factId, role, createdAt FROM "StoryFactEvidence" WHERE episodeId = ? ORDER BY factId', merged.id), [
        { factId: 'f-both', role: 'SUPPORTS', createdAt: 21 },
        { factId: 'f-invalid', role: 'INVALIDATES', createdAt: 20 },
        { factId: 'f-manual', role: 'SUPPORTS', createdAt: 20 },
        { factId: 'f-mixed', role: 'INVALIDATES', createdAt: 19 },
    ])
    // The old sources keep their own evidence.
    assert.equal(db.prepare(`SELECT count(*) AS n FROM "StoryFactEvidence" WHERE episodeId IN ('ep2a', 'ep2c')`).get().n, 6)
    assert.deepEqual(credibleFacts(db), before)
    assert.deepEqual(before, ['f-both', 'f-manual', 'f-single'])
})

test('stored names, constraints and the tables that are gone', () => {
    const db = migrate(buildDatabase())
    assert.deepEqual(rows(db, 'SELECT id, category FROM "Prompt" ORDER BY id'), [{ id: 'pr1', category: 'chapter_continuation' }, { id: 'pr2', category: 'component' }])
    assert.deepEqual(rows(db, 'SELECT category FROM "PromptDefault"'), [{ category: 'chapter_continuation' }])
    assert.deepEqual(rows(db, 'SELECT id, category FROM "AgentSession" ORDER BY id'), [
        { id: 'a1', category: 'chapter_operation' }, { id: 'a2', category: 'chapter_continuation' }, { id: 'a3', category: 'general' },
    ])
    assert.deepEqual(rows(db, 'SELECT category FROM "AgentDefaultModel" ORDER BY id'), [{ category: 'chapter_operation' }, { category: 'general' }])
    assert.deepEqual(rows(db, 'SELECT toolName, calls FROM "AgentToolUsageDay" ORDER BY toolName'), [
        { toolName: 'edit_chapter_content', calls: 2 }, { toolName: 'read', calls: 2 }, { toolName: 'sync_chapter_story_episode', calls: 2 },
    ])
    // Sent messages are history and stay as they were.
    assert.match(db.prepare(`SELECT messagesJson FROM "AgentSession" WHERE id = 'a1'`).get().messagesJson, /scene:c2:s2c/)

    const names = tableNames(db)
    for (const gone of ['Scene', 'SceneEdit', 'SceneContinuationDraft', 'SceneRetrievalIndex', '_remove_scenes_scene', '_remove_scenes_id', '_remove_scenes_episode', '_remove_scenes_merged']) {
        assert.ok(!names.includes(gone), gone)
    }
    const sql = (name) => db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(name)?.sql ?? ''
    assert.match(sql('StoryEpisode'), /"StoryEpisode_sourceKind_check" CHECK \("sourceKind" IN \('CHAPTER_SUMMARY', 'MANUAL'\)\)/)
    assert.match(sql('StoryEpisode'), /"StoryEpisode_inactiveReason_check"/)
    assert.match(sql('StoryEpisode'), /"StoryEpisode_inactive_pair_check"/)
    assert.match(sql('StoryMoment'), /"StoryMoment_label_check"/)
    assert.match(sql('StoryEpisode_current_chapter_unique'), /WHERE "sourceKind" = 'CHAPTER_SUMMARY' AND "inactiveAt" IS NULL AND "sourceChapterId" IS NOT NULL/)
    assert.throws(() => insert(db, 'StoryEpisode', { id: 'x', novelId: 'n1', sourceKind: 'SCENE_SUMMARY', content: 'x', contentHash: 'x' }), /CHECK constraint failed/)
    assert.throws(() => insert(db, 'StoryEpisode', { id: 'x', novelId: 'n1', sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c2', content: 'x', contentHash: 'x' }), /UNIQUE constraint failed/)
    assert.throws(() => insert(db, 'StoryEpisode', { id: 'x', novelId: 'n1', sourceKind: 'MANUAL', content: 'x', contentHash: 'x', inactiveAt: 1 }), /CHECK constraint failed/)

    assert.deepEqual(db.pragma('foreign_key_check'), [])
    assert.deepEqual(db.pragma('integrity_check'), [{ integrity_check: 'ok' }])
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1)

    // Deleting a chapter takes its edits and retrieval row, and leaves its story state without a source.
    db.prepare(`DELETE FROM "Chapter" WHERE id = 'c1'`).run()
    assert.equal(db.prepare(`SELECT count(*) AS n FROM "ManuscriptEdit" WHERE chapterId = 'c1'`).get().n, 0)
    assert.equal(db.prepare('SELECT count(*) AS n FROM "ChapterRetrievalIndex"').get().n, 0)
    assert.equal(db.prepare(`SELECT sourceChapterId FROM "StoryEpisode" WHERE id = 'ep1'`).get().sourceChapterId, null)
    assert.equal(db.prepare(`SELECT sourceChapterId FROM "StoryMoment" WHERE id = 'm1'`).get().sourceChapterId, null)
})

// ---------------------------------------------------------------------------
// The finish step

function addSkill(dataDir, ownerId, folder, { category, body, files = {} }) {
    const directory = path.join(dataDir, 'skills', ownerId, folder)
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'SKILL.md'), `---\nname: ${folder}\ndescription: d\n---\n\n${body}\n`)
    if (category !== undefined) fs.writeFileSync(path.join(directory, 'onw.json'), typeof category === 'string' ? `${JSON.stringify({ schema: 'open-novel-writer/skill', version: 1, category }, null, 2)}\n` : category.raw)
    for (const [name, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true })
        fs.writeFileSync(path.join(directory, name), content)
    }
}

function writeFiles(root, files) {
    for (const [name, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
        fs.writeFileSync(path.join(root, name), content)
        fs.chmodSync(path.join(root, name), 0o444)
    }
}

/** Every file under a folder with its content (links as their target). */
function snapshot(root) {
    const files = {}
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const absolute = path.join(directory, entry.name)
            if (entry.isSymbolicLink()) files[path.relative(root, absolute)] = `-> ${fs.readlinkSync(absolute)}`
            else if (entry.isDirectory()) visit(absolute)
            else files[path.relative(root, absolute)] = fs.readFileSync(absolute, 'utf8')
        }
    }
    if (fs.existsSync(root)) visit(root)
    return files
}

function dataFolder(dir) {
    const dataDir = path.join(dir, 'data')
    addSkill(dataDir, 'u1', 'act', {
        category: 'scene_action',
        body: 'Call edit_scene_content, then sync_scene_story_episode. Never create_scene.',
        files: { 'references/tools.md': 'update_scene_summary stays here' },
    })
    addSkill(dataDir, 'u1', 'cont', { category: 'scene_continuation', body: 'Use compose_scene_continuation (not my_edit_scene_contents).' })
    addSkill(dataDir, 'u1', 'chat', { category: 'ai_chat', body: 'Read the sceneId of each.' })
    addSkill(dataDir, 'u1', '.act.backup-1', { category: 'scene_action', body: 'edit_scene_content' })
    addSkill(dataDir, 'u2', 'broken', { category: { raw: '{"category": "scene_action"' }, body: 'plain' })
    fs.writeFileSync(path.join(dataDir, 'skills', 'u1', '.disabled-skills.json'), '["act"]')

    const novel = path.join(dataDir, 'agent', 'novels', 'u1', 'n1')
    writeFiles(novel, {
        'index.md': 'index', 'outline.md': 'outline', 'snippet.md': 'snippets',
        'chapters/1-c1.md': 'scene: s1', 'terms/a.md': 'term', 'snippets/b.md': 'snippet',
        'materials/m.md': 'material', 'story-state/state.md': 'state', 'DetailedOutline/c1.md': 'detail',
    })
    fs.writeFileSync(path.join(novel, 'mine.txt'), 'kept')
    writeFiles(path.join(dataDir, 'agent', 'novels', 'u2', 'n2'), { 'index.md': 'index', 'chapters/1.md': 'one' })
    const session = path.join(dataDir, 'agent', 'sessions', 'u1', 'a1')
    writeFiles(session, { 'artifacts/plan.md': 'plan' })
    fs.mkdirSync(path.join(session, 'novel'), { recursive: true })
    fs.symlinkSync(path.join(novel, 'outline.md'), path.join(session, 'novel', 'outline.md'))
    writeFiles(path.join(dataDir, 'agent', 'state'), { 'pi.jsonl': '{}' })
    return dataDir
}

test('the finish step hashes merged sources, points links at chapters, rewrites skills and clears projections', (t) => {
    const dir = tempDir(t)
    const dataDir = dataFolder(dir)
    const db = migrate(buildDatabase())
    const untouched = { sessions: snapshot(path.join(dataDir, 'agent', 'sessions')), state: snapshot(path.join(dataDir, 'agent', 'state')) }
    const calls = []
    const rewritePromptData = (database) => {
        calls.push(database.prepare('SELECT count(*) AS n FROM "_SceneChapterMap"').get().n)
        return 'Prompts: stand-in.'
    }

    const summary = finishSceneRemoval(db, dataDir, { rewritePromptData })
    assert.equal(summary, [
        'Scene removal: hashed 1 merged story source(s), pointed the scene links of 2 note(s) or draft(s) at their chapters, moved 3 skill(s) to the chapter categories, renamed the Agent tools in 3 SKILL.md file(s), cleared the Agent workspace files of 2 novel(s), which are written again when the novel opens.',
        'Scene removal: these skills still mention create_scene, delete_scene, sceneId or an old tool name; check them by hand: u1/act, u1/chat.',
        'Scene removal: could not read onw.json of these skills: u2/broken.',
        'Prompts: stand-in.',
    ].join('\n'))
    assert.deepEqual(calls, [7])

    const merged = db.prepare(`SELECT content, contentHash FROM "StoryEpisode" WHERE sourceChapterId = 'c2' AND inactiveAt IS NULL`).get()
    assert.equal(merged.contentHash, hashStoryContent(merged.content))
    assert.equal(merged.contentHash, hashStoryContent(chapter(db, 'c2').summary))
    assert.ok(!tableNames(db).includes('_SceneChapterMap'))

    const relinked = '[乙](chapter:c2) [续写](continuation:c2:p9) [没了](chapter:c9) [网页](https://example.com)'
    assert.deepEqual(db.prepare(`SELECT content, historyJson, updatedAt FROM "Snippet" WHERE id = 'sn1'`).get(), {
        content: relinked, historyJson: JSON.stringify([{ ts: 1, value: relinked }]), updatedAt: 9,
    })
    assert.deepEqual(db.prepare(`SELECT draftContent, updatedAt FROM "AgentSession" WHERE id = 'a1'`).get(), { draftContent: relinked, updatedAt: 8 })
    assert.match(db.prepare(`SELECT messagesJson FROM "AgentSession" WHERE id = 'a1'`).get().messagesJson, /scene:c2:s2c/)

    const skill = (owner, folder, file) => fs.readFileSync(path.join(dataDir, 'skills', owner, folder, file), 'utf8')
    assert.equal(skill('u1', 'act', 'onw.json'), `${JSON.stringify({ schema: 'open-novel-writer/skill', version: 1, category: 'chapter_action' }, null, 2)}\n`)
    assert.match(skill('u1', 'act', 'SKILL.md'), /Call edit_chapter_content, then sync_chapter_story_episode\. Never create_scene\./)
    // Only SKILL.md is rewritten; a reference still naming an old tool is reported.
    assert.equal(skill('u1', 'act', 'references/tools.md'), 'update_scene_summary stays here')
    assert.equal(JSON.parse(skill('u1', 'cont', 'onw.json')).category, 'chapter_continuation')
    assert.match(skill('u1', 'cont', 'SKILL.md'), /Use compose_chapter_continuation \(not my_edit_scene_contents\)\./)
    assert.equal(JSON.parse(skill('u1', 'chat', 'onw.json')).category, 'ai_chat')
    assert.equal(JSON.parse(skill('u1', '.act.backup-1', 'onw.json')).category, 'chapter_action')
    assert.equal(skill('u2', 'broken', 'onw.json'), '{"category": "scene_action"')
    assert.equal(fs.readFileSync(path.join(dataDir, 'skills', 'u1', '.disabled-skills.json'), 'utf8'), '["act"]')
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'skills', 'u1', 'act')).sort(), ['SKILL.md', 'onw.json', 'references'])

    // The projection goes; what is not part of it stays, and so do sessions and Pi's state.
    assert.deepEqual(snapshot(path.join(dataDir, 'agent', 'novels')), { 'u1/n1/mine.txt': 'kept' })
    assert.ok(fs.existsSync(path.join(dataDir, 'agent', 'novels', 'u2')))
    assert.ok(!fs.existsSync(path.join(dataDir, 'agent', 'novels', 'u2', 'n2')))
    assert.deepEqual(snapshot(path.join(dataDir, 'agent', 'sessions')), untouched.sessions)
    assert.deepEqual(snapshot(path.join(dataDir, 'agent', 'state')), untouched.state)

    // Once the map is gone there is nothing left to do.
    const before = { db: dump(db), files: snapshot(dataDir) }
    assert.equal(finishSceneRemoval(db, dataDir, { rewritePromptData }), null)
    assert.deepEqual(calls, [7])
    assert.deepEqual({ db: dump(db), files: snapshot(dataDir) }, before)
})

test('a finish stopped halfway runs again from where the data says it is', (t) => {
    const dir = tempDir(t)
    const dataDir = dataFolder(dir)
    const db = migrate(buildDatabase())
    assert.throws(() => finishSceneRemoval(db, dataDir, { rewritePromptData: () => { throw new Error('stopped') } }), /stopped/)
    // The first part was done and kept; the map is still there.
    assert.ok(tableNames(db).includes('_SceneChapterMap'))
    assert.equal(db.prepare(`SELECT count(*) AS n FROM "StoryEpisode" WHERE contentHash = ''`).get().n, 0)

    const summary = finishSceneRemoval(db, dataDir, { rewritePromptData: () => null })
    assert.match(summary, /^Scene removal: moved 3 skill\(s\) to the chapter categories, renamed the Agent tools in 3 SKILL\.md file\(s\), cleared the Agent workspace files of 2 novel\(s\)/)
    assert.doesNotMatch(summary, /hashed|links/)
    assert.ok(!tableNames(db).includes('_SceneChapterMap'))
})

// ---------------------------------------------------------------------------
// Installed copies of the presets renamed with the scenes

/** A skill folder the way a preset import writes it. */
function addCopy(dataDir, ownerId, folder, name, body, category) {
    const directory = path.join(dataDir, 'skills', ownerId, folder)
    fs.mkdirSync(path.join(directory, 'references'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'SKILL.md'), `---\nname: "${name}"\ndescription: "关于${name}"\n---\n\n${body}\n`)
    fs.writeFileSync(path.join(directory, 'onw.json'), `${JSON.stringify({ schema: 'open-novel-writer/skill', version: 1, category }, null, 2)}\n`)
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

/**
 * u1 has copies of three renamed presets: 场景续写 (disabled) and 总结场景 take the new names; 总结场景+同步 stays,
 * because u1's own skill already has its new name. Its copy of 使用提示词进行场景续写 has a name of u1's. The copy
 * of 按卷回填 mentions old names, as does a copy of a preset this version no longer ships and u1's own skill.
 * u2 has a copy of 使用提示词进行场景续写 under the old name and a copy of 场景续写 it renamed.
 */
function presetFolder(dir) {
    const dataDir = path.join(dir, 'data')
    addCopy(dataDir, 'u1', '预设-场景续写', '预设-场景续写', '用 `/预设-场景续写` 调用本技能。', 'scene_continuation')
    addCopy(dataDir, 'u1', '预设-总结场景+更新经历-关系', '预设-总结场景+更新经历/关系', '其他过期来源交给「预设-修复过期来源」。', 'scene_action')
    addCopy(dataDir, 'u1', '预设-总结场景+更新经历-关系+同步故事状态', '预设-总结场景+更新经历/关系+同步故事状态', '总结并同步。', 'scene_action')
    addCopy(dataDir, 'u1', '预设-总结章节+更新经历-关系+同步故事状态', '预设-总结章节+更新经历/关系+同步故事状态', '我自己的，先用「预设-场景续写」。', 'ai_chat')
    addCopy(dataDir, 'u1', '我的续写', '我的续写', '和「预设-场景续写」一起用。', 'scene_action')
    addCopy(dataDir, 'u1', '预设-按卷回填故事状态', '预设-按卷回填故事状态', '入图用「预设-总结场景+更新经历/关系+同步故事状态」，续写用「预设-场景续写」或「预设-使用提示词进行场景续写」。', 'ai_chat')
    addCopy(dataDir, 'u1', '预设-创建词条', '预设-创建词条', '写完用「预设-场景续写」。', 'ai_chat')
    writeList(dataDir, 'u1', '.disabled-skills.json', ['预设-场景续写', '预设-按卷回填故事状态'])
    writeList(dataDir, 'u1', '.preset-origins.json', {
        '预设-场景续写': { presetId: 'skill-vr44hb', revision: 1.8 },
        '预设-总结场景+更新经历-关系': { presetId: 'skill-1ny6m95', revision: 1.5 },
        '预设-总结场景+更新经历-关系+同步故事状态': { presetId: 'skill-1aaphsb', revision: 1.2 },
        '我的续写': { presetId: 'skill-gmwqc8', revision: 2.1 },
        '预设-按卷回填故事状态': { presetId: 'skill-11girdc', revision: 1.3 },
        '预设-创建词条': { presetId: 'skill-ylgsh1', revision: 1.1 },
    })
    addCopy(dataDir, 'u2', '预设-使用提示词进行场景续写', '预设-使用提示词进行场景续写', '使用提示词续写。', 'ai_chat')
    addCopy(dataDir, 'u2', '我的场景续写', '我的场景续写', '续写。', 'scene_continuation')
    writeList(dataDir, 'u2', '.preset-origins.json', {
        '预设-使用提示词进行场景续写': { presetId: 'skill-gmwqc8', revision: 1.7 },
        '我的场景续写': { presetId: 'skill-vr44hb', revision: 1.5 },
    })
    return dataDir
}

const U1_DRAFT = '[预设-场景续写](skill:预设-场景续写)\n\n[第一章](chapter:c1) 再 /预设-总结场景+更新经历/关系 和 /预设-总结场景+更新经历/关系+同步故事状态，/预设-场景续写2 与 [预设-场景续写](skill:别的)'
const U2_DRAFT = '/预设-使用提示词进行场景续写 写下一段。\n/预设-场景续写 也行'

function presetDatabase() {
    const db = migrate(buildDatabase())
    const session = (id, novelId, ownerId, draftContent) => insert(db, 'AgentSession', { id, category: 'general', novelId, ownerId, draftContent, messagesJson: JSON.stringify([{ content: U1_DRAFT }]), updatedAt: 8 })
    session('p1', 'n1', 'u1', U1_DRAFT)
    session('p2', 'n2', 'u2', U2_DRAFT)
    session('p3', 'n1', 'u1', '没有技能')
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

test('installed copies of the renamed presets take the new names, and what refers to them follows', async (t) => {
    const dir = tempDir(t)
    const dataDir = presetFolder(dir)
    const db = presetDatabase()
    const kept = ['预设-总结场景+更新经历-关系+同步故事状态', '预设-总结章节+更新经历-关系+同步故事状态', '我的续写', '预设-创建词条']
    const keptBefore = kept.map((folder) => readSkillFile(dataDir, 'u1', folder))
    const u2Renamed = readSkillFile(dataDir, 'u2', '我的场景续写')

    const summary = finishSceneRemoval(db, dataDir, { rewritePromptData: () => null })
    assert.equal(summary, [
        'Scene removal: hashed 1 merged story source(s), pointed the scene links of 2 note(s) or draft(s) at their chapters, gave 3 installed preset skill(s) the preset\'s new name, pointed 2 unsent draft(s) at the renamed preset skills, wrote the new preset names into 2 preset skill(s) that mention them, moved 5 skill(s) to the chapter categories.',
        'Scene removal: these preset skills keep their old names because another skill already has the preset\'s new name, so updating the preset would replace that skill instead; check them by hand: u1/预设-总结场景+更新经历-关系+同步故事状态 (u1/预设-总结章节+更新经历-关系+同步故事状态 is 预设-总结章节+更新经历/关系+同步故事状态).',
    ].join('\n'))

    assert.deepEqual(skillNames(dataDir, 'u1'), {
        '我的续写': '我的续写',
        '预设-创建词条': '预设-创建词条',
        '预设-总结场景+更新经历-关系+同步故事状态': '预设-总结场景+更新经历/关系+同步故事状态',
        '预设-总结章节+更新经历-关系': '预设-总结章节+更新经历/关系',
        '预设-总结章节+更新经历-关系+同步故事状态': '预设-总结章节+更新经历/关系+同步故事状态',
        '预设-按卷回填故事状态': '预设-按卷回填故事状态',
        '预设-章节续写': '预设-章节续写',
    })
    assert.deepEqual(skillNames(dataDir, 'u2'), { '我的场景续写': '我的场景续写', '预设-使用提示词进行章节续写': '预设-使用提示词进行章节续写' })
    // Only the name line changes in the front matter; the body of a copy names it by its new name.
    assert.equal(readSkillFile(dataDir, 'u1', '预设-章节续写'), '---\nname: "预设-章节续写"\ndescription: "关于预设-场景续写"\n---\n\n用 `/预设-章节续写` 调用本技能。\n')
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'skills', 'u1', '预设-章节续写', 'onw.json'), 'utf8')).category, 'chapter_continuation')
    assert.equal(fs.readFileSync(path.join(dataDir, 'skills', 'u1', '预设-章节续写', 'references', 'note.md'), 'utf8'), 'note\n')
    assert.match(readSkillFile(dataDir, 'u1', '预设-按卷回填故事状态'), /入图用「预设-总结章节\+更新经历\/关系\+同步故事状态」，续写用「预设-章节续写」或「预设-使用提示词进行章节续写」。/)
    // The copy left under its old name, u1's own skills and the copy of a preset no longer shipped are as they were.
    assert.deepEqual(kept.map((folder) => readSkillFile(dataDir, 'u1', folder)), keptBefore)
    assert.equal(readSkillFile(dataDir, 'u2', '我的场景续写'), u2Renamed)

    // The lists follow the folders: the disabled copy stays disabled, and each copy keeps its preset and revision.
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['预设-按卷回填故事状态', '预设-章节续写'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json'), {
        '我的续写': { presetId: 'skill-gmwqc8', revision: 2.1 },
        '预设-创建词条': { presetId: 'skill-ylgsh1', revision: 1.1 },
        '预设-总结场景+更新经历-关系+同步故事状态': { presetId: 'skill-1aaphsb', revision: 1.2 },
        '预设-总结章节+更新经历-关系': { presetId: 'skill-1ny6m95', revision: 1.5 },
        '预设-按卷回填故事状态': { presetId: 'skill-11girdc', revision: 1.3 },
        '预设-章节续写': { presetId: 'skill-vr44hb', revision: 1.8 },
    })
    assert.deepEqual(readList(dataDir, 'u2', '.preset-origins.json'), {
        '我的场景续写': { presetId: 'skill-vr44hb', revision: 1.5 },
        '预设-使用提示词进行章节续写': { presetId: 'skill-gmwqc8', revision: 1.7 },
    })
    assert.ok(!fs.existsSync(path.join(dataDir, 'skills', 'u2', '.disabled-skills.json')))
    for (const owner of ['u1', 'u2']) {
        for (const folder of fs.readdirSync(path.join(dataDir, 'skills', owner))) assert.ok(!fs.existsSync(path.join(dataDir, 'skills', owner, folder, '.onw-moving.json')))
    }

    // Unsent drafts name the renamed copies by their new names; a command whose old name a skill still has stays,
    // and so do a longer name, a link to another folder, the sent messages and the time of the last change.
    const session = (id) => db.prepare('SELECT draftContent, messagesJson, updatedAt FROM "AgentSession" WHERE id = ?').get(id)
    assert.deepEqual(session('p1'), {
        draftContent: '[预设-章节续写](skill:预设-章节续写)\n\n[第一章](chapter:c1) 再 /预设-总结章节+更新经历/关系 和 /预设-总结场景+更新经历/关系+同步故事状态，/预设-场景续写2 与 [预设-场景续写](skill:别的)',
        messagesJson: JSON.stringify([{ content: U1_DRAFT }]),
        updatedAt: 8,
    })
    // u2 has no skill named 预设-章节续写: its command for 场景续写 is left to the author.
    assert.equal(session('p2').draftContent, '/预设-使用提示词进行章节续写 写下一段。\n/预设-场景续写 也行')
    assert.equal(session('p3').draftContent, '没有技能')

    // A run stopped before the map was dropped finds nothing left of this part to do; the copy that kept its old
    // name is reported again.
    const before = { db: dump(db), files: snapshot(dataDir) }
    db.exec(`CREATE TABLE "_SceneChapterMap" ("sceneId" TEXT PRIMARY KEY, "chapterId" TEXT NOT NULL)`)
    assert.equal(finishSceneRemoval(db, dataDir, { rewritePromptData: () => null }), summary.split('\n')[1])
    assert.deepEqual({ db: dump(db), files: snapshot(dataDir) }, before)
    // Once the map is gone, nothing runs.
    assert.equal(finishSceneRemoval(db, dataDir, { rewritePromptData: () => null }), null)

    // The app loads every skill, and updating each renamed preset lands on the installed copy.
    const { storage, helpers, presets } = loadApp(t, dir, dataDir)
    const listed = async (owner) => (await storage.listSkills(owner)).map((skill) => skill.id).sort()
    const u1Skills = await listed('u1')
    assert.deepEqual(u1Skills, Object.keys(skillNames(dataDir, 'u1')).sort())
    for (const [owner, presetId, folder] of [['u1', 'skill-vr44hb', '预设-章节续写'], ['u1', 'skill-1ny6m95', '预设-总结章节+更新经历-关系'], ['u2', 'skill-gmwqc8', '预设-使用提示词进行章节续写']]) {
        const entry = presets.loadBuiltinSkillPresetRegistryEntry(presetId)
        const skillsBefore = await listed(owner)
        const conflict = await helpers.importSkillPresetForOwner({ ownerId: owner, entry, overwriteExisting: false })
        assert.deepEqual([conflict.ok, conflict.names], [false, [entry.skills[0].name]])
        const updated = await helpers.importSkillPresetForOwner({ ownerId: owner, entry, overwriteExisting: true })
        assert.ok(updated.ok)
        assert.deepEqual(updated.skills.map((skill) => [skill.id, skill.sourcePresetId, skill.sourcePresetRevision]), [[folder, presetId, entry.preset.metadata.revision]])
        assert.deepEqual(await listed(owner), skillsBefore)
    }
    assert.equal((await storage.readSkill('u1', '预设-章节续写')).enabled, false)
})

test('a renamed copy whose folder cannot move yet keeps its name, and the next start moves it', (t) => {
    const dir = tempDir(t)
    const dataDir = presetFolder(dir)
    const db = presetDatabase()
    const renameSync = fs.renameSync
    const warn = console.warn
    const warnings = []
    fs.renameSync = (from, to) => {
        if (path.basename(from) === '预设-场景续写') throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
        return renameSync(from, to)
    }
    console.warn = (message) => warnings.push(message)
    t.after(() => { fs.renameSync = renameSync; console.warn = warn })

    assert.match(finishSceneRemoval(db, dataDir, { rewritePromptData: () => null }), /gave 3 installed preset skill\(s\) the preset's new name, pointed 2 unsent draft\(s\)/)
    assert.deepEqual(warnings, ['Skill folders: could not rename "预设-场景续写" (EPERM); it is tried again at the next start.'])
    assert.equal(skillNames(dataDir, 'u1')['预设-场景续写'], '预设-章节续写')
    assert.equal(readList(dataDir, 'u1', '.preset-origins.json')['预设-场景续写'].presetId, 'skill-vr44hb')
    const draft = () => db.prepare(`SELECT draftContent FROM "AgentSession" WHERE id = 'p1'`).get().draftContent
    assert.match(draft(), /^\[预设-章节续写\]\(skill:预设-场景续写\)/)

    fs.renameSync = renameSync
    assert.equal(finishSkillFolderNames(db, dataDir), 'Skill folders: renamed 1 skill folder(s) to match the skill\'s name.')
    assert.equal(skillNames(dataDir, 'u1')['预设-章节续写'], '预设-章节续写')
    assert.deepEqual(readList(dataDir, 'u1', '.disabled-skills.json').sort(), ['预设-按卷回填故事状态', '预设-章节续写'])
    assert.deepEqual(readList(dataDir, 'u1', '.preset-origins.json')['预设-章节续写'], { presetId: 'skill-vr44hb', revision: 1.8 })
    assert.match(draft(), /^\[预设-章节续写\]\(skill:预设-章节续写\)/)
})

test('a fresh database has nothing to finish, and the real prompt step runs', (t) => {
    const dir = tempDir(t)
    const db = migrate(openDatabase())
    assert.deepEqual(rows(db, 'SELECT * FROM "_SceneChapterMap"'), [])
    assert.equal(finishSceneRemoval(db, path.join(dir, 'data')), null)
    assert.ok(!tableNames(db).includes('_SceneChapterMap'))
    assert.deepEqual(db.pragma('foreign_key_check'), [])
})
