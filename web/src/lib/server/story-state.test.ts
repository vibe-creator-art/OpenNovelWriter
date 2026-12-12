// The parts of story-state.ts that need no database: names, hashes, sources, the Agent's shapes, the chapter
// delete step on a recording stand-in, and the checks made before anything is read. The behaviour against a
// real database is in story-state-ledger.test.ts.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@/generated/prisma/client'
import { slimStoryEntity, slimStoryFact } from './story-shapes'
import {
    MAX_STORY_FACT_BATCH,
    createStoryMoment,
    deactivateStoryEpisodesForChapter,
    deleteStoryFacts,
    editStoryFacts,
    editStoryMoment,
    hashStoryContent,
    isSourcedStoryFact,
    isStaleStoryFact,
    normalizeStoryName,
    storyEpisodeSyncStatus,
} from './story-state'

const scope = { ownerId: 'owner-1', novelId: 'novel-1' }
/** Throws on any use: these calls must fail before they reach the database. */
const noDatabase = new Proxy({}, { get: (_target, key) => { throw new Error(`database used: ${String(key)}`) } }) as PrismaClient

test('normalizes story names and hashes equivalent normalized content consistently', () => {
    assert.equal(normalizeStoryName(' 奥西利亚·312 年 '), '奥西利亚312年')
    assert.equal(hashStoryContent('  洛海瑶归来  '), hashStoryContent('洛海瑶归来'))
    assert.equal(hashStoryContent('Ａ'), hashStoryContent('A'))
})

test('derives a source\'s syncStatus from its chapter summary, and inactive from inactiveAt alone', () => {
    const hash = hashStoryContent('林晚秋夺剑')
    const status = (sourceKind: string, inactiveAt: Date | null, sourceChapterSummary: string) =>
        storyEpisodeSyncStatus({ sourceKind, inactiveAt, contentHash: hash, sourceChapterSummary })
    assert.equal(status('CHAPTER_SUMMARY', null, '林晚秋夺剑'), 'fresh')
    assert.equal(status('CHAPTER_SUMMARY', null, '林晚秋夺剑，夜雨'), 'outdated')
    assert.equal(status('CHAPTER_SUMMARY', null, '   '), 'source_empty')
    assert.equal(status('CHAPTER_SUMMARY', new Date(), '林晚秋夺剑，夜雨'), 'inactive')
    assert.equal(status('MANUAL', null, 'unrelated'), 'fresh')
})

test('a fact is sourced while a source counts, and stale when every source that counts has drifted', () => {
    const fresh = { episode: { inactiveAt: null, syncStatus: 'fresh' as const } }
    const outdated = { episode: { inactiveAt: null, syncStatus: 'outdated' as const } }
    const empty = { episode: { inactiveAt: null, syncStatus: 'source_empty' as const } }
    const inactive = { episode: { inactiveAt: new Date(), syncStatus: 'inactive' as const } }

    assert.equal(isSourcedStoryFact({ evidence: [fresh] }), true)
    assert.equal(isSourcedStoryFact({ evidence: [inactive] }), false)
    assert.equal(isSourcedStoryFact({ evidence: [] }), false)
    assert.equal(isStaleStoryFact({ evidence: [outdated] }), true)
    assert.equal(isStaleStoryFact({ evidence: [outdated, empty, inactive] }), true)
    assert.equal(isStaleStoryFact({ evidence: [outdated, fresh] }), false)
    assert.equal(isStaleStoryFact({ evidence: [inactive] }), false)
})

test('the Agent\'s fact shape names the object and value only when there are, and marks unsourced and stale facts', () => {
    const base = {
        id: 'f1',
        category: 'RELATION',
        subjectEntityId: 'e1',
        subjectEntity: { name: '洛海瑶' },
        objectEntityId: 'e2',
        objectEntity: { name: '魏无极' },
        objectValue: '师徒',
        factText: '洛海瑶拜魏无极为师。',
        validFromMoment: { id: 'm1', label: '994 年', storyOrder: 3 },
        validToMoment: null,
        evidence: [
            { episode: { id: 'ep1', inactiveAt: null, syncStatus: 'fresh' as const } },
            { episode: { id: 'ep0', inactiveAt: new Date() } },
        ],
    }
    assert.deepEqual(slimStoryFact(base), {
        id: 'f1', category: 'RELATION', subjectEntityId: 'e1', subject: '洛海瑶', objectEntityId: 'e2', object: '魏无极', value: '师徒',
        factText: '洛海瑶拜魏无极为师。', validFrom: { id: 'm1', label: '994 年' }, validTo: null, episodeIds: ['ep1'],
    })
    assert.deepEqual(slimStoryFact({ ...base, objectEntityId: null, objectEntity: null, objectValue: null, evidence: [{ episode: { id: 'ep0', inactiveAt: new Date() } }] }), {
        id: 'f1', category: 'RELATION', subjectEntityId: 'e1', subject: '洛海瑶', factText: '洛海瑶拜魏无极为师。',
        validFrom: { id: 'm1', label: '994 年' }, validTo: null, episodeIds: [], unsourced: true,
    })
    assert.equal(slimStoryFact({ ...base, evidence: [{ episode: { id: 'ep1', inactiveAt: null, syncStatus: 'outdated' as const } }] }).stale, true)
    assert.deepEqual(slimStoryEntity({ id: 'e1', name: '洛海瑶', kind: 'CHARACTER', summary: null, termId: null, aliases: [{ alias: '海瑶' }] }), {
        id: 'e1', name: '洛海瑶', kind: 'CHARACTER', aliases: ['海瑶'],
    })
})

test('deleting a chapter retires its active summary sources and reopens what they ended', async () => {
    const calls: Array<[string, unknown]> = []
    const tx = {
        storyEpisode: {
            findMany: async (query: unknown) => { calls.push(['episodes', query]); return [{ id: 'ep1' }] },
            updateMany: async (query: unknown) => { calls.push(['retire', query]); return { count: 1 } },
        },
        storyFact: {
            findMany: async (query: unknown) => { calls.push(['closed', query]); return [{ id: 'f1' }, { id: 'f2' }] },
            updateMany: async (query: unknown) => { calls.push(['reopen', query]); return { count: 2 } },
        },
    }
    assert.deepEqual(await deactivateStoryEpisodesForChapter(tx as never, 'chapter-1'), { episodeIds: ['ep1'], reopenedFactIds: ['f1', 'f2'] })
    assert.deepEqual(calls.map(([name]) => name), ['episodes', 'retire', 'closed', 'reopen'])
    assert.deepEqual((calls[0][1] as { where: unknown }).where, { sourceChapterId: 'chapter-1', sourceKind: 'CHAPTER_SUMMARY', inactiveAt: null })
    const retire = calls[1][1] as { where: unknown; data: { inactiveAt: unknown; inactiveReason: string } }
    assert.deepEqual(retire.where, { id: { in: ['ep1'] } })
    assert.ok(retire.data.inactiveAt instanceof Date)
    assert.equal(retire.data.inactiveReason, 'SOURCE_DELETED')
    assert.deepEqual(calls[3][1], { where: { id: { in: ['f1', 'f2'] } }, data: { validToMomentId: null, closedByEpisodeId: null } })

    const quiet = { storyEpisode: { findMany: async () => [] } }
    assert.deepEqual(await deactivateStoryEpisodesForChapter(quiet as never, 'chapter-2'), { episodeIds: [], reopenedFactIds: [] })
})

test('malformed requests are refused before the database is read', async () => {
    await assert.rejects(createStoryMoment(noDatabase, { ...scope, label: '  ' }), /label is required/)
    await assert.rejects(createStoryMoment(noDatabase, { ...scope, label: '甲', afterMomentId: 'm1', atStart: true }), /not both/)
    await assert.rejects(editStoryMoment(noDatabase, { ...scope, momentId: 'm1', afterMomentId: 'm1' }), /cannot move after itself/)
    await assert.rejects(editStoryFacts(noDatabase, { ...scope, edits: [] }), /at least one edit/)
    const many = Array.from({ length: MAX_STORY_FACT_BATCH + 1 }, (_, index) => ({ factId: `f${index}`, factText: 'x' }))
    await assert.rejects(editStoryFacts(noDatabase, { ...scope, edits: many }), /at most 100 edits/)
    await assert.rejects(deleteStoryFacts(noDatabase, { ...scope, factIds: ['f1', 'f1'] }), /factIds names f1 more than once/)
    await assert.rejects(deleteStoryFacts(noDatabase, { ...scope, factIds: many.map((edit) => edit.factId) }), /at most 100 fact ids/)
})
