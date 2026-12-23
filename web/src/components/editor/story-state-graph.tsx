'use client'

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { useTranslations } from 'next-intl'
import {
    Background,
    BackgroundVariant,
    BaseEdge,
    Controls,
    EdgeLabelRenderer,
    Handle,
    MarkerType,
    MiniMap,
    Panel,
    Position,
    ReactFlow,
    ReactFlowProvider,
    getViewportForBounds,
    useInternalNode,
    useReactFlow,
    useStore,
    useStoreApi,
    type Edge,
    type EdgeProps,
    type InternalNode,
    type Node,
    type NodeProps,
    type ReactFlowState,
    type Viewport,
} from '@xyflow/react'

import { StoryEntityMark, storyEntityKindColor, storyEntityShape } from '@/components/editor/story-entity-kind'
import { StoryFactCategoryIcon, storyFactCategoryColor } from '@/components/editor/story-fact-category'
import {
    bundleStoryEdges,
    liftAroundBundle,
    liftAroundEntity,
    liftSearch,
    shortStoryValue,
    storyCategoryRank,
    storyEntityWeights,
    storyFocusLayout,
    storyForceLayout,
    type StoryEdgeBundle,
    type StoryLayoutShape,
    type StoryLift,
    type StoryNodeChip,
    type StoryPoint,
    type StorySearchResult,
    type StoryStateIndex,
} from '@/components/editor/story-state-visualization-utils'
import { useAppThemeStore } from '@/lib/app-theme-store'
import { UNCATEGORIZED_STORY_FACT, isStoryEvent, type StoryStateEntity } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-is-mobile'

// ---------------------------------------------------------------------------------------------
// Sizes. A node is its entity's mark with the name under it. React Flow knows the node as the mark alone,
// so edges meet marks and a node's position is its mark's centre; the layout keeps the whole thing, mark
// and words, apart from its neighbours.
// ---------------------------------------------------------------------------------------------

/** The widest a name is drawn before it is cut short. */
const LABEL_WIDTH = 132
const LABEL_GAP = 6
const NAME_HEIGHT = 18
/** The line under the name: one state worth seeing at a glance, such as where the entity is. */
const NOTE_HEIGHT = 16
const LABEL_BLOCK = LABEL_GAP + NAME_HEIGHT + NOTE_HEIGHT
/** A seal at least this wide belongs to a lead: its name is drawn larger and stays readable from afar. */
const MAJOR_DIAMETER = 52

/**
 * How wide an entity's mark is drawn. The more the story says about it, the larger; people are larger than
 * places, and places than things, so the cast stands out from its props.
 */
function storyNodeDiameter(kind: string, weight: number) {
    const root = Math.sqrt(Math.max(1, weight))
    const shape = storyEntityShape(kind)
    if (shape === 'seal') return Math.round(Math.min(84, 26 + 5.6 * root))
    if (shape === 'tile') return Math.round(Math.min(52, 24 + 3.2 * root))
    return Math.round(Math.min(38, 20 + 2.4 * root))
}

/** Room a name takes when drawn, near enough for the layout: full-width characters count for about two others. */
function nameWidth(name: string, major: boolean) {
    let width = 0
    for (const character of name) width += character.codePointAt(0)! > 0x2e7f ? 12.5 : 7
    return Math.min(LABEL_WIDTH, Math.ceil(width * (major ? 1.12 : 1)) + 12)
}

/** The room a node takes with its name: what the layout keeps clear and the camera frames. */
function nodeBox(entity: StoryStateEntity, diameter: number) {
    return { width: Math.max(diameter, nameWidth(entity.name, diameter >= MAJOR_DIAMETER)), height: diameter + LABEL_BLOCK }
}

/** Every node of 「只看选中」 gets the same room on its ring; a phone has less of it to give. */
const FOCUS_BOX = { width: 124, height: 104 }
const PHONE_FOCUS_BOX = { width: 104, height: 92 }

/** From this zoom on, every filed edge shows its label; below it only the lifted ones do. */
const LABEL_ZOOM = 1.15
/** From this zoom on, every node shows its note; below it only the lifted ones do. */
const NOTE_ZOOM = 0.85
/** Below this zoom only the leads keep their names, drawn large enough to read. */
const FAR_ZOOM = 0.55
/** However far out the zoom, a lead's name is drawn as if at this one; on a phone, so are all names and labels that show. */
const LEAD_NAME_ZOOM = 0.62
const PHONE_NAME_ZOOM = 0.8
/** With no more edges than this in view, labels show at any zoom; on a phone, at any that names are not enlarged at. */
const SPARSE_EDGE_COUNT = 24
/** When more edges than this are lifted at once, each says its category with an icon alone until pointed at; on a phone, always. */
const CROWDED_LIFT = 8
const TWEEN_MS = 520

function prefersReducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Where every entity's mark sits in the whole graph: worked out once per snapshot over every sourced state of
 * every moment, so a node keeps its place while the scrubber moves and the selection changes.
 */
export function buildWholeGraphLayout(index: StoryStateIndex, shape: StoryLayoutShape): Map<string, StoryPoint> {
    const states = index.facts.filter((fact) => fact.sourced && !isStoryEvent(fact))
    const weights = storyEntityWeights(index)
    const ids = new Set<string>()
    for (const fact of states) {
        ids.add(fact.subjectEntityId)
        if (fact.objectEntityId) ids.add(fact.objectEntityId)
    }
    const nodes = Array.from(ids).flatMap((id) => {
        const entity = index.entityById.get(id)
        return entity ? [{ id, ...nodeBox(entity, storyNodeDiameter(entity.kind, weights.get(id) ?? 1)) }] : []
    })
    const links = bundleStoryEdges(states, null).map((bundle) => ({
        source: bundle.sourceId,
        target: bundle.targetId,
        weight: bundle.facts.length,
    }))
    // The layout places boxes; the mark is the upper part of its box.
    return new Map(Array.from(storyForceLayout(nodes, links, shape), ([id, point]) => [id, { x: point.x, y: point.y - LABEL_BLOCK / 2 }] as const))
}

/** Moves nodes from where they are to `target` over a short ease, or at once when motion is reduced. */
function useTweenedPositions(target: Map<string, StoryPoint>) {
    const [shown, setShown] = useState(target)
    const shownRef = useRef(target)
    useEffect(() => {
        const from = shownRef.current
        const moving = Array.from(target).some(([id, point]) => {
            const before = from.get(id)
            return before !== undefined && (before.x !== point.x || before.y !== point.y)
        })
        let frame = 0
        if (!moving || prefersReducedMotion()) {
            frame = requestAnimationFrame(() => {
                shownRef.current = target
                setShown(target)
            })
            return () => cancelAnimationFrame(frame)
        }
        let start: number | null = null
        const step = (now: number) => {
            start ??= now
            const progress = Math.min(1, (now - start) / TWEEN_MS)
            const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2
            const next = new Map<string, StoryPoint>()
            for (const [id, point] of target) {
                const before = from.get(id) ?? point
                next.set(id, { x: before.x + (point.x - before.x) * eased, y: before.y + (point.y - before.y) * eased })
            }
            shownRef.current = progress < 1 ? next : target
            setShown(shownRef.current)
            if (progress < 1) frame = requestAnimationFrame(step)
        }
        frame = requestAnimationFrame(step)
        return () => cancelAnimationFrame(frame)
    }, [target])
    return shown
}

// ---------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------

export type StoryGraphEntity = {
    entity: StoryStateEntity
    chips: StoryNodeChip[]
    /** Takes part in a holding state here and did not just before. */
    debut: boolean
    /** Something about it happens, begins or ends at this very moment. */
    changed: boolean
    /** Selected, but nothing holds for it at this point. */
    absent: boolean
}

type EntityNodeData = StoryGraphEntity & {
    size: number
    selected: boolean
    /** Pointed at, or joined to what is. */
    lifted: boolean
    /** Drawn on a phone, where the whole graph is seen from further out. */
    phone: boolean
    onOpenChip: (entityId: string, chip: StoryNodeChip) => void
}

type EntityNode = Node<EntityNodeData, 'storyEntity'>

const noteZoomSelector = (state: ReactFlowState) => state.transform[2] >= NOTE_ZOOM
const farSelector = (state: ReactFlowState) => state.transform[2] < FAR_ZOOM
/** The zoom in coarse steps, so a lead's name is redrawn a few times while zooming, not on every frame. */
const coarseZoomSelector = (state: ReactFlowState) => Math.round(state.transform[2] * 16) / 16
const steadySelector = () => 1

const EntityNodeView = memo(function EntityNodeView({ data }: NodeProps<EntityNode>) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const major = data.size >= MAJOR_DIAMETER
    const close = useStore(noteZoomSelector)
    const far = useStore(farSelector)
    // Only a lead follows the zoom, or on a phone every node: from afar its name is drawn larger, so the cast can still be read.
    const zoom = useStore(major || data.phone ? coarseZoomSelector : steadySelector)
    const nameScale = Math.min(2.4, Math.max(1, (data.phone ? PHONE_NAME_ZOOM : LEAD_NAME_ZOOM) / zoom))
    // The first state short enough to say in a word: where it is, what it holds, how it fares.
    const note = data.chips.find((chip) => chip.value) ?? null
    const showNote = note !== null && (close || data.selected || (data.lifted && !data.phone))
    const showName = !far || major || data.selected || data.lifted
    return (
        <div
            className={cn(
                'onw-ss-node relative',
                // Seen from afar a mark is smaller than a fingertip: a phone takes a tap beside it too.
                data.phone && 'after:absolute after:-inset-4',
                major && 'is-major',
                data.debut && 'is-new onw-story-state-node-new',
                data.selected && 'is-selected',
                data.absent && 'is-absent'
            )}
            style={{ width: data.size, height: data.size }}
        >
            <Handle type="target" position={Position.Top} className="onw-ss-handle" isConnectable={false} />
            <Handle type="source" position={Position.Bottom} className="onw-ss-handle" isConnectable={false} />
            <StoryEntityMark entity={data.entity} size={data.size} className={cn('onw-ss-node-mark', data.selected && 'is-selected')} />
            {data.changed && <span className="onw-ss-node-pip" aria-hidden />}
            <div
                className={cn('onw-ss-node-label', !showName && 'is-hidden')}
                style={{ top: data.size + LABEL_GAP, scale: nameScale === 1 ? undefined : String(nameScale) }}
            >
                <div
                    className={cn('onw-ss-node-name', data.phone && 'text-center')}
                    title={data.absent ? `${data.entity.name} · ${t('nodeAbsent')}` : data.entity.name}
                >
                    {data.entity.name}
                    {/* On a phone under the name, for beside a name that large it reaches the edges' icons. */}
                    {data.debut && <span className={cn('onw-ss-node-tag', data.phone && '!ml-0 block')}>{t('nodeDebut')}</span>}
                </div>
                {showNote && (
                    <button
                        type="button"
                        onClick={(event) => {
                            event.stopPropagation()
                            data.onOpenChip(data.entity.id, note)
                        }}
                        title={ts(`categoryRows.${note.category}`)}
                        className="onw-ss-node-note nodrag"
                    >
                        <span className="shrink-0" style={{ color: storyFactCategoryColor(note.category) }}>
                            <StoryFactCategoryIcon category={note.category} className="h-2.5 w-2.5" />
                        </span>
                        <span className="min-w-0 truncate">{note.value}</span>
                    </button>
                )}
            </div>
        </div>
    )
})

// ---------------------------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------------------------

type BundleEdgeData = {
    bundle: StoryEdgeBundle
    lifted: boolean
    quiet: boolean
    selected: boolean
    /** Pointed at itself, not only lifted with an entity. */
    hovered: boolean
    /** Joins two people: the ties the story hangs on are drawn darker than the rest. */
    strong: boolean
    /** Few enough edges in view that filed ones keep their labels at any zoom. */
    sparse: boolean
    /** Lifted along with many others: its label shrinks to an icon so the labels do not pile up. */
    crowded: boolean
    /**
     * Where along the edge its label sits, from source (0) to target (1). Edges round a lifted entity put
     * their labels toward the far end, where the spokes have spread apart.
     */
    labelAt: number
    /** Drawn on a phone: see the same of a node. */
    phone: boolean
    onOpen: (bundle: StoryEdgeBundle) => void
}

type BundleEdge = Edge<BundleEdgeData, 'storyBundle'>

/** How far a mark's edge is from its centre along any line, give or take its shape. */
const SHAPE_REACH = { seal: 1, dot: 1, tile: 1.2, diamond: 1.14 }
const EDGE_GAP = 4

function centerOf(node: InternalNode): StoryPoint {
    return {
        x: node.internals.positionAbsolute.x + (node.measured.width ?? node.width ?? 0) / 2,
        y: node.internals.positionAbsolute.y + (node.measured.height ?? node.height ?? 0) / 2,
    }
}

/** Where the line from one mark's centre toward a point leaves the mark, a little outside it. */
function markExit(node: InternalNode, toward: StoryPoint): StoryPoint {
    const center = centerOf(node)
    const dx = toward.x - center.x
    const dy = toward.y - center.y
    const length = Math.hypot(dx, dy)
    if (length === 0) return center
    const kind = (node.data as Partial<EntityNodeData>).entity?.kind ?? ''
    const radius = ((node.measured.width ?? node.width ?? 0) / 2) * SHAPE_REACH[storyEntityShape(kind)] + EDGE_GAP
    return { x: center.x + (dx / length) * radius, y: center.y + (dy / length) * radius }
}

/** A gentle arc between two marks, bowed to one side, with the point at `labelAt` along it for the label. */
function arcBetween(source: InternalNode, target: InternalNode, labelAt: number) {
    const start = markExit(source, centerOf(target))
    const end = markExit(target, centerOf(source))
    const dx = end.x - start.x
    const dy = end.y - start.y
    const length = Math.hypot(dx, dy) || 1
    const bend = Math.min(36, length * 0.1)
    const control = { x: (start.x + end.x) / 2 - (dy / length) * bend, y: (start.y + end.y) / 2 + (dx / length) * bend }
    return {
        path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
        labelX: (1 - labelAt) ** 2 * start.x + 2 * (1 - labelAt) * labelAt * control.x + labelAt ** 2 * end.x,
        labelY: (1 - labelAt) ** 2 * start.y + 2 * (1 - labelAt) * labelAt * control.y + labelAt ** 2 * end.y,
    }
}

const zoomedInSelector = (state: ReactFlowState) => state.transform[2] >= LABEL_ZOOM

/**
 * One edge for everything between two entities. At rest it is a quiet grey line, so the cast shows through;
 * its category's colour comes out only when it is pointed at, selected, or joined to what is. An edge with
 * a state that begins at this moment carries a moving vermilion dash.
 */
function BundleEdgeView({ source, target, data, markerEnd, markerStart }: EdgeProps<BundleEdge>) {
    const ts = useTranslations('editor.storyState')
    const sourceNode = useInternalNode(source)
    const targetNode = useInternalNode(target)
    const zoomedIn = useStore(zoomedInSelector)
    const zoom = useStore(data?.phone ? coarseZoomSelector : steadySelector)
    if (!sourceNode || !targetNode || !data) return null
    const { bundle, lifted, quiet, selected, hovered, strong, sparse, crowded, labelAt, onOpen } = data
    const iconOnly = crowded && !selected && !hovered && !zoomedIn
    const { path, labelX, labelY } = arcBetween(sourceNode, targetNode, iconOnly ? 0.5 : labelAt)
    const pigment = storyFactCategoryColor(bundle.leadCategory)
    const unfiled = bundle.leadCategory === UNCATEGORIZED_STORY_FACT
    const emphasis = lifted || selected
    const color = emphasis ? pigment : strong ? 'var(--ss-edge-strong)' : 'var(--ss-edge)'
    const width = 1 + 0.4 * (Math.min(bundle.facts.length, 5) - 1) + (emphasis ? 0.6 : 0)
    // An edge of unfiled facts only says 「未分类」, which is worth showing only when it adds a value or a count.
    const informative = !unfiled || bundle.facts.length > 1 || bundle.facts.some((fact) => shortStoryValue(fact.objectValue))
    const labelScale = data.phone ? Math.min(2.4, Math.max(1, PHONE_NAME_ZOOM / zoom)) : 1
    const showLabel = !quiet && (selected || hovered || (informative && (lifted || zoomedIn || (sparse && labelScale === 1))))
    const labelCategories = bundle.categories.slice(0, 2)

    return (
        <>
            {selected && (
                <path d={path} fill="none" stroke={pigment} strokeWidth={width + 6} strokeLinecap="round" opacity={0.2} pointerEvents="none" />
            )}
            <BaseEdge
                path={path}
                markerEnd={markerEnd}
                markerStart={markerStart}
                interactionWidth={16}
                style={{ stroke: color, strokeWidth: width, strokeDasharray: unfiled ? '4 5' : undefined, strokeLinecap: 'round' }}
            />
            {bundle.starts && (
                <path d={path} fill="none" stroke="var(--ss-accent-2)" strokeWidth={Math.max(1.6, width)} strokeDasharray="3 9" strokeLinecap="round" className="onw-story-state-edge-flow" pointerEvents="none" />
            )}
            {showLabel && (
                <EdgeLabelRenderer>
                    <button
                        type="button"
                        onClick={() => onOpen(bundle)}
                        className={cn(
                            'onw-ss-edge-label nodrag nopan absolute flex items-center border text-[10.5px] leading-4',
                            iconOnly ? 'h-[18px] w-[18px] justify-center rounded-full' : 'max-w-56 gap-1.5 rounded-md px-1.5 py-0.5',
                            data.phone && 'after:absolute after:-inset-2.5',
                            selected && 'is-selected'
                        )}
                        style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${labelScale})`, '--tone': pigment } as CSSProperties}
                        title={bundle.facts.map((fact) => fact.factText).join('\n')}
                    >
                        {iconOnly ? (
                            <span style={{ color: pigment }}>
                                <StoryFactCategoryIcon category={bundle.leadCategory} className="h-2.5 w-2.5" />
                            </span>
                        ) : labelCategories.map((category) => {
                            const ofCategory = bundle.facts.filter((fact) => fact.category === category)
                            const value = ofCategory.length === 1 ? shortStoryValue(ofCategory[0].objectValue) : null
                            return (
                                <span key={category} className="flex min-w-0 items-center gap-1">
                                    <span className="shrink-0" style={{ color: storyFactCategoryColor(category) }}>
                                        <StoryFactCategoryIcon category={category} className="h-2.5 w-2.5" />
                                    </span>
                                    <span className="shrink-0">{ts(`categories.${category}`)}</span>
                                    {value && <span className="min-w-0 truncate font-medium text-ss-text">{value}</span>}
                                </span>
                            )
                        })}
                        {!iconOnly && bundle.facts.length > 1 && <span className="tabular-nums text-ss-text-faint">{bundle.facts.length}</span>}
                    </button>
                </EdgeLabelRenderer>
            )}
        </>
    )
}

const nodeTypes = { storyEntity: EntityNodeView }
const edgeTypes = { storyBundle: BundleEdgeView }

// ---------------------------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------------------------

type Bounds = { x: number; y: number; width: number; height: number }

const readySelector = (state: ReactFlowState) => state.width > 0 && state.height > 0

const CAMERA_PADDING = 0.14
/** Air between what floats over the top of the canvas and the topmost node. */
const OVERLAY_GAP = 28
/** What a raised sheet leaves in sight of a phone's canvas, as shares of its size, with room for a mark and its name. */
const IN_SIGHT = { left: 0.14, right: 0.86, top: 0.18, bottom: 0.5 }

/** Shifts the camera no further than it takes to have a point in sight beside a raised sheet. */
function withInSight(camera: Viewport, point: StoryPoint, width: number, height: number): Viewport {
    const x = camera.x + point.x * camera.zoom
    const y = camera.y + point.y * camera.zoom
    return {
        x: camera.x + Math.min(Math.max(x, width * IN_SIGHT.left), width * IN_SIGHT.right) - x,
        y: camera.y + Math.min(Math.max(y, height * IN_SIGHT.top), height * IN_SIGHT.bottom) - y,
        zoom: camera.zoom,
    }
}

/**
 * Frames `bounds` whenever `fitKey` changes; the first time without animation. The frame stays below what
 * floats over the top of the canvas (the legend), so no node starts out hidden behind it. `pick` is kept in
 * sight beside a phone's sheet; once it is let go of, the camera returns to where it was.
 */
function GraphCamera({ fitKey, bounds, pick, overlayRef }: { fitKey: string; bounds: Bounds | null; pick: StoryPoint | null; overlayRef: RefObject<HTMLDivElement | null> }) {
    const { setViewport } = useReactFlow()
    const store = useStoreApi()
    const ready = useStore(readySelector)
    const fittedKey = useRef<string | null>(null)
    const seenPick = useRef<StoryPoint | null>(null)
    /** Where the camera was before a pick, and where the pick has it. */
    const pickMove = useRef<{ from: Viewport; to: Viewport } | null>(null)
    useEffect(() => {
        if (!ready || !bounds || fittedKey.current === fitKey) return
        const first = fittedKey.current === null
        fittedKey.current = fitKey
        const { width, height, minZoom, maxZoom } = store.getState()
        const overlayHeight = overlayRef.current?.offsetHeight ?? 0
        // An overlay that takes half the canvas is left to cover it: there would be no room to frame anything.
        const top = overlayHeight > 0 && overlayHeight < height / 2 ? (`${overlayHeight + OVERLAY_GAP}px` as const) : CAMERA_PADDING
        const from = getViewportForBounds(bounds, width, height, minZoom, maxZoom, { top, x: CAMERA_PADDING, bottom: CAMERA_PADDING })
        const to = pick ? withInSight(from, pick, width, height) : from
        seenPick.current = pick
        pickMove.current = pick ? { from, to } : null
        void setViewport(to, { duration: first || prefersReducedMotion() ? 0 : 560 })
    }, [bounds, fitKey, overlayRef, pick, ready, setViewport, store])
    useEffect(() => {
        if (!ready || seenPick.current === pick) return
        seenPick.current = pick
        const { width, height, transform: [x, y, zoom] } = store.getState()
        const here = { x, y, zoom }
        const last = pickMove.current
        // Whoever has moved the canvas since the last pick stays where they went.
        const stayed = last !== null && Math.hypot(last.to.x - x, last.to.y - y) < 1 && Math.abs(last.to.zoom - zoom) < 0.001
        const from = stayed ? last.from : here
        const to = pick ? withInSight(from, pick, width, height) : from
        pickMove.current = pick ? { from, to } : null
        if (to !== here) void setViewport(to, { duration: prefersReducedMotion() ? 0 : 400 })
    }, [pick, ready, setViewport, store])
    return null
}

/** The least the camera frames: a lone node or two should not fill the canvas at full zoom. */
const LEAST_FRAME = { width: 520, height: 340 }
const PHONE_LEAST_FRAME = { width: 300, height: 300 }

function boundsOf(positions: Map<string, StoryPoint>, ids: Iterable<string>, boxOf: (id: string) => { width: number; height: number }, diameterOf: (id: string) => number, least: { width: number; height: number }): Bounds | null {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const id of ids) {
        const point = positions.get(id)
        if (!point) continue
        const box = boxOf(id)
        const top = point.y - diameterOf(id) / 2
        minX = Math.min(minX, point.x - box.width / 2)
        maxX = Math.max(maxX, point.x + box.width / 2)
        minY = Math.min(minY, top)
        maxY = Math.max(maxY, top + box.height)
    }
    if (!Number.isFinite(minX)) return null
    const width = Math.max(maxX - minX, least.width)
    const height = Math.max(maxY - minY, least.height)
    return { x: (minX + maxX) / 2 - width / 2, y: (minY + maxY) / 2 - height / 2, width, height }
}

// ---------------------------------------------------------------------------------------------
// The graph
// ---------------------------------------------------------------------------------------------

type Hover = { type: 'node' | 'edge'; id: string } | null

export function StoryStateGraph(props: StoryStateGraphProps) {
    return (
        <ReactFlowProvider>
            <GraphCanvas {...props} />
        </ReactFlowProvider>
    )
}

type StoryStateGraphProps = {
    entities: StoryGraphEntity[]
    bundles: StoryEdgeBundle[]
    /** Positions in the whole graph, from `buildWholeGraphLayout`. */
    wholeLayout: Map<string, StoryPoint>
    /** How much the story says about each entity, from `storyEntityWeights`: it sizes the marks. */
    weights: Map<string, number>
    /** 「只看选中」 is on and this entity is its centre. */
    focusCenterId: string | null
    /** Changes when the whole graph should be framed again (a new novel, a kind filter). */
    fitKey: string
    selectedEntityId: string | null
    selectedBundleId: string | null
    search: StorySearchResult | null
    onSelectEntity: (entityId: string) => void
    onOpenChip: (entityId: string, chip: StoryNodeChip) => void
    onOpenBundle: (bundle: StoryEdgeBundle) => void
    onClear: () => void
    /** Floats over the top-left corner of the canvas (the legend). */
    overlay?: ReactNode
    /** A short message over the canvas, such as when nothing holds here. */
    notice?: ReactNode
}

function GraphCanvas({
    entities,
    bundles,
    wholeLayout,
    weights,
    focusCenterId,
    fitKey,
    selectedEntityId,
    selectedBundleId,
    search,
    onSelectEntity,
    onOpenChip,
    onOpenBundle,
    onClear,
    overlay,
    notice,
}: StoryStateGraphProps) {
    const colorTheme = useAppThemeStore((state) => state.colorTheme)
    const [hover, setHover] = useState<Hover>(null)
    const overlayRef = useRef<HTMLDivElement>(null)
    const isMobile = useIsMobile()
    // A finger does not point: what it touched would stay lifted after it is let go of.
    const pointAt = isMobile ? undefined : setHover

    const visibleIds = useMemo(() => new Set(entities.map((item) => item.entity.id)), [entities])
    const bundleById = useMemo(() => new Map(bundles.map((bundle) => [bundle.id, bundle] as const)), [bundles])
    const entityById = useMemo(() => new Map(entities.map((item) => [item.entity.id, item.entity] as const)), [entities])
    const diameterById = useMemo(() => new Map(entities.map((item) => [
        item.entity.id,
        storyNodeDiameter(item.entity.kind, weights.get(item.entity.id) ?? 1),
    ] as const)), [entities, weights])

    const target = useMemo(() => {
        if (!focusCenterId) return wholeLayout
        const leadWith = new Map<string, string>()
        for (const bundle of bundles) {
            const other = bundle.sourceId === focusCenterId ? bundle.targetId : bundle.sourceId
            leadWith.set(other, bundle.leadCategory)
        }
        const others = entities
            .filter((item) => item.entity.id !== focusCenterId)
            .sort((a, b) =>
                storyCategoryRank(leadWith.get(a.entity.id) ?? '') - storyCategoryRank(leadWith.get(b.entity.id) ?? '')
                || a.entity.name.localeCompare(b.entity.name, 'zh'))
            .map((item) => item.entity.id)
        return isMobile
            ? storyFocusLayout(focusCenterId, others, PHONE_FOCUS_BOX, 'round')
            : storyFocusLayout(focusCenterId, others, FOCUS_BOX)
    }, [bundles, entities, focusCenterId, isMobile, wholeLayout])
    const positions = useTweenedPositions(target)

    // Turning a phone changes the canvas so much that the graph is framed anew.
    const phoneWidth = useStore((state) => (isMobile ? state.width : 0))
    const cameraKey = `${phoneWidth}:${focusCenterId
        ? `focus:${focusCenterId}:${Array.from(visibleIds).sort().join(',')}`
        : `whole:${fitKey}`}`
    // On a phone the sheet rises over the lower half of the canvas, so what is picked in the whole graph moves out of its way:
    // an entity, or the middle of a line. It moves once, not again at every step along the scrubber.
    const pickedBundle = selectedBundleId ? bundleById.get(selectedBundleId) : undefined
    const pickedFrom = pickedBundle?.sourceId ?? selectedEntityId
    const pickedTo = pickedBundle?.targetId ?? selectedEntityId
    const pick = useMemo(() => {
        const from = isMobile && !focusCenterId && pickedFrom ? target.get(pickedFrom) : undefined
        const to = pickedTo ? target.get(pickedTo) : undefined
        return from && to ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : null
    }, [focusCenterId, isMobile, pickedFrom, pickedTo, target])
    const bounds = useMemo(() => boundsOf(
        target,
        visibleIds,
        (id) => {
            const entity = entityById.get(id)
            const diameter = diameterById.get(id) ?? 0
            return entity ? nodeBox(entity, diameter) : { width: diameter, height: diameter }
        },
        (id) => diameterById.get(id) ?? 0,
        isMobile ? PHONE_LEAST_FRAME : LEAST_FRAME,
    ), [diameterById, entityById, isMobile, target, visibleIds])

    const lift = useMemo<StoryLift | null>(() => {
        if (hover?.type === 'edge') {
            const bundle = bundleById.get(hover.id)
            if (bundle) return liftAroundBundle(bundle)
        }
        const entityId = hover?.type === 'node' ? hover.id : selectedEntityId
        if (entityId && visibleIds.has(entityId)) return liftAroundEntity(bundles, entityId)
        const selectedBundle = selectedBundleId ? bundleById.get(selectedBundleId) : undefined
        if (selectedBundle) return liftAroundBundle(selectedBundle)
        if (search) return liftSearch(bundles, search)
        return null
    }, [bundleById, bundles, hover, search, selectedBundleId, selectedEntityId, visibleIds])

    const nodes = useMemo<EntityNode[]>(() => entities.map((item) => {
        const id = item.entity.id
        const lifted = lift?.entityIds.has(id) ?? false
        const quiet = lift !== null && !lifted
        const size = diameterById.get(id) ?? storyNodeDiameter(item.entity.kind, 1)
        return {
            id,
            type: 'storyEntity',
            position: positions.get(id) ?? target.get(id) ?? { x: 0, y: 0 },
            width: size,
            height: size,
            className: cn('onw-ss-flow-node', quiet && 'is-quiet', lifted && 'is-lifted'),
            zIndex: id === selectedEntityId ? 3 : lifted ? 2 : 1,
            data: {
                ...item,
                size,
                selected: id === selectedEntityId,
                lifted,
                phone: isMobile,
                onOpenChip,
            },
        }
    }), [diameterById, entities, isMobile, lift, onOpenChip, positions, selectedEntityId, target])

    const sparse = bundles.length <= SPARSE_EDGE_COUNT
    const crowded = (lift?.bundleIds.size ?? 0) > CROWDED_LIFT
    // The entity the lift is centred on, if any: labels of its edges move toward their other end.
    const focalId = hover?.type === 'node' ? hover.id : focusCenterId ?? selectedEntityId
    const edges = useMemo<BundleEdge[]>(() => bundles.map((bundle) => {
        const lifted = lift?.bundleIds.has(bundle.id) ?? false
        const quiet = lift !== null && !lifted
        const selected = bundle.id === selectedBundleId
        // Which way a fact points is a detail: the arrow shows once the edge has the eye.
        const marker = lifted || selected
            ? { type: MarkerType.ArrowClosed, color: storyFactCategoryColor(bundle.leadCategory), width: 12, height: 12, markerUnits: 'userSpaceOnUse' }
            : undefined
        return {
            id: bundle.id,
            type: 'storyBundle',
            source: bundle.sourceId,
            target: bundle.targetId,
            markerEnd: bundle.forward ? marker : undefined,
            markerStart: bundle.backward ? marker : undefined,
            className: cn('onw-ss-flow-edge', quiet && 'is-quiet', (lifted || selected) && 'is-lifted'),
            zIndex: selected ? 2 : lifted ? 1 : 0,
            data: {
                bundle,
                lifted,
                quiet,
                selected,
                hovered: hover?.type === 'edge' && hover.id === bundle.id,
                strong: entityById.get(bundle.sourceId)?.kind === 'CHARACTER' && entityById.get(bundle.targetId)?.kind === 'CHARACTER',
                sparse,
                crowded: isMobile || (crowded && lifted),
                labelAt: bundle.sourceId === focalId ? 0.66 : bundle.targetId === focalId ? 0.34 : 0.5,
                phone: isMobile,
                onOpen: onOpenBundle,
            },
        }
    }), [bundles, crowded, entityById, focalId, hover, isMobile, lift, onOpenBundle, selectedBundleId, sparse])

    return (
        <ReactFlow<EntityNode, BundleEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodeOrigin={[0.5, 0.5]}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            zoomOnDoubleClick={false}
            onNodeClick={(_, node) => onSelectEntity(node.id)}
            onEdgeClick={(_, edge) => edge.data && onOpenBundle(edge.data.bundle)}
            onPaneClick={onClear}
            onNodeMouseEnter={(_, node) => pointAt?.({ type: 'node', id: node.id })}
            onNodeMouseLeave={() => pointAt?.(null)}
            onEdgeMouseEnter={(_, edge) => pointAt?.({ type: 'edge', id: edge.id })}
            onEdgeMouseLeave={() => pointAt?.(null)}
            minZoom={0.12}
            maxZoom={1.8}
            colorMode={colorTheme === 'dark' ? 'dark' : 'light'}
            proOptions={{ hideAttribution: true }}
        >
            <GraphCamera fitKey={cameraKey} bounds={bounds} pick={pick} overlayRef={overlayRef} />
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="var(--ss-dot)" />
            {/* A phone zooms with two fingers, so only the way back to the whole graph takes up room there. */}
            <Controls showInteractive={false} showZoom={!isMobile} className="onw-ss-controls max-md:[&_button]:!size-10" />
            <MiniMap
                pannable
                zoomable
                bgColor="var(--ss-minimap-bg)"
                className="onw-ss-minimap max-md:hidden"
                maskColor="var(--ss-minimap-mask)"
                maskStrokeColor="var(--ss-minimap-stroke)"
                maskStrokeWidth={1.2}
                nodeBorderRadius={999}
                nodeStrokeWidth={0}
                nodeColor={(node) => (node.id === selectedEntityId ? 'var(--ss-accent-2)' : storyEntityKindColor((node as EntityNode).data.entity.kind))}
            />
            {overlay && <Panel position="top-left" className="!m-3"><div ref={overlayRef}>{overlay}</div></Panel>}
            {notice && <Panel position="top-center" className="!mt-3 max-md:w-max max-md:max-w-[calc(100%-1.5rem)]">{notice}</Panel>}
        </ReactFlow>
    )
}
