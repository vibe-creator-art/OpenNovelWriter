import { z } from 'zod'

import { prisma } from '@/lib/db'
import { syncNovelWorkspaceStoryState } from '@/lib/server/novel-workspace'
import { scheduleNovelEmbeddingUpdate } from '@/lib/server/retrieval-auto-embedding'
import { slimStoryEntity, slimStoryFact } from '@/lib/server/story-shapes'
import {
    MAX_STORY_FACT_BATCH,
    assertManualStoryEpisode,
    createStoryMoment,
    deleteStoryEntity,
    deleteStoryFacts,
    deleteStoryMoment,
    editStoryFacts,
    editStoryMoment,
    getStoryStatePending,
    mergeStoryEntities,
    normalizeStoryName,
    queryStoryFacts,
    retractManualStoryEpisode,
    syncChapterStoryEpisode,
    upsertStoryEntity,
    type QueriedStoryFact,
    type StoryFactAssertion,
    type StoryStatePendingDetail,
} from '@/lib/server/story-state'
import {
    MAX_STORY_OBJECT_VALUE_LENGTH,
    STORED_STORY_FACT_CATEGORIES,
    STORY_ENTITY_KINDS,
    STORY_FACT_CATEGORIES,
} from '@/lib/story-state-model'
import {
    MAX_RESULT_CHARS,
    type JsonSchemaObject,
    type OnwToolContext,
    type OnwToolSpec,
    type ToolArgs,
} from './context'
import { lengthWithShortIds, resolveIdItems } from './ids'

const MAX_MOMENTS = 500
const MAX_FACT_LIMIT = 200
/** How many entities a name search, and a query with no filter, return at most. */
const NAME_SEARCH_ENTITIES = 50
const OVERVIEW_ENTITIES = 200
/**
 * Room for a result that lists facts. A longer list is shortened here, so the model gets whole JSON and a
 * factTotal instead of a result cut off in the middle by defineOnwTool.
 */
export const RESULT_BUDGET = MAX_RESULT_CHARS - 500

// ---------------------------------------------------------------------------------------------
// Arguments

export const id = z.string().trim().min(1)
const name = z.string().trim().min(1)
const entityKind = z.enum(STORY_ENTITY_KINDS, { error: `must be one of ${STORY_ENTITY_KINDS.join(', ')}.` })
const writableCategory = z.enum(STORY_FACT_CATEGORIES, {
    error: `must be one of ${STORY_FACT_CATEGORIES.join(', ')}. UNCATEGORIZED can be searched for but not written.`,
})
const storedCategory = z.enum(STORED_STORY_FACT_CATEGORIES, { error: `must be one of ${STORED_STORY_FACT_CATEGORIES.join(', ')}.` })

const factReference = z.object({ factId: id }).strict()
const newFact = z.object({
    subject: name.optional(),
    subjectEntityId: id.optional(),
    subjectKind: entityKind.optional(),
    category: writableCategory,
    object: name.optional(),
    objectEntityId: id.optional(),
    objectKind: entityKind.optional(),
    objectValue: z.string().optional(),
    factText: z.string().trim().min(1),
    validFromMomentId: id.nullable().optional(),
    validToMomentId: id.nullable().optional(),
}).strict()
const closure = z.object({ factId: id, validToMomentId: id }).strict()
const factEdit = z.object({
    factId: id,
    factText: z.string().trim().min(1).optional(),
    category: writableCategory.optional(),
    subject: name.optional(),
    subjectEntityId: id.optional(),
    subjectKind: entityKind.optional(),
    object: name.nullable().optional(),
    objectEntityId: id.nullable().optional(),
    objectKind: entityKind.optional(),
    objectValue: z.string().nullable().optional(),
    validFromMomentId: id.nullable().optional(),
    validToMomentId: id.nullable().optional(),
}).strict()

function issuePath(at: string, path: PropertyKey[]) {
    let text = at
    for (const key of path) text += typeof key === 'number' ? `[${key}]` : `${text ? '.' : ''}${String(key)}`
    return text || 'input'
}

/** One message naming every field that is wrong, as `facts[2].category: …`. */
function describeIssues(error: z.ZodError, at = '') {
    return error.issues.map((issue) => `${issuePath(at, issue.path)}: ${issue.message}`).join('; ')
}

/** Parses with zod, or throws what describeIssues says. */
export function parse<T extends z.ZodType>(schema: T, value: unknown, at = ''): z.infer<T> {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
        throw new Error(describeIssues(parsed.error, at))
    }
    return parsed.data
}

/** Each item is `{ factId }` (attach that fact) or a new fact; the shape is chosen by `factId`, so errors name the right fields. */
function parseFactItems(items: unknown[], field: string): StoryFactAssertion[] {
    return items.map((item, index) => {
        const at = `${field}[${index}]`
        if (item && typeof item === 'object' && !Array.isArray(item) && 'factId' in item) {
            const extra = Object.keys(item).filter((key) => key !== 'factId')
            if (extra.length > 0) {
                throw new Error(`${at}: { factId } attaches that fact as it is, so leave out ${extra.join(', ')}. To change a fact use edit_story_facts.`)
            }
            return parse(factReference, item, at)
        }
        return parse(newFact, item, at)
    })
}

/** create_chapter's convention: an after… anchor, or `position`, or neither for the default place. */
function positionOf(input: { afterMomentId?: string | null; position?: string }) {
    if (input.position && input.afterMomentId) throw new Error('Pass either afterMomentId or position, not both.')
    return input.position
}

// ---------------------------------------------------------------------------------------------
// Schemas the model reads

export function objectSchema(properties: Record<string, unknown>, required: string[] = []): JsonSchemaObject {
    return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }
}

const CATEGORY_GUIDE = 'LOCATION where it is; POSSESSION what it has or who has it; CONDITION body, realm or situation; IDENTITY who or what it is, where it belongs; RELATION with whom, as what; ABILITY what it can do; KNOWLEDGE what it knows; BELIEF what it thinks, suspects or claims; INTENT what it wants, plans or promised; TRAIT a fixed property or rule; EVENT something that happened at one moment; OTHER when nothing else fits. Prefer a state to an EVENT: "bought the manual" is POSSESSION from that moment.'

const ENTITY_NAME_RULE = 'matched exactly against entity names and aliases, ignoring spaces, punctuation and case'

const NEW_FACT_PROPERTIES = {
    subject: { type: 'string', description: `Who or what the fact is about, by name or alias (${ENTITY_NAME_RULE}). When no entity has that name, subjectKind creates it; when several have it, pass subjectEntityId instead. Pass subject or subjectEntityId, not both.` },
    subjectEntityId: { type: 'string', description: 'The subject by entity id, instead of subject.' },
    subjectKind: { type: 'string', enum: STORY_ENTITY_KINDS, description: 'Only for a name that appears for the first time: the kind to create it with. Leave it out for names already in the ledger, so a misspelt name fails instead of becoming a new entity.' },
    category: { type: 'string', enum: STORY_FACT_CATEGORIES, description: CATEGORY_GUIDE },
    object: { type: 'string', description: 'Another entity the fact points to, by name or alias, resolved like subject (objectKind creates it). Pass object or objectEntityId, not both; leave both out when there is none.' },
    objectEntityId: { type: 'string', description: 'The object by entity id, instead of object.' },
    objectKind: { type: 'string', enum: STORY_ENTITY_KINDS, description: 'Only for an object name that appears for the first time: the kind to create it with.' },
    objectValue: { type: 'string', description: `A short word or phrase of at most ${MAX_STORY_OBJECT_VALUE_LENGTH} characters, alone or beside the object: 重伤, 师徒, 筑基期. The sentence belongs in factText.` },
    factText: { type: 'string', description: 'The fact as one sentence that reads on its own, with names rather than pronouns.' },
    validFromMomentId: { type: 'string', description: 'The moment the state starts at, or the event happens at. Omit for a state that has held since before the story; an event should have one.' },
    validToMomentId: { type: 'string', description: 'The moment the state ends at (at that moment it no longer holds). Omit while it still holds. An EVENT has none.' },
}

const FACT_ITEM_SCHEMA = {
    oneOf: [
        objectSchema({ factId: { type: 'string', description: 'A fact already in the ledger, attached as it is.' } }, ['factId']),
        objectSchema(NEW_FACT_PROPERTIES, ['category', 'factText']),
    ],
}

const CLOSE_FACTS_SCHEMA = {
    type: 'array',
    description: 'States the story has changed, ended at the moment of the change; the new state starts at that same moment. Only for change in the story, never to correct a wrong record.',
    items: objectSchema({
        factId: { type: 'string', description: 'A state (not an EVENT).' },
        validToMomentId: { type: 'string', description: 'The moment it stops holding.' },
    }, ['factId', 'validToMomentId']),
}

const MOMENT_POSITION_PROPERTY = {
    type: 'string',
    enum: ['end', 'start'],
    description: 'Where the moment goes when no afterMomentId is given: "end" (default) after every other moment, "start" before every other moment. Do not combine with afterMomentId.',
} as const

const MOVE_POSITION_PROPERTY = {
    type: 'string',
    enum: ['start', 'end'],
    description: 'Move it before every other moment ("start") or after every other moment ("end"). Do not combine with afterMomentId.',
} as const

const NULLABLE_ID = { type: ['string', 'null'] }

const FACT_EDIT_SCHEMA = objectSchema({
    factId: { type: 'string' },
    factText: { type: 'string', description: 'The new sentence.' },
    category: { type: 'string', enum: STORY_FACT_CATEGORIES, description: 'The new category. EVENT clears the end by itself; do not pass validToMomentId with it.' },
    subject: { type: 'string', description: `A new subject by name or alias (${ENTITY_NAME_RULE}); subjectKind creates it when no entity has that name.` },
    subjectEntityId: { type: 'string', description: 'A new subject by entity id, instead of subject.' },
    subjectKind: { type: 'string', enum: STORY_ENTITY_KINDS },
    object: { ...NULLABLE_ID, description: 'A new object by name or alias; null removes the object.' },
    objectEntityId: { ...NULLABLE_ID, description: 'A new object by entity id; null removes the object.' },
    objectKind: { type: 'string', enum: STORY_ENTITY_KINDS },
    objectValue: { ...NULLABLE_ID, description: `A new short value (at most ${MAX_STORY_OBJECT_VALUE_LENGTH} characters); null removes it.` },
    validFromMomentId: { ...NULLABLE_ID, description: 'A new start; null: since before the story.' },
    validToMomentId: { ...NULLABLE_ID, description: 'A new end; null: it holds again (an ended state reopens).' },
}, ['factId'])

// ---------------------------------------------------------------------------------------------
// Results

/**
 * Builds a result with as many of `facts` as fit in RESULT_BUDGET. `factTotal` is added whenever fewer than
 * `total` are returned, whether by the caller's limit or by size.
 */
function fitFacts(facts: unknown[], total: number, build: (facts: unknown[], factTotal: number | undefined) => Record<string, unknown>) {
    let shown = facts.length
    const make = (count: number) => build(facts.slice(0, count), count < total ? total : undefined)
    let result = make(shown)
    while (shown > 0 && lengthWithShortIds(result) > RESULT_BUDGET) {
        shown = Math.floor(shown * 0.9)
        result = make(shown)
    }
    return result
}

function pendingCounts(pending: StoryStatePendingDetail) {
    return {
        outdatedSourceCount: pending.outdatedSources.length,
        unsourcedFactCount: pending.unsourcedFacts.length,
        uncategorizedFactCount: pending.uncategorizedFactCount,
        duplicateEntityGroupCount: pending.duplicateEntities.length,
        chapters: pending.chapters,
    }
}

/** The pending detail as it is, counts and short lists first, so a cut-off result loses the long lists last. */
function pendingDetail(pending: StoryStatePendingDetail) {
    return {
        chapters: pending.chapters,
        uncategorizedFactCount: pending.uncategorizedFactCount,
        outdatedSources: pending.outdatedSources,
        duplicateEntities: pending.duplicateEntities,
        unsourcedFacts: pending.unsourcedFacts,
        unrecordedChapters: pending.unrecordedChapters,
    }
}

/** The lists that have something in them. A write's result leaves out what did not happen. */
function present<T extends Record<string, unknown[]>>(lists: T): Partial<T> {
    return Object.fromEntries(Object.entries(lists).filter(([, items]) => items.length > 0)) as Partial<T>
}

/** `{ closedCount: 2 }`, or nothing when the list is empty. */
function counted(name: string, items: unknown[]) {
    return items.length > 0 ? { [name]: items.length } : {}
}

/** Edits that were not made, in the order they were passed. An error that came before is not spelt out again. */
function reportFailedEdits(edits: unknown[], failed: Array<{ index: number; error: string }>) {
    const firstWith = new Map<string, number>()
    return [...failed].sort((left, right) => left.index - right.index).map(({ index, error }) => {
        const first = firstWith.get(error)
        if (first === undefined) firstWith.set(error, index)
        const edit = edits[index]
        const factId = edit && typeof edit === 'object' && 'factId' in edit && typeof edit.factId === 'string' ? edit.factId : undefined
        return { index, ...(factId ? { factId } : {}), error: first === undefined ? error : `Same as index ${first}.` }
    })
}

function slimMoment(moment: { id: string; label: string; storyOrder: number; sourceChapterId: string | null }) {
    return {
        id: moment.id,
        label: moment.label,
        storyOrder: moment.storyOrder,
        ...(moment.sourceChapterId ? { sourceChapterId: moment.sourceChapterId } : {}),
    }
}

// ---------------------------------------------------------------------------------------------
// Tools

/**
 * The Story State tools that look after the ledger: one to inspect it, eleven to write. What the Agent asks while
 * writing goes through query_story_state (story-state-query.ts). Every write refreshes novel/story-state/ and asks
 * for the changed rows to be embedded in the background.
 */
export function createStoryStateTools(context: OnwToolContext): OnwToolSpec[] {
    const { ownerId, novelId } = context
    const scope = { ownerId, novelId }

    function write<T>(
        spec: Omit<OnwToolSpec, 'run'>,
        parseArgs: (args: ToolArgs) => T,
        action: (input: T) => Promise<Record<string, unknown>>,
        changedChapterIds: (input: T) => string[] = () => [],
    ): OnwToolSpec {
        return {
            ...spec,
            async run(args) {
                const input = parseArgs(args)
                const result = await action(input)
                await syncNovelWorkspaceStoryState(ownerId, novelId)
                const chapterIds = changedChapterIds(input)
                scheduleNovelEmbeddingUpdate({ ownerId, novelId, story: true, ...(chapterIds.length > 0 ? { chapterIds } : {}) })
                return { ok: true, ...result }
            },
        }
    }

    const inspectInput = z.object({
        query: z.string().optional(),
        entityId: id.optional(),
        category: storedCategory.optional(),
        atMomentId: id.optional(),
        episodeId: id.optional(),
        includeEnded: z.boolean().optional(),
        includeUnsourced: z.boolean().optional(),
        factLimit: z.number().int().min(1).max(MAX_FACT_LIMIT).optional(),
        momentLimit: z.number().int().min(0).max(MAX_MOMENTS).optional(),
        brief: z.boolean().optional(),
        pendingOnly: z.boolean().optional(),
    }).strict()

    const episodeInput = {
        referenceMomentId: id.nullable().optional(),
        facts: z.array(z.unknown()).default([]),
        closeFacts: z.array(closure).optional(),
    }
    const syncInput = z.object({
        ...episodeInput,
        chapterId: id,
        dropFactIds: z.array(id).optional(),
        carryOver: z.boolean().optional(),
    }).strict()
    const assertInput = z.object({ ...episodeInput, content: z.string().trim().min(1) }).strict()

    return [
        {
            name: 'inspect_story_ledger',
            description: [
                'Inspect the Story State ledger to check, record or repair it: facts with their sources, facts to be filed, what is pending. Read-only. To look up the state of people and things while writing, use query_story_state.',
                '- By default `facts` are the states that hold now and have a source. `atMomentId` looks at that moment instead: the states that hold then and the events that happen at it. `category: "EVENT"` lists events. `includeEnded: true` drops the time filter: ended states, every event, states that start later.',
                '- Filter whenever you can. `query` finds entities whose name or alias contains it and returns them with the facts they take part in; `entityId` does the same for one entity; `category` keeps one category; `episodeId` returns every fact read from that source, at any time and with or without a source left (look at it before dropping facts from a chapter). With no filter the whole book\'s current state comes back.',
                '- A fact has id, category, subject and subjectEntityId, an object (entity name and objectEntityId) and/or a value (a short literal), factText, validFrom and validTo (moments; validFrom null: since before the story; validTo null: still holds), and episodeIds, the sources it was read from. `stale: true`: every source it has was read from a chapter summary that has changed since; it still counts. `unsourced: true`: none of its sources counts any more (shown only with includeUnsourced or episodeId). `brief: true` returns only id, subject and factText, enough to file facts by.',
                '- `factTotal` appears when more facts matched than came back (factLimit, or a result too long).',
                '- `pending` counts what needs repair. `pendingOnly: true` returns instead the full pending detail and nothing else: outdatedSources (each with sourceId, which is the `episodeId` to query its facts by, chapter, syncStatus, referenceMomentId, factCount, the summary as recorded in `content` and the chapter\'s current `chapterSummary`), unsourcedFacts (each with the formerSources it was read from), duplicateEntities, uncategorizedFactCount, chapters and unrecordedChapters.',
            ].join('\n'),
            keywords: '剧情状态、账本、检查账本、核对、修复、出处、未分类、归类、待处理、人物与事物、事实',
            readOnly: true,
            narrowHint: 'Pass query, entityId, category, atMomentId or episodeId, or brief, to get less.',
            parameters: objectSchema({
                query: { type: 'string', description: 'Part of a name or alias. Returns the matching entities and the facts they take part in (as subject or object).' },
                entityId: { type: 'string', description: 'A known entity id. Returns that entity and the facts it takes part in.' },
                category: { type: 'string', enum: STORED_STORY_FACT_CATEGORIES, description: 'Only facts of this category. EVENT lists events; UNCATEGORIZED finds facts not filed yet.' },
                atMomentId: { type: 'string', description: 'Look at this moment instead of now: the states that hold at it and the events that happen at it.' },
                episodeId: { type: 'string', description: 'A source id (a fact\'s episodeIds, pending.md\'s episode_id). Returns every fact read from it, at any time.' },
                includeEnded: { type: 'boolean', description: 'No time filter: ended states, every event and states that start later too. Not with atMomentId.' },
                includeUnsourced: { type: 'boolean', description: 'Also facts none of whose sources counts any more, marked `unsourced: true`.' },
                factLimit: { type: 'integer', minimum: 1, maximum: MAX_FACT_LIMIT, description: 'At most this many facts, newest first.' },
                brief: { type: 'boolean', description: 'Only id, subject and factText of each fact.' },
                momentLimit: { type: 'integer', minimum: 0, maximum: MAX_MOMENTS, description: 'Also return this many of the latest moments, in story order, with momentTotal when there are more. None by default; timeline.md lists them all.' },
                pendingOnly: { type: 'boolean', description: 'Return only the full pending detail, for repairing the ledger. Not combined with other parameters.' },
            }),
            async run(args) {
                const input = parse(inspectInput, args)
                if (input.pendingOnly) {
                    const others = Object.keys(input).filter((key) => key !== 'pendingOnly')
                    if (others.length > 0) throw new Error(`pendingOnly returns the pending detail alone; leave out ${others.join(', ')}.`)
                    return { ok: true, pending: pendingDetail(await getStoryStatePending(prisma, scope)) }
                }
                if (input.atMomentId && input.includeEnded) {
                    throw new Error('Pass atMomentId or includeEnded, not both: includeEnded drops the time filter.')
                }
                const normalizedQuery = input.query === undefined ? null : normalizeStoryName(input.query)
                if (normalizedQuery === '') throw new Error('query must contain letters or digits.')
                if (input.entityId) {
                    const entity = await prisma.storyEntity.findFirst({ where: { id: input.entityId, novelId }, select: { id: true } })
                    if (!entity) throw new Error(`Story entity ${input.entityId} was not found in this novel.`)
                }

                // Entities come back for a name search, for one entity, and for an overview. A filter on
                // category, moment or source asks about facts, and the facts name their entities.
                const wantsEntities = Boolean(normalizedQuery || input.entityId) || !(input.category || input.atMomentId || input.episodeId)
                const entityWhere = {
                    novelId,
                    ...(input.entityId ? { id: input.entityId } : {}),
                    ...(normalizedQuery
                        ? { OR: [{ normalizedName: { contains: normalizedQuery } }, { aliases: { some: { normalizedAlias: { contains: normalizedQuery } } } }] }
                        : {}),
                }
                const entityLimit = normalizedQuery ? NAME_SEARCH_ENTITIES : OVERVIEW_ENTITIES
                const entityLookup = wantsEntities
                    ? await Promise.all([
                          prisma.storyEntity.findMany({
                              where: entityWhere,
                              include: { aliases: { orderBy: { createdAt: 'asc' } } },
                              orderBy: [{ kind: 'asc' }, { name: 'asc' }],
                              take: entityLimit,
                          }),
                          prisma.storyEntity.count({ where: entityWhere }),
                      ])
                    : null
                const entities = entityLookup?.[0] ?? null
                const entityTotal = entityLookup?.[1] ?? 0
                // A name search narrows the facts to the entities it found, and finds none when it found none.
                const entityIds = normalizedQuery ? (entities ?? []).map((entity) => entity.id) : input.entityId ? [input.entityId] : undefined
                const momentLimit = input.momentLimit ?? 0
                const noFacts: { facts: QueriedStoryFact[]; total: number } = { facts: [], total: 0 }
                const [found, momentTotal, latestMoments, pending] = await Promise.all([
                    entityIds && entityIds.length === 0
                        ? noFacts
                        : queryStoryFacts(prisma, {
                              ...scope,
                              entityIds,
                              category: input.category,
                              atMomentId: input.atMomentId,
                              episodeId: input.episodeId,
                              includeEnded: input.includeEnded,
                              includeUnsourced: input.includeUnsourced,
                              limit: input.factLimit,
                          }),
                    momentLimit > 0 ? prisma.storyMoment.count({ where: { novelId } }) : 0,
                    momentLimit > 0
                        ? prisma.storyMoment.findMany({
                              where: { novelId },
                              orderBy: { storyOrder: 'desc' },
                              take: momentLimit,
                              select: { id: true, label: true, storyOrder: true },
                          })
                        : [],
                    getStoryStatePending(prisma, scope),
                ])
                const facts = input.brief
                    ? found.facts.map((fact) => ({ id: fact.id, subject: fact.subjectEntity.name, factText: fact.factText }))
                    : found.facts.map(slimStoryFact)
                return fitFacts(facts, found.total, (facts, factTotal) => ({
                    ok: true,
                    ...(entities
                        ? { entities: entities.map(slimStoryEntity), ...(entityTotal > entities.length ? { entityTotal } : {}) }
                        : {}),
                    facts,
                    ...(factTotal !== undefined ? { factTotal } : {}),
                    ...(momentLimit > 0 ? { moments: [...latestMoments].reverse() } : {}),
                    ...(momentTotal > latestMoments.length ? { momentTotal } : {}),
                    pending: pendingCounts(pending),
                }))
            },
        },
        write({
            name: 'create_story_moment',
            description: 'Add a moment to the story\'s own timeline. Moments are ordered by story time, not by chapter, so a flashback\'s moment goes before the present ones. Create one only when a summary or the author gives a clear time anchor, or when two changes must be told apart in time; many chapters can share one moment, so do not create one per chapter. Write the label the way the existing ones are written. The new moment goes last unless you pass afterMomentId (right after that moment) or position "start" (before every other). Returns the moment: id, label and storyOrder (its place, from 0).',
            keywords: '剧情状态、时间点、时间线、新建时间点',
            parameters: objectSchema({
                label: { type: 'string', description: 'The time as the story tells it, for example 奥瑞利亚纪年 1902 年冬 or 青云大比次日.' },
                afterMomentId: { type: 'string', description: 'Put the new moment right after this one.' },
                position: MOMENT_POSITION_PROPERTY,
                sourceChapterId: { type: 'string', description: 'The chapter that brought this time up. Only a note of where it came from; a moment is not tied to a chapter.' },
            }, ['label']),
        }, (args) => parse(z.object({
            label: z.string().trim().min(1),
            afterMomentId: id.optional(),
            position: z.enum(MOMENT_POSITION_PROPERTY.enum).optional(),
            sourceChapterId: id.optional(),
        }).strict(), args), async (input) => {
            const position = positionOf(input)
            const moment = await createStoryMoment(prisma, {
                ...scope,
                label: input.label,
                afterMomentId: input.afterMomentId,
                atStart: position === 'start',
                sourceChapterId: input.sourceChapterId,
            })
            return { moment: slimMoment(moment) }
        }),
        write({
            name: 'edit_story_moment',
            description: 'Rename a moment, or move it to another place on the timeline. Pass label to rename it; afterMomentId to move it right after that moment, or position "start" / "end" to move it before or after every other moment. A move that would make a fact end at or before it starts is refused, and the error names those facts. Move a misplaced moment rather than deleting and recreating it: the facts that start or end at it keep pointing at it. Returns the moment: id, label and storyOrder.',
            keywords: '剧情状态、时间点、改名、移动时间点、调整顺序',
            parameters: objectSchema({
                momentId: { type: 'string' },
                label: { type: 'string', description: 'The new label.' },
                afterMomentId: { type: 'string', description: 'Move it right after this moment.' },
                position: MOVE_POSITION_PROPERTY,
            }, ['momentId']),
        }, (args) => parse(z.object({
            momentId: id,
            label: z.string().trim().min(1).optional(),
            afterMomentId: id.optional(),
            position: z.enum(MOVE_POSITION_PROPERTY.enum).optional(),
        }).strict(), args), async (input) => {
            const position = positionOf(input)
            if (input.label === undefined && !input.afterMomentId && !position) throw new Error('Pass label, afterMomentId or position.')
            let afterMomentId = input.afterMomentId
            if (position === 'end') {
                const last = await prisma.storyMoment.findFirst({
                    where: { novelId, id: { not: input.momentId } },
                    orderBy: { storyOrder: 'desc' },
                    select: { id: true },
                })
                if (!last && input.label === undefined) throw new Error('It is the only moment, so it cannot move.')
                afterMomentId = last?.id
            }
            const moment = await editStoryMoment(prisma, {
                ...scope,
                momentId: input.momentId,
                label: input.label,
                afterMomentId,
                atStart: position === 'start',
            })
            return { moment: slimMoment(moment) }
        }),
        write({
            name: 'delete_story_moment',
            description: 'Delete a moment that nothing refers to. Refused while a fact starts or ends at it or a source (current or replaced) is set to it; a misplaced moment should be moved with edit_story_moment instead. Returns deletedMomentId.',
            keywords: '剧情状态、时间点、删除时间点',
            destructive: true,
            parameters: objectSchema({
                momentId: { type: 'string' },
            }, ['momentId']),
        }, (args) => parse(z.object({ momentId: id }).strict(), args), async (input) => {
            const deleted = await deleteStoryMoment(prisma, { ...scope, momentId: input.momentId })
            return { deletedMomentId: deleted.id }
        }),
        write({
            name: 'upsert_story_entity',
            description: [
                'Create or change a person or thing in the ledger (an entity). Facts written with names find or create their entities by themselves, so this tool is for what facts cannot say: a summary that tells namesakes apart, aliases, a term binding, a new name or kind.',
                `- With entityId, only what you pass changes. Without it, \`name\` finds the entity whose name or alias it is (${ENTITY_NAME_RULE}) and updates it; when no entity has that name, \`kind\` is required to create it.`,
                '- `aliases: { add, remove }` adds or removes other names the story uses: titles, former names, short forms. Names in facts match aliases too. Removing an alias that is not there is not an error.',
                '- `termId` binds the entity to a term of this novel (null unbinds it). The ledger\'s entities are not terms: do not create terms for them.',
                'Returns entityId, name, kind, created (whether it is new), aliasCount, and termId when it is bound to a term.',
            ].join('\n'),
            keywords: '剧情状态、人物与事物、实体、别名、简介、绑定词条',
            parameters: objectSchema({
                entityId: { type: 'string', description: 'The entity to change. Omit to find it by name, or create it.' },
                name: { type: 'string', description: 'With entityId: a new name. Without: the name to find or create.' },
                kind: { type: 'string', enum: STORY_ENTITY_KINDS, description: 'What it is: CHARACTER, LOCATION, ITEM, ORGANIZATION, EVENT (a named event such as a tournament), INFORMATION, CONCEPT (a technique, a realm), OTHER. Required to create.' },
                summary: { type: ['string', 'null'], description: 'A short note that tells it apart from namesakes. "" or null clears it.' },
                termId: { type: ['string', 'null'], description: 'A term id of this novel to bind it to; null unbinds it.' },
                aliases: objectSchema({
                    add: { type: 'array', items: { type: 'string' }, description: 'Other names to add.' },
                    remove: { type: 'array', items: { type: 'string' }, description: 'Aliases to remove, as written.' },
                }),
            }),
        }, (args) => parse(z.object({
            entityId: id.optional(),
            name: name.optional(),
            kind: entityKind.optional(),
            summary: z.string().nullable().optional(),
            termId: z.string().trim().nullable().optional(),
            aliases: z.object({ add: z.array(name).optional(), remove: z.array(name).optional() }).strict().optional(),
        }).strict(), args), async (input) => {
            if (!input.entityId && !input.name) throw new Error('Pass entityId, or name to find or create the entity.')
            const { entity, created } = await upsertStoryEntity(prisma, { ...scope, ...input })
            return {
                entityId: entity.id,
                name: entity.name,
                kind: entity.kind,
                created,
                aliasCount: entity.aliases.length,
                ...(entity.termId ? { termId: entity.termId } : {}),
            }
        }),
        write({
            name: 'merge_story_entities',
            description: 'Merge a duplicate entity into the one that stays, when two entities are the same person or thing (when unsure, ask the author). fromEntityId is absorbed and deleted; intoEntityId remains. Aliases and facts move to intoEntityId, the absorbed name becomes an alias of it, facts that become identical are collapsed into one, and intoEntityId keeps its own term binding. Returns intoEntityId, its name, and mergedEntityId (the one that is gone).',
            keywords: '剧情状态、人物与事物、合并、重复、重名',
            destructive: true,
            parameters: objectSchema({
                fromEntityId: { type: 'string', description: 'The duplicate to absorb and delete.' },
                intoEntityId: { type: 'string', description: 'The entity that stays.' },
            }, ['fromEntityId', 'intoEntityId']),
        }, (args) => parse(z.object({ fromEntityId: id, intoEntityId: id }).strict(), args), async (input) => {
            const entity = await mergeStoryEntities(prisma, { ...scope, ...input })
            return { intoEntityId: entity.id, name: entity.name, mergedEntityId: input.fromEntityId }
        }),
        write({
            name: 'delete_story_entity',
            description: 'Delete an entity created by mistake. Refused while it is bound to a term, or while a fact that still has a source names it: edit or delete those facts, or merge the entity into another, first. Facts without a source that name it are deleted with it. Returns deletedEntityId, and deletedFactCount when facts went with it.',
            keywords: '剧情状态、人物与事物、删除实体',
            destructive: true,
            parameters: objectSchema({
                entityId: { type: 'string' },
            }, ['entityId']),
        }, (args) => parse(z.object({ entityId: id }).strict(), args), async (input) => {
            const deleted = await deleteStoryEntity(prisma, { ...scope, entityId: input.entityId })
            return { deletedEntityId: deleted.id, ...counted('deletedFactCount', deleted.deletedFactIds) }
        }),
        write({
            name: 'sync_chapter_story_episode',
            description: [
                'Record what a chapter\'s saved summary says: the story moved on. The tool reads the summary itself and keeps it as the source of the facts you pass, so write the summary first (update_chapter_summary); an empty summary cannot be recorded. Use assert_story_facts instead for what the author states in chat, and edit_story_facts / delete_story_facts when the ledger is simply wrong. The built-in story-state skill has the full procedure; read it before the first write.',
                '- `facts`: each item is `{ factId }` to attach a fact already in the ledger (do not write a fact again in other words), or a new fact. Pass [] when there is nothing to add.',
                '- `closeFacts`: states the story changed in this chapter (someone left a place, a wound healed), each ended at the moment of the change.',
                '- `dropFactIds`: facts attached to this chapter that its summary does not say. A dropped fact with no other source is deleted.',
                '- When the summary is the same as when the chapter was last recorded, the facts are added to the chapter\'s current source (those already there are left alone) and closures apply: call again to add what was missed.',
                '- When the summary has changed since (or the chapter was never recorded), a new source replaces the old one and the result says `revised: true`. Then choose:',
                '  - the same facts still hold (reworded, a typo fixed, a sentence added): pass `carryOver: true`. The new source keeps every fact and every end the old one had, and its referenceMomentId unless you pass another; facts / closeFacts / dropFactIds apply on top. One call, nothing to copy.',
                '  - the chapter was rewritten: leave carryOver out and pass the facts afresh, `{ factId }` for those still true. Facts only the old summary had come back in `lostSourceFactIds`: they have no source now; attach them again or delete them. States the old source had ended hold again and come back in `reopenedFactIds`: end them again if the summary still says so.',
                'Returns episodeId (the chapter\'s source) and attachedCount (the facts passed, now on the source). Only when there is something to say: revised, createdFactIds (the new ones among them, in order), createdEntities (entities your names created: tell the author), carriedCount (what carryOver kept), closedCount, droppedCount, deletedCount, reopenedFactIds and lostSourceFactIds.',
            ].join('\n'),
            keywords: '剧情状态、记入章节、同步章节、章节摘要、事实、出处',
            parameters: objectSchema({
                chapterId: { type: 'string', description: 'The chapter whose saved summary is recorded.' },
                referenceMomentId: { type: 'string', description: 'The moment the summary is mainly about.' },
                facts: { type: 'array', items: FACT_ITEM_SCHEMA },
                closeFacts: CLOSE_FACTS_SCHEMA,
                dropFactIds: { type: 'array', items: { type: 'string' }, description: 'Facts to take off this chapter\'s source.' },
                carryOver: { type: 'boolean', description: 'Only matters when the summary changed since it was last recorded: true keeps the old source\'s facts and ends on the new one.' },
            }, ['chapterId', 'facts']),
        }, (args) => {
            const input = parse(syncInput, args)
            return { ...input, facts: parseFactItems(input.facts, 'facts') }
        }, async (input) => {
            const result = await syncChapterStoryEpisode(prisma, { ...scope, ...input })
            return {
                episodeId: result.episodeId,
                ...(result.revised ? { revised: true } : {}),
                attachedCount: result.attachedFactIds.length,
                ...counted('carriedCount', result.carriedFactIds),
                ...counted('closedCount', result.closedFactIds),
                ...counted('droppedCount', result.droppedFactIds),
                ...counted('deletedCount', result.deletedFactIds),
                ...present({
                    createdFactIds: result.createdFactIds,
                    createdEntities: result.createdEntities,
                    reopenedFactIds: result.reopenedFactIds,
                    lostSourceFactIds: result.lostSourceFactIds,
                }),
            }
        }, (input) => [input.chapterId]),
        write({
            name: 'assert_story_facts',
            description: [
                'Record facts the author has stated as settled in chat, for example 「玄机子其实是赵无极的师兄」. The author\'s words, condensed into `content`, become the facts\' source (shown as 作者确认). Only for what the author said is so: never for brainstorming, questions, options or your own suggestions. Use sync_chapter_story_episode for what a chapter summary says, and edit_story_facts when the ledger is wrong.',
                '- Subjects and objects can be names, so one call is enough: no need to look entities up, create them or create a moment first.',
                '- `facts` and `closeFacts` work as in sync_chapter_story_episode: `{ factId }` attaches a fact already in the ledger; closeFacts ends states the author says have changed.',
                'Returns episodeId (retract_story_episode takes it) and attachedCount, and when there are any: createdFactIds (in the order passed), createdEntities (tell the author) and closedCount.',
            ].join('\n'),
            keywords: '剧情状态、作者确认、设定、记录事实',
            parameters: objectSchema({
                content: { type: 'string', description: 'What the author said, in one or two clear sentences.' },
                referenceMomentId: { type: 'string', description: 'The moment the statement is about, if any.' },
                facts: { type: 'array', items: FACT_ITEM_SCHEMA },
                closeFacts: CLOSE_FACTS_SCHEMA,
            }, ['content', 'facts']),
        }, (args) => {
            const input = parse(assertInput, args)
            return { ...input, facts: parseFactItems(input.facts, 'facts') }
        }, async (input) => {
            const result = await assertManualStoryEpisode(prisma, { ...scope, ...input })
            return {
                episodeId: result.episodeId,
                attachedCount: result.attachedFactIds.length,
                ...counted('closedCount', result.closedFactIds),
                ...present({ createdFactIds: result.createdFactIds, createdEntities: result.createdEntities }),
            }
        }),
        write({
            name: 'retract_story_episode',
            description: 'Take back, as a whole, something the author stated earlier through assert_story_facts, when the author withdraws it. The source stops counting; states it ended hold again (reopenedFactIds); facts that only it supported lose their source (lostSourceFactIds): delete them with delete_story_facts, since the author withdrew them. To take back one fact, delete that fact instead. A chapter summary\'s source cannot be retracted: it follows the summary. Returns episodeId, and reopenedFactIds and lostSourceFactIds when there are any.',
            keywords: '剧情状态、撤回、作者收回、撤销设定',
            destructive: true,
            parameters: objectSchema({
                episodeId: { type: 'string', description: 'The source assert_story_facts returned; also among the facts\' episodeIds.' },
            }, ['episodeId']),
        }, (args) => parse(z.object({ episodeId: id }).strict(), args), async (input) => {
            const result = await retractManualStoryEpisode(prisma, { ...scope, episodeId: input.episodeId })
            return { episodeId: result.episodeId, ...present({ reopenedFactIds: result.reopenedFactIds, lostSourceFactIds: result.lostSourceFactIds }) }
        }),
        write({
            name: 'edit_story_facts',
            description: [
                'Correct facts the ledger has wrong, in place: sentence, category, subject, object, value, start or end. Use it when the ledger does not match the saved summary or what the author said; that is a correction and needs no new source and no confirmation. To change what is true in the story you need the author\'s word, and a change that happens in the story (a state ending) is recorded with closeFacts of sync_chapter_story_episode or assert_story_facts, not here.',
                `- \`edits\`: 1 to ${MAX_STORY_FACT_BATCH}, each \`{ factId, ...the fields to change }\`, a fact at most once. Each edit stands alone: what is wrong with one does not stop the others.`,
                '- A field left out stays as it is; null clears the object, the value or a moment. `validToMomentId: null` makes an ended state hold again.',
                '- `category: "EVENT"` clears the end by itself.',
                '- subject and object are names resolved like in the writing tools; subjectKind / objectKind create a new entity.',
                'Returns edited (how many were made), createdEntities when names created any, and failed when some were refused: `{ index, factId, error }`, index counted from 0 in `edits`. The others are saved, so pass only the failed ones again. When all are refused the call fails.',
            ].join('\n'),
            keywords: '剧情状态、改错、修改事实、归类、类别、起止',
            resolvesIds: true,
            parameters: objectSchema({
                edits: { type: 'array', minItems: 1, maxItems: MAX_STORY_FACT_BATCH, items: FACT_EDIT_SCHEMA },
            }, ['edits']),
        }, (args) => parse(z.object({
            edits: z.array(z.unknown())
                .min(1, { error: 'pass at least one edit.' })
                .max(MAX_STORY_FACT_BATCH, { error: `pass at most ${MAX_STORY_FACT_BATCH} edits at a time; split the batch.` }),
        }).strict(), args), async (input) => {
            const failed: Array<{ index: number; error: string }> = []
            const ready: Array<{ index: number; edit: z.infer<typeof factEdit> }> = []
            for (const [index, { item, error }] of (await resolveIdItems(novelId, input.edits)).entries()) {
                const parsed = factEdit.safeParse(item)
                if (error || !parsed.success) failed.push({ index, error: error ?? describeIssues(parsed.error!) })
                else ready.push({ index, edit: parsed.data })
            }
            const result = ready.length > 0
                ? await editStoryFacts(prisma, { ...scope, edits: ready.map(({ edit }) => edit) })
                : { editedFactIds: [], failed: [], createdEntities: [] }
            failed.push(...result.failed.map(({ index, error }) => ({ index: ready[index].index, error })))
            const report = reportFailedEdits(input.edits, failed)
            if (result.editedFactIds.length === 0) {
                throw new Error(`No fact was edited. ${report.map(({ index, error }) => `edits[${index}]: ${error}`).join(' ')}`)
            }
            return { edited: result.editedFactIds.length, ...present({ createdEntities: result.createdEntities, failed: report }) }
        }),
        write({
            name: 'delete_story_facts',
            description: `Delete facts that should not be in the ledger at all, with their links to sources: 1 to ${MAX_STORY_FACT_BATCH} ids per call, all or nothing (an unknown id deletes nothing). To take a fact off one chapter's source only, use dropFactIds of sync_chapter_story_episode; to fix a fact, edit_story_facts. Returns deleted, how many.`,
            keywords: '剧情状态、删除事实、改错',
            destructive: true,
            parameters: objectSchema({
                factIds: { type: 'array', minItems: 1, maxItems: MAX_STORY_FACT_BATCH, items: { type: 'string' } },
            }, ['factIds']),
        }, (args) => parse(z.object({
            factIds: z.array(id)
                .min(1, { error: 'pass at least one fact id.' })
                .max(MAX_STORY_FACT_BATCH, { error: `pass at most ${MAX_STORY_FACT_BATCH} fact ids at a time; split the batch.` }),
        }).strict(), args), async (input) => {
            const result = await deleteStoryFacts(prisma, { ...scope, factIds: input.factIds })
            return { deleted: result.deletedFactIds.length }
        }),
    ]
}
