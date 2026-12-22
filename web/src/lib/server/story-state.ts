import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

import type { Prisma, PrismaClient } from '@/generated/prisma/client'
import { syncNovelStoryRetrievalIndexes } from '@/lib/server/story-retrieval-index'
import { storyFactSourcing } from '@/lib/server/story-shapes'
import { storyStateCoverage, type StoryStateCoverage } from '@/lib/server/story-state-coverage'
import {
    MAX_STORY_OBJECT_VALUE_LENGTH,
    STORED_STORY_FACT_CATEGORIES,
    STORY_ENTITY_KINDS,
    STORY_FACT_CATEGORIES,
    UNCATEGORIZED_STORY_FACT,
    isStoryEvent,
    storyFactHolds,
    storyFactPhase,
    type StoredStoryFactCategory,
    type StoryEntityKind,
    type StoryFactCategory,
    type StoryStateChapterRef,
    type StoryStateFact,
    type StoryStatePending,
    type StoryStateSnapshot,
    type StoryStateSource,
    type StoryStateSourceKind,
} from '@/lib/story-state-model'
import { getTermStateEntries } from '@/lib/term-state'

// The server side of Story State. Every exported write takes the owner and the novel, checks that the novel is
// the owner's, and brings the search index in line afterwards. Reads for the editor views and the Agent's
// workspace go through getStoryStateSnapshot; the Agent's queries through findStoryEntities, listStoryEntities,
// queryStoryFacts, getStoryStateCoverage, getStoryStateBeforeChapter and getStoryStatePending.

export type StoryEpisodeSyncStatus = 'fresh' | 'outdated' | 'source_empty' | 'inactive'

/** How many facts one edit or delete call may touch. */
export const MAX_STORY_FACT_BATCH = 100

type StoryDatabase = PrismaClient | Prisma.TransactionClient
type NovelScope = { ownerId: string; novelId: string }

const require = createRequire(import.meta.url)
const storyStateLifecycle = require('./story-state-lifecycle.cjs') as {
    deactivateStoryEpisodesForChapter: (
        db: Prisma.TransactionClient,
        chapterId: string,
    ) => Promise<{ episodeIds: string[]; reopenedFactIds: string[] }>
    reopenStoryFactsClosedBy: (db: Prisma.TransactionClient, episodeIds: string[]) => Promise<string[]>
}

// ---------------------------------------------------------------------------------------------
// Names, hashes and sources

export function normalizeStoryName(value: string) {
    return value
        .normalize('NFKC')
        .toLocaleLowerCase()
        .replace(/[\s\p{P}\p{S}]+/gu, '')
}

export function hashStoryContent(value: string) {
    return createHash('sha256').update(value.normalize('NFKC').trim(), 'utf8').digest('hex')
}

export function storyEpisodeSyncStatus(episode: {
    sourceKind: string
    inactiveAt: Date | string | null
    contentHash: string
    sourceChapterSummary?: string | null
}): StoryEpisodeSyncStatus {
    if (episode.inactiveAt) return 'inactive'
    if (episode.sourceKind !== 'CHAPTER_SUMMARY') return 'fresh'
    const summary = episode.sourceChapterSummary?.normalize('NFKC').trim() ?? ''
    if (!summary) return 'source_empty'
    return hashStoryContent(summary) === episode.contentHash ? 'fresh' : 'outdated'
}

function isDriftedStoryEpisodeSyncStatus(status: StoryEpisodeSyncStatus) {
    return status === 'outdated' || status === 'source_empty'
}

export function attachEpisodeSyncStatus<
    T extends {
        sourceKind: string
        inactiveAt: Date | string | null
        contentHash: string
        sourceChapter?: { summary: string | null } | null
    },
>(episode: T): T & { syncStatus: StoryEpisodeSyncStatus } {
    return {
        ...episode,
        syncStatus: storyEpisodeSyncStatus({
            sourceKind: episode.sourceKind,
            inactiveAt: episode.inactiveAt,
            contentHash: episode.contentHash,
            sourceChapterSummary: episode.sourceChapter?.summary,
        }),
    }
}

/** A fact is sourced while at least one of its sources still counts. */
export function isSourcedStoryFact(fact: { evidence: Array<{ episode: { inactiveAt: Date | string | null } }> }) {
    return fact.evidence.some((evidence) => !evidence.episode.inactiveAt)
}

// ---------------------------------------------------------------------------------------------
// Checks

/** Text a person reads (labels, names, sentences): trimmed, and required. */
function requiredText(value: unknown, field: string) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) throw new Error(`${field} is required.`)
    return text
}

function searchableName(name: string, field: string) {
    const normalized = normalizeStoryName(name)
    if (!normalized) throw new Error(`${field} must contain letters or digits.`)
    return normalized
}

function requireEntityKind(kind: unknown, field: string): StoryEntityKind {
    if (!STORY_ENTITY_KINDS.includes(kind as StoryEntityKind)) {
        throw new Error(`${field} must be one of ${STORY_ENTITY_KINDS.join(', ')}.`)
    }
    return kind as StoryEntityKind
}

function requireWritableCategory(category: unknown, field: string): StoryFactCategory {
    if (!STORY_FACT_CATEGORIES.includes(category as StoryFactCategory)) {
        throw new Error(`${field} must be one of ${STORY_FACT_CATEGORIES.join(', ')}.`)
    }
    return category as StoryFactCategory
}

/** A literal beside the sentence; empty means none. Only values being written are held to the length limit. */
function objectValueOf(value: string | null | undefined, field: string) {
    const text = value?.trim() ?? ''
    if (!text) return null
    if ([...text].length > MAX_STORY_OBJECT_VALUE_LENGTH) {
        throw new Error(`${field} is a short word or phrase of at most ${MAX_STORY_OBJECT_VALUE_LENGTH} characters, such as 重伤 or 师徒; the sentence belongs in factText.`)
    }
    return text
}

function uniqueIds(ids: string[], field: string) {
    const seen = new Set<string>()
    for (const id of ids) {
        if (!id) throw new Error(`${field} contains an empty id.`)
        if (seen.has(id)) throw new Error(`${field} names ${id} more than once.`)
        seen.add(id)
    }
    return [...seen]
}

async function requireOwnedNovel(prisma: StoryDatabase, ownerId: string, novelId: string) {
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: { id: true },
    })
    if (!novel) throw new Error('Novel not found.')
    return novel
}

async function requireNovelMoment(db: StoryDatabase, novelId: string, momentId: string | null | undefined) {
    if (!momentId) return null
    const moment = await db.storyMoment.findFirst({
        where: { id: momentId, novelId },
        select: { id: true, storyOrder: true },
    })
    if (!moment) throw new Error(`Story moment ${momentId} was not found in this novel.`)
    return moment
}

/** storyOrder of each of these moments that is in the novel. */
async function loadMomentOrders(db: StoryDatabase, novelId: string, momentIds: string[]) {
    if (momentIds.length === 0) return new Map<string, number>()
    const moments = await db.storyMoment.findMany({
        where: { novelId, id: { in: momentIds } },
        select: { id: true, storyOrder: true },
    })
    return new Map(moments.map((moment) => [moment.id, moment.storyOrder]))
}

function distinctIds(ids: Iterable<string | null | undefined>) {
    return [...new Set([...ids].filter((id): id is string => Boolean(id)))]
}

/** storyOrder of each of these moments; any that is not in the novel is an error. */
async function momentOrders(db: StoryDatabase, novelId: string, momentIds: Iterable<string | null | undefined>) {
    const ids = distinctIds(momentIds)
    const orders = await loadMomentOrders(db, novelId, ids)
    const missing = ids.filter((id) => !orders.has(id))
    if (missing.length > 0) throw new Error(`Story moment ${missing.join(', ')} was not found in this novel.`)
    return orders
}

async function requireNovelEntities(db: StoryDatabase, novelId: string, entityIds: Iterable<string | null | undefined>) {
    const ids = distinctIds(entityIds)
    if (ids.length === 0) return
    const found = await db.storyEntity.findMany({ where: { novelId, id: { in: ids } }, select: { id: true } })
    const known = new Set(found.map((entity) => entity.id))
    const missing = ids.filter((id) => !known.has(id))
    if (missing.length > 0) throw new Error(`Story entity ${missing.join(', ')} was not found in this novel.`)
}

async function requireActiveTerm(db: StoryDatabase, novelId: string, termId: string) {
    const termState = await db.novelTermState.findUnique({
        where: { novelId },
        select: { stateJson: true },
    })
    let state: unknown = null
    try {
        state = termState ? JSON.parse(termState.stateJson) : null
    } catch {
        state = null
    }
    const termExists = getTermStateEntries(state).some((entry) => entry.id === termId && entry.archived !== true)
    if (!termExists) throw new Error('The selected term was not found in this novel.')
}

/** Ids among these facts that still have a source that counts. */
async function factsWithActiveSource(db: StoryDatabase, factIds: string[]) {
    if (factIds.length === 0) return new Set<string>()
    const rows = await db.storyFactEvidence.findMany({
        where: { factId: { in: factIds }, episode: { inactiveAt: null } },
        select: { factId: true },
    })
    return new Set(rows.map((row) => row.factId))
}

async function deleteFacts(tx: Prisma.TransactionClient, factIds: string[]) {
    if (factIds.length === 0) return
    await tx.storyFactEvidence.deleteMany({ where: { factId: { in: factIds } } })
    await tx.storyFact.deleteMany({ where: { id: { in: factIds } } })
}

function describeFacts(facts: Array<{ id: string; factText: string }>, limit = 10) {
    const shown = facts.slice(0, limit).map((fact) => `${fact.id} (${fact.factText})`)
    return facts.length > limit ? `${shown.join('; ')}; and ${facts.length - limit} more` : shown.join('; ')
}

// ---------------------------------------------------------------------------------------------
// Moments

async function shiftStoryOrderFrom(tx: Prisma.TransactionClient, novelId: string, storyOrder: number) {
    // Two passes, because (novelId, storyOrder) is unique and SQLite checks it row by row.
    const momentCount = await tx.storyMoment.count({ where: { novelId } })
    const shift = momentCount + 1
    await tx.storyMoment.updateMany({
        where: { novelId, storyOrder: { gte: storyOrder } },
        data: { storyOrder: { increment: shift } },
    })
    await tx.storyMoment.updateMany({
        where: { novelId, storyOrder: { gte: storyOrder + shift } },
        data: { storyOrder: { decrement: shift - 1 } },
    })
}

async function closeStoryOrderGap(tx: Prisma.TransactionClient, novelId: string, deletedOrder: number) {
    const momentCount = await tx.storyMoment.count({ where: { novelId } })
    const shift = momentCount + 1
    await tx.storyMoment.updateMany({
        where: { novelId, storyOrder: { gt: deletedOrder } },
        data: { storyOrder: { increment: shift } },
    })
    await tx.storyMoment.updateMany({
        where: { novelId, storyOrder: { gt: deletedOrder + shift } },
        data: { storyOrder: { decrement: shift + 1 } },
    })
}

/**
 * Gives the moments of a novel the orders 0, 1, 2… in the order of `orderedIds`. Only moments whose order
 * changes are written: first all of them to values above every current one, then to their places, so the
 * unique (novelId, storyOrder) never sees two moments on one value.
 */
async function writeStoryOrder(
    tx: Prisma.TransactionClient,
    current: Array<{ id: string; storyOrder: number }>,
    orderedIds: string[],
) {
    const before = new Map(current.map((moment) => [moment.id, moment.storyOrder]))
    const changed = orderedIds
        .map((id, index) => ({ id, index }))
        .filter(({ id, index }) => before.get(id) !== index)
    if (changed.length === 0) return
    const above = Math.max(orderedIds.length, ...current.map((moment) => moment.storyOrder)) + 1
    for (const { id, index } of changed) await tx.storyMoment.update({ where: { id }, data: { storyOrder: above + index } })
    for (const { id, index } of changed) await tx.storyMoment.update({ where: { id }, data: { storyOrder: index } })
}

const momentSelect = { id: true, label: true, storyOrder: true, sourceChapterId: true } as const

/** A new moment goes after `afterMomentId`, first with `atStart`, and last when neither is given. */
export async function createStoryMoment(
    prisma: PrismaClient,
    input: NovelScope & {
        label: string
        afterMomentId?: string | null
        atStart?: boolean
        sourceChapterId?: string | null
    },
) {
    const label = requiredText(input.label, 'label')
    if (input.afterMomentId && input.atStart) throw new Error('Pass afterMomentId or atStart, not both.')
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)

    return prisma.$transaction(async (tx) => {
        const afterMoment = await requireNovelMoment(tx, input.novelId, input.afterMomentId)
        if (input.sourceChapterId) {
            const chapter = await tx.chapter.findFirst({
                where: { id: input.sourceChapterId, novelId: input.novelId },
                select: { id: true },
            })
            if (!chapter) throw new Error('Source chapter was not found in this novel.')
        }

        let storyOrder: number
        if (afterMoment) {
            storyOrder = afterMoment.storyOrder + 1
        } else {
            const edge = await tx.storyMoment.findFirst({
                where: { novelId: input.novelId },
                orderBy: { storyOrder: input.atStart ? 'asc' : 'desc' },
                select: { storyOrder: true },
            })
            storyOrder = !edge ? 0 : input.atStart ? edge.storyOrder : edge.storyOrder + 1
        }
        await shiftStoryOrderFrom(tx, input.novelId, storyOrder)
        return tx.storyMoment.create({
            data: {
                novelId: input.novelId,
                label,
                storyOrder,
                sourceChapterId: input.sourceChapterId || null,
            },
            select: momentSelect,
        })
    })
}

/**
 * Renames a moment and/or moves it after another one (`afterMomentId`) or to the start (`atStart`). A move that
 * would leave a fact ending at or before it starts is refused, naming the facts.
 */
export async function editStoryMoment(
    prisma: PrismaClient,
    input: NovelScope & {
        momentId: string
        label?: string
        afterMomentId?: string | null
        atStart?: boolean
    },
) {
    if (input.afterMomentId && input.atStart) throw new Error('Pass afterMomentId or atStart, not both.')
    const label = input.label === undefined ? undefined : requiredText(input.label, 'label')
    const moves = Boolean(input.afterMomentId || input.atStart)
    if (label === undefined && !moves) throw new Error('Pass label, afterMomentId or atStart.')
    if (input.afterMomentId === input.momentId) throw new Error('A moment cannot move after itself.')
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)

    return prisma.$transaction(async (tx) => {
        const moments = await tx.storyMoment.findMany({
            where: { novelId: input.novelId },
            select: { id: true, storyOrder: true },
            orderBy: { storyOrder: 'asc' },
        })
        if (!moments.some((moment) => moment.id === input.momentId)) throw new Error('Story moment not found.')

        if (moves) {
            const orderedIds = moments.filter((moment) => moment.id !== input.momentId).map((moment) => moment.id)
            let index = 0
            if (input.afterMomentId) {
                const after = orderedIds.indexOf(input.afterMomentId)
                if (after < 0) throw new Error(`Story moment ${input.afterMomentId} was not found in this novel.`)
                index = after + 1
            }
            orderedIds.splice(index, 0, input.momentId)
            const nextOrder = new Map(orderedIds.map((id, order) => [id, order]))
            // Only an interval with this moment at one end can change its direction.
            const facts = await tx.storyFact.findMany({
                where: {
                    novelId: input.novelId,
                    validFromMomentId: { not: null },
                    validToMomentId: { not: null },
                    OR: [{ validFromMomentId: input.momentId }, { validToMomentId: input.momentId }],
                },
                select: { id: true, factText: true, validFromMomentId: true, validToMomentId: true },
                orderBy: { createdAt: 'asc' },
            })
            const broken = facts.filter((fact) =>
                nextOrder.get(fact.validFromMomentId!)! >= nextOrder.get(fact.validToMomentId!)!)
            if (broken.length > 0) {
                throw new Error(`Moving this moment would end ${broken.length} fact(s) at or before their start: ${describeFacts(broken)}. Edit their moments first.`)
            }
            await writeStoryOrder(tx, moments, orderedIds)
        }
        if (label !== undefined) {
            await tx.storyMoment.update({ where: { id: input.momentId }, data: { label } })
        }
        return tx.storyMoment.findUniqueOrThrow({ where: { id: input.momentId }, select: momentSelect })
    })
}

export async function deleteStoryMoment(
    prisma: PrismaClient,
    input: NovelScope & { momentId: string },
) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    return prisma.$transaction(async (tx) => {
        const moment = await tx.storyMoment.findFirst({
            where: { id: input.momentId, novelId: input.novelId },
            include: {
                _count: { select: { episodes: true, factsStarting: true, factsEnding: true } },
            },
        })
        if (!moment) throw new Error('Story moment not found.')
        const references = moment._count.episodes + moment._count.factsStarting + moment._count.factsEnding
        if (references > 0) {
            throw new Error('Story moment still has episode or fact references and cannot be deleted.')
        }
        await tx.storyMoment.delete({ where: { id: moment.id } })
        await closeStoryOrderGap(tx, input.novelId, moment.storyOrder)
        return { id: moment.id }
    })
}

// ---------------------------------------------------------------------------------------------
// Entities

type StoryEntityRef = { id: string; name: string; kind: string }

const entityWithAliases = { aliases: { orderBy: { createdAt: 'asc' } } } as const

/** An entity names are matched against. One that a write is about to create has no id ('') until it is written. */
type KnownStoryEntity = StoryEntityRef & { normalizedName: string; aliases: Array<{ alias: string; normalizedAlias: string }> }

async function loadKnownEntities(db: StoryDatabase, novelId: string): Promise<KnownStoryEntity[]> {
    return db.storyEntity.findMany({
        where: { novelId },
        select: { id: true, name: true, kind: true, normalizedName: true, aliases: { select: { alias: true, normalizedAlias: true }, orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'asc' },
    })
}

function namesOf(entity: KnownStoryEntity) {
    return [entity.normalizedName, ...entity.aliases.map((alias) => alias.normalizedAlias)]
}

/** Entities whose name or one of whose aliases is exactly this normalized name. */
function entitiesNamed(known: KnownStoryEntity[], normalizedName: string) {
    return known.filter((entity) => namesOf(entity).includes(normalizedName))
}

/** Up to five entities whose name or alias contains the text, or is contained in it. */
function entitiesNamedLike(known: KnownStoryEntity[], normalizedName: string) {
    return known
        .filter((entity) => entity.id && namesOf(entity).some((key) => key.includes(normalizedName) || normalizedName.includes(key)))
        .slice(0, 5)
}

function listEntities(entities: StoryEntityRef[]) {
    return entities.map((entity) => `${entity.id} (${entity.name}, ${entity.kind})`).join('; ')
}

/**
 * The entity a name in a fact stands for: the one entity whose name or alias it is; one still to be created
 * (saveEntity) when none is and a kind came with the name; otherwise an error that names the candidates.
 * Writes nothing. The caller adds an entity still to be created to `known`, so the next use of the name finds it.
 */
function matchStoryEntity(
    known: KnownStoryEntity[],
    target: { name: string; kind?: StoryEntityKind; field: string; idField: string; kindField: string },
): KnownStoryEntity {
    const name = requiredText(target.name, target.field)
    const normalizedName = searchableName(name, target.field)
    const matches = entitiesNamed(known, normalizedName)
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) {
        throw new Error(`${target.field} "${name}" names ${matches.length} entities: ${listEntities(matches)}. Pass ${target.idField} with one of these ids.`)
    }
    if (target.kind) return { id: '', name, normalizedName, kind: requireEntityKind(target.kind, target.kindField), aliases: [] }
    const near = entitiesNamedLike(known, normalizedName)
    throw new Error(near.length > 0
        ? `${target.field}: no entity is named "${name}". Pass ${target.idField} for one of these: ${listEntities(near)}; or pass ${target.kindField} to create "${name}".`
        : `${target.field}: no entity is named "${name}" or anything like it. Pass ${target.kindField} to create it.`)
}

/** The entity's id, after creating it when matchStoryEntity said it is still to be created. New ones are added to `created`. */
async function saveEntity(tx: Prisma.TransactionClient, novelId: string, entity: KnownStoryEntity, created: StoryEntityRef[]) {
    if (!entity.id) {
        const saved = await tx.storyEntity.create({
            data: { novelId, name: entity.name, normalizedName: entity.normalizedName, kind: entity.kind },
            select: { id: true, name: true, kind: true },
        })
        entity.id = saved.id
        created.push(saved)
    }
    return entity.id
}

/**
 * Updates the entity `entityId` names, changing only what is passed. Without `entityId`, `name` finds the
 * entity whose name or alias it is (and is not changed on it); with no such entity, `kind` creates one.
 * `aliases.remove` takes alias texts, matched the way names are; removing one that is not there is no error.
 * `created` says whether the entity is new.
 */
export async function upsertStoryEntity(
    prisma: PrismaClient,
    input: NovelScope & {
        entityId?: string | null
        name?: string
        kind?: StoryEntityKind
        summary?: string | null
        termId?: string | null
        aliases?: { add?: string[]; remove?: string[] }
    },
) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const name = input.name === undefined ? undefined : requiredText(input.name, 'name')
    const normalizedName = name === undefined ? undefined : searchableName(name, 'name')
    const kind = input.kind === undefined ? undefined : requireEntityKind(input.kind, 'kind')
    const addAliases = (input.aliases?.add ?? []).map((alias) => {
        const text = requiredText(alias, 'aliases.add')
        return { alias: text, normalizedAlias: searchableName(text, 'aliases.add') }
    })
    const removeAliases = (input.aliases?.remove ?? []).map((alias) => searchableName(requiredText(alias, 'aliases.remove'), 'aliases.remove'))
    const both = addAliases.find((alias) => removeAliases.includes(alias.normalizedAlias))
    if (both) throw new Error(`aliases: "${both.alias}" is both added and removed.`)
    if (input.termId) await requireActiveTerm(prisma, input.novelId, input.termId)
    const fields = {
        ...(kind !== undefined ? { kind } : {}),
        ...(input.summary !== undefined ? { summary: input.summary?.trim() || null } : {}),
        ...(input.termId !== undefined ? { termId: input.termId || null } : {}),
    }

    const result = await prisma.$transaction(async (tx) => {
        let entityId = input.entityId || null
        let created = false
        if (entityId) {
            const found = await tx.storyEntity.findFirst({ where: { id: entityId, novelId: input.novelId }, select: { id: true } })
            if (!found) throw new Error('Story entity not found.')
            const changes = { ...fields, ...(name !== undefined ? { name, normalizedName } : {}) }
            if (Object.keys(changes).length === 0 && addAliases.length === 0 && removeAliases.length === 0) {
                throw new Error('Pass what to change: name, kind, summary, termId or aliases.')
            }
            if (Object.keys(changes).length > 0) await tx.storyEntity.update({ where: { id: entityId }, data: changes })
        } else {
            if (name === undefined || normalizedName === undefined) throw new Error('Pass entityId, or name to find or create the entity.')
            const matches = entitiesNamed(await loadKnownEntities(tx, input.novelId), normalizedName)
            if (matches.length > 1) {
                throw new Error(`"${name}" names ${matches.length} entities: ${listEntities(matches)}. Pass entityId with one of these ids.`)
            }
            entityId = matches[0]?.id ?? null
            if (entityId) {
                if (Object.keys(fields).length > 0) await tx.storyEntity.update({ where: { id: entityId }, data: fields })
            } else {
                if (!kind) throw new Error(`No entity is named "${name}". Pass kind to create it.`)
                const createdEntity = await tx.storyEntity.create({
                    data: { novelId: input.novelId, name, normalizedName, ...fields, kind },
                    select: { id: true },
                })
                entityId = createdEntity.id
                created = true
            }
        }

        if (removeAliases.length > 0) {
            await tx.storyEntityAlias.deleteMany({ where: { entityId, normalizedAlias: { in: removeAliases } } })
        }
        const current = await tx.storyEntity.findUniqueOrThrow({ where: { id: entityId }, select: { normalizedName: true } })
        for (const alias of addAliases) {
            // An alias that is the entity's own name says nothing.
            if (alias.normalizedAlias === current.normalizedName) continue
            await tx.storyEntityAlias.upsert({
                where: { entityId_normalizedAlias: { entityId, normalizedAlias: alias.normalizedAlias } },
                create: { novelId: input.novelId, entityId, alias: alias.alias, normalizedAlias: alias.normalizedAlias },
                update: { alias: alias.alias },
            })
        }
        return { entity: await tx.storyEntity.findUniqueOrThrow({ where: { id: entityId }, include: entityWithAliases }), created }
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

function storyFactIdentity(fact: {
    subjectEntityId: string
    category: string
    objectEntityId: string | null
    objectValue: string | null
    factText: string
    validFromMomentId: string | null
    validToMomentId: string | null
}) {
    return [
        fact.subjectEntityId,
        fact.category,
        fact.objectEntityId ?? '',
        fact.objectValue ?? '',
        fact.factText,
        fact.validFromMomentId ?? '',
        fact.validToMomentId ?? '',
    ].join('\0')
}

/**
 * Moves the aliases and facts of `fromEntityId` to `intoEntityId` and deletes it. Its name becomes an alias of
 * the survivor. Facts that become identical collapse into the oldest, which takes the others' sources. The
 * survivor keeps its own term binding.
 */
export async function mergeStoryEntities(
    prisma: PrismaClient,
    input: NovelScope & { fromEntityId: string; intoEntityId: string },
) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    if (input.fromEntityId === input.intoEntityId) {
        throw new Error('Cannot merge an entity into itself.')
    }

    const entity = await prisma.$transaction(async (tx) => {
        const [from, into] = await Promise.all([
            tx.storyEntity.findFirst({
                where: { id: input.fromEntityId, novelId: input.novelId },
                include: { aliases: true },
            }),
            tx.storyEntity.findFirst({
                where: { id: input.intoEntityId, novelId: input.novelId },
                include: { aliases: { select: { normalizedAlias: true } } },
            }),
        ])
        if (!from || !into) throw new Error('Story entity not found.')

        const intoKeys = new Set([into.normalizedName, ...into.aliases.map((alias) => alias.normalizedAlias)])
        for (const alias of from.aliases) {
            if (intoKeys.has(alias.normalizedAlias)) continue
            await tx.storyEntityAlias.update({
                where: { id: alias.id },
                data: { entityId: into.id },
            })
            intoKeys.add(alias.normalizedAlias)
        }
        if (!intoKeys.has(from.normalizedName)) {
            await tx.storyEntityAlias.create({
                data: { novelId: input.novelId, entityId: into.id, alias: from.name, normalizedAlias: from.normalizedName },
            })
        }

        await tx.storyFact.updateMany({
            where: { novelId: input.novelId, subjectEntityId: from.id },
            data: { subjectEntityId: into.id },
        })
        await tx.storyFact.updateMany({
            where: { novelId: input.novelId, objectEntityId: from.id },
            data: { objectEntityId: into.id },
        })

        const facts = await tx.storyFact.findMany({
            where: {
                novelId: input.novelId,
                OR: [{ subjectEntityId: into.id }, { objectEntityId: into.id }],
            },
            include: { evidence: { select: { episodeId: true, createdAt: true } } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
        const keeperByKey = new Map<string, (typeof facts)[number]>()
        for (const fact of facts) {
            const key = storyFactIdentity(fact)
            const keeper = keeperByKey.get(key)
            if (!keeper) {
                keeperByKey.set(key, fact)
                continue
            }
            for (const evidence of fact.evidence) {
                if (keeper.evidence.some((item) => item.episodeId === evidence.episodeId)) continue
                await tx.storyFactEvidence.create({
                    data: { factId: keeper.id, episodeId: evidence.episodeId, createdAt: evidence.createdAt },
                })
                keeper.evidence.push(evidence)
            }
            if (!keeper.closedByEpisodeId && fact.closedByEpisodeId) {
                await tx.storyFact.update({ where: { id: keeper.id }, data: { closedByEpisodeId: fact.closedByEpisodeId } })
                keeper.closedByEpisodeId = fact.closedByEpisodeId
            }
            await deleteFacts(tx, [fact.id])
        }

        await tx.storyEntity.delete({ where: { id: from.id } })
        return tx.storyEntity.findFirstOrThrow({ where: { id: into.id }, include: entityWithAliases })
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return entity
}

/**
 * Deletes an entity that no term is bound to and no sourced fact points at. Facts without a source that point
 * at it go with it.
 */
export async function deleteStoryEntity(
    prisma: PrismaClient,
    input: NovelScope & { entityId: string },
) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const result = await prisma.$transaction(async (tx) => {
        const entity = await tx.storyEntity.findFirst({
            where: { id: input.entityId, novelId: input.novelId },
            select: { id: true, termId: true },
        })
        if (!entity) throw new Error('Story entity not found.')
        if (entity.termId) throw new Error('Unbind the Term before deleting this entity.')
        const facts = await tx.storyFact.findMany({
            where: { novelId: input.novelId, OR: [{ subjectEntityId: entity.id }, { objectEntityId: entity.id }] },
            select: { id: true, factText: true, evidence: { select: { episode: { select: { inactiveAt: true } } } } },
            orderBy: { createdAt: 'asc' },
        })
        const sourced = facts.filter(isSourcedStoryFact)
        if (sourced.length > 0) {
            throw new Error(`Story entity still has ${sourced.length} fact(s) with a source and cannot be deleted: ${describeFacts(sourced)}. Delete or edit those facts, or merge the entity into another.`)
        }
        const deletedFactIds = facts.map((fact) => fact.id)
        await deleteFacts(tx, deletedFactIds)
        await tx.storyEntityAlias.deleteMany({ where: { entityId: entity.id } })
        await tx.storyEntity.delete({ where: { id: entity.id } })
        return { id: entity.id, deletedFactIds }
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

// ---------------------------------------------------------------------------------------------
// Sources: chapter summaries and the author's word

/**
 * A new fact for a source. The subject is a name (`subject`, resolved as entity names are, with `subjectKind`
 * to create it) or an id; the object likewise, or absent. `objectValue` is a short literal beside or instead of
 * the object. An EVENT happens at `validFromMomentId` and has no `validToMomentId`.
 */
type NewStoryFact = {
    subject?: string
    subjectEntityId?: string
    subjectKind?: StoryEntityKind
    category: StoryFactCategory
    object?: string
    objectEntityId?: string
    objectKind?: StoryEntityKind
    objectValue?: string
    factText: string
    validFromMomentId?: string | null
    validToMomentId?: string | null
}

/** A fact for a source: `{ factId }` attaches an existing fact, anything else is a new one. */
export type StoryFactAssertion = { factId: string } | NewStoryFact

/** Ends a state at a moment because the story moved on. The source that ends it is recorded on the fact. */
type StoryFactClosure = {
    factId: string
    validToMomentId: string
}

type StoryEpisodeWriteResult = {
    episodeId: string
    /** A new revision replaced the chapter's source (its summary changed, or it had none). */
    revised: boolean
    /** The facts passed, in the order passed, each linked to the source now (by this call or before it). */
    attachedFactIds: string[]
    /** Facts this call created; the rest of attachedFactIds already existed. */
    createdFactIds: string[]
    createdEntities: StoryEntityRef[]
    closedFactIds: string[]
    droppedFactIds: string[]
    /** Dropped facts that had no other source left. */
    deletedFactIds: string[]
    /** States the replaced source had ended, which hold again (and were not ended again by this call). */
    reopenedFactIds: string[]
    /** Facts whose only source was the replaced one and that were not attached again: they have no source now. */
    lostSourceFactIds: string[]
    /** With carryOver: the replaced source's facts that the new revision keeps (dropped ones left out). */
    carriedFactIds: string[]
}

type PlannedFact =
    | { kind: 'existing'; factId: string }
    | {
          kind: 'new'
          index: number
          subject: { entityId: string } | { name: string; kind?: StoryEntityKind }
          object: { entityId: string } | { name: string; kind?: StoryEntityKind } | null
          category: StoryFactCategory
          objectValue: string | null
          factText: string
          validFromMomentId: string | null
          validToMomentId: string | null
      }

function isFactReference(assertion: StoryFactAssertion): assertion is { factId: string } {
    return 'factId' in assertion
}

/**
 * Checks what a source write asks for before anything is written: every id it names is in the novel, every
 * new fact is well formed, every interval runs forward and every closed fact is a state.
 */
async function planEpisodeFacts(
    tx: Prisma.TransactionClient,
    novelId: string,
    input: {
        referenceMomentId?: string | null
        facts: StoryFactAssertion[]
        closeFacts?: StoryFactClosure[]
        dropFactIds?: string[]
    },
) {
    const planned: PlannedFact[] = input.facts.map((assertion, index) => {
        const field = `facts[${index}]`
        if (isFactReference(assertion)) return { kind: 'existing', factId: requiredText(assertion.factId, `${field}.factId`) }
        if (Boolean(assertion.subject) === Boolean(assertion.subjectEntityId)) {
            throw new Error(`${field}: pass subject (a name) or subjectEntityId, exactly one of them.`)
        }
        if (assertion.object && assertion.objectEntityId) {
            throw new Error(`${field}: pass object (a name) or objectEntityId, not both.`)
        }
        const category = requireWritableCategory(assertion.category, `${field}.category`)
        if (isStoryEvent({ category }) && assertion.validToMomentId) {
            throw new Error(`${field}: an EVENT happens at validFromMomentId and has no validToMomentId.`)
        }
        return {
            kind: 'new',
            index,
            subject: assertion.subjectEntityId
                ? { entityId: assertion.subjectEntityId }
                : { name: assertion.subject!, kind: assertion.subjectKind === undefined ? undefined : requireEntityKind(assertion.subjectKind, `${field}.subjectKind`) },
            object: assertion.objectEntityId
                ? { entityId: assertion.objectEntityId }
                : assertion.object
                    ? { name: assertion.object, kind: assertion.objectKind === undefined ? undefined : requireEntityKind(assertion.objectKind, `${field}.objectKind`) }
                    : null,
            category,
            objectValue: objectValueOf(assertion.objectValue, `${field}.objectValue`),
            factText: requiredText(assertion.factText, `${field}.factText`),
            validFromMomentId: assertion.validFromMomentId || null,
            validToMomentId: assertion.validToMomentId || null,
        }
    })
    const closures = input.closeFacts ?? []
    uniqueIds(closures.map((closure) => closure.factId), 'closeFacts')
    const dropFactIds = uniqueIds(input.dropFactIds ?? [], 'dropFactIds')
    const attachedIds = new Set(planned.flatMap((fact) => fact.kind === 'existing' ? [fact.factId] : []))
    const both = dropFactIds.find((factId) => attachedIds.has(factId))
    if (both) throw new Error(`Fact ${both} is both attached and dropped.`)

    const newFacts = planned.filter((fact) => fact.kind === 'new')
    await requireNovelEntities(tx, novelId, newFacts.flatMap((fact) => [
        'entityId' in fact.subject ? fact.subject.entityId : null,
        fact.object && 'entityId' in fact.object ? fact.object.entityId : null,
    ]))
    const referencedIds = [...new Set([...attachedIds, ...closures.map((closure) => closure.factId)])]
    const existing = referencedIds.length > 0
        ? await tx.storyFact.findMany({
              where: { novelId, id: { in: referencedIds } },
              select: { id: true, category: true, factText: true, validFromMomentId: true },
          })
        : []
    const existingById = new Map(existing.map((fact) => [fact.id, fact]))
    const missing = referencedIds.filter((id) => !existingById.has(id))
    if (missing.length > 0) throw new Error(`Story fact ${missing.join(', ')} was not found in this novel.`)

    const orders = await momentOrders(tx, novelId, [
        input.referenceMomentId,
        ...newFacts.flatMap((fact) => [fact.validFromMomentId, fact.validToMomentId]),
        ...closures.flatMap((closure) => [closure.validToMomentId, existingById.get(closure.factId)!.validFromMomentId]),
    ])
    for (const fact of newFacts) {
        if (fact.validFromMomentId && fact.validToMomentId && orders.get(fact.validFromMomentId)! >= orders.get(fact.validToMomentId)!) {
            throw new Error(`facts[${fact.index}]: validToMomentId must come after validFromMomentId.`)
        }
    }
    for (const closure of closures) {
        const fact = existingById.get(closure.factId)!
        if (isStoryEvent(fact)) throw new Error(`closeFacts: ${fact.id} is an EVENT; an event has no end.`)
        if (!closure.validToMomentId) throw new Error(`closeFacts: ${fact.id} needs validToMomentId.`)
        if (fact.validFromMomentId && orders.get(fact.validFromMomentId)! >= orders.get(closure.validToMomentId)!) {
            throw new Error(`closeFacts: ${fact.id} would end at or before it starts.`)
        }
    }
    return { planned, closures, dropFactIds }
}

/** The fact exactly like this one, or a new one. */
async function createOrReuseFact(
    tx: Prisma.TransactionClient,
    novelId: string,
    data: {
        subjectEntityId: string
        category: StoryFactCategory
        objectEntityId: string | null
        objectValue: string | null
        factText: string
        validFromMomentId: string | null
        validToMomentId: string | null
    },
) {
    const existing = await tx.storyFact.findFirst({ where: { novelId, ...data }, select: { id: true } })
    if (existing) return { id: existing.id, created: false }
    const fact = await tx.storyFact.create({ data: { novelId, ...data }, select: { id: true } })
    return { id: fact.id, created: true }
}

/** Creates or finds the planned facts, links them to the source and applies its closures. */
async function writeEpisodeFacts(
    tx: Prisma.TransactionClient,
    novelId: string,
    episodeId: string,
    plan: Awaited<ReturnType<typeof planEpisodeFacts>>,
) {
    const attachedFactIds: string[] = []
    const createdFactIds: string[] = []
    const createdEntities: StoryEntityRef[] = []
    const attached = new Set<string>()
    const known = plan.planned.some((fact) => fact.kind === 'new') ? await loadKnownEntities(tx, novelId) : []
    const entityIdOf = async (
        named: { entityId: string } | { name: string; kind?: StoryEntityKind },
        fields: { field: string; idField: string; kindField: string },
    ) => {
        if ('entityId' in named) return named.entityId
        const entity = matchStoryEntity(known, { ...named, ...fields })
        if (!entity.id) known.push(entity)
        return saveEntity(tx, novelId, entity, createdEntities)
    }
    for (const fact of plan.planned) {
        let factId: string
        if (fact.kind === 'existing') {
            factId = fact.factId
        } else {
            const field = `facts[${fact.index}]`
            const subjectEntityId = await entityIdOf(fact.subject, { field: `${field}.subject`, idField: 'subjectEntityId', kindField: 'subjectKind' })
            const objectEntityId = fact.object
                ? await entityIdOf(fact.object, { field: `${field}.object`, idField: 'objectEntityId', kindField: 'objectKind' })
                : null
            const saved = await createOrReuseFact(tx, novelId, {
                subjectEntityId,
                category: fact.category,
                objectEntityId,
                objectValue: fact.objectValue,
                factText: fact.factText,
                validFromMomentId: fact.validFromMomentId,
                validToMomentId: fact.validToMomentId,
            })
            if (saved.created) createdFactIds.push(saved.id)
            factId = saved.id
        }
        if (attached.has(factId)) continue
        attached.add(factId)
        attachedFactIds.push(factId)
        await tx.storyFactEvidence.upsert({
            where: { factId_episodeId: { factId, episodeId } },
            create: { factId, episodeId },
            update: {},
        })
    }
    const closedFactIds: string[] = []
    for (const closure of plan.closures) {
        await tx.storyFact.update({
            where: { id: closure.factId },
            data: { validToMomentId: closure.validToMomentId, closedByEpisodeId: episodeId },
        })
        closedFactIds.push(closure.factId)
    }
    return { attachedFactIds, createdFactIds, createdEntities, closedFactIds }
}

/**
 * Records what a chapter's summary says. When the summary changed since its source was read (or the chapter
 * has none yet), a new source replaces the old one: the states the old one ended hold again, then the facts
 * passed are attached and the closures applied. With `carryOver`, the new source instead keeps the old one's
 * facts, the ends it set and (unless another is passed) its reference moment, and what is passed applies on top. When the summary is the same, the facts are
 * attached to the current source and the closures applied there, and `carryOver` changes nothing.
 * `dropFactIds` takes facts off this chapter's current source (and off what carryOver keeps); a dropped fact
 * with no other source is deleted.
 */
export async function syncChapterStoryEpisode(
    prisma: PrismaClient,
    input: NovelScope & {
        chapterId: string
        referenceMomentId?: string | null
        facts: StoryFactAssertion[]
        closeFacts?: StoryFactClosure[]
        dropFactIds?: string[]
        carryOver?: boolean
    },
): Promise<StoryEpisodeWriteResult> {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const chapter = await prisma.chapter.findFirst({
        where: { id: input.chapterId, novelId: input.novelId },
        select: { id: true, summary: true },
    })
    if (!chapter) throw new Error('Chapter not found.')
    const content = chapter.summary?.trim() ?? ''
    if (!content) throw new Error('The chapter has no summary to sync.')
    const contentHash = hashStoryContent(content)

    const result = await prisma.$transaction(async (tx) => {
        const plan = await planEpisodeFacts(tx, input.novelId, input)
        const current = await tx.storyEpisode.findFirst({
            where: { novelId: input.novelId, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: chapter.id, inactiveAt: null },
            select: { id: true, contentHash: true, referenceMomentId: true },
        })
        if (plan.dropFactIds.length > 0) {
            const linked = current
                ? new Set((await tx.storyFactEvidence.findMany({
                      where: { episodeId: current.id, factId: { in: plan.dropFactIds } },
                      select: { factId: true },
                  })).map((row) => row.factId))
                : new Set<string>()
            const missing = plan.dropFactIds.filter((factId) => !linked.has(factId))
            if (missing.length > 0) throw new Error(`dropFactIds: ${missing.join(', ')} is not attached to this chapter's current source.`)
        }

        let episodeId: string
        let reopened: string[] = []
        let previousFactIds: string[] = []
        let carried: string[] = []
        const revised = !current || current.contentHash !== contentHash
        if (current && !revised) {
            episodeId = current.id
            if (input.referenceMomentId !== undefined) {
                await tx.storyEpisode.update({ where: { id: current.id }, data: { referenceMomentId: input.referenceMomentId || null } })
            }
        } else {
            if (current) {
                previousFactIds = (await tx.storyFactEvidence.findMany({
                    where: { episodeId: current.id },
                    select: { factId: true },
                })).map((row) => row.factId)
                await tx.storyEpisode.update({
                    where: { id: current.id },
                    data: { inactiveAt: new Date(), inactiveReason: 'SUPERSEDED' },
                })
                if (!input.carryOver) reopened = await storyStateLifecycle.reopenStoryFactsClosedBy(tx, [current.id])
            }
            const episode = await tx.storyEpisode.create({
                data: {
                    novelId: input.novelId,
                    sourceKind: 'CHAPTER_SUMMARY',
                    sourceChapterId: chapter.id,
                    content,
                    contentHash,
                    // What carries over includes the moment the summary is mainly about, unless another is passed.
                    referenceMomentId: input.referenceMomentId === undefined && input.carryOver
                        ? current?.referenceMomentId ?? null
                        : input.referenceMomentId || null,
                    replacesEpisodeId: current?.id ?? null,
                },
                select: { id: true },
            })
            episodeId = episode.id
            if (current && input.carryOver) {
                await tx.storyFactEvidence.createMany({ data: previousFactIds.map((factId) => ({ factId, episodeId })) })
                await tx.storyFact.updateMany({ where: { closedByEpisodeId: current.id }, data: { closedByEpisodeId: episodeId } })
                carried = previousFactIds
            }
        }

        const written = await writeEpisodeFacts(tx, input.novelId, episodeId, plan)
        if (current && plan.dropFactIds.length > 0) {
            await tx.storyFactEvidence.deleteMany({
                where: { episodeId: { in: [...new Set([current.id, episodeId])] }, factId: { in: plan.dropFactIds } },
            })
        }
        const stillSourced = await factsWithActiveSource(tx, [...plan.dropFactIds, ...previousFactIds])
        const deletedFactIds = plan.dropFactIds.filter((factId) => !stillSourced.has(factId))
        await deleteFacts(tx, deletedFactIds)
        const dropped = new Set(plan.dropFactIds)
        const closedAgain = new Set(written.closedFactIds)
        return {
            episodeId,
            revised,
            ...written,
            droppedFactIds: plan.dropFactIds,
            deletedFactIds,
            reopenedFactIds: reopened.filter((factId) => !closedAgain.has(factId) && !dropped.has(factId)),
            lostSourceFactIds: previousFactIds.filter((factId) => !dropped.has(factId) && !stillSourced.has(factId)),
            carriedFactIds: carried.filter((factId) => !dropped.has(factId)),
        }
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

/** Records what the author said as a source of its own. */
export async function assertManualStoryEpisode(
    prisma: PrismaClient,
    input: NovelScope & {
        content: string
        referenceMomentId?: string | null
        facts: StoryFactAssertion[]
        closeFacts?: StoryFactClosure[]
    },
): Promise<StoryEpisodeWriteResult> {
    const content = requiredText(input.content, 'content')
    if (input.facts.length === 0 && (input.closeFacts ?? []).length === 0) throw new Error('Pass facts or closeFacts.')
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const result = await prisma.$transaction(async (tx) => {
        const plan = await planEpisodeFacts(tx, input.novelId, input)
        const episode = await tx.storyEpisode.create({
            data: {
                novelId: input.novelId,
                sourceKind: 'MANUAL',
                content,
                contentHash: hashStoryContent(content),
                referenceMomentId: input.referenceMomentId || null,
            },
            select: { id: true },
        })
        const written = await writeEpisodeFacts(tx, input.novelId, episode.id, plan)
        return {
            episodeId: episode.id,
            revised: false,
            ...written,
            droppedFactIds: [],
            deletedFactIds: [],
            reopenedFactIds: [],
            lostSourceFactIds: [],
            carriedFactIds: [],
        }
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

/** Takes back what the author said: the source stops counting and the states it ended hold again. */
export async function retractManualStoryEpisode(
    prisma: PrismaClient,
    input: NovelScope & { episodeId: string },
) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const result = await prisma.$transaction(async (tx) => {
        const episode = await tx.storyEpisode.findFirst({
            where: { id: input.episodeId, novelId: input.novelId, sourceKind: 'MANUAL', inactiveAt: null },
            select: { id: true },
        })
        if (!episode) throw new Error('Active manual story episode not found.')
        await tx.storyEpisode.update({
            where: { id: episode.id },
            data: { inactiveAt: new Date(), inactiveReason: 'MANUAL_RETRACTED' },
        })
        const reopenedFactIds = await storyStateLifecycle.reopenStoryFactsClosedBy(tx, [episode.id])
        const factIds = (await tx.storyFactEvidence.findMany({ where: { episodeId: episode.id }, select: { factId: true } }))
            .map((row) => row.factId)
        const stillSourced = await factsWithActiveSource(tx, factIds)
        return {
            episodeId: episode.id,
            reopenedFactIds,
            lostSourceFactIds: factIds.filter((factId) => !stillSourced.has(factId)),
        }
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

/** Inside the transaction that deletes a chapter: its sources stop counting and what they ended holds again. */
export async function deactivateStoryEpisodesForChapter(tx: Prisma.TransactionClient, chapterId: string) {
    return storyStateLifecycle.deactivateStoryEpisodesForChapter(tx, chapterId)
}

// ---------------------------------------------------------------------------------------------
// Correcting facts directly

/**
 * One fact's correction. A key that is absent stays as it is; `null` clears it (the object, the value, either
 * moment). `subject` / `object` are names, resolved as entity names are.
 */
type StoryFactEdit = {
    factId: string
    factText?: string
    category?: StoryFactCategory
    subject?: string
    subjectEntityId?: string
    subjectKind?: StoryEntityKind
    object?: string | null
    objectEntityId?: string | null
    objectKind?: StoryEntityKind
    objectValue?: string | null
    validFromMomentId?: string | null
    validToMomentId?: string | null
}

const episodeSyncSelect = {
    id: true,
    sourceKind: true,
    contentHash: true,
    inactiveAt: true,
    sourceChapter: { select: { summary: true } },
} as const

/** What slimStoryFact and the Agent need of a fact. */
const storyFactInclude = {
    subjectEntity: { select: { id: true, name: true, kind: true } },
    objectEntity: { select: { id: true, name: true, kind: true } },
    validFromMoment: { select: { id: true, label: true, storyOrder: true } },
    validToMoment: { select: { id: true, label: true, storyOrder: true } },
    evidence: { select: { episode: { select: episodeSyncSelect } } },
} as const

type StoryFactRow = Prisma.StoryFactGetPayload<{ include: typeof storyFactInclude }>

/** A fact as the Agent reads it: with its entities, moments, sources (with their sync status), and flags. */
export type QueriedStoryFact = Omit<StoryFactRow, 'evidence'> & {
    evidence: Array<{ episode: StoryFactRow['evidence'][number]['episode'] & { syncStatus: StoryEpisodeSyncStatus } }>
    sourced: boolean
    stale: boolean
}

function annotateStoryFact(fact: StoryFactRow): QueriedStoryFact {
    const evidence = fact.evidence.map((item) => ({ episode: attachEpisodeSyncStatus(item.episode) }))
    const { sourced, stale } = storyFactSourcing({ evidence })
    return { ...fact, evidence, sourced, stale }
}

type FactToEdit = { id: string; category: string; validFromMomentId: string | null; validToMomentId: string | null }

/** What the edits of one call are checked against, read once before anything is written. */
type EditableLedger = {
    facts: Map<string, FactToEdit>
    orders: Map<string, number>
    entities: KnownStoryEntity[]
    /** Facts an earlier edit of the call changes. */
    edited: Set<string>
}

/** One edit as it will be written. The entities are the ones its names stand for, perhaps still to be created. */
type PlannedFactEdit = {
    factId: string
    data: Prisma.StoryFactUncheckedUpdateInput
    subject: KnownStoryEntity | null
    object: KnownStoryEntity | null
}

/**
 * Checks one edit and says what it changes. Throws what is wrong with it, without its place in the call. Adds to
 * `ledger` only when the edit is fine, so a refused one leaves no trace: not on the facts, not among the entities.
 */
function planFactEdit(edit: StoryFactEdit, ledger: EditableLedger): PlannedFactEdit {
    const fact = ledger.facts.get(edit.factId)
    if (!fact) throw new Error(`factId: story fact ${edit.factId} was not found in this novel.`)
    if (ledger.edited.has(fact.id)) throw new Error('factId: an earlier edit of this call already changes this fact. Put all its changes in one edit.')
    for (const field of ['subjectEntityId', 'objectEntityId'] as const) {
        const entityId = edit[field]
        if (entityId && !ledger.entities.some((entity) => entity.id === entityId)) {
            throw new Error(`${field}: story entity ${entityId} was not found in this novel.`)
        }
    }
    for (const field of ['validFromMomentId', 'validToMomentId'] as const) {
        const momentId = edit[field]
        if (momentId && !ledger.orders.has(momentId)) throw new Error(`${field}: story moment ${momentId} was not found in this novel.`)
    }

    const data: Prisma.StoryFactUncheckedUpdateInput = {}
    if (edit.factText !== undefined) data.factText = requiredText(edit.factText, 'factText')
    if (edit.category !== undefined) data.category = requireWritableCategory(edit.category, 'category')
    if (edit.subject !== undefined && edit.subjectEntityId !== undefined) {
        throw new Error('Pass subject (a name) or subjectEntityId, not both.')
    }
    if (edit.subjectEntityId !== undefined) data.subjectEntityId = requiredText(edit.subjectEntityId, 'subjectEntityId')
    if (edit.object && edit.objectEntityId) throw new Error('Pass object (a name) or objectEntityId, not both.')
    if (edit.objectEntityId) data.objectEntityId = edit.objectEntityId
    else if (edit.object === null || edit.objectEntityId === null) data.objectEntityId = null
    if (edit.objectValue !== undefined) data.objectValue = objectValueOf(edit.objectValue, 'objectValue')
    if (edit.validFromMomentId !== undefined) data.validFromMomentId = edit.validFromMomentId || null

    const category = (data.category as string | undefined) ?? fact.category
    if (edit.validToMomentId !== undefined) {
        if (edit.validToMomentId && isStoryEvent({ category })) {
            throw new Error('An EVENT happens at validFromMomentId and has no validToMomentId.')
        }
        data.validToMomentId = edit.validToMomentId || null
    } else if (isStoryEvent({ category }) && fact.validToMomentId) {
        data.validToMomentId = null
    }
    if (data.validToMomentId !== undefined) data.closedByEpisodeId = null

    const fromId = data.validFromMomentId !== undefined ? data.validFromMomentId as string | null : fact.validFromMomentId
    const toId = data.validToMomentId !== undefined ? data.validToMomentId as string | null : fact.validToMomentId
    if (fromId && toId && ledger.orders.get(fromId)! >= ledger.orders.get(toId)!) {
        throw new Error('validToMomentId must come after validFromMomentId.')
    }
    if (Object.keys(data).length === 0 && edit.subject === undefined && !edit.object) {
        throw new Error('It changes nothing: pass the fields to change.')
    }

    const created: KnownStoryEntity[] = []
    const entityOf = (target: Parameters<typeof matchStoryEntity>[1]) => {
        const entity = matchStoryEntity([...ledger.entities, ...created], target)
        if (!entity.id && !ledger.entities.includes(entity) && !created.includes(entity)) created.push(entity)
        return entity
    }
    const subject = edit.subject === undefined
        ? null
        : entityOf({ name: edit.subject, kind: edit.subjectKind, field: 'subject', idField: 'subjectEntityId', kindField: 'subjectKind' })
    const object = !edit.object || edit.objectEntityId
        ? null
        : entityOf({ name: edit.object, kind: edit.objectKind, field: 'object', idField: 'objectEntityId', kindField: 'objectKind' })
    ledger.entities.push(...created)
    ledger.edited.add(fact.id)
    return { factId: fact.id, data, subject, object }
}

/**
 * Corrects facts: at most MAX_STORY_FACT_BATCH, each once. Every edit is checked on its own before anything is
 * written; those that are fine are written together, and the others come back in `failed`, by their place in
 * `edits`, with what is wrong. A refused edit does not throw, so the caller has to look at `failed`.
 * Setting category EVENT clears the end (an event has none); writing the end in any way clears which source had
 * ended it. `createdEntities` are the entities that names created.
 */
export async function editStoryFacts(
    prisma: PrismaClient,
    input: NovelScope & { edits: StoryFactEdit[] },
) {
    if (input.edits.length === 0) throw new Error('Pass at least one edit.')
    if (input.edits.length > MAX_STORY_FACT_BATCH) throw new Error(`Pass at most ${MAX_STORY_FACT_BATCH} edits at a time.`)
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)

    const result = await prisma.$transaction(async (tx) => {
        const facts = await tx.storyFact.findMany({
            where: { novelId: input.novelId, id: { in: distinctIds(input.edits.map((edit) => edit.factId)) } },
            select: { id: true, category: true, validFromMomentId: true, validToMomentId: true },
        })
        const ledger: EditableLedger = {
            facts: new Map(facts.map((fact) => [fact.id, fact])),
            orders: await loadMomentOrders(tx, input.novelId, distinctIds([...input.edits, ...facts].flatMap((item) => [item.validFromMomentId, item.validToMomentId]))),
            entities: await loadKnownEntities(tx, input.novelId),
            edited: new Set(),
        }
        const planned: PlannedFactEdit[] = []
        const failed: Array<{ index: number; error: string }> = []
        for (const [index, edit] of input.edits.entries()) {
            try {
                planned.push(planFactEdit(edit, ledger))
            } catch (error) {
                failed.push({ index, error: error instanceof Error ? error.message : String(error) })
            }
        }

        const createdEntities: StoryEntityRef[] = []
        for (const { factId, data, subject, object } of planned) {
            if (subject) data.subjectEntityId = await saveEntity(tx, input.novelId, subject, createdEntities)
            if (object) data.objectEntityId = await saveEntity(tx, input.novelId, object, createdEntities)
            await tx.storyFact.update({ where: { id: factId }, data })
        }
        return { editedFactIds: planned.map((edit) => edit.factId), failed, createdEntities }
    })
    if (result.editedFactIds.length > 0) await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return result
}

/** Deletes facts with their links to sources, all or nothing: at most MAX_STORY_FACT_BATCH. */
export async function deleteStoryFacts(
    prisma: PrismaClient,
    input: NovelScope & { factIds: string[] },
) {
    if (input.factIds.length === 0) throw new Error('Pass at least one fact id.')
    if (input.factIds.length > MAX_STORY_FACT_BATCH) throw new Error(`Pass at most ${MAX_STORY_FACT_BATCH} fact ids at a time.`)
    const factIds = uniqueIds(input.factIds, 'factIds')
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    await prisma.$transaction(async (tx) => {
        const found = await tx.storyFact.findMany({ where: { novelId: input.novelId, id: { in: factIds } }, select: { id: true } })
        const known = new Set(found.map((fact) => fact.id))
        const missing = factIds.filter((id) => !known.has(id))
        if (missing.length > 0) throw new Error(`Story fact ${missing.join(', ')} was not found in this novel. Nothing was deleted.`)
        await deleteFacts(tx, factIds)
    })
    await syncNovelStoryRetrievalIndexes(prisma, input.novelId)
    return { deletedFactIds: factIds }
}

// ---------------------------------------------------------------------------------------------
// Reading facts

/**
 * The entities each name stands for: those whose name or alias it is, or, when there is none (`exact: false`), those
 * whose name or alias contains it, the closest first.
 */
export async function findStoryEntities(prisma: PrismaClient, input: NovelScope & { names: string[] }) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const known = await loadKnownEntities(prisma, input.novelId)
    return input.names.map((name, index) => {
        const normalizedName = searchableName(name, `names[${index}]`)
        const exact = entitiesNamed(known, normalizedName)
        const containing = () => known
            .flatMap((entity) => {
                const lengths = namesOf(entity).filter((key) => key.includes(normalizedName)).map((key) => key.length)
                return lengths.length > 0 ? [{ entity, length: Math.min(...lengths) }] : []
            })
            .sort((left, right) => left.length - right.length)
            .map(({ entity }) => entity)
        return {
            name,
            exact: exact.length > 0,
            entities: (exact.length > 0 ? exact : containing()).map(({ id, name, kind, aliases }) => ({ id, name, kind, aliases: aliases.map(({ alias }) => alias) })),
        }
    })
}

/** Every entity with the names it goes by and the term it is linked to. */
export async function listStoryEntities(prisma: PrismaClient, input: NovelScope) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const entities = await prisma.storyEntity.findMany({
        where: { novelId: input.novelId },
        select: { id: true, name: true, kind: true, termId: true, aliases: { select: { alias: true }, orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'asc' },
    })
    return entities.map(({ aliases, ...entity }) => ({ ...entity, aliases: aliases.map(({ alias }) => alias) }))
}

/**
 * Facts for the Agent, newest first. By default: sourced states that hold now. `category: 'EVENT'` asks for
 * events instead. `atMomentId`: states that hold at that moment and events that happen at it. `includeEnded`:
 * no time filter at all. `includeUnsourced`: facts without a source too (`sourced: false`). `entityId` /
 * `entityIds`: facts where one of them is subject or object. `episodeId`: the facts read from that source,
 * active or not, whenever they hold (no time filter unless `atMomentId` is passed too), unsourced ones included.
 * `knownFromChapterIds`: only facts that one of these chapters, or the author, told of.
 * `limit` cuts the list; `total` is its length before.
 */
export async function queryStoryFacts(
    prisma: PrismaClient,
    input: NovelScope & {
        entityId?: string | null
        entityIds?: string[]
        category?: StoredStoryFactCategory | null
        atMomentId?: string | null
        episodeId?: string | null
        knownFromChapterIds?: string[]
        includeEnded?: boolean
        includeUnsourced?: boolean
        limit?: number | null
    },
): Promise<{ facts: QueriedStoryFact[]; total: number }> {
    if (input.category && !STORED_STORY_FACT_CATEGORIES.includes(input.category)) {
        throw new Error(`category must be one of ${STORED_STORY_FACT_CATEGORIES.join(', ')}.`)
    }
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    if (input.episodeId) {
        const episode = await prisma.storyEpisode.findFirst({ where: { id: input.episodeId, novelId: input.novelId }, select: { id: true } })
        if (!episode) throw new Error(`Story source ${input.episodeId} was not found in this novel.`)
    }
    const bySource = Boolean(input.episodeId)
    const anyTime = input.includeEnded || (bySource && !input.atMomentId)
    const atMoment = anyTime ? null : await requireNovelMoment(prisma, input.novelId, input.atMomentId)
    const entityIds = [...new Set([...(input.entityIds ?? []), ...(input.entityId ? [input.entityId] : [])])]
    const rows = await prisma.storyFact.findMany({
        where: {
            novelId: input.novelId,
            ...(entityIds.length > 0
                ? { OR: [{ subjectEntityId: { in: entityIds } }, { objectEntityId: { in: entityIds } }] }
                : {}),
            ...(input.category ? { category: input.category } : {}),
            AND: [
                ...(input.episodeId ? [{ evidence: { some: { episodeId: input.episodeId } } }] : []),
                ...(input.knownFromChapterIds ? [{ evidence: { some: { episode: {
                    inactiveAt: null,
                    OR: [{ sourceChapterId: null }, { sourceChapterId: { in: input.knownFromChapterIds } }],
                } } } }] : []),
            ],
        },
        include: storyFactInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const atOrder = atMoment?.storyOrder ?? null
    const facts = rows.map(annotateStoryFact).filter((fact) => {
        if (!fact.sourced && !input.includeUnsourced && !bySource) return false
        if (anyTime) return true
        const phase = storyFactPhase({
            category: fact.category,
            fromOrder: fact.validFromMoment?.storyOrder ?? null,
            toOrder: fact.validToMoment?.storyOrder ?? null,
        }, atOrder)
        if (isStoryEvent(fact)) return atMoment ? phase === 'happens' : input.category === 'EVENT'
        return storyFactHolds(phase)
    })
    const limit = input.limit ?? null
    return { facts: limit !== null && limit >= 0 ? facts.slice(0, limit) : facts, total: facts.length }
}

// ---------------------------------------------------------------------------------------------
// The snapshot and the pending list

/** Book-wide chapter numbers: acts in order, then chapters by their order (as agent/tools/structure.ts numbers them). */
function chapterRefsOf(chapters: Array<{ id: string; title: string; actNumber: number; order: number }>) {
    const ordered = [...chapters].sort((left, right) =>
        left.actNumber - right.actNumber || left.order - right.order || left.id.localeCompare(right.id))
    return new Map<string, StoryStateChapterRef>(ordered.map((chapter, index) => [chapter.id, { id: chapter.id, title: chapter.title, number: index + 1 }]))
}

/** Counted over the chapters as they are read here; `refs` has their book-wide numbers. */
function coverageOf(
    chapters: Array<{ id: string; wordCount: number; summary: string | null }>,
    refs: ReadonlyMap<string, StoryStateChapterRef>,
    recordedChapterIds: ReadonlySet<string>,
) {
    return storyStateCoverage(chapters
        .map((chapter) => ({
            number: refs.get(chapter.id)!.number,
            wordCount: chapter.wordCount,
            hasSummary: Boolean(chapter.summary?.trim()),
            recorded: recordedChapterIds.has(chapter.id),
        }))
        .sort((left, right) => left.number - right.number))
}

/** How far the ledger reaches and how much is in it, without reading the ledger itself. */
export async function getStoryStateCoverage(prisma: PrismaClient, input: NovelScope): Promise<StoryStateCoverage & { entityCount: number; factCount: number }> {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const { novelId } = input
    const [chapters, sources, entityCount, factCount] = await Promise.all([
        prisma.chapter.findMany({ where: { novelId }, select: { id: true, title: true, actNumber: true, order: true, wordCount: true, summary: true } }),
        prisma.storyEpisode.findMany({
            where: { novelId, sourceKind: 'CHAPTER_SUMMARY', inactiveAt: null, sourceChapterId: { not: null } },
            select: { sourceChapterId: true },
        }),
        prisma.storyEntity.count({ where: { novelId } }),
        prisma.storyFact.count({ where: { novelId } }),
    ])
    const recorded = new Set(sources.flatMap((source) => source.sourceChapterId ?? []))
    return { ...coverageOf(chapters, chapterRefsOf(chapters), recorded), entityCount, factCount }
}

/**
 * What the ledger can tell about the story as it stands when a chapter begins. `lastRecorded` is the last recorded
 * chapter before it, `unrecorded` how many chapters with prose lie between the two. `recordedLater`: this chapter or a
 * later one is recorded, so what holds "now" may not have happened yet; `moment` is then the time to look at, the last
 * one the nearest recorded chapter before this one tells of. Not the last of all chapters before it: an early chapter
 * may look far ahead.
 */
export async function getStoryStateBeforeChapter(prisma: PrismaClient, input: NovelScope & { chapterId: string }) {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const { novelId } = input
    const [chapters, sources, moments] = await Promise.all([
        prisma.chapter.findMany({ where: { novelId }, select: { id: true, title: true, actNumber: true, order: true, wordCount: true, summary: true } }),
        prisma.storyEpisode.findMany({
            where: { novelId, sourceKind: 'CHAPTER_SUMMARY', inactiveAt: null, sourceChapterId: { not: null } },
            select: { sourceChapterId: true, referenceMoment: { select: { id: true, label: true, storyOrder: true } } },
        }),
        prisma.storyMoment.findMany({ where: { novelId, sourceChapterId: { not: null } }, select: { id: true, label: true, storyOrder: true, sourceChapterId: true } }),
    ])
    const refs = chapterRefsOf(chapters)
    const target = refs.get(input.chapterId)
    if (!target) throw new Error(`Chapter ${input.chapterId} was not found in this novel.`)
    const recordedIds = new Set(sources.flatMap((source) => source.sourceChapterId ?? []))
    const recorded = chapters
        .filter((chapter) => chapter.summary?.trim() && recordedIds.has(chapter.id))
        .map((chapter) => refs.get(chapter.id)!)
        .sort((left, right) => right.number - left.number)
    const before = recorded.filter((chapter) => chapter.number < target.number)
    const lastRecorded = before[0]?.number ?? null
    const momentsOf = (chapterId: string) => [
        ...moments.filter((moment) => moment.sourceChapterId === chapterId),
        ...sources.flatMap((source) => (source.sourceChapterId === chapterId && source.referenceMoment ? [source.referenceMoment] : [])),
    ].sort((left, right) => right.storyOrder - left.storyOrder)
    const moment = before.map((chapter) => momentsOf(chapter.id)[0]).find(Boolean)
    return {
        coverage: coverageOf(chapters, refs, recordedIds),
        lastRecorded,
        unrecorded: chapters.filter((chapter) => {
            const { number } = refs.get(chapter.id)!
            return chapter.wordCount > 0 && number > (lastRecorded ?? 0) && number < target.number
        }).length,
        recordedLater: before.length < recorded.length,
        moment: moment ? { id: moment.id, label: moment.label } : null,
    }
}

/** Groups of entities that share a name or alias exactly, each group in the order the entities are listed. */
function duplicateEntityGroupsOf(entities: Array<{ id: string; normalizedName: string; aliases: Array<{ normalizedAlias: string }> }>) {
    const parent = new Map(entities.map((entity) => [entity.id, entity.id]))
    const find = (id: string): string => {
        const next = parent.get(id)!
        if (next === id) return id
        const root = find(next)
        parent.set(id, root)
        return root
    }
    const owner = new Map<string, string>()
    for (const entity of entities) {
        for (const key of new Set([entity.normalizedName, ...entity.aliases.map((alias) => alias.normalizedAlias)])) {
            const other = owner.get(key)
            if (other === undefined) owner.set(key, entity.id)
            else parent.set(find(entity.id), find(other))
        }
    }
    const groups = new Map<string, string[]>()
    for (const entity of entities) {
        const root = find(entity.id)
        groups.set(root, [...(groups.get(root) ?? []), entity.id])
    }
    return [...groups.values()].filter((group) => group.length > 1)
}

async function loadStoryStateRows(prisma: PrismaClient, novelId: string) {
    const [chapters, moments, entities, episodes, facts, evidence] = await Promise.all([
        prisma.chapter.findMany({
            where: { novelId },
            select: { id: true, title: true, actNumber: true, order: true, wordCount: true, summary: true },
        }),
        prisma.storyMoment.findMany({
            where: { novelId },
            select: { id: true, label: true, storyOrder: true, sourceChapterId: true },
            orderBy: { storyOrder: 'asc' },
        }),
        prisma.storyEntity.findMany({
            where: { novelId },
            select: {
                id: true,
                name: true,
                normalizedName: true,
                kind: true,
                summary: true,
                termId: true,
                aliases: { select: { id: true, alias: true, normalizedAlias: true }, orderBy: { createdAt: 'asc' } },
            },
            orderBy: [{ kind: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        }),
        prisma.storyEpisode.findMany({
            where: { novelId, inactiveAt: null },
            select: { id: true, sourceKind: true, sourceChapterId: true, content: true, contentHash: true, referenceMomentId: true, createdAt: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.storyFact.findMany({
            where: { novelId },
            select: {
                id: true,
                category: true,
                subjectEntityId: true,
                objectEntityId: true,
                objectValue: true,
                factText: true,
                validFromMomentId: true,
                validToMomentId: true,
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.storyFactEvidence.findMany({
            where: { episode: { novelId, inactiveAt: null } },
            select: { factId: true, episodeId: true },
        }),
    ])

    const chapterRefs = chapterRefsOf(chapters)
    const summaries = new Map(chapters.map((chapter) => [chapter.id, chapter.summary]))
    const sources = episodes.map((episode) => ({
        id: episode.id,
        kind: episode.sourceKind as StoryStateSourceKind,
        chapter: episode.sourceChapterId ? chapterRefs.get(episode.sourceChapterId) ?? null : null,
        content: episode.content,
        referenceMomentId: episode.referenceMomentId,
        syncStatus: storyEpisodeSyncStatus({
            sourceKind: episode.sourceKind,
            inactiveAt: null,
            contentHash: episode.contentHash,
            sourceChapterSummary: episode.sourceChapterId ? summaries.get(episode.sourceChapterId) : null,
        }) as StoryStateSource['syncStatus'],
        createdAt: episode.createdAt.toISOString(),
    })) satisfies StoryStateSource[]
    const sourceOrder = new Map(sources.map((source, index) => [source.id, index]))
    const sourceIdsByFact = new Map<string, string[]>()
    for (const row of evidence) {
        if (!sourceOrder.has(row.episodeId)) continue
        sourceIdsByFact.set(row.factId, [...(sourceIdsByFact.get(row.factId) ?? []), row.episodeId])
    }
    const statusById = new Map(sources.map((source) => [source.id, source.syncStatus]))
    const storyFacts = facts.map((fact): StoryStateFact => {
        const sourceIds = (sourceIdsByFact.get(fact.id) ?? []).sort((left, right) => sourceOrder.get(left)! - sourceOrder.get(right)!)
        return {
            ...fact,
            category: fact.category as StoredStoryFactCategory,
            sourceIds,
            stale: sourceIds.length > 0 && sourceIds.every((id) => isDriftedStoryEpisodeSyncStatus(statusById.get(id)!)),
        }
    })
    return { chapters, chapterRefs, summaries, moments, entities, sources, facts: storyFacts }
}

/** The pending list with what the Agent needs to act on it; the editor views get StoryStatePending (toStoryStatePending). */
export type StoryStatePendingDetail = {
    outdatedSources: Array<StoryStatePending['outdatedSources'][number] & {
        referenceMomentId: string | null
        /** The summary as it was when the source was read. */
        content: string
        /** The chapter's summary now; null when it is empty or the chapter is gone. */
        chapterSummary: string | null
        /** Facts read from this source. */
        factCount: number
    }>
    chapters: StoryStateCoverage
    /** Chapters with a summary and no source of it, in book order. */
    unrecordedChapters: StoryStateChapterRef[]
    unsourcedFacts: Array<{
        id: string
        category: StoredStoryFactCategory
        subjectEntityId: string
        subject: string
        factText: string
        /** The sources it was read from, which no longer count: where to look whether it still holds. */
        formerSources: Array<{ sourceId: string; kind: StoryStateSourceKind; chapter: StoryStateChapterRef | null }>
    }>
    uncategorizedFactCount: number
    /** Entities that share a name or alias exactly, with what decides which one to keep. */
    duplicateEntities: Array<Array<StoryEntityRef & { termId: string | null; factCount: number }>>
}

function buildStoryStatePending(
    rows: Awaited<ReturnType<typeof loadStoryStateRows>>,
    formerSources: Map<string, StoryStatePendingDetail['unsourcedFacts'][number]['formerSources']> = new Map(),
): StoryStatePendingDetail {
    const factsPerSource = new Map<string, number>()
    for (const fact of rows.facts) {
        for (const id of fact.sourceIds) factsPerSource.set(id, (factsPerSource.get(id) ?? 0) + 1)
    }
    const outdatedSources = rows.sources
        .filter((source) => source.kind === 'CHAPTER_SUMMARY' && source.syncStatus !== 'fresh')
        .sort((left, right) => (left.chapter?.number ?? Infinity) - (right.chapter?.number ?? Infinity))
        .map((source) => ({
            sourceId: source.id,
            chapter: source.chapter,
            syncStatus: source.syncStatus as Exclude<StoryStateSource['syncStatus'], 'fresh'>,
            referenceMomentId: source.referenceMomentId,
            content: source.content,
            chapterSummary: (source.chapter ? rows.summaries.get(source.chapter.id)?.trim() : '') || null,
            factCount: factsPerSource.get(source.id) ?? 0,
        }))
    const recordedChapters = new Set(rows.sources.flatMap((source) => source.kind === 'CHAPTER_SUMMARY' && source.chapter ? [source.chapter.id] : []))
    const withSummary = rows.chapters.filter((chapter) => chapter.summary?.trim())
    const entityNames = new Map(rows.entities.map((entity) => [entity.id, entity.name]))
    const factCounts = new Map<string, number>()
    for (const fact of rows.facts) {
        for (const id of new Set([fact.subjectEntityId, fact.objectEntityId])) {
            if (id) factCounts.set(id, (factCounts.get(id) ?? 0) + 1)
        }
    }
    const entityById = new Map(rows.entities.map((entity) => [entity.id, entity]))
    return {
        outdatedSources,
        chapters: coverageOf(rows.chapters, rows.chapterRefs, recordedChapters),
        unrecordedChapters: withSummary
            .filter((chapter) => !recordedChapters.has(chapter.id))
            .map((chapter) => rows.chapterRefs.get(chapter.id)!)
            .sort((left, right) => left.number - right.number),
        unsourcedFacts: rows.facts.filter((fact) => fact.sourceIds.length === 0).map((fact) => ({
            id: fact.id,
            category: fact.category,
            subjectEntityId: fact.subjectEntityId,
            subject: entityNames.get(fact.subjectEntityId) ?? '',
            factText: fact.factText,
            formerSources: formerSources.get(fact.id) ?? [],
        })),
        uncategorizedFactCount: rows.facts.filter((fact) => fact.category === UNCATEGORIZED_STORY_FACT).length,
        duplicateEntities: duplicateEntityGroupsOf(rows.entities).map((group) => group.map((id) => {
            const entity = entityById.get(id)!
            return { id, name: entity.name, kind: entity.kind, termId: entity.termId, factCount: factCounts.get(id) ?? 0 }
        })),
    }
}

/** The pending list as the editor views and novel/story-state/pending.md show it. `embedding` is filled elsewhere. */
function toStoryStatePending(detail: StoryStatePendingDetail): StoryStatePending {
    return {
        outdatedSources: detail.outdatedSources.map(({ sourceId, chapter, syncStatus }) => ({ sourceId, chapter, syncStatus })),
        chapters: { withSummary: detail.chapters.withSummary, recorded: detail.chapters.recorded },
        unsourcedFactCount: detail.unsourcedFacts.length,
        uncategorizedFactCount: detail.uncategorizedFactCount,
        duplicateEntityGroups: detail.duplicateEntities.map((group) => group.map((entity) => entity.id)),
        embedding: null,
    }
}

/** What needs attention in a novel's ledger, with what the Agent needs to repair it. */
export async function getStoryStatePending(prisma: PrismaClient, input: NovelScope): Promise<StoryStatePendingDetail> {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const rows = await loadStoryStateRows(prisma, input.novelId)
    const unsourced = rows.facts.filter((fact) => fact.sourceIds.length === 0).map((fact) => fact.id)
    const formerEvidence = unsourced.length > 0
        ? await prisma.storyFactEvidence.findMany({
              where: { factId: { in: unsourced } },
              select: { factId: true, episode: { select: { id: true, sourceKind: true, sourceChapterId: true } } },
              orderBy: { createdAt: 'asc' },
          })
        : []
    const formerSources = new Map<string, StoryStatePendingDetail['unsourcedFacts'][number]['formerSources']>()
    for (const row of formerEvidence) {
        formerSources.set(row.factId, [...(formerSources.get(row.factId) ?? []), {
            sourceId: row.episode.id,
            kind: row.episode.sourceKind as StoryStateSourceKind,
            chapter: row.episode.sourceChapterId ? rows.chapterRefs.get(row.episode.sourceChapterId) ?? null : null,
        }])
    }
    return buildStoryStatePending(rows, formerSources)
}

/**
 * Everything the editor views show of a novel's Story State, read with one query per table. Only sources that
 * still count are sent; a fact's `sourceIds` are those. `pending.embedding` is null here.
 */
export async function getStoryStateSnapshot(prisma: PrismaClient, input: NovelScope): Promise<StoryStateSnapshot> {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const rows = await loadStoryStateRows(prisma, input.novelId)
    return {
        moments: rows.moments.map((moment) => ({
            id: moment.id,
            label: moment.label,
            storyOrder: moment.storyOrder,
            sourceChapter: moment.sourceChapterId ? rows.chapterRefs.get(moment.sourceChapterId) ?? null : null,
        })),
        entities: rows.entities.map((entity) => ({
            id: entity.id,
            name: entity.name,
            kind: entity.kind,
            summary: entity.summary,
            termId: entity.termId,
            aliases: entity.aliases.map((alias) => ({ id: alias.id, alias: alias.alias })),
        })),
        facts: rows.facts,
        sources: rows.sources,
        pending: toStoryStatePending(buildStoryStatePending(rows)),
    }
}

/** One fact in the snapshot's shape, or null when the novel has no such fact. */
export async function readStoryStateFact(
    prisma: PrismaClient,
    input: NovelScope & { factId: string },
): Promise<StoryStateFact | null> {
    await requireOwnedNovel(prisma, input.ownerId, input.novelId)
    const fact = await prisma.storyFact.findFirst({
        where: { id: input.factId, novelId: input.novelId },
        select: {
            id: true,
            category: true,
            subjectEntityId: true,
            objectEntityId: true,
            objectValue: true,
            factText: true,
            validFromMomentId: true,
            validToMomentId: true,
            evidence: {
                where: { episode: { inactiveAt: null } },
                select: { episode: { select: { ...episodeSyncSelect, createdAt: true } } },
                orderBy: [{ episode: { createdAt: 'asc' } }, { episodeId: 'asc' }],
            },
        },
    })
    if (!fact) return null
    const { evidence, ...rest } = fact
    const statuses = evidence.map((item) => attachEpisodeSyncStatus(item.episode).syncStatus)
    return {
        ...rest,
        category: fact.category as StoredStoryFactCategory,
        sourceIds: evidence.map((item) => item.episode.id),
        stale: statuses.length > 0 && statuses.every(isDriftedStoryEpisodeSyncStatus),
    }
}
