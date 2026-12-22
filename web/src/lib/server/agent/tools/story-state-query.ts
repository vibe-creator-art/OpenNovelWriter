import { z } from 'zod'

import { prisma } from '@/lib/db'
import { isChineseLanguage } from '@/lib/server/novel-workspace-projection.cjs'
import { findStoryEntities, getStoryStateCoverage, queryStoryFacts, type QueriedStoryFact } from '@/lib/server/story-state'
import { describeStoryStateCoverage } from '@/lib/server/story-state-coverage'
import { STORED_STORY_FACT_CATEGORIES, STORY_FACT_CATEGORIES, isStoryEvent } from '@/lib/story-state-model'

import { requireSessionNovel, type OnwToolContext, type OnwToolSpec } from './context'
import { lengthWithShortIds } from './ids'
import { RESULT_BUDGET, id, objectSchema, parse } from './story-state'

const DEFAULT_LIMIT = 60
const MAX_LIMIT = 100
const MAX_NAMES = 10
/** A name nobody has exactly may be part of many; this many of them are looked up. */
const MAX_CONTAINING = 10

/** One of the names asked for, with its entities; `total` counts those left out too. */
type Match = Awaited<ReturnType<typeof findStoryEntities>>[number] & { total: number }
type NamedEntity = Match['entities'][number]
/** The same with the facts that belong under it, newest first. */
type NameGroup = Match & { facts: QueriedStoryFact[] }

type Copy = {
    ledger(coverage: string): string
    empty(coverage: string): string
    moment(label: string, id: string): string
    entity(entity: NamedEntity): string
    fact(fact: QueriedStoryFact, subject: string | null): string
    containing(name: string, names: string[], total: number): string
    above(count: number): string
    /** Nothing to list; `past` is how many ended states and events there are instead. */
    none(past: number): string
    hidden(count: number): string
    notFound(names: string[]): string
}

const CHINESE: Copy = {
    ledger: (coverage) => `账本：${coverage}`,
    empty: (coverage) => `账本还是空的：${coverage}`,
    moment: (label, momentId) => `时间点：${label} [${momentId}]`,
    entity: ({ id: entityId, name, kind, aliases }) => `## ${name} [${entityId}]（${kind}${aliases.length > 0 ? `，别名：${aliases.join('、')}` : ''}）`,
    fact(fact, subject) {
        const { from, to } = span(fact)
        const time = isStoryEvent(fact) ? from ?? '时间点未定' : [from && `自 ${from}`, to && `至 ${to}`].filter(Boolean).join(' ')
        return `- [${fact.id}] ${subject ? `${subject} ` : ''}${fact.category}${fact.objectEntity ? ` → ${fact.objectEntity.name}` : ''}：${oneLine(fact.factText)}${time ? `（${time}）` : ''}${fact.stale ? '[stale]' : ''}`
    },
    containing: (name, names, total) => `没有叫「${name}」的，名字里带它的有：${names.join('、')}${total > names.length ? ` 等 ${total} 个` : ''}`,
    above: (count) => `还有 ${count} 条与它有关，算在前面的名字下`,
    none: (past) => past > 0 ? `没有现在成立的状态；已结束的状态和事件有 ${past} 条，加 includeEnded 可查` : '没有符合条件的事实',
    hidden: (count) => `另有 ${count} 条较早记下的未显示，可用 names、category 缩小范围，或调大 limit`,
    notFound: (names) => `账本里没有这些名字：${names.join('、')}`,
}

const ENGLISH: Copy = {
    ledger: (coverage) => `Ledger: ${coverage}`,
    empty: (coverage) => `The ledger is still empty. ${coverage}`,
    moment: (label, momentId) => `Moment: ${label} [${momentId}]`,
    entity: ({ id: entityId, name, kind, aliases }) => `## ${name} [${entityId}] (${kind}${aliases.length > 0 ? `; aliases: ${aliases.join(', ')}` : ''})`,
    fact(fact, subject) {
        const { from, to } = span(fact)
        const time = isStoryEvent(fact) ? from ? `at ${from}` : 'at no known moment' : [from && `since ${from}`, to && `until ${to}`].filter(Boolean).join(', ')
        return `- [${fact.id}] ${subject ? `${subject} ` : ''}${fact.category}${fact.objectEntity ? ` → ${fact.objectEntity.name}` : ''}: ${oneLine(fact.factText)}${time ? ` (${time})` : ''}${fact.stale ? ' [stale]' : ''}`
    },
    containing: (name, names, total) => `Nothing is named "${name}". Names that contain it: ${names.join(', ')}${total > names.length ? `, ${total} in all` : ''}`,
    above: (count) => `${count} more about it, counted under a name above`,
    none: (past) => past > 0 ? `No state holds now; ${past} ended ${past === 1 ? 'state or event' : 'states and events'}, listed with includeEnded` : 'No fact matches',
    hidden: (count) => `${count} more, recorded earlier, not shown; narrow it down with names or category, or raise limit`,
    notFound: (names) => `Not in the ledger: ${names.join(', ')}`,
}

/** One fact as a line, the way every tool shows it. `subject` is named unless the line stands under it. */
export function describeStoryFact(fact: QueriedStoryFact, subject: string | null, language: 'zh' | 'en') {
    return (language === 'zh' ? CHINESE : ENGLISH).fact(fact, subject)
}

function oneLine(text: string) {
    return text.replace(/\s+/gu, ' ').trim()
}

function span(fact: QueriedStoryFact) {
    return { from: fact.validFromMoment && oneLine(fact.validFromMoment.label), to: fact.validToMoment && oneLine(fact.validToMoment.label) }
}

/** Splits `limit` evenly over lists of these lengths; what a short list leaves goes to the others. */
export function shareLimit(lengths: number[], limit: number) {
    const shares = lengths.map(() => 0)
    let left = limit
    let open = [...lengths.keys()]
    while (left > 0 && (open = open.filter((index) => shares[index] < lengths[index])).length > 0) {
        const each = Math.max(1, Math.floor(left / open.length))
        for (const index of open) {
            const taken = Math.min(each, left, lengths[index] - shares[index])
            shares[index] += taken
            left -= taken
        }
    }
    return shares
}

function involves(fact: QueriedStoryFact, entityId: string) {
    return fact.subjectEntityId === entityId || fact.objectEntityId === entityId
}

/** By category, as the ledger's files order them, then by story time. */
function inReadingOrder(facts: QueriedStoryFact[]) {
    const rank = (fact: QueriedStoryFact) => (STORED_STORY_FACT_CATEGORIES as readonly string[]).indexOf(fact.category)
    return [...facts].sort((left, right) =>
        rank(left) - rank(right) || (left.validFromMoment?.storyOrder ?? -1) - (right.validFromMoment?.storyOrder ?? -1))
}

/** The groups the names ask for. An entity, and a fact about two of them, belongs to the name that was given first. */
function groupByName(matches: Match[], facts: QueriedStoryFact[]): NameGroup[] {
    const taken = new Set<string>()
    const groups = matches.flatMap((match) => {
        const entities = match.entities.filter((entity) => !taken.has(entity.id))
        for (const entity of entities) taken.add(entity.id)
        return entities.length > 0 ? [{ ...match, entities, facts: [] as QueriedStoryFact[] }] : []
    })
    for (const fact of facts) {
        groups.find((group) => group.entities.some((entity) => involves(fact, entity.id)))?.facts.push(fact)
    }
    return groups
}

/** The lines for the names, with at most `limit` facts shared between them. `past`: ended states and events of those with nothing else. */
function writeGroups(copy: Copy, groups: NameGroup[], limit: number, past: QueriedStoryFact[]) {
    const none = (entities: NamedEntity[]) => copy.none(past.filter((fact) => entities.some((entity) => involves(fact, entity.id))).length)
    const shares = shareLimit(groups.map((group) => group.facts.length), limit)
    return groups.flatMap((group, index) => {
        const lines = ['']
        if (!group.exact) lines.push(copy.containing(group.name, group.entities.map((entity) => entity.name), group.total))
        const unlisted = new Set(group.facts.slice(0, shares[index]))
        for (const entity of group.entities) {
            const own = inReadingOrder([...unlisted].filter((fact) => involves(fact, entity.id)))
            for (const fact of own) unlisted.delete(fact)
            const above = groups.slice(0, index).flatMap((earlier) => earlier.facts).filter((fact) => involves(fact, entity.id)).length
            const silent = above === 0 && !group.facts.some((fact) => involves(fact, entity.id))
            // Of the names that only contain the one asked for, those the ledger has something on.
            if (silent && !group.exact) continue
            lines.push(
                copy.entity(entity),
                ...own.map((fact) => copy.fact(fact, fact.subjectEntityId === entity.id ? null : fact.subjectEntity.name)),
                ...(above > 0 ? [copy.above(above)] : []),
                ...(silent ? [none([entity])] : []),
            )
        }
        if (!group.exact && group.facts.length === 0) lines.push(none(group.entities))
        const hidden = group.facts.length - shares[index]
        return hidden > 0 ? [...lines, copy.hidden(hidden)] : lines
    })
}

/** One list: events in story order; otherwise everything about the same subject together. */
function writeList(copy: Copy, facts: QueriedStoryFact[], limit: number, past: QueriedStoryFact[]) {
    if (facts.length === 0) return ['', copy.none(past.length)]
    const parts = new Map<string, QueriedStoryFact[]>()
    const eventsOnly = facts.every(isStoryEvent)
    for (const fact of facts.slice(0, limit)) {
        const part = eventsOnly ? '' : fact.subjectEntityId
        parts.set(part, [...(parts.get(part) ?? []), fact])
    }
    return [
        '',
        ...[...parts.values()].flatMap(inReadingOrder).map((fact) => copy.fact(fact, fact.subjectEntity.name)),
        ...(facts.length > limit ? [copy.hidden(facts.length - limit)] : []),
    ]
}

/** The one Story State tool every session starts with. Checking and repairing the ledger is inspect_story_ledger's. */
export function createStoryStateQueryTool(context: OnwToolContext): OnwToolSpec {
    const scope = { ownerId: context.ownerId, novelId: context.novelId }
    const input = z.object({
        names: z.array(z.string().trim().min(1)).min(1).max(MAX_NAMES).optional(),
        category: z.enum(STORY_FACT_CATEGORIES, { error: `must be one of ${STORY_FACT_CATEGORIES.join(', ')}.` }).optional(),
        atMomentId: id.optional(),
        includeEnded: z.boolean().optional(),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
    }).strict()

    return {
        name: 'query_story_state',
        direct: true,
        readOnly: true,
        description: 'Look up the state of people and things in the Story State ledger: where they are, what they have, their condition, who they are to each other, what they know. Pass at least one of names, category and atMomentId. The first line says how far the ledger reaches; what happened after that is not in it, so fill it in from novel/outline.md, retrieve_story_context or the latest chapters. Returns the states that hold now. [id] is a fact\'s id, in a heading an entity\'s; [stale]: the summary it was read from has changed since. To check or repair the ledger, load inspect_story_ledger.',
        narrowHint: 'Pass fewer names, category or a lower limit.',
        parameters: objectSchema({
            names: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_NAMES, description: 'Names or aliases; ask for everyone you need in one call.' },
            category: { type: 'string', enum: STORY_FACT_CATEGORIES, description: 'Only this category. EVENT lists what happened instead of states.' },
            atMomentId: { type: 'string', description: 'Look at this moment (timeline.md) instead of now.' },
            includeEnded: { type: 'boolean', description: 'Ended states and events too. Not with atMomentId.' },
            limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `Shared between the names. Default ${DEFAULT_LIMIT}.` },
        }),
        async run(args) {
            const { names, category, atMomentId, includeEnded, limit = DEFAULT_LIMIT } = parse(input, args)
            if (!names && !category && !atMomentId) {
                throw new Error('Pass at least one of names, category and atMomentId. Everything that holds now is in novel/story-state/now.md.')
            }
            if (atMomentId && includeEnded) throw new Error('Pass atMomentId or includeEnded, not both: includeEnded drops the time filter.')

            const novel = await requireSessionNovel(context)
            const chinese = isChineseLanguage(novel.language)
            const copy = chinese ? CHINESE : ENGLISH
            const [coverage, moment, matches] = await Promise.all([
                getStoryStateCoverage(prisma, scope),
                atMomentId ? prisma.storyMoment.findFirst({ where: { id: atMomentId, novelId: scope.novelId }, select: { id: true, label: true } }) : null,
                names ? findStoryEntities(prisma, { ...scope, names }) : null,
            ])
            const reach = describeStoryStateCoverage(coverage, chinese ? 'zh' : 'en')
            if (coverage.entityCount === 0 && coverage.factCount === 0) return copy.empty(reach)

            const found = matches?.map((match): Match => ({
                ...match,
                entities: match.exact ? match.entities : match.entities.slice(0, MAX_CONTAINING),
                total: match.entities.length,
            }))
            const entityIds = found?.flatMap((match) => match.entities.map((entity) => entity.id))
            const facts = entityIds?.length === 0
                ? []
                : (await queryStoryFacts(prisma, { ...scope, entityIds, category, atMomentId, includeEnded })).facts
            // Someone may have only a past: say so, or it reads as if the ledger did not know them.
            const quiet = entityIds?.filter((entityId) => !facts.some((fact) => involves(fact, entityId)))
            const past = includeEnded || atMomentId || (quiet ? quiet.length === 0 : facts.length > 0)
                ? []
                : (await queryStoryFacts(prisma, { ...scope, entityIds: quiet, category, includeEnded: true })).facts
            const missing = found?.filter((match) => match.entities.length === 0).map((match) => match.name) ?? []

            const write = (most: number) => [
                copy.ledger(reach),
                ...(moment ? [copy.moment(oneLine(moment.label), moment.id)] : []),
                ...(found ? writeGroups(copy, groupByName(found, facts), most, past) : writeList(copy, facts, most, past)),
                ...(missing.length > 0 ? ['', copy.notFound(missing)] : []),
            ].join('\n')
            // Whole lines and a count of the rest, rather than a result cut off in the middle.
            let most = limit
            let text = write(most)
            while (most > 1 && lengthWithShortIds(text) > RESULT_BUDGET) text = write(most = Math.floor(most * 0.9))
            return text
        },
    }
}
