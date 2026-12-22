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
/** The same tools with ids as the model has them: short. */
let shortTools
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

    const cwd = path.join(folder, 'session')
    fs.mkdirSync(path.join(cwd, 'artifacts'), { recursive: true })
    const storyTools = (real = []) => {
        const load = createLoader({
            mocks: {
                '@/lib/db': { prisma },
                '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
                '@/lib/server/retrieval-auto-embedding': { scheduleNovelEmbeddingUpdate: (input) => { scheduled.push(input) } },
            },
            real: ['@/lib/server/story-state', '@/lib/server/story-shapes', '@/lib/server/novel-workspace', ...real],
        })
        return createToolRunner(load, { ownerId: OWNER, novelId: NOVEL, sessionId: 'session', cwd }, load('lib/server/agent/tools/story-state.ts').createStoryStateTools)
    }
    tools = storyTools()
    shortTools = storyTools(['@/lib/server/novel-short-ids'])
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

/** The id as the files have it: no two of these ids end alike. */
const short = (id) => id.slice(-6)

/** The lines of a file that carry this text in their comment. */
function linesWith(text, comment) {
    return text.split('\n').filter((line) => line.includes(comment))
}

test('the Agent records, corrects and reads a ledger end to end, and novel/story-state shows it', async () => {
    // 1. The author states something: names only, the entities are created on the way.
    const stated = await tools.call('assert_story_facts', {
        content: '魏无极是洛海瑶的师父。',
        facts: [{ subject: '洛海瑶', subjectKind: 'CHARACTER', category: 'RELATION', object: '魏无极', objectKind: 'CHARACTER', objectValue: '师徒', factText: '洛海瑶拜魏无极为师。' }],
    })
    assert.deepEqual(stated.createdEntities.map((entity) => [entity.name, entity.kind]), [['洛海瑶', 'CHARACTER'], ['魏无极', 'CHARACTER']])
    const [master] = stated.createdFactIds
    assert.equal(stated.attachedCount, 1)
    assert.match(readProjection()['now.md'], /- 洛海瑶 — RELATION → 魏无极 \(师徒\): 洛海瑶拜魏无极为师。 <!-- \S{6} -->\n/)
    const hero = await tools.call('upsert_story_entity', { name: '洛海瑶', aliases: { add: ['海瑶'] } })
    assert.deepEqual(hero, { ok: true, entityId: stated.createdEntities[0].id, name: '洛海瑶', kind: 'CHARACTER', created: false, aliasCount: 1 })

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
    const [stay, wound, sword] = first.createdFactIds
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
    const [valley, fight, wish] = second.createdFactIds
    assert.deepEqual([second.attachedCount, second.closedCount], [3, 2])
    assert.deepEqual(second.createdEntities.map((entity) => entity.name), ['东石谷', '倪旭欣', '伴月楼'])
    assert.equal((await prisma.storyFact.findUniqueOrThrow({ where: { id: fight } })).subjectEntityId, stated.createdEntities[0].id)

    // 4. Chapter 2's summary is reworded: one call carries everything over, and drops what the summary no longer says.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '997 年秋，洛海瑶离开草药堂赶往东石谷，路上击退追杀倪旭欣的两名大汉。' } })
    const reworded = await tools.call('sync_chapter_story_episode', { chapterId: 'c2', facts: [], carryOver: true, dropFactIds: [wish] })
    assert.equal(reworded.revised, true)
    assert.notEqual(reworded.episodeId, second.episodeId)
    assert.deepEqual(reworded, { ok: true, episodeId: reworded.episodeId, revised: true, attachedCount: 0, carriedCount: 2, droppedCount: 1, deletedCount: 1 })
    const stayRow = await prisma.storyFact.findUniqueOrThrow({ where: { id: stay } })
    assert.deepEqual([stayRow.validToMomentId, stayRow.closedByEpisodeId], [autumn.id, reworded.episodeId])

    // 5. What the new source holds, whenever it holds.
    const bySource = await tools.call('inspect_story_ledger', { episodeId: reworded.episodeId })
    assert.deepEqual(bySource.facts.map((fact) => fact.id).sort(), [valley, fight].sort())
    assert.equal(Object.hasOwn(bySource, 'entities'), false)
    const fightFact = bySource.facts.find((fact) => fact.id === fight)
    assert.deepEqual([fightFact.category, fightFact.subject, fightFact.object, fightFact.validTo], ['OTHER', '洛海瑶', '倪旭欣', { id: spring.id, label: '998年初春' }])

    // The default query is now: the ended stay, wound and fight are not there.
    const now = await tools.call('inspect_story_ledger', { query: '海瑶', momentLimit: 10 })
    assert.deepEqual(now.entities.map((entity) => [entity.name, entity.aliases]), [['洛海瑶', ['海瑶']]])
    assert.deepEqual(now.facts.map((fact) => fact.id).sort(), [master, valley].sort())
    assert.deepEqual(now.moments.map((moment) => moment.label), ['990年灭门', '997年雨夜', '997年秋', '998年初春'])

    // 6. Make something of every kind pending: chapter 1's summary changes, the author's statement is taken
    // back, an uncategorized fact as a migration leaves it, and two entities that answer to one name.
    await prisma.chapter.update({ where: { id: 'c1' }, data: { summary: '997 年雨夜，洛海瑶在草药堂养伤，魏无极寄居锈剑。' } })
    const retracted = await tools.call('retract_story_episode', { episodeId: stated.episodeId })
    assert.deepEqual(retracted, { ok: true, episodeId: stated.episodeId, lostSourceFactIds: [master] })
    const herb = await prisma.storyFact.create({ data: { novelId: NOVEL, subjectEntityId: stated.createdEntities[0].id, category: 'UNCATEGORIZED', factText: '洛海瑶会采药。' } })
    await prisma.storyFactEvidence.create({ data: { factId: herb.id, episodeId: first.episodeId } })
    await tools.call('upsert_story_entity', { name: '林叔', kind: 'CHARACTER' })
    const lin = await tools.call('upsert_story_entity', { name: '林远山', kind: 'CHARACTER', aliases: { add: ['林叔'] } })
    assert.deepEqual([lin.created, lin.aliasCount], [true, 1])

    const { pending } = await tools.call('inspect_story_ledger', { pendingOnly: true })
    assert.deepEqual(Object.keys(pending).sort(), ['chapters', 'duplicateEntities', 'outdatedSources', 'uncategorizedFactCount', 'unrecordedChapters', 'unsourcedFacts'])
    assert.deepEqual(pending.chapters, { withSummary: 3, recorded: 2, latestRecorded: 2, latestWritten: null })
    assert.deepEqual(pending.outdatedSources.map(({ sourceId, chapter, syncStatus, referenceMomentId, factCount }) => ({ sourceId, chapter, syncStatus, referenceMomentId, factCount })), [
        { sourceId: first.episodeId, chapter: { id: 'c1', title: '雨夜', number: 1 }, syncStatus: 'outdated', referenceMomentId: rainy.id, factCount: 4 },
    ])
    assert.match(pending.outdatedSources[0].content, /南云乡草药堂养伤/)
    assert.match(pending.outdatedSources[0].chapterSummary, /魏无极寄居锈剑/)
    assert.deepEqual(pending.unrecordedChapters, [{ id: 'c3', title: '伴月楼', number: 3 }])
    assert.deepEqual(pending.unsourcedFacts.map((fact) => [fact.id, fact.subject, fact.formerSources]), [[master, '洛海瑶', [{ sourceId: stated.episodeId, kind: 'MANUAL', chapter: null }]]])
    assert.equal(pending.uncategorizedFactCount, 1)
    assert.deepEqual(pending.duplicateEntities.map((group) => group.map((entity) => entity.name).sort()), [['林叔', '林远山']])
    const counts = (await tools.call('inspect_story_ledger', { category: 'UNCATEGORIZED', includeEnded: true, includeUnsourced: true, factLimit: 100 }))
    assert.deepEqual(counts.facts.map((fact) => fact.id), [herb.id])
    assert.deepEqual(counts.pending, { outdatedSourceCount: 1, unsourcedFactCount: 1, uncategorizedFactCount: 1, duplicateEntityGroupCount: 1, chapters: { withSummary: 3, recorded: 2, latestRecorded: 2, latestWritten: null } })

    // 7. File the facts: the fight was an event (its end goes), the herb lore a trait.
    const edited = await tools.call('edit_story_facts', { edits: [{ factId: fight, category: 'EVENT' }, { factId: herb.id, category: 'TRAIT' }] })
    assert.deepEqual(edited, { ok: true, edited: 2 })
    const filed = await prisma.storyFact.findMany({ where: { id: { in: [fight, herb.id] } }, select: { id: true, category: true, validToMomentId: true } })
    assert.deepEqual(new Map(filed.map((fact) => [fact.id, [fact.category, fact.validToMomentId]])), new Map([[fight, ['EVENT', null]], [herb.id, ['TRAIT', null]]]))
    assert.match(await tools.fail('edit_story_facts', { edits: [{ factId: fight, validToMomentId: spring.id }] }), /EVENT happens at validFromMomentId and has no validToMomentId/)
    const events = await tools.call('inspect_story_ledger', { category: 'EVENT' })
    assert.deepEqual(events.facts.map((fact) => fact.id), [fight])

    // 8. The withdrawn statement goes for good; old files left in the folder go with the next write.
    plantStrays()
    assert.deepEqual(await tools.call('delete_story_facts', { factIds: [master] }), { ok: true, deleted: 1 })
    assert.deepEqual(fs.readdirSync(storyStateFolder()).sort(), FILES)

    // Every write refreshed the files and asked for embedding; chapter syncs name their chapter.
    assert.equal(scheduled.length, 15)
    assert.ok(scheduled.every((input) => input.ownerId === OWNER && input.novelId === NOVEL && input.story === true))
    assert.deepEqual(scheduled.filter((input) => input.chapterIds).map((input) => input.chapterIds), [['c1'], ['c2'], ['c2']])

    // 9. The four files.
    const files = readProjection()
    const nowFile = files['now.md']
    // What holds now, under its subject; the changed summary marks chapter 1's facts stale.
    assert.match(nowFile, new RegExp(`## 洛海瑶 <!-- ${short(stated.createdEntities[0].id)} -->\\n\\n- 洛海瑶 — LOCATION → 东石谷: 洛海瑶到了东石谷。 \\(since 997年秋\\) <!-- ${short(valley)} -->\\n- 洛海瑶 — TRAIT: 洛海瑶会采药。 <!-- ${short(herb.id)}; stale -->\\n`))
    assert.deepEqual(linesWith(nowFile, short(sword)), [`- 魏无极 — LOCATION → 锈剑: 魏无极的残魂寄居在锈剑中。 <!-- ${short(sword)}; stale -->`])
    // Ended states, events and deleted facts are not "now".
    for (const id of [stay, wound, fight, wish, master]) assert.deepEqual(linesWith(nowFile, short(id)), [], id)

    const timeline = files['timeline.md']
    assert.match(timeline, new RegExp(`## 1\\. 990年灭门 <!-- ${short(massacre.id)} -->\\n\\n## 2\\. 997年雨夜 <!-- ${short(rainy.id)}; chapter: c1 -->`))
    assert.deepEqual(linesWith(timeline, short(fight)), [`- [997年秋] happens: 洛海瑶 — EVENT → 倪旭欣: 洛海瑶击退了追杀倪旭欣的两名大汉。 <!-- ${short(fight)} -->`])
    assert.deepEqual(linesWith(timeline, short(stay)), [
        `- [997年雨夜] starts: 洛海瑶 — LOCATION → 南云乡草药堂: 洛海瑶住在南云乡草药堂。 (until 997年秋) <!-- ${short(stay)}; stale -->`,
        `- [997年秋] ends: 洛海瑶 — LOCATION → 南云乡草药堂: 洛海瑶住在南云乡草药堂。 (since 997年雨夜) <!-- ${short(stay)}; stale -->`,
    ])
    assert.deepEqual(linesWith(timeline, short(wound)).map((line) => line.replace(/ <!--.*$/, '')), [
        '- [997年雨夜] starts: 洛海瑶 — CONDITION (重伤): 洛海瑶身受重伤。 (until 997年秋)',
        '- [997年秋] ends: 洛海瑶 — CONDITION (重伤): 洛海瑶身受重伤。 (since 997年雨夜)',
    ])
    // A state that has held since before the story and still holds has no moment to be listed under.
    assert.deepEqual(linesWith(timeline, short(sword)), [])

    const entities = files['entities.md']
    assert.match(entities, new RegExp(`## 林远山 <!-- ${short(lin.entityId)}; CHARACTER -->\\n\\nAliases: 林叔\\n`))
    assert.match(entities, /## 锈剑 <!-- \S{6}; ITEM -->/)

    const pendingFile = files['pending.md']
    assert.match(pendingFile, /^Outdated sources: 1 · Unsourced facts: 0 · Uncategorized facts: 0 · Duplicate groups: 1 · Chapters recorded: 2 of the 3 that have a summary$/m)
    assert.match(pendingFile, new RegExp(`^- Chapter 1 · 雨夜: outdated, 4 facts <!-- episode_id: ${short(first.episodeId)}; chapter_id: c1 -->$`, 'm'))
    assert.match(pendingFile, /^- Chapter 3 · 伴月楼 <!-- chapter_id: c3 -->$/m)
    assert.match(pendingFile, /^- 林叔 \(CHARACTER\), 林远山 \(CHARACTER\) <!-- entity_ids: \S{6}, \S{6} -->$/m)
    assert.doesNotMatch(pendingFile, /## (Unsourced|Uncategorized)/)
})

test('fifty edits by short id: a miscopied one fails alone, and the rest cost the model one short line', async () => {
    const hero = await prisma.storyEntity.findFirstOrThrow({ where: { novelId: NOVEL, name: '洛海瑶' } })
    // No two end alike, and dropping a character from one does not make the end of another.
    const ids = Array.from({ length: 50 }, (_, index) => `cmqwng5xq001xbl970zz${String.fromCharCode(97 + (index % 25))}q${index < 25 ? 'm' : 'w'}k${String(index).padStart(2, '0')}`)
    await prisma.storyFact.createMany({ data: ids.map((id, index) => ({ id, novelId: NOVEL, subjectEntityId: hero.id, category: 'UNCATEGORIZED', factText: `洛海瑶的第${index}件事。` })) })
    const categories = async () => (await prisma.storyFact.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' }, select: { category: true } })).map((fact) => fact.category)
    const edits = ids.map((id) => ({ factId: short(id), category: 'TRAIT' }))

    // One id lost a character, and one edit names a moment that is not there.
    const wrong = [...edits]
    wrong[7] = { factId: short(ids[7]).slice(1, 3) + short(ids[7]).slice(4), category: 'TRAIT' }
    wrong[30] = { ...edits[30], validFromMomentId: 'nosuch' }
    const partly = await shortTools.call('edit_story_facts', { edits: wrong })
    assert.deepEqual([partly.edited, partly.failed.map(({ index, factId }) => [index, factId])], [48, [[7, wrong[7].factId], [30, short(ids[30])]]])
    assert.match(partly.failed[0].error, new RegExp(`^factId: no story fact of this novel has the id "${wrong[7].factId}"\\.`))
    assert.match(partly.failed[1].error, /^validFromMomentId: no story moment of this novel has the id "nosuch"\./)
    assert.equal((await categories()).filter((category) => category === 'UNCATEGORIZED').length, 2)

    // Only the failed ones again.
    assert.deepEqual(await shortTools.call('edit_story_facts', { edits: [edits[7], edits[30]] }), { ok: true, edited: 2 })
    assert.deepEqual(new Set(await categories()), new Set(['TRAIT']))
    const all = (await shortTools.tool('edit_story_facts').execute('call', { edits })).content[0].text
    assert.equal(all, '{"ok":true,"edited":50}')

    // Every id wrong: an error, nothing written. Deleting stays all or nothing, and names the id that comes closest.
    assert.match(await shortTools.fail('edit_story_facts', { edits: [{ factId: 'zzzzzz', category: 'OTHER' }] }), /^No fact was edited\. edits\[0\]: factId: no story fact/)
    const off = `${short(ids[3]).slice(0, -1)}z`
    assert.match(await shortTools.fail('delete_story_facts', { factIds: [short(ids[0]), off] }), new RegExp(`factIds\\[1\\]: no story fact of this novel has the id "${off}"\\. Close to it: .*${short(ids[3])} \\(洛海瑶的第3件事。\\).* Nothing was done\\.$`))
    assert.deepEqual(await shortTools.call('delete_story_facts', { factIds: ids.map(short) }), { ok: true, deleted: 50 })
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
    const quiet = { outdatedSources: [], chapters: { withSummary: 12, recorded: 12, latestRecorded: 12, latestWritten: 14 }, unrecordedChapters: [], unsourcedFacts: [], uncategorizedFactCount: 0, duplicateEntities: [] }
    const files = buildStoryStateProjection(empty, quiet, short)
    assert.equal(files['pending.md'], '# Story State Pending\n\nNothing is pending. All 12 chapters that have a summary are recorded.\n')
    assert.match(files['now.md'], /\nNo state holds now\.\n/)
    // Every file but this one opens with how much is in it and how far the ledger reaches.
    const reach = '12 chapters have a summary; all are recorded, the latest being chapter 12. The prose has reached chapter 14; what changed after chapter 12 is not in the ledger.'
    assert.deepEqual(['now.md', 'timeline.md', 'entities.md'].map((name) => files[name].split('\n')[2]), [`0 states about 0 people and things. ${reach}`, `0 moments. ${reach}`, `0 people and things. ${reach}`])
    assert.match(files['timeline.md'], /\nNo moments yet\.\n/)
    // Very many unrecorded chapters: the first 50, then how many more.
    const chapters = Array.from({ length: 134 }, (_, index) => ({ id: `c${index + 1}`, title: `第${index + 1}章`, number: index + 1 }))
    const backlog = buildStoryStateProjection(empty, { ...quiet, chapters: { withSummary: 134, recorded: 0, latestRecorded: null, latestWritten: 134 }, unrecordedChapters: chapters }, short)['pending.md']
    assert.equal(linesWith(backlog, 'chapter_id:').length, 50)
    assert.match(backlog, /- Chapter 50 · 第50章 <!-- chapter_id: c50 -->\n- … and 84 more chapters\.\n/)
})
