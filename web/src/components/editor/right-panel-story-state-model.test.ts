import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import en from '@/messages/en.json'
import zh from '@/messages/zh.json'
import {
    STORY_ENTITY_KINDS,
    STORY_FACT_CATEGORIES,
    UNCATEGORIZED_STORY_FACT,
    type StoredStoryFactCategory,
    type StoryStateEntity,
    type StoryStateFact,
    type StoryStatePending,
    type StoryStateSnapshot,
} from '@/lib/story-state-model'
import {
    STORY_REPAIR_SKILL,
    indexStoryState,
    splitStoryHighlight,
    stepStoryMoment,
    storyAgentRequest,
    storyEntityCard,
    storyEntityCurrentCount,
    storyEntityGroups,
    storyFactInterval,
    storyPendingBadge,
    storyPendingItems,
    storyTimeline,
    type StoryEntityCard,
} from './right-panel-story-state-model'

// A small ledger in the shape of the real one: a heroine who moves, owns a sword, has a master, and a
// few facts in every condition the card must handle.

function entity(id: string, name: string, kind: string, aliases: string[] = [], summary: string | null = null): StoryStateEntity {
    return { id, name, kind, summary, termId: null, aliases: aliases.map((alias, i) => ({ id: `${id}-a${i}`, alias })) }
}

function fact(
    id: string,
    subjectEntityId: string,
    category: StoredStoryFactCategory,
    factText: string,
    options: Partial<Omit<StoryStateFact, 'id' | 'subjectEntityId' | 'category' | 'factText'>> = {},
): StoryStateFact {
    return {
        id,
        subjectEntityId,
        category,
        factText,
        objectEntityId: null,
        objectValue: null,
        validFromMomentId: null,
        validToMomentId: null,
        sourceIds: ['s1'],
        stale: false,
        ...options,
    }
}

const emptyPending: StoryStatePending = {
    outdatedSources: [],
    chapters: { withSummary: 0, recorded: 0 },
    unsourcedFactCount: 0,
    uncategorizedFactCount: 0,
    duplicateEntityGroups: [],
    embedding: null,
}

function snapshot(overrides: Partial<StoryStateSnapshot> = {}): StoryStateSnapshot {
    const chapter1 = { id: 'c1', title: '雨夜', number: 1 }
    const chapter2 = { id: 'c2', title: '拜师', number: 2 }
    return {
        moments: [
            // Out of order on purpose: the index sorts by story order.
            { id: 'm3', label: '离乡', storyOrder: 2, sourceChapter: chapter2 },
            { id: 'm1', label: '灭门', storyOrder: 0, sourceChapter: chapter1 },
            { id: 'm4', label: '东石谷', storyOrder: 3, sourceChapter: null },
            { id: 'm2', label: '拜师', storyOrder: 1, sourceChapter: chapter2 },
        ],
        entities: [
            entity('sword', '锈剑', 'ITEM'),
            entity('hy', '洛海瑶', 'CHARACTER', ['海瑶'], '洛家遗孤'),
            entity('wwj', '魏无极', 'CHARACTER'),
            entity('herb', '南云乡草药堂', 'LOCATION'),
            entity('inn', '东石客栈', 'LOCATION'),
            entity('nobody', '路人', 'CHARACTER'),
        ],
        sources: [
            { id: 's1', kind: 'CHAPTER_SUMMARY', chapter: chapter1, content: '…', referenceMomentId: null, syncStatus: 'fresh', createdAt: '2026-12-01T00:00:00Z' },
            { id: 's2', kind: 'CHAPTER_SUMMARY', chapter: chapter2, content: '…', referenceMomentId: null, syncStatus: 'outdated', createdAt: '2026-12-01T00:00:00Z' },
            { id: 's3', kind: 'MANUAL', chapter: null, content: '师徒关系', referenceMomentId: null, syncStatus: 'fresh', createdAt: '2026-12-01T00:00:00Z' },
        ],
        facts: [
            fact('f1', 'hy', 'LOCATION', '洛海瑶住在南云乡草药堂。', { objectEntityId: 'herb', validFromMomentId: 'm1', validToMomentId: 'm3' }),
            fact('f2', 'hy', 'LOCATION', '洛海瑶入住东石客栈。', { objectEntityId: 'inn', validFromMomentId: 'm4' }),
            fact('f3', 'hy', 'POSSESSION', '洛海瑶得到锈剑。', { objectEntityId: 'sword', validFromMomentId: 'm2' }),
            fact('f4', 'hy', 'RELATION', '洛海瑶拜魏无极为师。', { objectEntityId: 'wwj', objectValue: '师徒', validFromMomentId: 'm2', sourceIds: ['s3'] }),
            fact('f5', 'hy', 'EVENT', '洛海瑶离开南云乡。', { validFromMomentId: 'm3' }),
            fact('f6', 'hy', 'CONDITION', '洛海瑶进入练气期。', { objectValue: '练气期', validFromMomentId: 'm3', sourceIds: ['s2'], stale: true }),
            fact('f7', 'hy', 'UNCATEGORIZED', '洛海瑶认为药堂后院适合练习清心剑诀。', { objectValue: '药堂后院适合练习清心剑诀并且不会被人发现' }),
            fact('f8', 'hy', 'KNOWLEDGE', '洛海瑶知道锈剑里有残魂。', { objectEntityId: 'sword', validFromMomentId: 'm2', sourceIds: [] }),
            fact('f9', 'wwj', 'LOCATION', '魏无极的残魂寄居在锈剑中。', { objectEntityId: 'sword', validFromMomentId: 'm2' }),
            fact('f10', 'wwj', 'EVENT', '魏无极收洛海瑶为徒。', { objectEntityId: 'hy', validFromMomentId: 'm2' }),
            fact('f11', 'hy', 'EVENT', '洛海瑶梦见丹炉。'),
        ],
        pending: emptyPending,
        ...overrides,
    }
}

const ids = (items: Array<{ entry: { fact: { id: string } } }>) => items.map((item) => item.entry.fact.id)
const rowKeys = (card: StoryEntityCard) => card.rows.map((row) => row.key)
const row = (card: StoryEntityCard, key: string) => card.rows.find((item) => item.key === key)

test('the card at now: one row per category that holds, events and ended states apart', () => {
    const index = indexStoryState(snapshot())
    const card = storyEntityCard(index, 'hy', null)

    assert.deepEqual(rowKeys(card), ['LOCATION', 'POSSESSION', 'CONDITION', 'RELATION', 'UNCATEGORIZED'])
    assert.deepEqual(ids(row(card, 'LOCATION')!.items), ['f2'])
    assert.deepEqual(row(card, 'LOCATION')!.items[0].label, { name: '东石客栈', value: null })
    assert.equal(row(card, 'LOCATION')!.display, 'place')
    assert.deepEqual(row(card, 'POSSESSION')!.items[0].label, { name: '锈剑', value: null })
    assert.equal(row(card, 'POSSESSION')!.display, 'chips')
    assert.deepEqual(row(card, 'RELATION')!.items[0].label, { name: '魏无极', value: '师徒' })
    assert.deepEqual(row(card, 'CONDITION')!.items[0].label, { name: null, value: '练气期' })
    // The unfiled are read by their sentence, whatever value they carry.
    assert.equal(row(card, 'UNCATEGORIZED')!.items[0].label, null)

    // Newest first; an event nobody placed in time comes last. Events where she is the object count too.
    assert.deepEqual(ids(card.events), ['f5', 'f10', 'f11'])
    assert.deepEqual(ids(card.ended), ['f1'])
    assert.equal(card.stateCount, 5)
    assert.equal(storyEntityCurrentCount(index, 'hy'), card.stateCount)
})

test('the card at an earlier moment shows what held then', () => {
    const index = indexStoryState(snapshot())
    const card = storyEntityCard(index, 'hy', 'm2')

    // At 拜师 she still lives at the herb hall; the inn and 练气期 come later.
    assert.deepEqual(rowKeys(card), ['LOCATION', 'POSSESSION', 'RELATION', 'UNCATEGORIZED'])
    assert.deepEqual(ids(row(card, 'LOCATION')!.items), ['f1'])
    assert.equal(row(card, 'POSSESSION')!.items[0].phase, 'starts')
    assert.equal(row(card, 'LOCATION')!.items[0].phase, 'holds')
    // 离乡 has not happened yet; the unplaced event counts as having happened.
    assert.deepEqual(ids(card.events), ['f10', 'f11'])
    assert.equal(card.events[0].phase, 'happens')
    assert.deepEqual(ids(card.ended), [])

    // At 离乡 the herb hall ends: it no longer holds, and is listed as ended there.
    const atLeaving = storyEntityCard(index, 'hy', 'm3')
    assert.deepEqual(ids(row(atLeaving, 'LOCATION')?.items ?? []), [])
    assert.deepEqual(ids(atLeaving.ended), ['f1'])
    assert.equal(atLeaving.ended[0].phase, 'ends')

    // A moment that is gone reads as now.
    assert.deepEqual(storyEntityCard(index, 'hy', 'gone'), storyEntityCard(index, 'hy', null))
})

test('facts where the entity is the object: relations from its side, the rest by sentence', () => {
    const index = indexStoryState(snapshot())

    const master = storyEntityCard(index, 'wwj', null)
    const relation = row(master, 'RELATION')!
    assert.deepEqual(ids(relation.items), ['f4'])
    assert.equal(relation.items[0].side, 'object')
    assert.equal(relation.items[0].other?.id, 'hy')
    assert.deepEqual(relation.items[0].label, { name: '洛海瑶', value: '师徒' })

    const sword = storyEntityCard(index, 'sword', null)
    assert.deepEqual(rowKeys(sword), ['INVOLVED'])
    assert.deepEqual(ids(row(sword, 'INVOLVED')!.items).sort(), ['f3', 'f9'])
    assert.ok(row(sword, 'INVOLVED')!.items.every((item) => item.label === null && item.side === 'object'))
    // f8 points at the sword too, but has no source.
    assert.equal(sword.unsourcedCount, 1)
})

test('events never hold, states never happen', () => {
    const index = indexStoryState(snapshot())
    for (const at of [null, 'm1', 'm2', 'm3', 'm4']) {
        const card = storyEntityCard(index, 'hy', at)
        for (const item of card.rows.flatMap((r) => r.items)) assert.equal(item.entry.event, false)
        for (const item of card.ended) assert.equal(item.entry.event, false)
        for (const item of card.events) assert.equal(item.entry.event, true)
    }
    assert.deepEqual(storyFactInterval(index.entryById.get('f5')!), { kind: 'at', at: '离乡' })
    assert.deepEqual(storyFactInterval(index.entryById.get('f11')!), { kind: 'atUnknown' })
    assert.deepEqual(storyFactInterval(index.entryById.get('f1')!), { kind: 'between', from: '灭门', to: '离乡' })
    assert.deepEqual(storyFactInterval(index.entryById.get('f2')!), { kind: 'since', from: '东石谷' })
    assert.deepEqual(storyFactInterval(index.entryById.get('f7')!), { kind: 'always' })
    const until = indexStoryState(snapshot({ facts: [fact('u', 'hy', 'CONDITION', '重伤', { validToMomentId: 'm2' })] }))
    assert.deepEqual(storyFactInterval(until.entryById.get('u')!), { kind: 'until', to: '拜师' })
})

test('unsourced facts are left off the card and counted; stale ones stay, marked', () => {
    const index = indexStoryState(snapshot())
    const unsourced = index.entryById.get('f8')!
    assert.equal(unsourced.sourced, false)
    assert.equal(unsourced.stale, false)
    const card = storyEntityCard(index, 'hy', null)
    assert.equal(card.rows.some((r) => r.key === 'KNOWLEDGE'), false)
    assert.equal(card.unsourcedCount, 1)

    const stale = row(card, 'CONDITION')!.items[0].entry
    assert.equal(stale.sourced, true)
    assert.equal(stale.stale, true)
    assert.deepEqual(stale.sources.map((source) => source.id), ['s2'])

    // A source that is not among the snapshot's sources does not count.
    const ghost = indexStoryState(snapshot({ facts: [fact('g', 'hy', 'LOCATION', '…', { sourceIds: ['gone'], stale: true })] }))
    assert.equal(ghost.entryById.get('g')!.sourced, false)
    assert.equal(ghost.entryById.get('g')!.stale, false)
})

test('a ledger where nothing is filed yet: one row of sentences, no empty rows', () => {
    const base = snapshot()
    const unfiled = snapshot({
        facts: base.facts.map((item) => (item.category === 'EVENT' ? item : { ...item, category: 'UNCATEGORIZED' as const })),
    })
    const index = indexStoryState(unfiled)

    const card = storyEntityCard(index, 'hy', null)
    assert.deepEqual(rowKeys(card), ['UNCATEGORIZED'])
    const sentences = row(card, 'UNCATEGORIZED')!
    assert.equal(sentences.display, 'sentences')
    assert.ok(sentences.items.every((item) => item.label === null))
    // Her own facts and the ones that point at her, newest first.
    assert.deepEqual(ids(sentences.items), ['f2', 'f6', 'f3', 'f4', 'f7'])

    // Seen from the master, the relation is unfiled too: it stays under 未分类.
    assert.deepEqual(rowKeys(storyEntityCard(index, 'wwj', null)), ['UNCATEGORIZED'])
})

test('pending: each item only when it has something, the badge counts kinds of problem', () => {
    const quiet = indexStoryState(snapshot())
    assert.deepEqual(storyPendingItems(quiet), [])
    assert.equal(storyPendingBadge(quiet.snapshot.pending), 0)

    const pending: StoryStatePending = {
        outdatedSources: [
            { sourceId: 's9', chapter: { id: 'c9', title: '九', number: 9 }, syncStatus: 'source_empty' },
            { sourceId: 's2', chapter: { id: 'c2', title: '拜师', number: 2 }, syncStatus: 'outdated' },
        ],
        chapters: { withSummary: 134, recorded: 13 },
        unsourcedFactCount: 1,
        uncategorizedFactCount: 216,
        duplicateEntityGroups: [['hy', 'nobody'], ['wwj', 'missing']],
        embedding: { missing: 120, failed: 5 },
    }
    const index = indexStoryState(snapshot({ pending }))
    const items = storyPendingItems(index)
    assert.deepEqual(items.map((item) => item.kind), ['outdated', 'unsourced', 'uncategorized', 'duplicates', 'embedding', 'backfill'])

    const outdated = items[0]
    assert.ok(outdated.kind === 'outdated')
    assert.deepEqual(outdated.sources.map((source) => source.chapter?.number), [2, 9])
    const unsourced = items[1]
    assert.ok(unsourced.kind === 'unsourced')
    assert.deepEqual(unsourced.facts.map((entry) => entry.fact.id), ['f8'])
    const duplicates = items[3]
    // A group with only one entity left in the snapshot is not a duplicate.
    assert.ok(duplicates.kind === 'duplicates')
    assert.equal(duplicates.count, 1)
    assert.deepEqual(duplicates.groups[0].map((item) => item.name), ['洛海瑶', '路人'])
    assert.deepEqual(items[4], { kind: 'embedding', count: 125, failed: 5 })
    assert.deepEqual(items[5], { kind: 'backfill', withSummary: 134, recorded: 13 })

    // Five kinds of problem; backfilling is a suggestion and not counted.
    assert.equal(storyPendingBadge(pending), 5)
    assert.equal(storyPendingBadge({ ...pending, embedding: null, duplicateEntityGroups: [] }), 3)

    // The backfill suggestion only once the ledger is in use.
    const unused = indexStoryState(snapshot({ facts: [], sources: [], pending: { ...emptyPending, chapters: { withSummary: 10, recorded: 0 } } }))
    assert.deepEqual(storyPendingItems(unused), [])
    // And never when everything with a summary is recorded.
    const done = indexStoryState(snapshot({ pending: { ...emptyPending, chapters: { withSummary: 13, recorded: 13 } } }))
    assert.deepEqual(storyPendingItems(done), [])
})

test('search finds entities by name, alias, summary and their sentences', () => {
    const index = indexStoryState(snapshot())
    const found = (query: string) => storyEntityGroups(index, query).flatMap((group) => group.items.map((item) => [item.entity.id, item.match?.field]))

    // By name, and by the sentences of everyone a sentence about him is about.
    assert.deepEqual(found('魏无极'), [['hy', 'fact'], ['wwj', 'name'], ['sword', 'fact']])
    assert.deepEqual(found(' 路人 '), [['nobody', 'name']])
    assert.deepEqual(found('遗孤'), [['hy', 'summary']])
    assert.deepEqual(found('残魂'), [['wwj', 'fact'], ['sword', 'fact']])
    assert.deepEqual(found('没有这个人'), [])

    const aliasOnly = indexStoryState(snapshot({ entities: [entity('hy', '洛海瑶', 'CHARACTER', ['小瑶'])] }))
    const match = storyEntityGroups(aliasOnly, '小瑶')[0].items[0].match
    assert.deepEqual(match, { field: 'alias', alias: '小瑶' })

    // An unsourced sentence is not on any card, so it does not make a match.
    assert.deepEqual(found('知道锈剑'), [])
})

test('the list of entities: people first, the best known first, counts of what holds now', () => {
    const index = indexStoryState(snapshot())
    const groups = storyEntityGroups(index, '')
    assert.deepEqual(groups.map((group) => group.kind), ['CHARACTER', 'LOCATION', 'ITEM'])
    assert.deepEqual(groups[0].items.map((item) => item.entity.id), ['hy', 'wwj', 'nobody'])
    for (const group of groups) {
        for (const item of group.items) {
            assert.equal(item.currentCount, storyEntityCard(index, item.entity.id, null).stateCount)
            assert.equal(item.match, null)
        }
    }
})

test('the timeline: what happens, starts and ends at each moment, and search over it', () => {
    const index = indexStoryState(snapshot())
    const timeline = storyTimeline(index, '')
    assert.deepEqual(timeline.map((moment) => [moment.moment.id, moment.number]), [['m1', 1], ['m2', 2], ['m3', 3], ['m4', 4]])

    const m2 = timeline[1]
    assert.deepEqual(m2.happens.map((entry) => entry.fact.id), ['f10'])
    // Unsourced f8 starts here too but is left out.
    assert.deepEqual(m2.starts.map((entry) => entry.fact.id).sort(), ['f3', 'f4', 'f9'])
    const m3 = timeline[2]
    assert.deepEqual(m3.happens.map((entry) => entry.fact.id), ['f5'])
    assert.deepEqual(m3.starts.map((entry) => entry.fact.id), ['f6'])
    assert.deepEqual(m3.ends.map((entry) => entry.fact.id), ['f1'])

    assert.deepEqual(storyTimeline(index, '拜师').map((moment) => moment.moment.id), ['m2'])
    const bySentence = storyTimeline(index, '草药堂')
    assert.deepEqual(bySentence.map((moment) => moment.moment.id), ['m1', 'm3'])
    assert.deepEqual(bySentence[0].matchedFacts.map((entry) => entry.fact.id), ['f1'])
})

test('stepping through time: now follows the last moment', () => {
    const index = indexStoryState(snapshot())
    assert.equal(stepStoryMoment(index, null, -1), 'm4')
    assert.equal(stepStoryMoment(index, null, 1), undefined)
    assert.equal(stepStoryMoment(index, 'm4', 1), null)
    assert.equal(stepStoryMoment(index, 'm2', -1), 'm1')
    assert.equal(stepStoryMoment(index, 'm1', -1), undefined)
    const empty = indexStoryState(snapshot({ moments: [] }))
    assert.equal(stepStoryMoment(empty, null, -1), undefined)
})

test('a request for the Agent starts with the skill only when the author has it on for conversations', () => {
    const request = '给剧情状态里还没分类的 216 条事实分类。'
    const skill = { name: STORY_REPAIR_SKILL, enabled: true, category: 'ai_chat' }
    assert.equal(storyAgentRequest([skill], STORY_REPAIR_SKILL, request), `/${STORY_REPAIR_SKILL} ${request}`)
    assert.equal(storyAgentRequest([{ ...skill, enabled: false }], STORY_REPAIR_SKILL, request), request)
    assert.equal(storyAgentRequest([{ ...skill, category: 'chapter_action' }], STORY_REPAIR_SKILL, request), request)
    assert.equal(storyAgentRequest([{ ...skill, name: '预设-修复过期来源' }], STORY_REPAIR_SKILL, request), request)
    assert.equal(storyAgentRequest(null, STORY_REPAIR_SKILL, request), request)
})

test('highlights cut a text where it matches, in any case', () => {
    assert.deepEqual(splitStoryHighlight('洛海瑶得到锈剑，锈剑有灵。', '锈剑'), [
        { text: '洛海瑶得到', match: false },
        { text: '锈剑', match: true },
        { text: '，', match: false },
        { text: '锈剑', match: true },
        { text: '有灵。', match: false },
    ])
    assert.deepEqual(splitStoryHighlight('Rusty Sword', 'sword'), [{ text: 'Rusty ', match: false }, { text: 'Sword', match: true }])
    assert.deepEqual(splitStoryHighlight('无关', ''), [{ text: '无关', match: false }])
})

test('the panel’s messages have the same keys in both languages', () => {
    const keys = (value: unknown, prefix = ''): string[] =>
        value && typeof value === 'object'
            ? Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key))
            : [prefix]
    const zhKeys = keys(zh.editor.infoPanel.storyState).sort()
    const enKeys = keys(en.editor.infoPanel.storyState).sort()
    assert.deepEqual(zhKeys, enKeys)
    assert.ok(zhKeys.length > 20)
})

test('every message the panel asks for exists in both languages', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const sources = readdirSync(dir)
        .filter((name) => name.startsWith('right-panel-story-state') && name.endsWith('.tsx'))
        .map((name) => readFileSync(path.join(dir, name), 'utf8'))
        .join('\n')
    const lookup = (root: unknown, key: string) =>
        key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), root)
    const leaf = (root: unknown, key: string) => typeof lookup(root, key) === 'string'

    // t('…') and t.rich('…') read editor.infoPanel.storyState; label maps hold such keys as values.
    const panelKeys = new Set([
        ...[...sources.matchAll(/\bt(?:\.rich)?\('([\w.]+)'/g)].map((match) => match[1]),
        ...[...sources.matchAll(/:\s*'((?:views|timeline)\.\w+)'/g)].map((match) => match[1]),
    ])
    // ts('…') reads editor.storyState, shared with the middle view.
    const sharedKeys = new Set([
        ...[...sources.matchAll(/\bts\('([\w.]+)'/g)].map((match) => match[1]),
        ...[...STORY_FACT_CATEGORIES, UNCATEGORIZED_STORY_FACT].flatMap((category) => [`categories.${category}`, `categoryRows.${category}`]),
        ...STORY_ENTITY_KINDS.map((kind) => `kinds.${kind}`),
    ])
    assert.ok(panelKeys.size > 60)
    for (const [name, messages] of [['zh', zh], ['en', en]] as const) {
        for (const key of panelKeys) assert.ok(leaf(messages.editor.infoPanel.storyState, key), `${name}: editor.infoPanel.storyState.${key}`)
        for (const key of sharedKeys) assert.ok(leaf(messages.editor.storyState, key), `${name}: editor.storyState.${key}`)
    }
})
