// What the right panel's Story State tab shows, worked out from one snapshot: an entity's card at a
// moment, the timeline, the pending list and search. Plain data in, plain data out, so it can be
// tested without a browser. Every "does it hold at this moment" goes through `storyFactPhase`, the
// same rule the middle view and the server use.

import { isSkillAvailableInSession } from '@/lib/skills'
import {
    STORED_STORY_FACT_CATEGORIES,
    STORY_ENTITY_KINDS,
    UNCATEGORIZED_STORY_FACT,
    isStoryEvent,
    storyFactHolds,
    storyFactPhase,
    type StoredStoryFactCategory,
    type StoryFactPhase,
    type StoryStateEntity,
    type StoryStateFact,
    type StoryStateMoment,
    type StoryStatePending,
    type StoryStateSnapshot,
    type StoryStateSource,
} from '@/lib/story-state-model'

/** A value longer than this is not shown in place of its sentence: old values often repeat the whole sentence. */
export const STORY_SHORT_VALUE_LENGTH = 12

/** The skills the pending list hands work to, when the author has them. */
export const STORY_REPAIR_SKILL = '预设-修复剧情状态'
export const STORY_BACKFILL_SKILL = '预设-按卷回填故事状态'

// ---------------------------------------------------------------------------------------------
// The index: the snapshot with its references looked up once.
// ---------------------------------------------------------------------------------------------

/** A fact with what the views need to place it: its moments, its entities and its sources. */
export type StoryFactEntry = {
    fact: StoryStateFact
    event: boolean
    from: StoryStateMoment | null
    to: StoryStateMoment | null
    fromOrder: number | null
    toOrder: number | null
    subject: StoryStateEntity | null
    object: StoryStateEntity | null
    /** The sources that still count, in the order the fact lists them. */
    sources: StoryStateSource[]
    /** At least one source still counts. Only sourced facts are shown as true. */
    sourced: boolean
    /** Sourced, but every source's summary has changed since it was read. */
    stale: boolean
}

export type StoryStateIndex = {
    snapshot: StoryStateSnapshot
    /** In story order. */
    moments: StoryStateMoment[]
    momentById: Map<string, StoryStateMoment>
    /** A moment's place on the timeline, counted from 1. */
    momentNumber: Map<string, number>
    entityById: Map<string, StoryStateEntity>
    entries: StoryFactEntry[]
    entryById: Map<string, StoryFactEntry>
    /** Facts an entity is the subject or the object of. */
    entriesByEntity: Map<string, StoryFactEntry[]>
}

export function indexStoryState(snapshot: StoryStateSnapshot): StoryStateIndex {
    const moments = [...snapshot.moments].sort((a, b) => a.storyOrder - b.storyOrder)
    const momentById = new Map(moments.map((moment) => [moment.id, moment]))
    const momentNumber = new Map(moments.map((moment, index) => [moment.id, index + 1]))
    const entityById = new Map(snapshot.entities.map((entity) => [entity.id, entity]))
    const sourceById = new Map(snapshot.sources.map((source) => [source.id, source]))

    const entries: StoryFactEntry[] = []
    const entryById = new Map<string, StoryFactEntry>()
    const entriesByEntity = new Map<string, StoryFactEntry[]>()
    const addToEntity = (entityId: string, entry: StoryFactEntry) => {
        const list = entriesByEntity.get(entityId)
        if (list) list.push(entry)
        else entriesByEntity.set(entityId, [entry])
    }

    for (const fact of snapshot.facts) {
        const from = fact.validFromMomentId ? momentById.get(fact.validFromMomentId) ?? null : null
        const to = fact.validToMomentId ? momentById.get(fact.validToMomentId) ?? null : null
        const sources = fact.sourceIds.flatMap((id) => sourceById.get(id) ?? [])
        const sourced = sources.length > 0
        const entry: StoryFactEntry = {
            fact,
            event: isStoryEvent(fact),
            from,
            to,
            fromOrder: from?.storyOrder ?? null,
            toOrder: to?.storyOrder ?? null,
            subject: entityById.get(fact.subjectEntityId) ?? null,
            object: fact.objectEntityId ? entityById.get(fact.objectEntityId) ?? null : null,
            sources,
            sourced,
            stale: sourced && fact.stale,
        }
        entries.push(entry)
        entryById.set(fact.id, entry)
        addToEntity(fact.subjectEntityId, entry)
        if (fact.objectEntityId && fact.objectEntityId !== fact.subjectEntityId) addToEntity(fact.objectEntityId, entry)
    }

    return { snapshot, moments, momentById, momentNumber, entityById, entries, entryById, entriesByEntity }
}

/** The order of the moment looked at; null for now, and for a moment that is no longer there. */
export function storyMomentOrder(index: StoryStateIndex, atMomentId: string | null): number | null {
    if (!atMomentId) return null
    return index.momentById.get(atMomentId)?.storyOrder ?? null
}

export function storyEntryPhase(entry: StoryFactEntry, atOrder: number | null): StoryFactPhase {
    return storyFactPhase({ category: entry.fact.category, fromOrder: entry.fromOrder, toOrder: entry.toOrder }, atOrder)
}

/**
 * The moment one step earlier (-1) or later (+1) than the one looked at, null for now; undefined when
 * there is no step that way. Now comes after the last moment.
 */
export function stepStoryMoment(index: StoryStateIndex, atMomentId: string | null, direction: -1 | 1): string | null | undefined {
    const { moments } = index
    const at = atMomentId ? moments.findIndex((moment) => moment.id === atMomentId) : -1
    if (at < 0) {
        if (direction === 1 || moments.length === 0) return undefined
        return moments[moments.length - 1].id
    }
    if (direction === -1) return at > 0 ? moments[at - 1].id : undefined
    return at < moments.length - 1 ? moments[at + 1].id : null
}

// ---------------------------------------------------------------------------------------------
// When a fact holds, in words.
// ---------------------------------------------------------------------------------------------

export type StoryFactInterval =
    | { kind: 'since'; from: string }
    | { kind: 'between'; from: string; to: string }
    | { kind: 'until'; to: string }
    | { kind: 'always' }
    | { kind: 'at'; at: string }
    | { kind: 'atUnknown' }

/** Matches the messages `editor.storyState.interval.*`. */
export function storyFactInterval(entry: StoryFactEntry): StoryFactInterval {
    if (entry.event) return entry.from ? { kind: 'at', at: entry.from.label } : { kind: 'atUnknown' }
    if (entry.from && entry.to) return { kind: 'between', from: entry.from.label, to: entry.to.label }
    if (entry.from) return { kind: 'since', from: entry.from.label }
    if (entry.to) return { kind: 'until', to: entry.to.label }
    return { kind: 'always' }
}

// ---------------------------------------------------------------------------------------------
// An entity's card at a moment.
// ---------------------------------------------------------------------------------------------

/** The card's extra row for facts about something else that point at this entity (other than relations). */
export const STORY_CARD_INVOLVED = 'INVOLVED'
export type StoryCardRowKey = StoredStoryFactCategory | typeof STORY_CARD_INVOLVED

/**
 * How a row shows its facts:
 * - `chips`: a name or a short value each, side by side (持有, 能力, 关系 …);
 * - `place`: a name on a line of its own, with since when (在哪);
 * - `sentences`: the sentence, a line each, for facts a word cannot carry (知道, 认为 …, and the unfiled).
 * A fact with no short name or value is shown by its sentence in any row.
 */
export type StoryCardRowDisplay = 'chips' | 'place' | 'sentences'

const CHIP_ROWS: ReadonlySet<string> = new Set(['POSSESSION', 'ABILITY', 'RELATION', 'IDENTITY', 'CONDITION'])

export function storyCardRowDisplay(key: StoryCardRowKey): StoryCardRowDisplay {
    if (key === 'LOCATION') return 'place'
    return CHIP_ROWS.has(key) ? 'chips' : 'sentences'
}

const ROW_ORDER: readonly string[] = [
    ...STORED_STORY_FACT_CATEGORIES.filter((category) => category !== UNCATEGORIZED_STORY_FACT),
    STORY_CARD_INVOLVED,
    UNCATEGORIZED_STORY_FACT,
]

export type StoryCardItem = {
    entry: StoryFactEntry
    /** Whether the card's entity is the fact's subject, or the entity the fact points at. */
    side: 'subject' | 'object'
    /** The other entity the fact names: its object seen from the subject, its subject seen from the object. */
    other: StoryStateEntity | null
    /** What a chip or a short line shows instead of the sentence; null shows the sentence. */
    label: { name: string | null; value: string | null } | null
    phase: StoryFactPhase
}

export type StoryCardRow = { key: StoryCardRowKey; display: StoryCardRowDisplay; items: StoryCardItem[] }

export type StoryEntityCard = {
    /** One per row that has something, in Story State's order of categories. */
    rows: StoryCardRow[]
    /** Events up to the moment, newest first; events nobody placed in time come last. */
    events: StoryCardItem[]
    /** States that ended at or before the moment, the most recently ended first. */
    ended: StoryCardItem[]
    /** How many states hold at the moment: everything in `rows`. */
    stateCount: number
    /** Facts about it that have no source left; not shown on the card. */
    unsourcedCount: number
}

function shortValue(value: string | null): string | null {
    const trimmed = value?.trim() ?? ''
    return trimmed && trimmed.length <= STORY_SHORT_VALUE_LENGTH ? trimmed : null
}

function rowKeyOf(entry: StoryFactEntry, side: 'subject' | 'object'): StoryCardRowKey {
    const category = entry.fact.category
    if (side === 'subject' || category === 'RELATION' || category === UNCATEGORIZED_STORY_FACT) return category
    return STORY_CARD_INVOLVED
}

function cardItem(entry: StoryFactEntry, entityId: string, atOrder: number | null): StoryCardItem {
    const side = entry.fact.subjectEntityId === entityId ? 'subject' : 'object'
    const other = side === 'subject' ? entry.object : entry.subject
    const display = storyCardRowDisplay(rowKeyOf(entry, side))
    const name = other?.name ?? null
    const value = shortValue(entry.fact.objectValue)
    const label = display !== 'sentences' && !entry.event && (name || value) ? { name, value } : null
    return { entry, side, other, label, phase: storyEntryPhase(entry, atOrder) }
}

/** Later moments first, no moment after every moment. */
function laterFirst(a: number | null, b: number | null) {
    if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0)
    return b - a
}

/** Latest start first; a state since before the story, or an event nobody placed, after the rest. */
function byStartDescending(a: StoryCardItem, b: StoryCardItem) {
    return laterFirst(a.entry.fromOrder, b.entry.fromOrder)
}

export function storyEntityCard(index: StoryStateIndex, entityId: string, atMomentId: string | null): StoryEntityCard {
    const atOrder = storyMomentOrder(index, atMomentId)
    const rows = new Map<StoryCardRowKey, StoryCardItem[]>()
    const events: StoryCardItem[] = []
    const ended: StoryCardItem[] = []
    let unsourcedCount = 0

    for (const entry of index.entriesByEntity.get(entityId) ?? []) {
        if (!entry.sourced) {
            unsourcedCount += 1
            continue
        }
        const item = cardItem(entry, entityId, atOrder)
        if (entry.event) {
            if (item.phase === 'happens' || item.phase === 'happened') events.push(item)
        } else if (storyFactHolds(item.phase)) {
            const key = rowKeyOf(entry, item.side)
            const row = rows.get(key)
            if (row) row.push(item)
            else rows.set(key, [item])
        } else if (item.phase === 'ends' || item.phase === 'ended') {
            ended.push(item)
        }
    }

    const sortedRows = [...rows]
        .sort(([a], [b]) => ROW_ORDER.indexOf(a) - ROW_ORDER.indexOf(b))
        .map(([key, items]) => ({ key, display: storyCardRowDisplay(key), items: items.sort(byStartDescending) }))

    events.sort(byStartDescending)
    ended.sort((a, b) => laterFirst(a.entry.toOrder, b.entry.toOrder))

    return {
        rows: sortedRows,
        events,
        ended,
        stateCount: sortedRows.reduce((sum, row) => sum + row.items.length, 0),
        unsourcedCount,
    }
}

/** How many states about the entity hold now: the size of its card at now. */
export function storyEntityCurrentCount(index: StoryStateIndex, entityId: string): number {
    let count = 0
    for (const entry of index.entriesByEntity.get(entityId) ?? []) {
        if (entry.sourced && !entry.event && storyFactHolds(storyEntryPhase(entry, null))) count += 1
    }
    return count
}

// ---------------------------------------------------------------------------------------------
// Search.
// ---------------------------------------------------------------------------------------------

/** The query as compared: trimmed, any case. Empty means no search. */
export function normalizeStorySearch(query: string): string {
    return query.trim().toLocaleLowerCase()
}

export function storyTextMatches(text: string | null | undefined, normalizedQuery: string): boolean {
    return Boolean(normalizedQuery && text && text.toLocaleLowerCase().includes(normalizedQuery))
}

/** A text cut where it matches the query, for marking the matches. */
export function splitStoryHighlight(text: string, normalizedQuery: string): Array<{ text: string; match: boolean }> {
    if (!normalizedQuery) return [{ text, match: false }]
    const lower = text.toLocaleLowerCase()
    // Lower-casing can change a string's length; marks are only placed when it does not.
    if (lower.length !== text.length) return [{ text, match: false }]
    const parts: Array<{ text: string; match: boolean }> = []
    let at = 0
    while (at < text.length) {
        const found = lower.indexOf(normalizedQuery, at)
        if (found < 0) break
        if (found > at) parts.push({ text: text.slice(at, found), match: false })
        parts.push({ text: text.slice(found, found + normalizedQuery.length), match: true })
        at = found + normalizedQuery.length
    }
    if (at < text.length) parts.push({ text: text.slice(at), match: false })
    return parts.length > 0 ? parts : [{ text, match: false }]
}

// ---------------------------------------------------------------------------------------------
// The list of entities.
// ---------------------------------------------------------------------------------------------

export type StoryEntityMatch =
    | { field: 'name' }
    | { field: 'alias'; alias: string }
    | { field: 'summary' }
    | { field: 'fact'; facts: StoryFactEntry[] }

export type StoryEntityListItem = {
    entity: StoryStateEntity
    /** States about it that hold now. */
    currentCount: number
    /** Why it is in a search's results; null without a search. */
    match: StoryEntityMatch | null
}

export type StoryEntityGroup = { kind: string; items: StoryEntityListItem[] }

function kindRank(kind: string) {
    const rank = (STORY_ENTITY_KINDS as readonly string[]).indexOf(kind)
    return rank < 0 ? STORY_ENTITY_KINDS.length : rank
}

function matchEntity(index: StoryStateIndex, entity: StoryStateEntity, query: string): StoryEntityMatch | null {
    if (storyTextMatches(entity.name, query)) return { field: 'name' }
    const alias = entity.aliases.find((item) => storyTextMatches(item.alias, query))
    if (alias) return { field: 'alias', alias: alias.alias }
    if (storyTextMatches(entity.summary, query)) return { field: 'summary' }
    const facts = (index.entriesByEntity.get(entity.id) ?? []).filter(
        (entry) => entry.sourced && storyTextMatches(entry.fact.factText, query)
    )
    return facts.length > 0 ? { field: 'fact', facts } : null
}

/**
 * Entities by kind, people first. Inside a kind, the ones the ledger knows most about come first.
 * With a query, only the entities it finds, by name, alias, summary or a sentence about them.
 */
export function storyEntityGroups(index: StoryStateIndex, query: string): StoryEntityGroup[] {
    const normalized = normalizeStorySearch(query)
    const weight = (entityId: string) => (index.entriesByEntity.get(entityId) ?? []).filter((entry) => entry.sourced).length
    const groups = new Map<string, Array<StoryEntityListItem & { weight: number }>>()

    for (const entity of index.snapshot.entities) {
        const match = normalized ? matchEntity(index, entity, normalized) : null
        if (normalized && !match) continue
        const item = { entity, currentCount: storyEntityCurrentCount(index, entity.id), match, weight: weight(entity.id) }
        const group = groups.get(entity.kind)
        if (group) group.push(item)
        else groups.set(entity.kind, [item])
    }

    return [...groups]
        .sort(([a], [b]) => kindRank(a) - kindRank(b))
        .map(([kind, items]) => ({
            kind,
            items: items
                .sort((a, b) => b.weight - a.weight || a.entity.name.localeCompare(b.entity.name, 'zh'))
                .map(({ entity, currentCount, match }) => ({ entity, currentCount, match })),
        }))
}

// ---------------------------------------------------------------------------------------------
// The timeline.
// ---------------------------------------------------------------------------------------------

export type StoryTimelineMoment = {
    moment: StoryStateMoment
    /** Its place on the timeline, counted from 1. */
    number: number
    /** Events that happen at it. */
    happens: StoryFactEntry[]
    /** States that start at it. */
    starts: StoryFactEntry[]
    /** States that end at it: from here on they no longer hold. */
    ends: StoryFactEntry[]
    /** Facts at it that a search found by their sentence. */
    matchedFacts: StoryFactEntry[]
}

function byCategoryThenSubject(a: StoryFactEntry, b: StoryFactEntry) {
    const order: readonly string[] = STORED_STORY_FACT_CATEGORIES
    return order.indexOf(a.fact.category) - order.indexOf(b.fact.category)
        || (a.subject?.name ?? '').localeCompare(b.subject?.name ?? '', 'zh')
}

/** Every moment in story order with what happens, starts and ends at it. With a query, the moments it finds. */
export function storyTimeline(index: StoryStateIndex, query: string): StoryTimelineMoment[] {
    const normalized = normalizeStorySearch(query)
    const byMoment = new Map(index.moments.map((moment) => [moment.id, {
        happens: [] as StoryFactEntry[],
        starts: [] as StoryFactEntry[],
        ends: [] as StoryFactEntry[],
    }]))

    for (const entry of index.entries) {
        if (!entry.sourced) continue
        if (entry.from) {
            const at = byMoment.get(entry.from.id)
            if (at) (entry.event ? at.happens : at.starts).push(entry)
        }
        if (entry.to && !entry.event) byMoment.get(entry.to.id)?.ends.push(entry)
    }

    const timeline: StoryTimelineMoment[] = []
    index.moments.forEach((moment, position) => {
        const at = byMoment.get(moment.id)
        if (!at) return
        at.happens.sort(byCategoryThenSubject)
        at.starts.sort(byCategoryThenSubject)
        at.ends.sort(byCategoryThenSubject)
        const matchedFacts = normalized
            ? [...at.happens, ...at.starts, ...at.ends].filter((entry) => storyTextMatches(entry.fact.factText, normalized))
            : []
        if (normalized && !storyTextMatches(moment.label, normalized) && matchedFacts.length === 0) return
        timeline.push({ moment, number: position + 1, ...at, matchedFacts })
    })
    return timeline
}

// ---------------------------------------------------------------------------------------------
// Pending.
// ---------------------------------------------------------------------------------------------

export type StoryPendingItem =
    | { kind: 'outdated'; count: number; sources: StoryStatePending['outdatedSources'] }
    | { kind: 'unsourced'; count: number; facts: StoryFactEntry[] }
    | { kind: 'uncategorized'; count: number }
    | { kind: 'duplicates'; count: number; groups: StoryStateEntity[][] }
    | { kind: 'embedding'; count: number; failed: number }
    | { kind: 'backfill'; withSummary: number; recorded: number }

export type StoryPendingKind = StoryPendingItem['kind']

/** The kinds of problem the badge counts. Backfilling is a suggestion, not a problem. */
const COUNTED: ReadonlySet<StoryPendingKind> = new Set(['outdated', 'unsourced', 'uncategorized', 'duplicates', 'embedding'])

function embeddingGap(pending: StoryStatePending) {
    return pending.embedding ? pending.embedding.missing + pending.embedding.failed : 0
}

/** How many kinds of problem need attention: the number on the pending tab. */
export function storyPendingBadge(pending: StoryStatePending): number {
    return [
        pending.outdatedSources.length > 0,
        pending.unsourcedFactCount > 0,
        pending.uncategorizedFactCount > 0,
        pending.duplicateEntityGroups.length > 0,
        embeddingGap(pending) > 0,
    ].filter(Boolean).length
}

/** The ledger has been written to: then a gap between summaries and what is recorded is worth a word. */
export function storyLedgerInUse(snapshot: StoryStateSnapshot): boolean {
    return snapshot.facts.length > 0 || snapshot.sources.length > 0
}

/** The pending list: each item only when it has something, problems first, then the backfill suggestion. */
export function storyPendingItems(index: StoryStateIndex): StoryPendingItem[] {
    const { snapshot } = index
    const { pending } = snapshot
    const items: StoryPendingItem[] = []

    if (pending.outdatedSources.length > 0) {
        const sources = [...pending.outdatedSources].sort(
            (a, b) => (a.chapter?.number ?? Infinity) - (b.chapter?.number ?? Infinity)
        )
        items.push({ kind: 'outdated', count: sources.length, sources })
    }
    if (pending.unsourcedFactCount > 0) {
        const facts = index.entries.filter((entry) => !entry.sourced)
        items.push({ kind: 'unsourced', count: pending.unsourcedFactCount, facts })
    }
    if (pending.uncategorizedFactCount > 0) {
        items.push({ kind: 'uncategorized', count: pending.uncategorizedFactCount })
    }
    const groups = pending.duplicateEntityGroups
        .map((ids) => ids.flatMap((id) => index.entityById.get(id) ?? []))
        .filter((group) => group.length > 1)
    if (groups.length > 0) items.push({ kind: 'duplicates', count: groups.length, groups })
    const gap = embeddingGap(pending)
    if (gap > 0) items.push({ kind: 'embedding', count: gap, failed: pending.embedding?.failed ?? 0 })
    if (storyLedgerInUse(snapshot) && pending.chapters.withSummary > pending.chapters.recorded) {
        items.push({ kind: 'backfill', ...pending.chapters })
    }
    return items
}

export function isCountedStoryPending(kind: StoryPendingKind) {
    return COUNTED.has(kind)
}

/**
 * The message that hands a part of the work to the Agent: started with the skill's slash command when
 * the author has that skill on for conversations, the plain request otherwise.
 */
export function storyAgentRequest(
    skills: ReadonlyArray<{ name: string; enabled: boolean; category: unknown }> | null,
    skillName: string,
    request: string,
): string {
    const installed = skills?.some((skill) => skill.name === skillName && isSkillAvailableInSession(skill, 'general'))
    return installed ? `/${skillName} ${request}` : request
}
