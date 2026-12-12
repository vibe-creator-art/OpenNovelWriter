// Story State as the server, the Agent tools and both editor views agree on it. No server imports: the
// browser reads this file too.
//
// Three things for a person to keep in mind: people and things (entities), the story's own timeline
// (moments), and facts. A fact is one sentence about an entity. It is either a state, which holds from one
// moment until another, or an event, which happens at one moment. Where a fact was read (a chapter summary,
// or the author's word) is its source.

export const STORY_ENTITY_KINDS = [
    'CHARACTER',
    'LOCATION',
    'ITEM',
    'ORGANIZATION',
    'EVENT',
    'INFORMATION',
    'CONCEPT',
    'OTHER',
] as const
export type StoryEntityKind = (typeof STORY_ENTITY_KINDS)[number]

/**
 * What a fact is about. The Agent tools take exactly these, so a model cannot make up another. Each one
 * but EVENT answers a question about an entity that later chapters must get right; EVENT is what happened.
 */
export const STORY_FACT_CATEGORIES = [
    'LOCATION',
    'POSSESSION',
    'CONDITION',
    'IDENTITY',
    'RELATION',
    'ABILITY',
    'KNOWLEDGE',
    'BELIEF',
    'INTENT',
    'TRAIT',
    'EVENT',
    'OTHER',
] as const
export type StoryFactCategory = (typeof STORY_FACT_CATEGORIES)[number]

/**
 * A fact nobody has filed yet. Only a data migration writes it, for facts it could not place; no tool
 * accepts it when writing. The repair skill files such facts, and "pending" counts them until none is left.
 */
export const UNCATEGORIZED_STORY_FACT = 'UNCATEGORIZED'

/** Every value the category column may hold. */
export const STORED_STORY_FACT_CATEGORIES = [...STORY_FACT_CATEGORIES, UNCATEGORIZED_STORY_FACT] as const
export type StoredStoryFactCategory = (typeof STORED_STORY_FACT_CATEGORIES)[number]

export const STORY_EVENT_CATEGORY = 'EVENT' satisfies StoryFactCategory

/** An event happens at its `validFrom` moment and has no end. Everything else is a state. */
export function isStoryEvent(fact: { category: string }) {
    return fact.category === STORY_EVENT_CATEGORY
}

/** The longest literal a fact may carry beside its sentence: a short word such as 重伤 or 师徒, never a sentence. */
export const MAX_STORY_OBJECT_VALUE_LENGTH = 30

/**
 * Where a fact stands at one point of the story.
 * - a state: `upcoming` (not yet), `starts` (from this very moment), `holds`, `ends` (this very moment is
 *   its end, so it no longer holds), `ended`;
 * - an event: `upcoming`, `happens` (at this very moment), `happened`.
 */
export type StoryFactPhase = 'upcoming' | 'starts' | 'holds' | 'ends' | 'ended' | 'happens' | 'happened'

/**
 * `atOrder` is the storyOrder of the moment looked at; null means now, after the last moment.
 * `fromOrder` null: since before the story began (for an event: at a time nobody placed).
 * `toOrder` null: still open.
 */
export function storyFactPhase(
    fact: { category: string; fromOrder: number | null; toOrder: number | null },
    atOrder: number | null,
): StoryFactPhase {
    if (isStoryEvent(fact)) {
        if (atOrder === null || fact.fromOrder === null) return 'happened'
        if (fact.fromOrder > atOrder) return 'upcoming'
        return fact.fromOrder === atOrder ? 'happens' : 'happened'
    }
    if (atOrder === null) return fact.toOrder === null ? 'holds' : 'ended'
    if (fact.fromOrder !== null && fact.fromOrder > atOrder) return 'upcoming'
    if (fact.toOrder !== null) {
        if (fact.toOrder < atOrder) return 'ended'
        if (fact.toOrder === atOrder) return 'ends'
    }
    return fact.fromOrder === atOrder ? 'starts' : 'holds'
}

/** A state that is true at the point looked at. */
export function storyFactHolds(phase: StoryFactPhase) {
    return phase === 'starts' || phase === 'holds'
}

// ---------------------------------------------------------------------------------------------
// The snapshot: everything the two editor views show, in one response of
// GET /api/novels/:id/story-state. The Agent's workspace files are written from the same data.
// ---------------------------------------------------------------------------------------------

/** `number` is the chapter's place in the whole book, counted from 1. */
export type StoryStateChapterRef = { id: string; title: string; number: number }

export type StoryStateMoment = {
    id: string
    label: string
    storyOrder: number
    sourceChapter: StoryStateChapterRef | null
}

export type StoryStateEntity = {
    id: string
    name: string
    kind: string
    summary: string | null
    termId: string | null
    aliases: Array<{ id: string; alias: string }>
}

export type StoryStateSourceKind = 'CHAPTER_SUMMARY' | 'MANUAL'

/** A source that still counts. `outdated`: its chapter's summary has changed since; `source_empty`: the summary is now empty. */
export type StoryStateSourceSyncStatus = 'fresh' | 'outdated' | 'source_empty'

/** Where facts were read. Only the sources that still count are sent; replaced and retracted ones are history. */
export type StoryStateSource = {
    id: string
    kind: StoryStateSourceKind
    /** The chapter whose summary this is; null for the author's word. */
    chapter: StoryStateChapterRef | null
    /** The summary as it was when read, or what the author said. */
    content: string
    referenceMomentId: string | null
    syncStatus: StoryStateSourceSyncStatus
    createdAt: string
}

export type StoryStateFact = {
    id: string
    category: StoredStoryFactCategory
    subjectEntityId: string
    objectEntityId: string | null
    objectValue: string | null
    factText: string
    validFromMomentId: string | null
    validToMomentId: string | null
    /** Ids of the sources (in `sources`) it was read from. Empty: it has no source left. */
    sourceIds: string[]
    /** Every one of its sources is `outdated` or `source_empty`. */
    stale: boolean
}

/** What needs someone's attention. The right panel's pending view and novel/story-state/pending.md both show this. */
export type StoryStatePending = {
    /** Chapter sources whose summary changed or was emptied after they were read. */
    outdatedSources: Array<{
        sourceId: string
        chapter: StoryStateChapterRef | null
        syncStatus: Exclude<StoryStateSourceSyncStatus, 'fresh'>
    }>
    /** How far the ledger has got: chapters that have a summary, and how many of those have a source that counts. */
    chapters: { withSummary: number; recorded: number }
    unsourcedFactCount: number
    uncategorizedFactCount: number
    /** Groups of entity ids that share a name or an alias exactly. */
    duplicateEntityGroups: string[][]
    /**
     * Records and chapters that cannot be found by meaning yet. Null when the novel does not use embedding.
     * `missing`: no vector; `failed`: the last attempt failed.
     */
    embedding: { missing: number; failed: number } | null
}

export type StoryStateSnapshot = {
    moments: StoryStateMoment[]
    entities: StoryStateEntity[]
    facts: StoryStateFact[]
    sources: StoryStateSource[]
    pending: StoryStatePending
}
