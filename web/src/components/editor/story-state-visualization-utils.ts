import {
    forceLink,
    forceManyBody,
    forceSimulation,
    forceX,
    forceY,
    type SimulationLinkDatum,
    type SimulationNodeDatum,
} from 'd3-force'

import {
    STORED_STORY_FACT_CATEGORIES,
    UNCATEGORIZED_STORY_FACT,
    isStoryEvent,
    storyFactHolds,
    storyFactPhase,
    type StoryStateEntity,
    type StoryStateFact,
    type StoryStateMoment,
    type StoryStateSnapshot,
    type StoryStateSource,
} from '@/lib/story-state-model'

// What the middle Story State view draws, worked out from the snapshot without React: which facts hold at
// the point the scrubber is on, what changes there, how facts between the same two entities share one edge,
// where nodes sit, and what a search finds. Every "does it hold here" decision goes through
// `storyFactPhase`, as the right panel's do, so the two views agree.

/** A fact with its moments turned into story order, and whether any source still backs it. */
export type StoryFactView = StoryStateFact & {
    fromOrder: number | null
    toOrder: number | null
    /** False when no source is left; such a fact is never drawn. */
    sourced: boolean
}

export type StoryStateIndex = {
    /** In story order. */
    moments: StoryStateMoment[]
    momentById: Map<string, StoryStateMoment>
    entityById: Map<string, StoryStateEntity>
    sourceById: Map<string, StoryStateSource>
    /** Every fact whose subject is a known entity. */
    facts: StoryFactView[]
    factById: Map<string, StoryFactView>
}

export function indexStoryState(snapshot: StoryStateSnapshot): StoryStateIndex {
    const moments = snapshot.moments.slice().sort((a, b) => a.storyOrder - b.storyOrder)
    const momentById = new Map(moments.map((moment) => [moment.id, moment] as const))
    const entityById = new Map(snapshot.entities.map((entity) => [entity.id, entity] as const))
    const orderOf = (momentId: string | null) => (momentId ? momentById.get(momentId)?.storyOrder ?? null : null)
    const facts = snapshot.facts
        .filter((fact) => entityById.has(fact.subjectEntityId))
        .map((fact): StoryFactView => ({
            ...fact,
            objectEntityId: fact.objectEntityId && entityById.has(fact.objectEntityId) ? fact.objectEntityId : null,
            fromOrder: orderOf(fact.validFromMomentId),
            toOrder: orderOf(fact.validToMomentId),
            sourced: fact.sourceIds.length > 0,
        }))
    return {
        moments,
        momentById,
        entityById,
        sourceById: new Map(snapshot.sources.map((source) => [source.id, source] as const)),
        facts,
        factById: new Map(facts.map((fact) => [fact.id, fact] as const)),
    }
}

/** The fact has an object entity other than its subject, so it is drawn as an edge rather than on the node. */
export function isStoryEdgeFact(fact: StoryFactView) {
    return fact.objectEntityId !== null && fact.objectEntityId !== fact.subjectEntityId
}

export function storyFactTouches(fact: StoryFactView, entityId: string) {
    return fact.subjectEntityId === entityId || fact.objectEntityId === entityId
}

/** Category order: where, what, who … then events, the catch-all, the unfiled. Unknown values go last. */
export function storyCategoryRank(category: string) {
    const rank = (STORED_STORY_FACT_CATEGORIES as readonly string[]).indexOf(category)
    return rank === -1 ? STORED_STORY_FACT_CATEGORIES.length : rank
}

const collator = new Intl.Collator('zh')

function compareFacts(index: StoryStateIndex) {
    return (a: StoryFactView, b: StoryFactView) =>
        storyCategoryRank(a.category) - storyCategoryRank(b.category)
        || collator.compare(index.entityById.get(a.subjectEntityId)?.name ?? '', index.entityById.get(b.subjectEntityId)?.name ?? '')
        || collator.compare(a.factText, b.factText)
        || a.id.localeCompare(b.id)
}

// ---------------------------------------------------------------------------------------------
// One point of the story
// ---------------------------------------------------------------------------------------------

export type StoryMomentScene = {
    atOrder: number | null
    /** Sourced states that hold here: everything the graph may draw. */
    holding: StoryFactView[]
    /** Entities that take part in a holding state, as subject or object (这一刻出场的人和物). */
    presentEntityIds: Set<string>
    /** Entities present here that were not present just before (登场). Empty when there are no moments. */
    debutEntityIds: Set<string>
    /** Sourced events at this very point (发生). */
    happens: StoryFactView[]
    /** Sourced states that begin here (开始). */
    starts: StoryFactView[]
    /** Sourced states whose end is this point, so they no longer hold (结束). */
    ends: StoryFactView[]
}

function presentAt(facts: StoryFactView[], atOrder: number | null) {
    const present = new Set<string>()
    for (const fact of facts) {
        if (isStoryEvent(fact) || !storyFactHolds(storyFactPhase(fact, atOrder))) continue
        present.add(fact.subjectEntityId)
        if (fact.objectEntityId) present.add(fact.objectEntityId)
    }
    return present
}

export function storyMomentScene(index: StoryStateIndex, atOrder: number | null): StoryMomentScene {
    const holding: StoryFactView[] = []
    const happens: StoryFactView[] = []
    const starts: StoryFactView[] = []
    const ends: StoryFactView[] = []
    const sourced = index.facts.filter((fact) => fact.sourced)
    for (const fact of sourced) {
        const phase = storyFactPhase(fact, atOrder)
        if (phase === 'happens') happens.push(fact)
        else if (isStoryEvent(fact)) continue
        else if (storyFactHolds(phase)) {
            holding.push(fact)
            if (phase === 'starts') starts.push(fact)
        } else if (phase === 'ends') ends.push(fact)
    }
    const presentEntityIds = presentAt(holding, atOrder)
    const debutEntityIds = new Set<string>()
    if (atOrder !== null) {
        // One step before the first moment is "before the story": states with no start hold there.
        const before = presentAt(sourced, atOrder - 1)
        for (const id of presentEntityIds) if (!before.has(id)) debutEntityIds.add(id)
    }
    const compare = compareFacts(index)
    return {
        atOrder,
        holding: holding.sort(compare),
        presentEntityIds,
        debutEntityIds,
        happens: happens.sort(compare),
        starts: starts.sort(compare),
        ends: ends.sort(compare),
    }
}

export type StoryMomentActivity = { happens: number; starts: number; ends: number }

/** How much changes at each moment, in story order: the marks along the scrubber. */
export function storyMomentActivity(index: StoryStateIndex): StoryMomentActivity[] {
    const sourced = index.facts.filter((fact) => fact.sourced)
    return index.moments.map((moment) => {
        const activity = { happens: 0, starts: 0, ends: 0 }
        for (const fact of sourced) {
            const phase = storyFactPhase(fact, moment.storyOrder)
            if (phase === 'happens') activity.happens += 1
            else if (phase === 'starts') activity.starts += 1
            else if (phase === 'ends') activity.ends += 1
        }
        return activity
    })
}

// ---------------------------------------------------------------------------------------------
// Categories, values and the legend
// ---------------------------------------------------------------------------------------------

/** Longest value shown beside a category name. Older facts often carry the whole sentence as their value. */
const SHORT_STORY_VALUE_LENGTH = 10

/** The fact's value when it is a short word worth showing, otherwise null. */
export function shortStoryValue(value: string | null | undefined) {
    const trimmed = value?.trim() ?? ''
    return trimmed && Array.from(trimmed).length <= SHORT_STORY_VALUE_LENGTH ? trimmed : null
}

export type StoryCategoryCount = { category: string; count: number }

/** The categories among these facts with how many each has, in category order. */
export function storyLegend(facts: StoryFactView[]): StoryCategoryCount[] {
    const counts = new Map<string, number>()
    for (const fact of facts) counts.set(fact.category, (counts.get(fact.category) ?? 0) + 1)
    return Array.from(counts, ([category, count]) => ({ category, count }))
        .sort((a, b) => storyCategoryRank(a.category) - storyCategoryRank(b.category))
}

export function countUnfiled(facts: StoryFactView[]) {
    return facts.filter((fact) => fact.category === UNCATEGORIZED_STORY_FACT).length
}

// ---------------------------------------------------------------------------------------------
// Edges and nodes
// ---------------------------------------------------------------------------------------------

/** All facts between the same two entities, drawn as one edge whatever their direction. */
export type StoryEdgeBundle = {
    /** The two entity ids in sorted order, so the edge keeps its id while its facts change. */
    id: string
    sourceId: string
    targetId: string
    /** In category order. */
    facts: StoryFactView[]
    /** Some fact's subject is `sourceId` (it points source → target). */
    forward: boolean
    /** Some fact's subject is `targetId`. */
    backward: boolean
    /** Distinct categories, in category order. */
    categories: string[]
    /** The category that colours the edge: the most common filed one; unfiled only when nothing is filed. */
    leadCategory: string
    /** Some fact in it begins at the point looked at. */
    starts: boolean
}

export function storyBundleId(a: string, b: string) {
    return a < b ? `${a}|${b}` : `${b}|${a}`
}

function leadCategory(facts: StoryFactView[]) {
    const counts = new Map<string, number>()
    for (const fact of facts) {
        if (fact.category !== UNCATEGORIZED_STORY_FACT) counts.set(fact.category, (counts.get(fact.category) ?? 0) + 1)
    }
    let lead: string = UNCATEGORIZED_STORY_FACT
    let best = 0
    for (const [category, count] of counts) {
        if (count > best || (count === best && storyCategoryRank(category) < storyCategoryRank(lead))) {
            lead = category
            best = count
        }
    }
    return lead
}

/** Groups the edge facts among `facts` by the pair of entities they join. Facts with no object entity are left out. */
export function bundleStoryEdges(facts: StoryFactView[], atOrder: number | null): StoryEdgeBundle[] {
    const groups = new Map<string, StoryFactView[]>()
    for (const fact of facts) {
        if (!isStoryEdgeFact(fact)) continue
        const id = storyBundleId(fact.subjectEntityId, fact.objectEntityId!)
        const group = groups.get(id)
        if (group) group.push(fact)
        else groups.set(id, [fact])
    }
    return Array.from(groups, ([id, group]) => {
        const [sourceId, targetId] = id.split('|') as [string, string]
        const sorted = group.slice().sort((a, b) =>
            storyCategoryRank(a.category) - storyCategoryRank(b.category)
            || collator.compare(a.factText, b.factText)
            || a.id.localeCompare(b.id))
        return {
            id,
            sourceId,
            targetId,
            facts: sorted,
            forward: sorted.some((fact) => fact.subjectEntityId === sourceId),
            backward: sorted.some((fact) => fact.subjectEntityId === targetId),
            categories: Array.from(new Set(sorted.map((fact) => fact.category))),
            leadCategory: leadCategory(sorted),
            starts: atOrder !== null && sorted.some((fact) => storyFactPhase(fact, atOrder) === 'starts'),
        }
    }).sort((a, b) => a.id.localeCompare(b.id))
}

/** One mark on a node: the entity's states of one category that have no object entity. */
export type StoryNodeChip = {
    category: string
    factIds: string[]
    /** The value, when the chip stands for one fact whose value is short. */
    value: string | null
}

/** The chips of every entity, from the states among `facts` that stay on their subject's node. */
export function storyNodeChips(facts: StoryFactView[]): Map<string, StoryNodeChip[]> {
    const byEntity = new Map<string, Map<string, StoryFactView[]>>()
    for (const fact of facts) {
        if (isStoryEvent(fact) || isStoryEdgeFact(fact)) continue
        const categories = byEntity.get(fact.subjectEntityId) ?? new Map<string, StoryFactView[]>()
        byEntity.set(fact.subjectEntityId, categories)
        const list = categories.get(fact.category) ?? []
        categories.set(fact.category, list)
        list.push(fact)
    }
    const chips = new Map<string, StoryNodeChip[]>()
    for (const [entityId, categories] of byEntity) {
        chips.set(entityId, Array.from(categories, ([category, list]) => ({
            category,
            factIds: list.map((fact) => fact.id),
            value: list.length === 1 ? shortStoryValue(list[0].objectValue) : null,
        })).sort((a, b) => storyCategoryRank(a.category) - storyCategoryRank(b.category)))
    }
    return chips
}

/**
 * How much the story says about each entity: the sourced facts it takes part in, as subject or object, over
 * the whole story. It sizes the entity's mark, so the mark keeps its size while the scrubber moves.
 */
export function storyEntityWeights(index: StoryStateIndex): Map<string, number> {
    const weights = new Map<string, number>()
    const add = (entityId: string) => weights.set(entityId, (weights.get(entityId) ?? 0) + 1)
    for (const fact of index.facts) {
        if (!fact.sourced) continue
        add(fact.subjectEntityId)
        if (isStoryEdgeFact(fact)) add(fact.objectEntityId!)
    }
    return weights
}

/** A picture an entity is drawn with: the image's address and its crop, as a term stores them. */
export type StoryEntityFace = { src: string; crop: string | null }

/** What the terms give this view: a name and, for some, a picture. */
export type StoryFaceTerm = { id: string; title: string; avatar?: string; avatarCrop?: string; archived?: boolean }

/** A name as names are compared: width, case, spaces and punctuation do not tell two apart. The ledger's own rule. */
function comparableStoryName(value: string) {
    return value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/**
 * The picture of every entity that has one, by entity id. An entity takes the picture of the term it is bound
 * to; one bound to no term takes that of a term with its name. A bound entity never borrows another term's
 * picture, archived terms give none, and of several terms with one name the first with a picture gives it.
 */
export function storyEntityFaces(
    entities: ReadonlyArray<Pick<StoryStateEntity, 'id' | 'name' | 'termId'>>,
    terms: ReadonlyArray<StoryFaceTerm>,
): Map<string, StoryEntityFace> {
    const faces = new Map<string, StoryEntityFace>()
    const termById = new Map<string, StoryFaceTerm>()
    const pictureByName = new Map<string, StoryEntityFace>()
    for (const term of terms) {
        if (term.archived) continue
        termById.set(term.id, term)
        if (!term.avatar) continue
        const name = comparableStoryName(term.title)
        if (name && !pictureByName.has(name)) pictureByName.set(name, { src: term.avatar, crop: term.avatarCrop ?? null })
    }
    if (pictureByName.size === 0) return faces
    for (const entity of entities) {
        const bound = entity.termId ? termById.get(entity.termId) : undefined
        const face = bound
            ? (bound.avatar ? { src: bound.avatar, crop: bound.avatarCrop ?? null } : undefined)
            : pictureByName.get(comparableStoryName(entity.name))
        if (face) faces.set(entity.id, face)
    }
    return faces
}

/** The entity and every entity it shares an edge with. */
export function storyNeighbourhood(bundles: StoryEdgeBundle[], entityId: string): Set<string> {
    const ids = new Set([entityId])
    for (const bundle of bundles) {
        if (bundle.sourceId === entityId) ids.add(bundle.targetId)
        else if (bundle.targetId === entityId) ids.add(bundle.sourceId)
    }
    return ids
}

/**
 * 「只看选中」: the selected entity, what it is directly joined to, and only the edges that join them to it.
 * The selected entity stays even when nothing holds for it at this point.
 */
export function focusStoryGraph(bundles: StoryEdgeBundle[], centerId: string) {
    return {
        entityIds: storyNeighbourhood(bundles, centerId),
        bundles: bundles.filter((bundle) => bundle.sourceId === centerId || bundle.targetId === centerId),
    }
}

/** What to lift when an entity or an edge is pointed at; everything else is drawn quietly. */
export type StoryLift = { entityIds: Set<string>; bundleIds: Set<string> }

export function liftAroundEntity(bundles: StoryEdgeBundle[], entityId: string): StoryLift {
    const touching = bundles.filter((bundle) => bundle.sourceId === entityId || bundle.targetId === entityId)
    return {
        entityIds: new Set([entityId, ...touching.flatMap((bundle) => [bundle.sourceId, bundle.targetId])]),
        bundleIds: new Set(touching.map((bundle) => bundle.id)),
    }
}

export function liftAroundBundle(bundle: StoryEdgeBundle): StoryLift {
    return { entityIds: new Set([bundle.sourceId, bundle.targetId]), bundleIds: new Set([bundle.id]) }
}

/** Lifts what a search found: the entities it matched, the edges holding a matched fact or touching one of them. */
export function liftSearch(bundles: StoryEdgeBundle[], search: StorySearchResult): StoryLift {
    const bundleIds = new Set<string>()
    const entityIds = new Set(search.entityIds)
    for (const bundle of bundles) {
        const hit = bundle.facts.some((fact) => search.factIds.has(fact.id))
            || search.directEntityIds.has(bundle.sourceId)
            || search.directEntityIds.has(bundle.targetId)
        if (!hit) continue
        bundleIds.add(bundle.id)
        entityIds.add(bundle.sourceId)
        entityIds.add(bundle.targetId)
    }
    return { entityIds, bundleIds }
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

export type StorySearchResult = {
    /** Entities whose name, alias or summary matched. */
    directEntityIds: Set<string>
    /** Sourced facts whose sentence, value or category name matched. */
    factIds: Set<string>
    /** The direct matches and the subject and object of every matched fact. */
    entityIds: Set<string>
}

/** Null for an empty query. `categoryName` gives the shown name of a category, so 「关系」 finds relations. */
export function searchStoryState(
    index: StoryStateIndex,
    query: string,
    categoryName: (category: string) => string,
): StorySearchResult | null {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return null
    const matches = (value: string | null | undefined) => Boolean(value && value.toLocaleLowerCase().includes(needle))
    const directEntityIds = new Set<string>()
    for (const entity of index.entityById.values()) {
        if (matches(entity.name) || matches(entity.summary) || entity.aliases.some((alias) => matches(alias.alias))) {
            directEntityIds.add(entity.id)
        }
    }
    const factIds = new Set<string>()
    const entityIds = new Set(directEntityIds)
    for (const fact of index.facts) {
        if (!fact.sourced) continue
        if (!matches(fact.factText) && !matches(fact.objectValue) && !matches(categoryName(fact.category))) continue
        factIds.add(fact.id)
        entityIds.add(fact.subjectEntityId)
        if (fact.objectEntityId) entityIds.add(fact.objectEntityId)
    }
    return { directEntityIds, factIds, entityIds }
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

/** Which `editor.storyState.interval.*` message says when a fact holds or happened, with its values. */
type StoryIntervalWords =
    | { key: 'since'; from: string }
    | { key: 'between'; from: string; to: string }
    | { key: 'until'; to: string }
    | { key: 'always' }
    | { key: 'at'; at: string }
    | { key: 'atUnknown' }

export function storyIntervalWords(fact: StoryStateFact, momentById: Map<string, StoryStateMoment>): StoryIntervalWords {
    const from = fact.validFromMomentId ? momentById.get(fact.validFromMomentId)?.label ?? null : null
    const to = fact.validToMomentId ? momentById.get(fact.validToMomentId)?.label ?? null : null
    if (isStoryEvent(fact)) return from ? { key: 'at', at: from } : { key: 'atUnknown' }
    if (from && to) return { key: 'between', from, to }
    if (from) return { key: 'since', from }
    if (to) return { key: 'until', to }
    return { key: 'always' }
}

/** 「第 N 个时间点」 counts from 1. */
export function storyMomentOrdinal(moment: Pick<StoryStateMoment, 'storyOrder'>) {
    return moment.storyOrder + 1
}

// ---------------------------------------------------------------------------------------------
// Timeline lanes
// ---------------------------------------------------------------------------------------------

export type StoryLane = {
    entity: StoryStateEntity
    /** The entity's states as subject, packed into rows where no two overlap; rows fill in category order. */
    rows: StoryFactView[][]
    /** Its events, one group per moment, in story order. */
    eventGroups: Array<{ order: number; facts: StoryFactView[] }>
    /** Events nobody placed on the timeline. */
    unplacedEvents: StoryFactView[]
    factCount: number
}

/** A state's extent on the timeline: from its start (before the first moment when it has none) to its end. */
function laneSpan(fact: StoryFactView, momentCount: number) {
    return { start: fact.fromOrder ?? -1, end: fact.toOrder ?? momentCount }
}

/** One lane per entity that is the subject of one of `facts`, ordered by when it first appears. */
export function storyTimelineLanes(index: StoryStateIndex, facts: StoryFactView[]): StoryLane[] {
    const momentCount = index.moments.length
    const bySubject = new Map<string, StoryFactView[]>()
    for (const fact of facts) {
        const list = bySubject.get(fact.subjectEntityId) ?? []
        bySubject.set(fact.subjectEntityId, list)
        list.push(fact)
    }
    const lanes: Array<{ lane: StoryLane; firstOrder: number }> = []
    for (const [entityId, list] of bySubject) {
        const entity = index.entityById.get(entityId)
        if (!entity) continue
        const states = list.filter((fact) => !isStoryEvent(fact)).sort((a, b) =>
            storyCategoryRank(a.category) - storyCategoryRank(b.category)
            || laneSpan(a, momentCount).start - laneSpan(b, momentCount).start
            || a.id.localeCompare(b.id))
        const rows: StoryFactView[][] = []
        for (const fact of states) {
            const span = laneSpan(fact, momentCount)
            const row = rows.find((candidate) => candidate.every((other) => {
                const taken = laneSpan(other, momentCount)
                return span.end <= taken.start || taken.end <= span.start
            }))
            if (row) row.push(fact)
            else rows.push([fact])
        }
        for (const row of rows) row.sort((a, b) => laneSpan(a, momentCount).start - laneSpan(b, momentCount).start)
        const events = list.filter(isStoryEvent)
        const groups = new Map<number, StoryFactView[]>()
        for (const fact of events) {
            if (fact.fromOrder === null) continue
            groups.set(fact.fromOrder, [...(groups.get(fact.fromOrder) ?? []), fact])
        }
        const firstOrder = Math.min(
            ...states.map((fact) => laneSpan(fact, momentCount).start),
            ...events.map((fact) => fact.fromOrder ?? momentCount),
        )
        lanes.push({
            lane: {
                entity,
                rows,
                eventGroups: Array.from(groups, ([order, group]) => ({ order, facts: group })).sort((a, b) => a.order - b.order),
                unplacedEvents: events.filter((fact) => fact.fromOrder === null),
                factCount: list.length,
            },
            firstOrder,
        })
    }
    return lanes
        .sort((a, b) => a.firstOrder - b.firstOrder
            || b.lane.factCount - a.lane.factCount
            || collator.compare(a.lane.entity.name, b.lane.entity.name))
        .map(({ lane }) => lane)
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

export type StoryPoint = { x: number; y: number }
/** What a layout is spread out for: a canvas wider than tall, or a phone's, which is about as tall as wide. */
export type StoryLayoutShape = 'wide' | 'round'
type StoryLayoutNode = { id: string; width: number; height: number }
type StoryLayoutLink = { source: string; target: string; weight: number }

/** Room kept free around every node. */
const LAYOUT_GAP = 14
/** Air between a node and something only it is joined to, and between two nodes that each have other ties. */
const SATELLITE_AIR = 22
const TIE_AIR = 92
/** How strongly every node is drawn to the middle, across and down: the weaker of the two is the longer side. */
const MIDDLE_PULL = { wide: { x: 0.033, y: 0.125 }, round: { x: 0.125, y: 0.125 } }
/** How much wider than tall the rings of 「只看选中」 are. */
const RING_STRETCH = { wide: 1.55, round: 0.9 }

type ForceNode = SimulationNodeDatum & StoryLayoutNode
type ForceLink = SimulationLinkDatum<ForceNode> & { weight: number }

function overlap(a: ForceNode, b: ForceNode, gap: number) {
    const dx = (b.x ?? 0) - (a.x ?? 0)
    const dy = (b.y ?? 0) - (a.y ?? 0)
    return {
        dx,
        dy,
        ox: (a.width + b.width) / 2 + gap - Math.abs(dx),
        oy: (a.height + b.height) / 2 + gap - Math.abs(dy),
    }
}

/** Pushes overlapping boxes apart along the axis where they overlap least. Returns whether any overlapped. */
function separateBoxes(nodes: ForceNode[], gap: number, strength: number) {
    let moved = false
    for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
            const a = nodes[i]
            const b = nodes[j]
            const { dx, dy, ox, oy } = overlap(a, b, gap)
            if (ox <= 0 || oy <= 0) continue
            moved = true
            if (ox / (a.width + b.width) < oy / (a.height + b.height)) {
                const shift = (ox / 2) * strength * (dx < 0 ? -1 : dx > 0 ? 1 : (i % 2 ? 1 : -1))
                a.x = (a.x ?? 0) - shift
                b.x = (b.x ?? 0) + shift
            } else {
                const shift = (oy / 2) * strength * (dy < 0 ? -1 : dy > 0 ? 1 : (i % 2 ? 1 : -1))
                a.y = (a.y ?? 0) - shift
                b.y = (b.y ?? 0) + shift
            }
        }
    }
    return moved
}

/**
 * Where every node's centre sits in the whole graph. The same input always gives the same result, and no
 * two boxes overlap. Busy entities start in the middle; joined ones pull together. Something joined to one
 * entity only sits close beside it, so the cast reads as hubs with their satellites instead of an even field.
 */
export function storyForceLayout(nodes: StoryLayoutNode[], links: StoryLayoutLink[], shape: StoryLayoutShape = 'wide'): Map<string, StoryPoint> {
    const degree = new Map<string, number>()
    const ties = new Map<string, number>()
    for (const link of links) {
        degree.set(link.source, (degree.get(link.source) ?? 0) + link.weight)
        degree.set(link.target, (degree.get(link.target) ?? 0) + link.weight)
        if (link.source === link.target) continue
        ties.set(link.source, (ties.get(link.source) ?? 0) + 1)
        ties.set(link.target, (ties.get(link.target) ?? 0) + 1)
    }
    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    const forceNodes: ForceNode[] = nodes
        .slice()
        .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id))
        .map((node, rank) => ({
            ...node,
            x: Math.cos(rank * goldenAngle) * 96 * Math.sqrt(rank),
            y: Math.sin(rank * goldenAngle) * 70 * Math.sqrt(rank),
        }))
    const ids = new Set(forceNodes.map((node) => node.id))
    const forceLinks: ForceLink[] = links
        .filter((link) => ids.has(link.source) && ids.has(link.target) && link.source !== link.target)
        .map((link) => ({ source: link.source, target: link.target, weight: link.weight }))
    const sizeById = new Map(forceNodes.map((node) => [node.id, node] as const))
    const idOf = (end: ForceLink['source']) => (typeof end === 'object' ? end.id : String(end))
    const tiesOf = (end: ForceLink['source']) => ties.get(idOf(end)) ?? 1
    /** How far a node's box reaches from its centre, give or take: half way between its half-width and half-height. */
    const reachOf = (end: ForceLink['source']) => {
        const node = sizeById.get(idOf(end))
        return node ? (node.width + node.height) / 4 : 0
    }

    if (forceNodes.length > 1) {
        const simulation = forceSimulation(forceNodes)
            .force('link', forceLink<ForceNode, ForceLink>(forceLinks)
                .id((node) => node.id)
                .distance((link) => reachOf(link.source) + reachOf(link.target)
                    + (Math.min(tiesOf(link.source), tiesOf(link.target)) <= 1 ? SATELLITE_AIR : TIE_AIR))
                .strength((link) => 0.7 / Math.max(1, Math.min(tiesOf(link.source), tiesOf(link.target)))))
            .force('charge', forceManyBody<ForceNode>().strength((node) => -150 - 2.6 * (node.width + node.height) / 2).distanceMax(760))
            .force('x', forceX<ForceNode>(0).strength(MIDDLE_PULL[shape].x))
            .force('y', forceY<ForceNode>(0).strength(MIDDLE_PULL[shape].y))
            .force('boxes', () => { separateBoxes(forceNodes, LAYOUT_GAP, 0.6) })
            .stop()
        simulation.tick(Math.min(420, 220 + forceNodes.length * 3))
        // Settle any overlap the simulation left.
        let passes = 0
        while (passes < 400 && separateBoxes(forceNodes, LAYOUT_GAP, 1)) passes += 1
    }

    return new Map(forceNodes.map((node) => [node.id, { x: Math.round(node.x ?? 0), y: Math.round(node.y ?? 0) }] as const))
}

/**
 * 「只看选中」: the centre at the origin and the others on rings around it, in the given order, starting at the
 * top and going clockwise. On a wide canvas rings are ellipses wider than tall, because nodes are. As few
 * rings are used as hold everyone without two nodes touching, and the nodes are shared out in proportion to
 * each ring's room, so the outer ring is never a lonely few.
 */
export function storyFocusLayout(
    centerId: string,
    others: string[],
    node: { width: number; height: number },
    shape: StoryLayoutShape = 'wide',
): Map<string, StoryPoint> {
    const positions = new Map<string, StoryPoint>([[centerId, { x: 0, y: 0 }]])
    const stretch = RING_STRETCH[shape]
    // A node seen in the squeezed space where rings are circles; two nodes further apart than this never touch.
    const reach = Math.hypot(node.width / stretch, node.height) + LAYOUT_GAP
    const firstRadius = Math.max(reach * 1.25, node.height * 2.2)
    const rings: Array<{ radius: number; capacity: number }> = []
    for (let room = 0; room < others.length;) {
        const radius = firstRadius + rings.length * reach
        const capacity = Math.max(1, Math.floor(Math.PI / Math.asin(Math.min(1, reach / (2 * radius)))))
        rings.push({ radius, capacity })
        room += capacity
    }
    const room = rings.reduce((sum, ring) => sum + ring.capacity, 0)
    const counts = rings.map((ring) => Math.min(ring.capacity, Math.max(1, Math.round((ring.capacity * others.length) / room))))
    // Rounding can leave a few too many or too few; settle the difference on the outer rings, which have room.
    let difference = others.length - counts.reduce((sum, count) => sum + count, 0)
    for (let ring = rings.length - 1; difference !== 0; ring = ring === 0 ? rings.length - 1 : ring - 1) {
        if (difference > 0 && counts[ring] < rings[ring].capacity) {
            counts[ring] += 1
            difference -= 1
        } else if (difference < 0 && counts[ring] > 1) {
            counts[ring] -= 1
            difference += 1
        }
    }
    let placed = 0
    rings.forEach(({ radius }, ring) => {
        const count = counts[ring]
        const step = (Math.PI * 2) / count
        const offset = ring % 2 === 1 ? step / 2 : 0
        for (let slot = 0; slot < count; slot += 1) {
            const angle = -Math.PI / 2 + offset + step * slot
            positions.set(others[placed + slot], {
                x: Math.round(Math.cos(angle) * radius * stretch),
                y: Math.round(Math.sin(angle) * radius),
            })
        }
        placed += count
    })
    return positions
}
