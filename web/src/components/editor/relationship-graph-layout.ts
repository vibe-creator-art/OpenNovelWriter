import {
    forceCollide,
    forceLink,
    forceManyBody,
    forceRadial,
    forceX,
    forceSimulation,
    forceY,
    type SimulationLinkDatum,
    type SimulationNodeDatum,
} from 'd3-force'
import type { TermEntry, TermEntryRelationDirection } from '@/components/editor/terms/types'
import type {
    TermGraphEdge,
    TermGraphNode,
    TermImportanceTier,
    TermLinkEmphasis,
    TermRelationType,
} from '@/components/editor/relationship-graph-types'
import { REVIEW_SERIES_COLORS } from '@/components/editor/review/review-ui'
import { curvePoint, relationCurve } from '@/components/editor/relationship-graph-geometry'

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
// Room around a cluster for the names under its nodes.
const CLUSTER_PADDING = 34
const CLUSTER_GAP = 44
const LAYOUT_PADDING = 24
/** Relations are few enough below this that every label fits on screen. */
const SPARSE_EDGE_LIMIT = 36
/** Kinds of relation that get a colour of their own; the rest share the neutral one. */
const COLORED_TYPE_LIMIT = 6
const NEUTRAL_EDGE_COLOR = 'var(--muted-foreground)'
/** Where along its line a label may sit, the middle first. */
const LABEL_SPOTS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73]
const LABEL_TEXT_SCALE = 1.45
/** Shares of the way from a circle to the card's shape that a group of terms may be stretched. */
const STRETCH_AMOUNTS = [0, 0.4, 0.7, 1]

const NODE_SIZE_BY_TIER: Record<TermImportanceTier, number> = {
    core: 96,
    important: 74,
    minor: 54,
}

function motionDelayMs(id: string, cycleMs: number) {
    let hash = 0
    for (let index = 0; index < id.length; index += 1) {
        hash = (hash * 31 + id.charCodeAt(index)) >>> 0
    }
    return -(hash % cycleMs)
}

type GraphRelation = {
    id: string
    source: string
    target: string
    label?: string
    direction: TermEntryRelationDirection
}

type LayoutDatum = SimulationNodeDatum & {
    id: string
    size: number
    importance: number
    tier: TermImportanceTier
}

type LayoutLink = SimulationLinkDatum<LayoutDatum> & {
    source: string | LayoutDatum
    target: string | LayoutDatum
}

type LocalCluster = {
    id: string
    memberIds: string[]
    nodes: TermGraphNode[]
    width: number
    height: number
    maxImportance: number
}

type PlacedCluster = LocalCluster & {
    left: number
    top: number
    right: number
    bottom: number
}

/** A label may list several ties ("友人、交易伙伴"); the first one names the kind. */
function relationTypeKey(label: string | undefined) {
    return (label ?? '').split(/[、，,;；/／]/u)[0]?.trim() ?? ''
}

function compareImportance(
    a: { id: string; importance: number; mentionCount: number; degree: number; title: string },
    b: { id: string; importance: number; mentionCount: number; degree: number; title: string }
) {
    return b.importance - a.importance
        || b.mentionCount - a.mentionCount
        || b.degree - a.degree
        || a.title.localeCompare(b.title)
        || a.id.localeCompare(b.id)
}

function buildRelations(entries: TermEntry[], nodeIdSet: Set<string>) {
    const seen = new Set<string>()
    const relations: GraphRelation[] = []

    for (const entry of entries) {
        if (!nodeIdSet.has(entry.id)) continue
        for (const relation of entry.relations ?? []) {
            if (!nodeIdSet.has(relation.otherId) || seen.has(relation.id)) continue
            seen.add(relation.id)
            const source = relation.direction === 'incoming' ? relation.otherId : entry.id
            const target = relation.direction === 'incoming' ? entry.id : relation.otherId
            relations.push({
                id: relation.id,
                source,
                target,
                label: relation.label?.trim() || undefined,
                direction: relation.direction,
            })
        }
    }

    return relations
}

function buildConnectedComponents(nodeIds: string[], relations: GraphRelation[]) {
    const adjacency = new Map(nodeIds.map((id) => [id, new Set<string>()] as const))
    for (const relation of relations) {
        adjacency.get(relation.source)?.add(relation.target)
        adjacency.get(relation.target)?.add(relation.source)
    }

    const visited = new Set<string>()
    const components: string[][] = []
    for (const startId of nodeIds) {
        if (visited.has(startId)) continue
        const component: string[] = []
        const queue = [startId]
        visited.add(startId)

        for (let index = 0; index < queue.length; index += 1) {
            const id = queue[index]
            component.push(id)
            const neighbors = Array.from(adjacency.get(id) ?? []).sort()
            for (const neighbor of neighbors) {
                if (visited.has(neighbor)) continue
                visited.add(neighbor)
                queue.push(neighbor)
            }
        }

        components.push(component)
    }
    return components
}

/**
 * The force layout settles near a circle whatever the card's shape, and a circle in a wide card is
 * shown small with empty sides. This returns the settled cluster stretched towards `aspect` (width
 * over height) without changing its area, after letting the nodes it pushed together move apart
 * again while each stays near its place.
 */
function reshapeCluster(settled: LayoutDatum[], aspect: number): LayoutDatum[] {
    if (settled.length < 5 || !(aspect > 1)) return settled
    const data = settled.map((datum) => ({ ...datum }))
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const datum of data) {
        minX = Math.min(minX, datum.x ?? 0)
        minY = Math.min(minY, datum.y ?? 0)
        maxX = Math.max(maxX, datum.x ?? 0)
        maxY = Math.max(maxY, datum.y ?? 0)
    }
    const current = (maxX - minX) / Math.max(1, maxY - minY)
    const stretch = Math.min(1.7, Math.sqrt(aspect / current))
    if (!(stretch > 1.08)) return settled

    const centerX = (minX + maxX) / 2
    const centerY = (minY + maxY) / 2
    const home = new Map<string, { x: number; y: number }>()
    for (const datum of data) {
        datum.x = centerX + ((datum.x ?? 0) - centerX) * stretch
        datum.y = centerY + ((datum.y ?? 0) - centerY) / stretch
        datum.vx = 0
        datum.vy = 0
        datum.fx = undefined
        datum.fy = undefined
        home.set(datum.id, { x: datum.x, y: datum.y })
    }
    forceSimulation(data)
        .alpha(0.7)
        .alphaDecay(0.05)
        .velocityDecay(0.5)
        .force('collision', forceCollide<LayoutDatum>()
            .radius((datum) => datum.size / 2 + 32)
            .strength(1)
            .iterations(4))
        .force('homeX', forceX<LayoutDatum>((datum) => home.get(datum.id)!.x).strength(0.1))
        .force('homeY', forceY<LayoutDatum>((datum) => home.get(datum.id)!.y).strength(0.1))
        .stop()
        .tick(110)
    return data
}

/** Runs the force layout of one connected group of terms; the positions it settles at are in `data`. */
function settleCluster(
    memberIds: string[],
    relationByNodeId: Map<string, GraphRelation[]>,
    importanceById: Map<string, { importance: number; tier: TermImportanceTier; rank: number }>,
    aspect: number
): LayoutDatum[] {
    const sortedIds = memberIds.slice().sort((a, b) => {
        const aImportance = importanceById.get(a)?.importance ?? 0
        const bImportance = importanceById.get(b)?.importance ?? 0
        return bImportance - aImportance || a.localeCompare(b)
    })

    const data: LayoutDatum[] = sortedIds.map((id, index) => {
        const importance = importanceById.get(id)
        const tier = importance?.tier ?? 'minor'
        const initialRadius = index === 0 ? 0 : 46 * Math.sqrt(index)
        return {
            id,
            size: NODE_SIZE_BY_TIER[tier],
            importance: importance?.importance ?? 0,
            tier,
            x: Math.cos(index * GOLDEN_ANGLE) * initialRadius,
            y: Math.sin(index * GOLDEN_ANGLE) * initialRadius,
            fx: index === 0 ? 0 : undefined,
            fy: index === 0 ? 0 : undefined,
        }
    })
    const memberIdSet = new Set(memberIds)
    const clusterRelations = new Map<string, GraphRelation>()
    for (const memberId of memberIds) {
        for (const relation of relationByNodeId.get(memberId) ?? []) {
            if (memberIdSet.has(relation.source) && memberIdSet.has(relation.target)) {
                clusterRelations.set(relation.id, relation)
            }
        }
    }
    const links: LayoutLink[] = Array.from(clusterRelations.values()).map((relation) => ({
        source: relation.source,
        target: relation.target,
    }))
    const datumById = new Map(data.map((datum) => [datum.id, datum] as const))

    const simulation = forceSimulation(data)
        .alphaDecay(0.025)
        .velocityDecay(0.42)
        .force('link', forceLink<LayoutDatum, LayoutLink>(links)
            .id((datum) => datum.id)
            .distance((link) => {
                const source = typeof link.source === 'string' ? datumById.get(link.source) : link.source
                const target = typeof link.target === 'string' ? datumById.get(link.target) : link.target
                // The gap between two nodes holds the relation's label.
                return ((source?.size ?? 54) + (target?.size ?? 54)) / 2 + 124
            })
            .strength(0.5))
        .force('charge', forceManyBody<LayoutDatum>()
            .strength((datum) => -560 - datum.size * 4.2)
            .distanceMax(900))
        .force('collision', forceCollide<LayoutDatum>()
            .radius((datum) => datum.size / 2 + 34)
            .strength(1)
            .iterations(3))
        .force('importance', forceRadial<LayoutDatum>(
            (datum) => {
                if (datum.id === sortedIds[0]) return 0
                if (datum.tier === 'core') return 190
                if (datum.tier === 'important') return 250
                return 320
            },
            0,
            0
        ).strength(0.07))
        // A wide card gets a wide cluster: pull towards the horizontal axis, more the wider it is.
        .force('flatten', forceY<LayoutDatum>(0).strength(Math.min(0.05, Math.max(0, aspect - 1) * 0.03)))
        .stop()

    simulation.tick(Math.min(420, 240 + data.length * 3))
    return data
}

/** The nodes of a settled group, moved so that its box starts at the padding. */
function buildCluster(
    clusterIndex: number,
    memberIds: string[],
    data: LayoutDatum[],
    entryById: Map<string, TermEntry>,
    importanceById: Map<string, { importance: number; tier: TermImportanceTier; rank: number }>,
    mentionTotals: Map<string, number>
): LocalCluster {
    let minLeft = Number.POSITIVE_INFINITY
    let minTop = Number.POSITIVE_INFINITY
    let maxRight = Number.NEGATIVE_INFINITY
    let maxBottom = Number.NEGATIVE_INFINITY
    for (const datum of data) {
        const x = datum.x ?? 0
        const y = datum.y ?? 0
        minLeft = Math.min(minLeft, x - datum.size / 2)
        minTop = Math.min(minTop, y - datum.size / 2)
        maxRight = Math.max(maxRight, x + datum.size / 2)
        maxBottom = Math.max(maxBottom, y + datum.size / 2)
    }

    const clusterId = `cluster-${clusterIndex}`
    const width = maxRight - minLeft + CLUSTER_PADDING * 2
    const height = maxBottom - minTop + CLUSTER_PADDING * 2
    const nodes: TermGraphNode[] = data.map((datum) => {
        const entry = entryById.get(datum.id)!
        return {
            id: datum.id,
            type: 'term',
            // Given, not measured: the graph can be fitted before the nodes are on screen.
            width: datum.size,
            height: datum.size,
            position: {
                x: (datum.x ?? 0) - datum.size / 2 - minLeft + CLUSTER_PADDING,
                y: (datum.y ?? 0) - datum.size / 2 - minTop + CLUSTER_PADDING,
            },
            data: {
                entry,
                size: datum.size,
                tier: datum.tier,
                mentionCount: mentionTotals.get(datum.id) ?? 0,
                rank: importanceById.get(datum.id)?.rank ?? 0,
                motionDelayMs: motionDelayMs(datum.id, 4800),
                selected: false,
                dimmed: false,
                labelPinned: false,
            },
        }
    })

    return {
        id: clusterId,
        memberIds,
        nodes,
        width,
        height,
        maxImportance: Math.max(...data.map((datum) => datum.importance)),
    }
}

function overlapsWithGap(candidate: PlacedCluster, placed: PlacedCluster) {
    return !(
        candidate.right + CLUSTER_GAP <= placed.left
        || candidate.left >= placed.right + CLUSTER_GAP
        || candidate.bottom + CLUSTER_GAP <= placed.top
        || candidate.top >= placed.bottom + CLUSTER_GAP
    )
}

/**
 * The largest cluster sits in the middle; each smaller one takes the free spot that keeps the
 * whole drawing closest to the card's shape, so the graph can be shown as large as possible.
 */
function placeClusters(clusters: LocalCluster[], aspect: number) {
    const sorted = clusters.slice().sort((a, b) =>
        b.memberIds.length - a.memberIds.length
        || b.maxImportance - a.maxImportance
        || a.id.localeCompare(b.id)
    )
    const placed: PlacedCluster[] = []
    const bounds = { left: 0, top: 0, right: 0, bottom: 0 }
    const stretchX = Math.sqrt(aspect)
    const stretchY = 1 / stretchX

    for (const cluster of sorted) {
        if (placed.length === 0) {
            placed.push({
                ...cluster,
                left: -cluster.width / 2,
                top: -cluster.height / 2,
                right: cluster.width / 2,
                bottom: cluster.height / 2,
            })
            Object.assign(bounds, { left: -cluster.width / 2, top: -cluster.height / 2, right: cluster.width / 2, bottom: cluster.height / 2 })
            continue
        }

        let best: PlacedCluster | null = null
        let bestScore = Number.POSITIVE_INFINITY
        let free = 0
        for (let attempt = 1; attempt <= 6000 && free < 220; attempt += 1) {
            const angle = attempt * GOLDEN_ANGLE
            const radius = 60 + 34 * Math.sqrt(attempt)
            const centerX = Math.cos(angle) * radius * stretchX
            const centerY = Math.sin(angle) * radius * stretchY
            const candidate: PlacedCluster = {
                ...cluster,
                left: centerX - cluster.width / 2,
                top: centerY - cluster.height / 2,
                right: centerX + cluster.width / 2,
                bottom: centerY + cluster.height / 2,
            }
            if (!placed.every((other) => !overlapsWithGap(candidate, other))) continue
            free += 1
            const width = Math.max(bounds.right, candidate.right) - Math.min(bounds.left, candidate.left)
            const height = Math.max(bounds.bottom, candidate.bottom) - Math.min(bounds.top, candidate.top)
            // The drawing is scaled to fit the card, so what counts is the larger of its height
            // and its width brought to the card's shape.
            // Among spots that cost the same, one that keeps the largest cluster in the middle wins.
            const offCentre = Math.abs(Math.max(bounds.right, candidate.right) + Math.min(bounds.left, candidate.left)) / (2 * aspect)
                + Math.abs(Math.max(bounds.bottom, candidate.bottom) + Math.min(bounds.top, candidate.top)) / 2
            const score = Math.max(height, width / aspect) + offCentre * 0.35 + Math.hypot(centerX / stretchX, centerY / stretchY) * 0.02
            if (score < bestScore) {
                bestScore = score
                best = candidate
            }
        }

        if (!best) {
            const right = Math.max(...placed.map((item) => item.right)) + CLUSTER_GAP
            best = {
                ...cluster,
                left: right,
                top: -cluster.height / 2,
                right: right + cluster.width,
                bottom: cluster.height / 2,
            }
        }
        placed.push(best)
        bounds.left = Math.min(bounds.left, best.left)
        bounds.top = Math.min(bounds.top, best.top)
        bounds.right = Math.max(bounds.right, best.right)
        bounds.bottom = Math.max(bounds.bottom, best.bottom)
    }

    const minLeft = Math.min(...placed.map((cluster) => cluster.left))
    const minTop = Math.min(...placed.map((cluster) => cluster.top))
    return {
        width: bounds.right - bounds.left,
        height: bounds.bottom - bounds.top,
        nodes: placed.flatMap((cluster) => cluster.nodes.map((node) => ({
            ...node,
            position: {
                x: node.position.x + cluster.left - minLeft + LAYOUT_PADDING,
                y: node.position.y + cluster.top - minTop + LAYOUT_PADDING,
            },
        }))),
    }
}

type Box = { left: number; top: number; right: number; bottom: number }

function overlapArea(a: Box, b: Box) {
    const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
    const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return width > 0 && height > 0 ? width * height : 0
}

/** Display width of a label in characters: CJK counts one, Latin about half. */
function textUnits(text: string) {
    let units = 0
    for (const char of text) units += char.charCodeAt(0) > 0x2e7f ? 1 : 0.56
    return units
}

/**
 * Slides each relation's label along its line to the spot where it covers the least of the nodes,
 * their names and the labels placed before it. Sizes are those of a graph shown at about two
 * thirds, where it usually sits, with text scaled back up as the nodes and edges do.
 */
function placeEdgeLabels(nodes: TermGraphNode[], edges: TermGraphEdge[]) {
    const nodeById = new Map(nodes.map((node) => [node.id, node] as const))
    const taken: Box[] = []
    for (const node of nodes) {
        const size = node.data.size
        const centerX = node.position.x + size / 2
        taken.push({ left: node.position.x - 4, top: node.position.y - 4, right: node.position.x + size + 4, bottom: node.position.y + size + 4 })
        const nameWidth = Math.min(150, textUnits(node.data.entry.title) * 12) * LABEL_TEXT_SCALE
        const nameTop = node.position.y + size + 6 * LABEL_TEXT_SCALE
        taken.push({ left: centerX - nameWidth / 2, top: nameTop, right: centerX + nameWidth / 2, bottom: nameTop + 18 * LABEL_TEXT_SCALE })
    }

    const emphasisOrder: Record<TermLinkEmphasis, number> = { core: 0, important: 1, normal: 2 }
    const ordered = edges
        .filter((edge) => edge.data?.shortLabel)
        .sort((a, b) => emphasisOrder[a.data!.emphasis] - emphasisOrder[b.data!.emphasis] || a.id.localeCompare(b.id))
    for (const edge of ordered) {
        const data = edge.data!
        const source = nodeById.get(edge.source)!
        const target = nodeById.get(edge.target)!
        const curve = relationCurve(
            source.position.x + source.data.size / 2,
            source.position.y + source.data.size / 2,
            target.position.x + target.data.size / 2,
            target.position.y + target.data.size / 2,
            source.data.size / 2 + 3,
            target.data.size / 2 + 3
        )
        const width = (textUnits(data.shortLabel!) * 10.5 + 24) * LABEL_TEXT_SCALE
        const height = 19 * LABEL_TEXT_SCALE
        let best = { at: 0.5, cost: Number.POSITIVE_INFINITY, box: null as Box | null }
        for (const at of LABEL_SPOTS) {
            const [x, y] = curvePoint(curve, at, data.emphasis === 'core')
            const box = { left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 }
            let cost = Math.abs(at - 0.5) * 260
            for (const other of taken) cost += overlapArea(box, other)
            if (cost < best.cost) best = { at, cost, box }
        }
        data.labelAt = best.at
        if (best.box) taken.push(best.box)
    }
}

/**
 * Terms that have relations, laid out as a graph. `aspect` is the width of the space it will be
 * shown in over its height, so the layout fills a wide card instead of a square in its middle.
 */
export function buildRelationshipGraphLayout(entries: TermEntry[], mentionTotals: Map<string, number>, aspect = 1) {
    const activeEntries = entries.filter((entry) => !entry.archived)
    const activeById = new Map(activeEntries.map((entry) => [entry.id, entry] as const))
    const relationEntries = activeEntries.filter((entry) =>
        (entry.relations ?? []).some((relation) => activeById.has(relation.otherId))
    )
    const nodeIdSet = new Set(relationEntries.map((entry) => entry.id))
    const relations = buildRelations(relationEntries, nodeIdSet)
    const degreeById = new Map<string, number>(relationEntries.map((entry) => [entry.id, 0]))
    const relationByNodeId = new Map(relationEntries.map((entry) => [entry.id, [] as GraphRelation[]] as const))
    for (const relation of relations) {
        degreeById.set(relation.source, (degreeById.get(relation.source) ?? 0) + 1)
        degreeById.set(relation.target, (degreeById.get(relation.target) ?? 0) + 1)
        relationByNodeId.get(relation.source)?.push(relation)
        relationByNodeId.get(relation.target)?.push(relation)
    }

    const maxMentionLog = Math.max(0, ...relationEntries.map((entry) => Math.log1p(mentionTotals.get(entry.id) ?? 0)))
    const maxDegreeLog = Math.max(0, ...relationEntries.map((entry) => Math.log1p(degreeById.get(entry.id) ?? 0)))
    const ranked = relationEntries.map((entry) => {
        const mentionCount = mentionTotals.get(entry.id) ?? 0
        const degree = degreeById.get(entry.id) ?? 0
        const mentionScore = maxMentionLog > 0 ? Math.log1p(mentionCount) / maxMentionLog : 0
        const degreeScore = maxDegreeLog > 0 ? Math.log1p(degree) / maxDegreeLog : 0
        return {
            id: entry.id,
            title: entry.title,
            mentionCount,
            degree,
            importance: mentionScore * 0.75 + degreeScore * 0.25,
        }
    }).sort(compareImportance)

    const minimumCoreCount = ranked.length >= 2 ? 2 : ranked.length
    const coreCount = Math.min(3, Math.max(minimumCoreCount, Math.round(ranked.length * 0.04)))
    const importantEnd = Math.max(coreCount, Math.round(ranked.length * 0.22))
    const importanceById = new Map(ranked.map((item, index) => {
        const tier: TermImportanceTier = index < coreCount
            ? 'core'
            : index < importantEnd
                ? 'important'
                : 'minor'
        return [item.id, { importance: item.importance, tier, rank: index }] as const
    }))

    const typeCounts = new Map<string, number>()
    for (const relation of relations) {
        const key = relationTypeKey(relation.label)
        typeCounts.set(key, (typeCounts.get(key) ?? 0) + 1)
    }
    // The commonest labelled kinds take the colour slots in order; a kind keeps its colour while
    // a filter hides the others, because the order comes from the whole graph.
    const rankedTypes = Array.from(typeCounts.entries())
        .sort((a, b) => Number(a[0] === '') - Number(b[0] === '') || b[1] - a[1] || a[0].localeCompare(b[0]))
    let coloredTypes = 0
    const relationTypes: TermRelationType[] = rankedTypes.map(([key, count]) => {
        const colored = key !== '' && coloredTypes < COLORED_TYPE_LIMIT
        if (colored) coloredTypes += 1
        return { key, count, color: colored ? REVIEW_SERIES_COLORS[coloredTypes - 1] : NEUTRAL_EDGE_COLOR }
    })
    const colorByType = new Map(relationTypes.map((type) => [type.key, type.color] as const))
    const sparse = relations.length <= SPARSE_EDGE_LIMIT

    const components = buildConnectedComponents(ranked.map((item) => item.id), relations)
    const settled = components.map((memberIds) => settleCluster(memberIds, relationByNodeId, importanceById, aspect))
    // How far the groups are stretched towards the card's shape depends on the graph: one large
    // group should take the whole shape, while one with small groups beside it should not. A few
    // amounts are tried and the drawing that will be shown largest is kept, the least stretched
    // first when they tie.
    let nodes: TermGraphNode[] = []
    let bestSize = Number.POSITIVE_INFINITY
    for (const amount of components.length > 0 ? STRETCH_AMOUNTS : []) {
        const clusters = components.map((memberIds, index) => buildCluster(
            index,
            memberIds,
            amount > 0 ? reshapeCluster(settled[index], 1 + (aspect - 1) * amount) : settled[index],
            activeById,
            importanceById,
            mentionTotals
        ))
        const drawing = placeClusters(clusters, aspect)
        // Fitted into the card, the drawing is scaled by the larger of these two.
        const size = Math.max(drawing.height, drawing.width / aspect)
        if (size < bestSize * 0.97) {
            bestSize = size
            nodes = drawing.nodes
        }
        if (!(aspect > 1)) break
    }
    const nodeById = new Map(nodes.map((node) => [node.id, node] as const))
    const edges: TermGraphEdge[] = relations.map((relation) => {
        const sourceNode = nodeById.get(relation.source)!
        const targetNode = nodeById.get(relation.target)!
        const sourceTier = sourceNode.data.tier
        const targetTier = targetNode.data.tier
        let emphasis: TermLinkEmphasis = 'normal'
        if (sourceTier === 'core' && targetTier === 'core') {
            emphasis = 'core'
        } else if (
            (sourceTier === 'core' && targetTier === 'important')
            || (sourceTier === 'important' && targetTier === 'core')
        ) {
            emphasis = 'important'
        }
        const typeKey = relationTypeKey(relation.label)
        return {
            id: relation.id,
            type: 'relationship',
            source: relation.source,
            target: relation.target,
            data: {
                label: relation.label,
                shortLabel: relation.label && typeKey && typeKey !== relation.label ? `${typeKey}…` : relation.label,
                labelAt: 0.5,
                direction: relation.direction,
                sourceSize: sourceNode.data.size,
                targetSize: targetNode.data.size,
                emphasis,
                typeKey,
                color: colorByType.get(typeKey) ?? NEUTRAL_EDGE_COLOR,
                motionDelayMs: motionDelayMs(relation.id, 1600),
                highlighted: false,
                selectionActive: false,
                sparse,
            },
        }
    })

    placeEdgeLabels(nodes, edges)
    return { nodes, edges, relationTypes }
}
