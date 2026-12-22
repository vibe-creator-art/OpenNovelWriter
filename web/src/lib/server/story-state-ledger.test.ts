// story-state.ts against a SQLite database built from the real migrations, through the real Prisma client, so
// transactions, unique indexes and the shape the migrations leave are the ones the server runs on. Needs the
// generated client (`npx prisma generate`).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'

import { PrismaClient } from '@/generated/prisma/client'
import { createPrismaSqliteAdapter } from '@/lib/server/prisma-sqlite.cjs'
import { migrate, openDatabase } from './migration-test-db.cjs'
import {
    assertManualStoryEpisode,
    createStoryMoment,
    deactivateStoryEpisodesForChapter,
    deleteStoryEntity,
    deleteStoryFacts,
    editStoryFacts,
    editStoryMoment,
    getStoryStatePending,
    getStoryStateSnapshot,
    mergeStoryEntities,
    queryStoryFacts,
    readStoryStateFact,
    retractManualStoryEpisode,
    syncChapterStoryEpisode,
    upsertStoryEntity,
} from './story-state'

const scope = { ownerId: 'owner', novelId: 'novel' }

/**
 * A novel of three chapters in two acts (act 2's chapter comes last whatever its order), each with a summary,
 * an entity 洛海瑶 also called 海瑶, and the moments 甲 乙 丙 丁 in story order.
 */
async function openLedger(t: TestContext) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-story-state-'))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    t.after(async () => {
        await prisma.$disconnect()
        fs.rmSync(folder, { recursive: true, force: true })
    })
    await prisma.user.create({ data: { id: 'owner', username: 'owner', email: 'owner@example.com', password: 'x' } })
    await prisma.user.create({ data: { id: 'stranger', username: 'stranger', email: 'stranger@example.com', password: 'x' } })
    await prisma.novel.create({ data: { id: 'novel', title: '剑起星河', ownerId: 'owner' } })
    await prisma.chapter.create({ data: { id: 'c1', title: '雨夜', order: 0, novelId: 'novel', summary: '洛海瑶在草药堂。' } })
    await prisma.chapter.create({ data: { id: 'c2', title: '出谷', order: 1, novelId: 'novel', summary: '洛海瑶前往东石谷。' } })
    await prisma.chapter.create({ data: { id: 'c3', title: '新卷', order: 0, actNumber: 2, novelId: 'novel', summary: '  ' } })
    const { entity: hero } = await upsertStoryEntity(prisma, { ...scope, name: '洛海瑶', kind: 'CHARACTER', aliases: { add: ['海瑶'] } })
    const ids: Record<string, string> = { hero: hero.id }
    for (const label of ['甲', '乙', '丙', '丁']) ids[label] = (await createStoryMoment(prisma, { ...scope, label })).id
    return { prisma, ids }
}

const fact = (factId: string, prisma: PrismaClient) => prisma.storyFact.findUniqueOrThrow({ where: { id: factId } })

test('a new moment goes last by default, first with atStart, after afterMomentId; never both', async (t) => {
    const { prisma, ids } = await openLedger(t)
    await createStoryMoment(prisma, { ...scope, label: '序', atStart: true })
    await createStoryMoment(prisma, { ...scope, label: '甲后', afterMomentId: ids.甲 })
    await createStoryMoment(prisma, { ...scope, label: '尾' })
    const order = await prisma.storyMoment.findMany({ where: { novelId: 'novel' }, orderBy: { storyOrder: 'asc' } })
    assert.deepEqual(order.map((moment) => [moment.label, moment.storyOrder]), [['序', 0], ['甲', 1], ['甲后', 2], ['乙', 3], ['丙', 4], ['丁', 5], ['尾', 6]])
    await assert.rejects(createStoryMoment(prisma, { ...scope, label: 'x', atStart: true, afterMomentId: ids.甲 }), /not both/)
    await assert.rejects(createStoryMoment(prisma, { ownerId: 'stranger', novelId: 'novel', label: 'x' }), /Novel not found/)
})

test('a moment moves and is renamed; a move that would end a fact at or before its start is refused', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '洛海瑶在草药堂住到丙。',
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶住在草药堂。', validFromMomentId: ids.甲, validToMomentId: ids.丙 }],
    })
    const [stay] = written.attachedFactIds

    await assert.rejects(editStoryMoment(prisma, { ...scope, momentId: ids.丙, atStart: true }), new RegExp(`end 1 fact\\(s\\) at or before their start: ${stay} \\(洛海瑶住在草药堂。\\)`))
    await assert.rejects(editStoryMoment(prisma, { ...scope, momentId: ids.甲, afterMomentId: ids.丙 }), /at or before their start/)
    await assert.rejects(editStoryMoment(prisma, { ...scope, momentId: ids.甲, afterMomentId: ids.甲 }), /cannot move after itself/)
    await assert.rejects(editStoryMoment(prisma, { ...scope, momentId: ids.甲 }), /Pass label, afterMomentId or atStart/)

    // 丁 moves to the start, 乙 after 丙 and is renamed; the orders stay 0..3.
    await editStoryMoment(prisma, { ...scope, momentId: ids.丁, atStart: true })
    const moved = await editStoryMoment(prisma, { ...scope, momentId: ids.乙, afterMomentId: ids.丙, label: '乙（改）' })
    assert.deepEqual(moved, { id: ids.乙, label: '乙（改）', storyOrder: 3, sourceChapterId: null })
    const order = await prisma.storyMoment.findMany({ where: { novelId: 'novel' }, orderBy: { storyOrder: 'asc' } })
    assert.deepEqual(order.map((moment) => [moment.label, moment.storyOrder]), [['丁', 0], ['甲', 1], ['丙', 2], ['乙（改）', 3]])
})

test('names in facts resolve to the one entity of that name or alias, create with a kind, and fail with the candidates', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '海瑶拜魏无极为师。',
        facts: [{ subject: '海瑶', category: 'RELATION', object: '魏无极', objectKind: 'CHARACTER', objectValue: ' 师徒 ', factText: '洛海瑶拜魏无极为师。', validFromMomentId: ids.甲 }],
    })
    assert.equal(written.createdEntities.length, 1)
    const [master] = written.createdEntities
    assert.deepEqual({ ...master, id: undefined }, { id: undefined, name: '魏无极', kind: 'CHARACTER' })
    const saved = await fact(written.attachedFactIds[0], prisma)
    assert.deepEqual([saved.subjectEntityId, saved.objectEntityId, saved.objectValue], [ids.hero, master.id, '师徒'])

    // Two entities answer to 林叔: one by name, one by alias.
    await upsertStoryEntity(prisma, { ...scope, name: '林叔', kind: 'CHARACTER' })
    await upsertStoryEntity(prisma, { ...scope, name: '林远山', kind: 'CHARACTER', aliases: { add: ['林叔'] } })
    const before = await prisma.storyEntity.count()
    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope,
        content: 'x',
        facts: [
            { subject: '新人', subjectKind: 'CHARACTER', category: 'OTHER', factText: '新人来了。' },
            { subject: '林叔', category: 'OTHER', factText: '林叔在。' },
        ],
    }), /facts\[1\]\.subject "林叔" names 2 entities: .*\(林叔, CHARACTER\); .*\(林远山, CHARACTER\)\. Pass subjectEntityId/)
    // The failed call created nothing, not even the entity of its first fact.
    assert.equal(await prisma.storyEntity.count(), before)
    assert.equal(await prisma.storyEpisode.count({ where: { sourceKind: 'MANUAL' } }), 1)

    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope, content: 'x', facts: [{ subject: '洛', category: 'OTHER', factText: 'x' }],
    }), new RegExp(`facts\\[0\\]\\.subject: no entity is named "洛"\\. Pass subjectEntityId for one of these: ${ids.hero} \\(洛海瑶, CHARACTER\\); or pass subjectKind`))
    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope, content: 'x', facts: [{ subject: '路人', category: 'OTHER', factText: 'x' }],
    }), /no entity is named "路人" or anything like it\. Pass subjectKind to create it/)
    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope, content: 'x', facts: [{ subject: '洛海瑶', category: 'UNCATEGORIZED' as never, factText: 'x' }],
    }), /facts\[0\]\.category must be one of LOCATION/)
    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope, content: 'x', facts: [{ subject: '洛海瑶', category: 'EVENT', factText: 'x', validFromMomentId: ids.甲, validToMomentId: ids.乙 }],
    }), /an EVENT happens at validFromMomentId and has no validToMomentId/)
    await assert.rejects(assertManualStoryEpisode(prisma, {
        ...scope, content: 'x', facts: [{ subject: '洛海瑶', category: 'CONDITION', objectValue: '因为一场大雨而在药堂里病倒了整整三天三夜不能下床走动还发着高烧', factText: 'x' }],
    }), /objectValue is a short word or phrase of at most 30 characters/)
})

test('syncing a chapter whose summary did not change attaches the facts to its current source', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const first = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在草药堂。', validFromMomentId: ids.甲 }],
    })
    assert.equal(first.revised, true)
    const [stay] = first.attachedFactIds
    assert.deepEqual(first.createdFactIds, [stay])

    const again = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        referenceMomentId: ids.甲,
        facts: [
            { factId: stay },
            { subject: '洛海瑶', category: 'POSSESSION', object: '锈剑', objectKind: 'ITEM', factText: '洛海瑶持有锈剑。', validFromMomentId: ids.甲 },
            // The same fact as one already there is that fact.
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在草药堂。', validFromMomentId: ids.甲 },
        ],
    })
    assert.equal(again.revised, false)
    assert.equal(again.episodeId, first.episodeId)
    assert.equal(again.attachedFactIds.length, 2)
    assert.equal(again.attachedFactIds[0], stay)
    assert.deepEqual(again.createdFactIds, [again.attachedFactIds[1]])
    assert.deepEqual(again.createdEntities.map((entity) => entity.name), ['锈剑'])
    assert.deepEqual([again.reopenedFactIds, again.lostSourceFactIds, again.droppedFactIds], [[], [], []])
    assert.equal(await prisma.storyEpisode.count(), 1)
    assert.equal(await prisma.storyFactEvidence.count({ where: { episodeId: first.episodeId } }), 2)
    assert.equal((await prisma.storyEpisode.findUniqueOrThrow({ where: { id: first.episodeId } })).referenceMomentId, ids.甲)

    await prisma.chapter.update({ where: { id: 'c3' }, data: { summary: '' } })
    await assert.rejects(syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c3', facts: [] }), /no summary to sync/)
})

test('dropFactIds takes facts off the chapter, deleting the ones left without a source', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const synced = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在草药堂。' },
            { subjectEntityId: ids.hero, category: 'TRAIT', factText: '洛海瑶怕冷。' },
            { subjectEntityId: ids.hero, category: 'ABILITY', factText: '洛海瑶会御剑。' },
        ],
    })
    const [stay, cold, sword] = synced.attachedFactIds
    await assertManualStoryEpisode(prisma, { ...scope, content: '作者：她确实怕冷。', facts: [{ factId: cold }] })

    await assert.rejects(syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [], dropFactIds: [stay] }),
        new RegExp(`dropFactIds: ${stay} is not attached to this chapter's current source`))
    await assert.rejects(syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c1', facts: [{ factId: stay }], dropFactIds: [stay] }), /both attached and dropped/)
    // Nothing of the refused calls was written: c2 has no source.
    assert.equal(await prisma.storyEpisode.count({ where: { sourceChapterId: 'c2' } }), 0)

    const dropped = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c1', facts: [], dropFactIds: [cold, sword] })
    assert.deepEqual([dropped.revised, dropped.droppedFactIds, dropped.deletedFactIds], [false, [cold, sword], [sword]])
    assert.equal(await prisma.storyFact.count({ where: { id: sword } }), 0)
    assert.deepEqual((await prisma.storyFactEvidence.findMany({ where: { factId: cold } })).length, 1)
    assert.deepEqual((await prisma.storyFactEvidence.findMany({ where: { episodeId: synced.episodeId } })).map((row) => row.factId), [stay])
})

test('a changed summary replaces the source: what it ended holds again, what only it said has no source', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const manual = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '洛海瑶住在草药堂。',
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶住在草药堂。', validFromMomentId: ids.甲 }],
    })
    const [home] = manual.attachedFactIds
    const first = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c2',
        facts: [
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在东石谷。', validFromMomentId: ids.丙 },
            { subjectEntityId: ids.hero, category: 'EVENT', factText: '洛海瑶离开草药堂。', validFromMomentId: ids.丙 },
        ],
        closeFacts: [{ factId: home, validToMomentId: ids.丙 }],
    })
    const [valley, left] = first.attachedFactIds
    assert.deepEqual(first.closedFactIds, [home])
    assert.deepEqual(await fact(home, prisma).then((row) => [row.validToMomentId, row.closedByEpisodeId]), [ids.丙, first.episodeId])

    // The author rewrites the chapter: she only visits the valley and goes home. The new source keeps the
    // valley, so the departure loses its only source and her home holds again.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '洛海瑶去东石谷看了看，又回了草药堂。' } })
    const second = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [{ factId: valley }] })
    assert.equal(second.revised, true)
    assert.notEqual(second.episodeId, first.episodeId)
    assert.deepEqual([second.reopenedFactIds, second.lostSourceFactIds], [[home], [left]])
    assert.deepEqual(await fact(home, prisma).then((row) => [row.validToMomentId, row.closedByEpisodeId]), [null, null])
    const old = await prisma.storyEpisode.findUniqueOrThrow({ where: { id: first.episodeId } })
    assert.deepEqual([old.inactiveReason, Boolean(old.inactiveAt)], ['SUPERSEDED', true])
    assert.equal((await prisma.storyEpisode.findUniqueOrThrow({ where: { id: second.episodeId } })).replacesEpisodeId, first.episodeId)

    // A revision that ends it again reports it as closed, not reopened.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '洛海瑶搬去了东石谷。' } })
    const third = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [{ factId: valley }], closeFacts: [{ factId: home, validToMomentId: ids.丙 }] })
    assert.deepEqual([third.reopenedFactIds, third.closedFactIds, third.lostSourceFactIds], [[], [home], []])
    assert.equal((await fact(home, prisma)).closedByEpisodeId, third.episodeId)

    // Deleting the chapter is the same: its source stops counting and her home holds again.
    await prisma.$transaction(async (tx) => {
        const result = await deactivateStoryEpisodesForChapter(tx, 'c2')
        assert.deepEqual(result, { episodeIds: [third.episodeId], reopenedFactIds: [home] })
        await tx.chapter.delete({ where: { id: 'c2' } })
    })
    assert.deepEqual(await fact(home, prisma).then((row) => [row.validToMomentId, row.closedByEpisodeId]), [null, null])
    assert.equal((await prisma.storyEpisode.findUniqueOrThrow({ where: { id: third.episodeId } })).inactiveReason, 'SOURCE_DELETED')
})

/** c2's source holding 在东石谷 and 离开草药堂 and ending 住在草药堂 (from a manual source) at 丙. */
async function syncedValley(prisma: PrismaClient, ids: Record<string, string>) {
    const manual = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '洛海瑶住在草药堂。',
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶住在草药堂。', validFromMomentId: ids.甲 }],
    })
    const [home] = manual.attachedFactIds
    const first = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c2',
        facts: [
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在东石谷。', validFromMomentId: ids.丙 },
            { subjectEntityId: ids.hero, category: 'EVENT', factText: '洛海瑶离开草药堂。', validFromMomentId: ids.丙 },
        ],
        closeFacts: [{ factId: home, validToMomentId: ids.丙 }],
        referenceMomentId: ids.丙,
    })
    const [valley, left] = first.attachedFactIds
    return { home, valley, left, first }
}

test('carryOver keeps the replaced source\'s facts and the ends it set on the new revision', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { home, valley, left, first } = await syncedValley(prisma, ids)
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '洛海瑶前往东石谷，一路无话。' } })

    const second = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [], carryOver: true })
    assert.equal(second.revised, true)
    assert.deepEqual([second.carriedFactIds.sort(), second.reopenedFactIds, second.lostSourceFactIds], [[valley, left].sort(), [], []])
    assert.deepEqual(
        (await prisma.storyFactEvidence.findMany({ where: { episodeId: second.episodeId } })).map((row) => row.factId).sort(),
        [valley, left].sort(),
    )
    assert.deepEqual(await fact(home, prisma).then((row) => [row.validToMomentId, row.closedByEpisodeId]), [ids.丙, second.episodeId])
    assert.equal((await prisma.storyEpisode.findUniqueOrThrow({ where: { id: first.episodeId } })).inactiveReason, 'SUPERSEDED')
    // The moment the summary is mainly about carries over too.
    assert.equal((await prisma.storyEpisode.findUniqueOrThrow({ where: { id: second.episodeId } })).referenceMomentId, ids.丙)

    // The flag does nothing while the summary is the same.
    const same = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [], carryOver: true })
    assert.deepEqual([same.revised, same.episodeId, same.carriedFactIds], [false, second.episodeId, []])

    // The end it carried goes once the new revision stops counting (here: its chapter is deleted).
    await prisma.$transaction((tx) => deactivateStoryEpisodesForChapter(tx, 'c2'))
    assert.equal((await fact(home, prisma)).validToMomentId, null)
})

test('carryOver with dropFactIds and a new fact replaces one fact of a reworded chapter in one call', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { home, valley, left } = await syncedValley(prisma, ids)
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '洛海瑶前往西石谷。' } })

    const second = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c2',
        carryOver: true,
        dropFactIds: [valley],
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶在西石谷。', validFromMomentId: ids.丙 }],
    })
    const [west] = second.createdFactIds
    assert.deepEqual([second.carriedFactIds, second.droppedFactIds, second.deletedFactIds, second.lostSourceFactIds], [[left], [valley], [valley], []])
    assert.equal(await prisma.storyFact.count({ where: { id: valley } }), 0)
    assert.deepEqual(
        (await prisma.storyFactEvidence.findMany({ where: { episodeId: second.episodeId } })).map((row) => row.factId).sort(),
        [left, west].sort(),
    )
    assert.equal((await fact(home, prisma)).closedByEpisodeId, second.episodeId)

    // Without carryOver the same rewording leaves what is not passed again without a source.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '洛海瑶前往北石谷。' } })
    const third = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [{ factId: west }] })
    assert.deepEqual([third.carriedFactIds, third.lostSourceFactIds, third.reopenedFactIds], [[], [left], [home]])
})

test('facts by source: everything read from it, whenever it holds, unsourced too', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { home, valley, left, first } = await syncedValley(prisma, ids)
    const bySource = async (episodeId: string, extra: { atMomentId?: string } = {}) =>
        (await queryStoryFacts(prisma, { ...scope, episodeId, ...extra })).facts.map((item) => item.id).sort()

    assert.deepEqual(await bySource(first.episodeId), [valley, left].sort())
    // The manual source's fact has ended (at 丙) and is still listed.
    const manualSource = (await prisma.storyFactEvidence.findFirstOrThrow({ where: { factId: home } })).episodeId
    assert.deepEqual(await bySource(manualSource), [home])
    assert.deepEqual(await bySource(first.episodeId, { atMomentId: ids.丙 }), [valley, left].sort())
    assert.deepEqual(await bySource(first.episodeId, { atMomentId: ids.乙 }), [])

    // After a rewording without carryOver the old source's facts have none, and are still found through it.
    await prisma.chapter.update({ where: { id: 'c2' }, data: { summary: '另写。' } })
    await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [] })
    const old = await queryStoryFacts(prisma, { ...scope, episodeId: first.episodeId })
    assert.deepEqual(old.facts.map((item) => [item.id, item.sourced]).sort(), [[valley, false], [left, false]].sort())

    await assert.rejects(queryStoryFacts(prisma, { ...scope, episodeId: 'nope' }), /Story source nope was not found in this novel/)
    await prisma.novel.create({ data: { id: 'other', title: '别的书', ownerId: 'owner' } })
    const foreign = await prisma.storyEpisode.create({ data: { novelId: 'other', sourceKind: 'MANUAL', content: 'x', contentHash: 'x' } })
    await assert.rejects(queryStoryFacts(prisma, { ...scope, episodeId: foreign.id }), /was not found in this novel/)
})

test('retracting what the author said reopens what it ended and reports what lost its source', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const chapter = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '洛海瑶住在草药堂。', validFromMomentId: ids.甲 }],
    })
    const [home] = chapter.attachedFactIds
    const manual = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '作者：洛海瑶在丙身亡。',
        facts: [{ subjectEntityId: ids.hero, category: 'CONDITION', objectValue: '身亡', factText: '洛海瑶身亡。', validFromMomentId: ids.丙 }],
        closeFacts: [{ factId: home, validToMomentId: ids.丙 }],
    })
    const [dead] = manual.attachedFactIds
    const retracted = await retractManualStoryEpisode(prisma, { ...scope, episodeId: manual.episodeId })
    assert.deepEqual(retracted, { episodeId: manual.episodeId, reopenedFactIds: [home], lostSourceFactIds: [dead] })
    assert.equal((await fact(home, prisma)).validToMomentId, null)
    await assert.rejects(retractManualStoryEpisode(prisma, { ...scope, episodeId: manual.episodeId }), /Active manual story episode not found/)
    await assert.rejects(retractManualStoryEpisode(prisma, { ...scope, episodeId: chapter.episodeId }), /Active manual story episode not found/)

    // An end set by an edit is the author's: no retraction undoes it.
    const closedByHand = await assertManualStoryEpisode(prisma, { ...scope, content: '另一次', facts: [{ factId: home }] })
    await editStoryFacts(prisma, { ...scope, edits: [{ factId: home, validToMomentId: ids.丁 }] })
    await retractManualStoryEpisode(prisma, { ...scope, episodeId: closedByHand.episodeId })
    assert.equal((await fact(home, prisma)).validToMomentId, ids.丁)
})

test('editing facts: a refused edit says why and changes nothing, EVENT loses its end, null clears, names resolve', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [
            { subjectEntityId: ids.hero, category: 'OTHER', factText: '洛海瑶击退两名大汉。', validFromMomentId: ids.乙 },
            { subjectEntityId: ids.hero, category: 'RELATION', object: '魏无极', objectKind: 'CHARACTER', objectValue: '师徒', factText: '洛海瑶拜魏无极为师。' },
        ],
    })
    const [fight, teacher] = written.attachedFactIds
    await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [], closeFacts: [{ factId: fight, validToMomentId: ids.丁 }] })
    // A value stored before the limit existed is kept as long as nobody writes it.
    await prisma.storyFact.update({ where: { id: teacher }, data: { objectValue: '一个远远超过三十个字的旧字面值，它是迁移之前由模型写进账本里的整句话。' } })

    /** The one edit is refused with this text. */
    const refused = async (edit: Parameters<typeof editStoryFacts>[1]['edits'][number], reason: RegExp) => {
        const result = await editStoryFacts(prisma, { ...scope, edits: [edit] })
        assert.deepEqual([result.editedFactIds, result.createdEntities, result.failed.map(({ index }) => index)], [[], [], [0]])
        assert.match(result.failed[0].error, reason)
    }
    await refused({ factId: fight, category: 'EVENT', validToMomentId: ids.丁 }, /^An EVENT happens at validFromMomentId and has no validToMomentId/)
    await refused({ factId: teacher, validFromMomentId: ids.丁, validToMomentId: ids.甲 }, /^validToMomentId must come after validFromMomentId/)
    await refused({ factId: fight }, /changes nothing/)
    await refused({ factId: 'nope', factText: 'a' }, /^factId: story fact nope was not found/)
    await refused({ factId: fight, subjectEntityId: 'nobody' }, /^subjectEntityId: story entity nobody was not found/)
    await refused({ factId: fight, validFromMomentId: 'never' }, /^validFromMomentId: story moment never was not found/)
    await refused({ factId: fight, category: 'UNCATEGORIZED' as never }, /^category must be one of/)
    await refused({ factId: fight, subject: '海', subjectEntityId: ids.hero }, /not both/)
    await refused({ factId: fight, subject: '海' }, /^subject: no entity is named "海"\. Pass subjectEntityId for one of these: .*洛海瑶/)
    assert.equal((await fact(fight, prisma)).factText, '洛海瑶击退两名大汉。')

    const edited = await editStoryFacts(prisma, {
        ...scope,
        edits: [
            { factId: fight, category: 'EVENT' },
            { factId: teacher, factText: '洛海瑶拜师于魏无极。', object: null, subject: '林叔', subjectKind: 'CHARACTER' },
        ],
    })
    const fought = await fact(fight, prisma)
    assert.deepEqual([fought.category, fought.validToMomentId, fought.closedByEpisodeId], ['EVENT', null, null])
    assert.deepEqual([edited.editedFactIds, edited.failed], [[fight, teacher], []])
    assert.deepEqual(edited.createdEntities.map((entity) => entity.name), ['林叔'])
    const taught = await fact(teacher, prisma)
    assert.deepEqual([taught.subjectEntityId, taught.objectEntityId, taught.factText], [edited.createdEntities[0].id, null, '洛海瑶拜师于魏无极。'])
    assert.match(taught.objectValue!, /^一个远远超过/)

    await refused({ factId: teacher, objectValue: '一个远远超过三十个字的新字面值，它是这次编辑想要写进账本里的整句话。' }, /at most 30 characters/)
    await editStoryFacts(prisma, { ...scope, edits: [{ factId: teacher, objectValue: null, objectEntityId: ids.hero }] })
    assert.deepEqual(await fact(teacher, prisma).then((row) => [row.objectValue, row.objectEntityId]), [null, ids.hero])

    // The author's sentence keeps its punctuation.
    await editStoryFacts(prisma, { ...scope, edits: [{ factId: teacher, factText: '  林叔，与洛海瑶（同门）。 ' }] })
    assert.equal((await fact(teacher, prisma)).factText, '林叔，与洛海瑶（同门）。')
    const snapshotFact = await readStoryStateFact(prisma, { ...scope, factId: teacher })
    assert.deepEqual(snapshotFact?.sourceIds, [written.episodeId])
})

test('edits of one call stand alone: the good ones are saved, and a refused one leaves no entity behind', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: ['一', '二', '三', '四', '五'].map((factText) => ({ subjectEntityId: ids.hero, category: 'OTHER' as const, factText })),
    })
    const [one, two, three, four, five] = written.attachedFactIds
    const result = await editStoryFacts(prisma, {
        ...scope,
        edits: [
            // The subject alone would create 幽灵; the object fails, so nothing is created.
            { factId: one, subject: '幽灵', subjectKind: 'CHARACTER', object: '无人' },
            // What a refused edit would have created is not there for the next one either.
            { factId: two, subject: '幽灵' },
            { factId: three, subject: '魏无极', subjectKind: 'CHARACTER', object: '魏无极', factText: '三改' },
            { factId: four, object: '魏 无极' },
            { factId: 'nope', factText: 'x' },
            { factId: three, factText: '三又改' },
            { factId: five, category: 'EVENT' },
        ],
    })
    assert.deepEqual(result.editedFactIds, [three, four, five])
    assert.deepEqual(result.createdEntities.map((entity) => entity.name), ['魏无极'])
    assert.deepEqual(result.failed.map(({ index }) => index), [0, 1, 4, 5])
    const reasons = [/^object: no entity is named "无人"/, /^subject: no entity is named "幽灵"/, /^factId: story fact nope was not found/, /^factId: an earlier edit of this call already changes this fact/]
    result.failed.forEach(({ error }, index) => assert.match(error, reasons[index]))
    assert.deepEqual((await prisma.storyEntity.findMany({ orderBy: { createdAt: 'asc' } })).map((entity) => entity.name), ['洛海瑶', '魏无极'])
    const master = result.createdEntities[0].id
    const [first, , third, fourth] = await Promise.all([one, two, three, four].map((id) => fact(id, prisma)))
    assert.deepEqual([first.subjectEntityId, first.factText], [ids.hero, '一'])
    assert.deepEqual([third.subjectEntityId, third.objectEntityId, third.factText], [master, master, '三改'])
    assert.equal(fourth.objectEntityId, master)
    // What is searched follows the edit.
    const searched = await prisma.storyRetrievalIndex.findMany({ where: { sourceKind: 'FACT', sourceId: { in: [one, three] } } })
    assert.deepEqual(new Map(searched.map((row) => [row.sourceId, row.searchText.includes('三改')])), new Map([[one, false], [three, true]]))
})

test('an error while the edits are written undoes the whole call', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: ['一', '二'].map((factText) => ({ subjectEntityId: ids.hero, category: 'OTHER' as const, factText })),
    })
    const [one, two] = written.attachedFactIds
    await prisma.$executeRawUnsafe("CREATE TRIGGER refuse BEFORE UPDATE ON StoryFact WHEN NEW.factText = '坏' BEGIN SELECT RAISE(ABORT, 'refused'); END")
    await assert.rejects(editStoryFacts(prisma, { ...scope, edits: [{ factId: one, factText: '好', subject: '幽灵', subjectKind: 'CHARACTER' }, { factId: two, factText: '坏' }] }))
    assert.equal((await fact(one, prisma)).factText, '一')
    assert.equal(await prisma.storyEntity.count(), 1)
})

test('deleting facts takes their links; an unknown id deletes nothing', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const written = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [
            { subjectEntityId: ids.hero, category: 'OTHER', factText: '一' },
            { subjectEntityId: ids.hero, category: 'OTHER', factText: '二' },
        ],
    })
    const [one, two] = written.attachedFactIds
    await assert.rejects(deleteStoryFacts(prisma, { ...scope, factIds: [one, 'nope'] }), /Story fact nope was not found in this novel\. Nothing was deleted/)
    assert.equal(await prisma.storyFact.count(), 2)
    assert.deepEqual(await deleteStoryFacts(prisma, { ...scope, factIds: [one] }), { deletedFactIds: [one] })
    assert.deepEqual((await prisma.storyFactEvidence.findMany()).map((row) => row.factId), [two])
})

test('an entity goes with its unsourced facts, but not while a sourced fact or a term holds it', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { entity: ghost } = await upsertStoryEntity(prisma, { ...scope, name: '幽灵', kind: 'CHARACTER' })
    const manual = await assertManualStoryEpisode(prisma, {
        ...scope,
        content: '幽灵出现。',
        facts: [
            { subjectEntityId: ghost.id, category: 'LOCATION', factText: '幽灵在古井。' },
            { subjectEntityId: ids.hero, category: 'KNOWLEDGE', objectEntityId: ghost.id, factText: '洛海瑶知道幽灵。' },
        ],
    })
    await assert.rejects(deleteStoryEntity(prisma, { ...scope, entityId: ghost.id }), /still has 2 fact\(s\) with a source and cannot be deleted/)
    await retractManualStoryEpisode(prisma, { ...scope, episodeId: manual.episodeId })
    assert.deepEqual(await deleteStoryEntity(prisma, { ...scope, entityId: ghost.id }), { id: ghost.id, deletedFactIds: manual.attachedFactIds })
    assert.equal(await prisma.storyFact.count(), 0)

    await prisma.novelTermState.create({ data: { novelId: 'novel', stateJson: JSON.stringify({ entries: [{ id: 't1', title: '洛海瑶' }] }) } })
    await upsertStoryEntity(prisma, { ...scope, entityId: ids.hero, termId: 't1' })
    await assert.rejects(deleteStoryEntity(prisma, { ...scope, entityId: ids.hero }), /Unbind the Term/)
})

test('upserting an entity changes only what is passed, and finds it by name or alias', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { entity: found, created } = await upsertStoryEntity(prisma, { ...scope, name: '海瑶', summary: '洛家遗孤' })
    assert.deepEqual([found.id, created], [ids.hero, false])
    assert.equal((await upsertStoryEntity(prisma, { ...scope, name: '林叔', kind: 'CHARACTER' })).created, true)
    assert.deepEqual([found.name, found.kind, found.summary], ['洛海瑶', 'CHARACTER', '洛家遗孤'])

    const { entity: renamed } = await upsertStoryEntity(prisma, { ...scope, entityId: ids.hero, aliases: { add: ['小瑶', '洛海瑶'], remove: ['海 瑶', '没有的'] } })
    assert.deepEqual([renamed.name, renamed.summary, renamed.aliases.map((alias) => alias.alias)], ['洛海瑶', '洛家遗孤', ['小瑶']])
    await assert.rejects(upsertStoryEntity(prisma, { ...scope, entityId: ids.hero }), /Pass what to change/)
    await assert.rejects(upsertStoryEntity(prisma, { ...scope, name: '无名' }), /No entity is named "无名"\. Pass kind to create it/)
    await assert.rejects(upsertStoryEntity(prisma, { ...scope, entityId: ids.hero, aliases: { add: ['甲'], remove: ['甲'] } }), /both added and removed/)
    await assert.rejects(upsertStoryEntity(prisma, { ...scope, entityId: ids.hero, termId: 'missing' }), /term was not found/)
})

test('merging collapses identical facts into one with both sources, and keeps the name as an alias', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const { entity: twin } = await upsertStoryEntity(prisma, { ...scope, name: '洛姑娘', kind: 'CHARACTER', aliases: { add: ['海瑶姐'] } })
    const one = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c1', facts: [{ subjectEntityId: ids.hero, category: 'TRAIT', factText: '她怕冷。' }] })
    const two = await syncChapterStoryEpisode(prisma, { ...scope, chapterId: 'c2', facts: [{ subjectEntityId: twin.id, category: 'TRAIT', factText: '她怕冷。' }] })
    const merged = await mergeStoryEntities(prisma, { ...scope, fromEntityId: twin.id, intoEntityId: ids.hero })
    assert.deepEqual(merged.aliases.map((alias) => alias.alias).sort(), ['海瑶', '海瑶姐', '洛姑娘'].sort())
    const facts = await prisma.storyFact.findMany({ include: { evidence: true } })
    assert.equal(facts.length, 1)
    assert.equal(facts[0].id, one.attachedFactIds[0])
    assert.deepEqual(facts[0].evidence.map((row) => row.episodeId).sort(), [one.episodeId, two.episodeId].sort())
})

test('the default query is what holds now; moments, events, ended and unsourced facts are asked for', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const synced = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        facts: [
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '在草药堂。', validFromMomentId: ids.甲, validToMomentId: ids.丙 },
            { subjectEntityId: ids.hero, category: 'LOCATION', factText: '在东石谷。', validFromMomentId: ids.丙 },
            { subjectEntityId: ids.hero, category: 'EVENT', factText: '离开草药堂。', validFromMomentId: ids.丙 },
            { subjectEntityId: ids.hero, category: 'EVENT', factText: '拜师。', validFromMomentId: ids.甲 },
            { subjectEntityId: ids.hero, category: 'INTENT', factText: '想去武陵城。', validFromMomentId: ids.丁 },
        ],
    })
    const [herbs, valley, leave, apprentice, wuling] = synced.attachedFactIds
    const manual = await assertManualStoryEpisode(prisma, { ...scope, content: 'x', facts: [{ subjectEntityId: ids.hero, category: 'TRAIT', factText: '怕冷。' }] })
    await retractManualStoryEpisode(prisma, { ...scope, episodeId: manual.episodeId })
    const [cold] = manual.attachedFactIds
    const query = async (options: Omit<Parameters<typeof queryStoryFacts>[1], 'ownerId' | 'novelId'>) => {
        const result = await queryStoryFacts(prisma, { ...scope, ...options })
        return { ids: result.facts.map((item) => item.id).sort(), total: result.total }
    }
    const sorted = (...values: string[]) => values.sort()

    assert.deepEqual(await query({}), { ids: sorted(valley, wuling), total: 2 })
    assert.deepEqual(await query({ category: 'EVENT' }), { ids: sorted(leave, apprentice), total: 2 })
    assert.deepEqual(await query({ atMomentId: ids.乙 }), { ids: sorted(herbs), total: 1 })
    // At 丙 the herb shop has ended, the valley starts and she leaves.
    assert.deepEqual(await query({ atMomentId: ids.丙 }), { ids: sorted(valley, leave), total: 2 })
    assert.deepEqual(await query({ atMomentId: ids.甲, category: 'EVENT' }), { ids: [apprentice], total: 1 })
    assert.deepEqual(await query({ includeEnded: true }), { ids: sorted(herbs, valley, leave, apprentice, wuling), total: 5 })
    assert.deepEqual(await query({ includeEnded: true, includeUnsourced: true }), { ids: sorted(herbs, valley, leave, apprentice, wuling, cold), total: 6 })
    const unsourced = await queryStoryFacts(prisma, { ...scope, includeUnsourced: true, category: 'TRAIT' })
    assert.deepEqual(unsourced.facts.map((item) => [item.id, item.sourced, item.stale]), [[cold, false, false]])

    // Newest first, cut to the limit, with the total before the cut.
    const limited = await queryStoryFacts(prisma, { ...scope, includeEnded: true, limit: 2 })
    assert.equal(limited.total, 5)
    assert.equal(limited.facts.length, 2)

    // The summary changes: every fact of the chapter is stale until it is synced again.
    await prisma.chapter.update({ where: { id: 'c1' }, data: { summary: '洛海瑶改了主意。' } })
    assert.ok((await queryStoryFacts(prisma, scope)).facts.every((item) => item.stale && item.sourced))
})

test('the snapshot sends what counts, numbered chapters and the pending list', async (t) => {
    const { prisma, ids } = await openLedger(t)
    const c1 = await syncChapterStoryEpisode(prisma, {
        ...scope,
        chapterId: 'c1',
        referenceMomentId: ids.甲,
        facts: [{ subjectEntityId: ids.hero, category: 'LOCATION', factText: '在草药堂。' }],
    })
    await prisma.storyMoment.update({ where: { id: ids.乙 }, data: { sourceChapterId: 'c3' } })
    const manual = await assertManualStoryEpisode(prisma, { ...scope, content: 'x', facts: [{ subjectEntityId: ids.hero, category: 'TRAIT', factText: '怕冷。' }] })
    await retractManualStoryEpisode(prisma, { ...scope, episodeId: manual.episodeId })
    // Only a migration writes UNCATEGORIZED, and duplicates come from older ledgers.
    await prisma.storyFact.create({ data: { novelId: 'novel', subjectEntityId: ids.hero, category: 'UNCATEGORIZED', factText: '旧事实。' } })
    const twin = await prisma.storyEntity.create({ data: { novelId: 'novel', name: '海瑶', normalizedName: '海瑶', kind: 'CHARACTER' } })
    await prisma.chapter.update({ where: { id: 'c1' }, data: { summary: '洛海瑶离开了草药堂。' } })

    const snapshot = await getStoryStateSnapshot(prisma, scope)
    assert.deepEqual(snapshot.moments.map((moment) => [moment.label, moment.storyOrder, moment.sourceChapter]), [
        ['甲', 0, null], ['乙', 1, { id: 'c3', title: '新卷', number: 3 }], ['丙', 2, null], ['丁', 3, null],
    ])
    assert.deepEqual(snapshot.sources.map((source) => ({ ...source, createdAt: undefined })), [{
        id: c1.episodeId, kind: 'CHAPTER_SUMMARY', chapter: { id: 'c1', title: '雨夜', number: 1 }, content: '洛海瑶在草药堂。',
        referenceMomentId: ids.甲, syncStatus: 'outdated', createdAt: undefined,
    }])
    const byText = Object.fromEntries(snapshot.facts.map((item) => [item.factText, item]))
    assert.deepEqual([byText['在草药堂。'].sourceIds, byText['在草药堂。'].stale], [[c1.episodeId], true])
    assert.deepEqual([byText['怕冷。'].sourceIds, byText['怕冷。'].stale], [[], false])
    assert.equal(byText['旧事实。'].category, 'UNCATEGORIZED')
    assert.deepEqual(snapshot.entities.find((entity) => entity.id === ids.hero)?.aliases.map((alias) => alias.alias), ['海瑶'])
    assert.deepEqual(snapshot.pending, {
        outdatedSources: [{ sourceId: c1.episodeId, chapter: { id: 'c1', title: '雨夜', number: 1 }, syncStatus: 'outdated' }],
        chapters: { withSummary: 2, recorded: 1 },
        unsourcedFactCount: 2,
        uncategorizedFactCount: 1,
        // In the order the entities are listed: by kind, then name.
        duplicateEntityGroups: [[ids.hero, twin.id]],
        embedding: null,
    })

    const pending = await getStoryStatePending(prisma, scope)
    assert.deepEqual(pending.outdatedSources.map(({ content, chapterSummary, referenceMomentId, factCount }) => ({ content, chapterSummary, referenceMomentId, factCount })), [
        { content: '洛海瑶在草药堂。', chapterSummary: '洛海瑶离开了草药堂。', referenceMomentId: ids.甲, factCount: 1 },
    ])
    // c3's summary is blank: only c2 waits to be read.
    assert.deepEqual(pending.unrecordedChapters, [{ id: 'c2', title: '出谷', number: 2 }])
    const cold = pending.unsourcedFacts.find((item) => item.factText === '怕冷。')
    assert.deepEqual(cold?.formerSources, [{ sourceId: manual.episodeId, kind: 'MANUAL', chapter: null }])
    assert.deepEqual(pending.duplicateEntities.flat().map((entity) => [entity.name, entity.factCount]).sort(), [['洛海瑶', 3], ['海瑶', 0]].sort())
    await assert.rejects(getStoryStateSnapshot(prisma, { ownerId: 'stranger', novelId: 'novel' }), /Novel not found/)
})
