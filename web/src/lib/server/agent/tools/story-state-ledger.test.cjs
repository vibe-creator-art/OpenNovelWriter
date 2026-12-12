/* eslint-disable @typescript-eslint/no-require-imports */
// The Story State tools as the Agent runs them, against a SQLite database built from the real migrations: the
// real server core, the real workspace sync writing novel/story-state/ into a temporary data folder. Only the
// background embedding and the session's link refresh are stood in for. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, test } = require('node:test')
const { createLoader, createToolRunner, jiti } = require('./test-harness.cjs')
const { migrate, openDatabase } = require('../../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../../prisma-sqlite.cjs')

const OWNER = 'owner'
const NOVEL = 'novel'
const FILES = ['entities.md', 'now.md', 'pending.md', 'timeline.md']

let folder
let prisma
let tools
let workspace
const scheduled = []

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-story-tools-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    // The workspace module reads its client and its data folder from here when it is first loaded.
    globalThis.prisma = prisma
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(folder, 'data')

    await prisma.user.create({ data: { id: OWNER, username: OWNER, email: 'owner@example.com', password: 'x' } })
    await prisma.novel.create({ data: { id: NOVEL, title: '剑起星河', ownerId: OWNER } })
    await prisma.chapter.createMany({ data: [
        { id: 'c1', novelId: NOVEL, title: '雨夜', order: 0, summary: '997 年雨夜，洛海瑶在南云乡草药堂养伤。魏无极的残魂寄居在锈剑中。' },
        { id: 'c2', novelId: NOVEL, title: '出谷', order: 1, summary: '997 年秋，洛海瑶离开草药堂前往东石谷，途中击退追杀倪旭欣的两名大汉。倪旭欣想去伴月楼。' },
        { id: 'c3', novelId: NOVEL, title: '伴月楼', order: 2, summary: '洛海瑶与倪旭欣到了伴月楼。' },
        { id: 'c4', novelId: NOVEL, title: '未写', order: 3 },
    ] })

    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma },
            '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
            '@/lib/server/retrieval-auto-embedding': { scheduleNovelEmbeddingUpdate: (input) => { scheduled.push(input) } },
        },
        real: ['@/lib/server/story-state', '@/lib/server/story-shapes', '@/lib/server/novel-workspace'],
    })
    const cwd = path.join(folder, 'session')
    fs.mkdirSync(path.join(cwd, 'artifacts'), { recursive: true })
    tools = createToolRunner(load, { ownerId: OWNER, novelId: NOVEL, sessionId: 'session', cwd }, load('lib/server/agent/tools/story-state.ts').createStoryStateTools)
    workspace = jiti('@/lib/server/novel-workspace')
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

function storyStateFolder() {
    return path.join(workspace.getNovelWorkspacePath(OWNER, NOVEL), 'story-state')
}

function readProjection() {
    return Object.fromEntries(FILES.map((name) => [name, fs.readFileSync(path.join(storyStateFolder(), name), 'utf8')]))
}

function plantStrays() {
    const directory = storyStateFolder()
    for (const name of ['facts-active.md', 'moments.md', 'outdated.md']) {
        fs.writeFileSync(path.join(directory, name), '# left over\n')
        fs.chmodSync(path.join(directory, name), 0o444)
    }
    fs.mkdirSync(path.join(directory, 'old'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'old', 'x.md'), 'x')
}

/** The lines of a file that carry this id in their comment. */
function linesWith(text, id) {
    return text.split('\n').filter((line) => line.includes(id))
}

test('the Agent records, corrects and reads a ledger end to end, and novel/story-state shows it', async () => {
    // 1. The author states something: names only, the entities are created on the way.
    const stated = await tools.call('assert_story_facts', {
        content: '魏无极是洛海瑶的师父。',
        facts: [{ subject: '洛海瑶', subjectKind: 'CHARACTER', category: 'RELATION', object: '魏无极', objectKind: 'CHARACTER', objectValue: '师徒', factText: '洛海瑶拜魏无极为师。' }],
    })
    assert.deepEqual(stated.createdEntities.map((entity) => [entity.name, entity.kind]), [['洛海瑶', 'CHARACTER'], ['魏无极', 'CHARACTER']])
    const [master] = stated.attachedFactIds
    assert.deepEqual(stated.createdFactIds, [master])
    assert.match(readProjection()['now.md'], /- 洛海瑶 — RELATION → 魏无极 \(师徒\): 洛海瑶拜魏无极为师。 <!-- fact_id: /)
    const hero = await tools.call('upsert_story_entity', { name: '洛海瑶', aliases: { add: ['海瑶'] } })
    assert.deepEqual(hero.entity, { id: stated.createdEntities[0].id, name: '洛海瑶', kind: 'CHARACTER', aliases: ['海瑶'] })

    // 2. Moments: the first goes last (there is none), the next one last, then one at the start and one after another.
    const rainy = (await tools.call('create_story_moment', { label: '997年雨夜', sourceChapterId: 'c1' })).moment
    const autumn = (await tools.call('create_story_moment', { label: '997年秋' })).moment
    const massacre = (await tools.call('create_story_moment', { label: '990年灭门', position: 'start' })).moment
    const spring = (await tools.call('create_story_moment', { label: '998年春', afterMomentId: autumn.id })).moment
    const renamed = await tools.call('edit_story_moment', { momentId: spring.id, label: '998年初春' })
    assert.deepEqual(renamed.moment, { id: spring.id, label: '998年初春', storyOrder: 3 })
    const orders = await prisma.storyMoment.findMany({ where: { novelId: NOVEL }, orderBy: { storyOrder: 'asc' } })
    assert.deepEqual(orders.map((moment) => moment.label), ['990年灭门', '997年雨夜', '997年秋', '998年初春'])

    // 3. Chapter 1, then chapter 2 with what changed: the stay and the wound end at 997年秋.
    const first = await tools.call('sync_chapter_story_episode', {
        chapterId: 'c1',
        referenceMomentId: rainy.id,
        facts: [
            { subject: '洛海瑶', category: 'LOCATION', object: '南云乡草药堂', objectKind: 'LOCATION', factText: '洛海瑶住在南云乡草药堂。', validFromMomentId: rainy.id },
            { subject: '洛海瑶', category: 'CONDITION', objectValue: '重伤', factText: '洛海瑶身受重伤。', validFromMomentId: rainy.id },
            { subject: '魏无极', category: 'LOCATION', object: '锈剑', objectKind: 'ITEM', factText: '魏无极的残魂寄居在锈剑中。' },
        ],
    })
    assert.equal(first.revised, true)
    const [stay, wound, sword] = first.attachedFactIds
    const second = await tools.call('sync_chapter_story_episode', {
        chapterId: 'c2',
        referenceMomentId: autumn.id,
        facts: [
            { subject: '洛海瑶', category: 'LOCATION', object: '东石谷', objectKind: 'LOCATION', factText: '洛海瑶到了东石谷。', validFromMomentId: autumn.id },
            { subject: '海瑶', category: 'OTHER', object: '倪旭欣', objectKind: 'CHARACTER', factText: '洛海瑶击退了追杀倪旭欣的两名大汉。', validFromMomentId: autumn.id, validToMomentId: spring.id },
            { subject: '倪旭欣', category: 'INTENT', object: '伴月楼', objectKind: 'LOCATION', factText: '倪旭欣想去伴月楼。', validFromMomentId: autumn.id },
        ],
        closeFacts: [{ factId: stay, validToMomentId: autumn.id }, { factId: wound, validToMomentId: autumn.id }],
    })
    const [valley, fight, wish] = second.attachedFactIds
    assert.deepEqual(second.closedFactIds, [stay, wound])
    assert.deepEqual(second.createdEntities.map((entity) => entity.name), ['东石谷', '倪旭欣', '伴月楼'])
    assert.equal((await prisma.storyFact.findUniqueOrThrow({ where: { id: fight } })).subjectEntityId, stated.createdEntities[0].id)

    // 4. Chapter 2's summary is reworded: one call carries everything over, and drops what the summary no longer says.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '997 年秋，洛海瑶离开草药堂赶往东石谷，路上击退追杀倪旭欣的两名大汉。' } })
    const reworded = await tools.call('sync_chapter_story_episode', { chapterId: 'c2', facts: [], carryOver: true, dropFactIds: [wish] })
    assert.equal(reworded.revised, true)
    assert.notEqual(reworded.episodeId, second.episodeId)
    assert.deepEqual(reworded.carriedFactIds.sort(), [valley, fight].sort())
    assert.deepEqual([reworded.droppedFactIds, reworded.deletedFactIds, reworded.reopenedFactIds, reworded.lostSourceFactIds], [[wish], [wish], [], []])
    const stayRow = await prisma.storyFact.findUniqueOrThrow({ where: { id: stay } })
    assert.deepEqual([stayRow.validToMomentId, stayRow.closedByEpisodeId], [autumn.id, reworded.episodeId])

    // 5. What the new source holds, whenever it holds.
    const bySource = await tools.call('query_story_state', { episodeId: reworded.episodeId })
    assert.deepEqual(bySource.facts.map((fact) => fact.id).sort(), [valley, fight].sort())
    assert.equal(Object.hasOwn(bySource, 'entities'), false)
    const fightFact = bySource.facts.find((fact) => fact.id === fight)
    assert.deepEqual([fightFact.category, fightFact.subject, fightFact.object, fightFact.validTo], ['OTHER', '洛海瑶', '倪旭欣', { id: spring.id, label: '998年初春' }])

    // The default query is now: the ended stay, wound and fight are not there.
    const now = await tools.call('query_story_state', { query: '海瑶' })
    assert.deepEqual(now.entities.map((entity) => [entity.name, entity.aliases]), [['洛海瑶', ['海瑶']]])
    assert.deepEqual(now.facts.map((fact) => fact.id).sort(), [master, valley].sort())
    assert.deepEqual(now.moments.map((moment) => moment.label), ['990年灭门', '997年雨夜', '997年秋', '998年初春'])

    // 6. Make something of every kind pending: chapter 1's summary changes, the author's statement is taken
    // back, an uncategorized fact as a migration leaves it, and two entities that answer to one name.
    await prisma.chapter.update({ where: { id: 'c1' }, data: { summary: '997 年雨夜，洛海瑶在草药堂养伤，魏无极寄居锈剑。' } })
    const retracted = await tools.call('retract_story_episode', { episodeId: stated.episodeId })
    assert.deepEqual([retracted.reopenedFactIds, retracted.lostSourceFactIds], [[], [master]])
    const herb = await prisma.storyFact.create({ data: { novelId: NOVEL, subjectEntityId: stated.createdEntities[0].id, category: 'UNCATEGORIZED', factText: '洛海瑶会采药。' } })
    await prisma.storyFactEvidence.create({ data: { factId: herb.id, episodeId: first.episodeId } })
    await tools.call('upsert_story_entity', { name: '林叔', kind: 'CHARACTER' })
    const lin = (await tools.call('upsert_story_entity', { name: '林远山', kind: 'CHARACTER', aliases: { add: ['林叔'] } })).entity
    assert.deepEqual(lin.aliases, ['林叔'])

    const { pending } = await tools.call('query_story_state', { pendingOnly: true })
    assert.deepEqual(Object.keys(pending).sort(), ['chapters', 'duplicateEntities', 'outdatedSources', 'uncategorizedFactCount', 'unrecordedChapters', 'unsourcedFacts'])
    assert.deepEqual(pending.chapters, { withSummary: 3, recorded: 2 })
    assert.deepEqual(pending.outdatedSources.map(({ sourceId, chapter, syncStatus, referenceMomentId, factCount }) => ({ sourceId, chapter, syncStatus, referenceMomentId, factCount })), [
        { sourceId: first.episodeId, chapter: { id: 'c1', title: '雨夜', number: 1 }, syncStatus: 'outdated', referenceMomentId: rainy.id, factCount: 4 },
    ])
    assert.match(pending.outdatedSources[0].content, /南云乡草药堂养伤/)
    assert.match(pending.outdatedSources[0].chapterSummary, /魏无极寄居锈剑/)
    assert.deepEqual(pending.unrecordedChapters, [{ id: 'c3', title: '伴月楼', number: 3 }])
    assert.deepEqual(pending.unsourcedFacts.map((fact) => [fact.id, fact.subject, fact.formerSources]), [[master, '洛海瑶', [{ sourceId: stated.episodeId, kind: 'MANUAL', chapter: null }]]])
    assert.equal(pending.uncategorizedFactCount, 1)
    assert.deepEqual(pending.duplicateEntities.map((group) => group.map((entity) => entity.name).sort()), [['林叔', '林远山']])
    const counts = (await tools.call('query_story_state', { category: 'UNCATEGORIZED', includeEnded: true, includeUnsourced: true, factLimit: 100 }))
    assert.deepEqual(counts.facts.map((fact) => fact.id), [herb.id])
    assert.deepEqual(counts.pending, { outdatedSourceCount: 1, unsourcedFactCount: 1, uncategorizedFactCount: 1, duplicateEntityGroupCount: 1, chapters: { withSummary: 3, recorded: 2 } })

    // 7. File the facts: the fight was an event (its end goes), the herb lore a trait.
    const edited = await tools.call('edit_story_facts', { edits: [{ factId: fight, category: 'EVENT' }, { factId: herb.id, category: 'TRAIT' }] })
    assert.deepEqual(edited.facts.map((fact) => [fact.id, fact.category, fact.validTo]), [[fight, 'EVENT', null], [herb.id, 'TRAIT', null]])
    assert.match(await tools.fail('edit_story_facts', { edits: [{ factId: fight, validToMomentId: spring.id }] }), /EVENT happens at validFromMomentId and has no validToMomentId/)
    const events = await tools.call('query_story_state', { category: 'EVENT' })
    assert.deepEqual(events.facts.map((fact) => fact.id), [fight])

    // 8. The withdrawn statement goes for good; old files left in the folder go with the next write.
    plantStrays()
    assert.deepEqual(await tools.call('delete_story_facts', { factIds: [master] }), { ok: true, deletedFactIds: [master] })
    assert.deepEqual(fs.readdirSync(storyStateFolder()).sort(), FILES)

    // Every write refreshed the files and asked for embedding; chapter syncs name their chapter.
    assert.equal(scheduled.length, 15)
    assert.ok(scheduled.every((input) => input.ownerId === OWNER && input.novelId === NOVEL && input.story === true))
    assert.deepEqual(scheduled.filter((input) => input.chapterIds).map((input) => input.chapterIds), [['c1'], ['c2'], ['c2']])

    // 9. The four files.
    const files = readProjection()
    const nowFile = files['now.md']
    // What holds now, under its subject, with its sources; the changed summary marks chapter 1's facts stale.
    assert.match(nowFile, new RegExp(`## 洛海瑶 <!-- entity_id: ${stated.createdEntities[0].id} -->\\n\\n- 洛海瑶 — LOCATION → 东石谷: 洛海瑶到了东石谷。 \\(since 997年秋\\) <!-- fact_id: ${valley}; episode_ids: ${reworded.episodeId} -->\\n- 洛海瑶 — TRAIT: 洛海瑶会采药。 <!-- fact_id: ${herb.id}; episode_ids: ${first.episodeId}; stale: true -->\\n`))
    assert.deepEqual(linesWith(nowFile, sword), [`- 魏无极 — LOCATION → 锈剑: 魏无极的残魂寄居在锈剑中。 <!-- fact_id: ${sword}; episode_ids: ${first.episodeId}; stale: true -->`])
    // Ended states, events and deleted facts are not "now".
    for (const id of [stay, wound, fight, wish, master]) assert.deepEqual(linesWith(nowFile, id), [], id)

    const timeline = files['timeline.md']
    assert.match(timeline, new RegExp(`## 1\\. 990年灭门 <!-- moment_id: ${massacre.id} -->\\n\\n## 2\\. 997年雨夜 <!-- moment_id: ${rainy.id}; source_chapter_id: c1 -->`))
    assert.deepEqual(linesWith(timeline, fight), [`- [997年秋] happens: 洛海瑶 — EVENT → 倪旭欣: 洛海瑶击退了追杀倪旭欣的两名大汉。 <!-- fact_id: ${fight}; episode_ids: ${reworded.episodeId} -->`])
    assert.deepEqual(linesWith(timeline, stay), [
        `- [997年雨夜] starts: 洛海瑶 — LOCATION → 南云乡草药堂: 洛海瑶住在南云乡草药堂。 (until 997年秋) <!-- fact_id: ${stay}; episode_ids: ${first.episodeId}; stale: true -->`,
        `- [997年秋] ends: 洛海瑶 — LOCATION → 南云乡草药堂: 洛海瑶住在南云乡草药堂。 (since 997年雨夜) <!-- fact_id: ${stay}; episode_ids: ${first.episodeId}; stale: true -->`,
    ])
    assert.deepEqual(linesWith(timeline, wound).map((line) => line.replace(/ <!--.*$/, '')), [
        '- [997年雨夜] starts: 洛海瑶 — CONDITION (重伤): 洛海瑶身受重伤。 (until 997年秋)',
        '- [997年秋] ends: 洛海瑶 — CONDITION (重伤): 洛海瑶身受重伤。 (since 997年雨夜)',
    ])
    // A state that has held since before the story and still holds has no moment to be listed under.
    assert.deepEqual(linesWith(timeline, sword), [])

    const entities = files['entities.md']
    assert.match(entities, new RegExp(`## 林远山 <!-- entity_id: ${lin.id}; kind: CHARACTER -->\\n\\nAliases: 林叔\\n`))
    assert.match(entities, /## 锈剑 <!-- entity_id: \S+; kind: ITEM -->/)

    const pendingFile = files['pending.md']
    assert.match(pendingFile, /^Outdated sources: 1 · Unsourced facts: 0 · Uncategorized facts: 0 · Duplicate groups: 1 · Chapters recorded: 2 of the 3 that have a summary$/m)
    assert.match(pendingFile, new RegExp(`^- Chapter 1 · 雨夜: outdated, 4 facts <!-- episode_id: ${first.episodeId}; chapter_id: c1; sync_status: outdated -->$`, 'm'))
    assert.match(pendingFile, /^- Chapter 3 · 伴月楼 <!-- chapter_id: c3 -->$/m)
    assert.match(pendingFile, /^- 林叔 \(CHARACTER\), 林远山 \(CHARACTER\) <!-- entity_ids: \S+, \S+ -->$/m)
    assert.doesNotMatch(pendingFile, /## (Unsourced|Uncategorized)/)
})

test('the full workspace sync at session start also leaves exactly the four files', async () => {
    plantStrays()
    await workspace.ensureNovelWorkspace(OWNER, NOVEL)
    assert.deepEqual(fs.readdirSync(storyStateFolder()).sort(), FILES)
    for (const name of FILES) assert.equal(fs.statSync(path.join(storyStateFolder(), name)).mode & 0o777, 0o444, name)
})

test('with nothing pending, pending.md says so in one line', async () => {
    const { buildStoryStateProjection } = jiti('@/lib/server/story-state-projection')
    const empty = { moments: [], entities: [], facts: [], sources: [], pending: null }
    const quiet = { outdatedSources: [], chapters: { withSummary: 12, recorded: 12 }, unrecordedChapters: [], unsourcedFacts: [], uncategorizedFactCount: 0, duplicateEntities: [] }
    const files = buildStoryStateProjection(empty, quiet)
    assert.equal(files['pending.md'], '# Story State Pending\n\nNothing is pending. All 12 chapters that have a summary are recorded.\n')
    assert.match(files['now.md'], /\nNo state holds now\.\n/)
    assert.match(files['timeline.md'], /\nNo moments yet\.\n/)
    // Very many unrecorded chapters: the first 50, then how many more.
    const chapters = Array.from({ length: 134 }, (_, index) => ({ id: `c${index + 1}`, title: `第${index + 1}章`, number: index + 1 }))
    const backlog = buildStoryStateProjection(empty, { ...quiet, chapters: { withSummary: 134, recorded: 0 }, unrecordedChapters: chapters })['pending.md']
    assert.equal(linesWith(backlog, 'chapter_id:').length, 50)
    assert.match(backlog, /- Chapter 50 · 第50章 <!-- chapter_id: c50 -->\n- … and 84 more chapters\.\n/)
})
