'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
    Background,
    BackgroundVariant,
    Controls,
    Handle,
    MarkerType,
    Position,
    ReactFlow,
    useNodesState,
    useStore,
    type NodeProps,
    type ReactFlowInstance,
} from '@xyflow/react'
import { ArrowLeft, ArrowLeftRight, ArrowRight, LayoutGrid, Network } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CroppedImage } from '@/components/image/cropped-image'
import { parseImageCrop } from '@/lib/image-crop'
import { cn } from '@/lib/utils'
import { dispatchOpenTermEntry } from '@/components/editor/terms/term-entry-events'
import type { TermEntry } from '@/components/editor/terms/types'
import { RelationshipGraphEdge } from '@/components/editor/relationship-graph-edge'
import { buildRelationshipGraphLayout } from '@/components/editor/relationship-graph-layout'
import type { TermGraphEdge, TermGraphNode } from '@/components/editor/relationship-graph-types'
import { ReviewCard, ReviewEmpty, useElementSize } from '@/components/editor/review/review-ui'
import { TermAvatar, TermSeal } from '@/components/editor/terms/term-avatar'

/** Room for the row of relation kinds above the graph and for the names under the lowest nodes. */
const FIT_OPTIONS = { padding: { top: '54px', right: '36px', bottom: '46px', left: '36px' }, maxZoom: 1.15 } as const

/** Stands for every kind of relation that has no colour of its own. */
const OTHER_TYPES = '\u0000other'

function TermGraphNodeView({ data }: NodeProps<TermGraphNode>) {
    const { entry, size, tier, rank, motionDelayMs, selected, dimmed, labelPinned } = data
    // Names are drawn in graph space; scaling them back up keeps them readable when zoomed out.
    const labelScale = useStore((state) => Math.round(Math.min(2.1, Math.max(1, 0.95 / state.transform[2])) * 10) / 10)
    const zoomBand = useStore((state) => state.transform[2] >= 0.84 ? 2 : state.transform[2] >= 0.5 ? 1 : 0)
    const showLabel = selected || labelPinned || tier === 'core' || (tier === 'important' && zoomBand >= 1) || zoomBand === 2
    return (
        <div
            data-term-entry-trigger="true"
            className={cn(
                'onw-graph-node-enter relative flex cursor-pointer items-center justify-center transition-[opacity,filter] duration-300',
                dimmed && 'opacity-20 saturate-50'
            )}
            style={{ width: size, height: size, animationDelay: `${Math.min(rank, 40) * 32}ms` }}
        >
            <Handle type="target" position={Position.Top} className="!left-1/2 !top-1/2 !h-1 !w-1 !border-0 !bg-transparent !opacity-0" />
            <div
                className={cn(
                    'h-full w-full overflow-hidden rounded-full bg-card transition-[box-shadow,border-color,transform] duration-300',
                    tier === 'core' && 'border-[3px] border-orange-400 ring-2 ring-orange-300/40 ring-offset-2 ring-offset-card shadow-[0_8px_28px_rgba(249,115,22,0.26)]',
                    tier === 'important' && 'border-2 border-amber-300/90 shadow-lg dark:border-amber-500/70',
                    tier === 'minor' && 'border-2 border-border shadow-md',
                    tier === 'core' && 'onw-term-node-motion-core',
                    tier === 'important' && 'onw-term-node-motion-important',
                    selected && 'scale-[1.06] border-orange-500 ring-4 ring-orange-300/50 shadow-[0_0_34px_rgba(251,146,60,0.5)]'
                )}
                style={{ animationDelay: `${motionDelayMs}ms` }}
            >
                {entry.avatar ? (
                    <CroppedImage src={entry.avatar} crop={parseImageCrop(entry.avatarCrop)} aspectRatio={1} className="h-full w-full" />
                ) : (
                    <TermSeal entry={entry} style={{ fontSize: Math.round(size * 0.4) }} />
                )}
            </div>
            <div
                className={cn('pointer-events-none absolute left-1/2 top-full pt-1.5 transition-opacity duration-200', showLabel ? 'opacity-100' : 'opacity-0')}
                style={{ transform: `translateX(-50%) scale(${labelScale})`, transformOrigin: 'top center' }}
            >
                <div className={cn(
                    'onw-graph-node-label max-w-[150px] truncate whitespace-nowrap text-xs font-semibold text-foreground/90',
                    tier === 'core' && 'text-[13px] text-foreground',
                    selected && 'text-orange-600 dark:text-orange-300'
                )}>
                    {entry.title}
                </div>
            </div>
            <Handle type="source" position={Position.Top} className="!left-1/2 !top-1/2 !h-1 !w-1 !border-0 !bg-transparent !opacity-0" />
        </div>
    )
}

const nodeTypes = { term: TermGraphNodeView }
const edgeTypes = { relationship: RelationshipGraphEdge }

type RelationRow = { id: string; other: TermEntry; label?: string; color: string; way: 'out' | 'in' | 'both' }

/**
 * Terms and the relations between them. Hovering a term (here, or anywhere it is listed on the
 * page through `focusedTermId`) lights up its relations and lists them; clicking opens it.
 */
export function RelationshipGraphCard({
    entries,
    mentionTotals,
    novelId,
    focusedTermId,
    onFocusTerm,
    className,
}: {
    entries: TermEntry[]
    mentionTotals: Map<string, number>
    novelId: string
    /** The term highlighted across the page. */
    focusedTermId: string | null
    onFocusTerm: (termId: string | null) => void
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard')
    const wrapRef = useRef<HTMLDivElement>(null)
    const size = useElementSize(wrapRef)
    // The shape of the space the graph is fitted into (the card less the margins of FIT_OPTIONS),
    // in quarter steps so resizing the window does not rebuild the layout at every pixel.
    const aspect = size.width > 160 && size.height > 160
        ? Math.min(3.5, Math.max(1, Math.round(((size.width - 72) / (size.height - 100)) * 4) / 4))
        : 2.5
    const layout = useMemo(() => buildRelationshipGraphLayout(entries, mentionTotals, aspect), [aspect, entries, mentionTotals])
    const [nodes, setNodes, onNodesChange] = useNodesState<TermGraphNode>(layout.nodes)
    const [activeType, setActiveType] = useState<string | null>(null)
    // The detail card keeps to the half of the graph the pointer is not in.
    const [detailSide, setDetailSide] = useState<'left' | 'right'>('right')
    const flowRef = useRef<ReactFlowInstance<TermGraphNode, TermGraphEdge> | null>(null)

    // A fit that is owed: asked for before React Flow has the nodes it should fit (or exists at all).
    const fitOwed = useRef<number | null>(null)
    const fitGraph = useCallback((duration = 320) => {
        fitOwed.current = null
        window.requestAnimationFrame(() => {
            void flowRef.current?.fitView({ ...FIT_OPTIONS, duration })
        })
    }, [])

    useEffect(() => {
        setNodes(layout.nodes)
        fitOwed.current = 320
    }, [layout.nodes, setNodes])

    // New nodes are fitted once the render that holds them has reached React Flow: its effects run
    // before this one. Fitting when they are only asked for would fit the nodes they replace.
    useEffect(() => {
        if (fitOwed.current !== null && flowRef.current) fitGraph(fitOwed.current)
    }, [fitGraph, nodes])

    useEffect(() => {
        if (size.width > 0 && flowRef.current) fitGraph(0)
    }, [fitGraph, size.height, size.width])

    const entryById = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node.data.entry] as const)), [layout.nodes])
    const activeId = focusedTermId && entryById.has(focusedTermId) ? focusedTermId : null

    const relationsByNode = useMemo(() => {
        const map = new Map<string, RelationRow[]>()
        const add = (id: string, row: RelationRow) => {
            const rows = map.get(id)
            if (rows) rows.push(row)
            else map.set(id, [row])
        }
        for (const edge of layout.edges) {
            const source = entryById.get(edge.source)
            const target = entryById.get(edge.target)
            if (!source || !target || !edge.data) continue
            const mutual = edge.data.direction === 'bidirectional'
            add(edge.source, { id: edge.id, other: target, label: edge.data.label, color: edge.data.color, way: mutual ? 'both' : 'out' })
            add(edge.target, { id: edge.id, other: source, label: edge.data.label, color: edge.data.color, way: mutual ? 'both' : 'in' })
        }
        return map
    }, [entryById, layout.edges])

    const coloredTypes = useMemo(() => layout.relationTypes.filter((type) => type.color.startsWith('var(--review-series')), [layout.relationTypes])
    const otherCount = useMemo(() => layout.relationTypes.reduce((sum, type) => type.color.startsWith('var(--review-series') ? sum : sum + type.count, 0), [layout.relationTypes])
    const coloredKeys = useMemo(() => new Set(coloredTypes.map((type) => type.key)), [coloredTypes])
    const typeFilter = activeType !== null && (activeType === OTHER_TYPES ? otherCount > 0 : coloredKeys.has(activeType)) ? activeType : null

    const highlight = useMemo(() => {
        const edgeIds = new Set<string>()
        const nodeIds = new Set<string>()
        for (const edge of layout.edges) {
            const match = activeId
                ? edge.source === activeId || edge.target === activeId
                : typeFilter === OTHER_TYPES
                    ? !coloredKeys.has(edge.data?.typeKey ?? '')
                    : typeFilter !== null && edge.data?.typeKey === typeFilter
            if (!match) continue
            edgeIds.add(edge.id)
            nodeIds.add(edge.source)
            nodeIds.add(edge.target)
        }
        if (activeId) nodeIds.add(activeId)
        return { active: Boolean(activeId) || typeFilter !== null, edgeIds, nodeIds }
    }, [activeId, coloredKeys, layout.edges, typeFilter])

    // Few terms: every name can stay on screen whatever the zoom.
    const pinAllLabels = layout.nodes.length <= 40
    const displayedNodes = useMemo(() => nodes.map((node) => ({
        ...node,
        data: {
            ...node.data,
            selected: node.id === activeId,
            dimmed: highlight.active && !highlight.nodeIds.has(node.id),
            labelPinned: pinAllLabels || (highlight.active && highlight.nodeIds.has(node.id)),
        },
    })), [activeId, highlight, nodes, pinAllLabels])

    const displayedEdges = useMemo<TermGraphEdge[]>(() => layout.edges.map((edge) => {
        const highlighted = highlight.edgeIds.has(edge.id)
        const emphasis = edge.data?.emphasis ?? 'normal'
        const markerSize = emphasis === 'core' ? 16 : emphasis === 'important' ? 14 : 12
        return {
            ...edge,
            zIndex: highlighted ? 2 : 0,
            // A mutual relation is a plain line; only a one-way relation points somewhere.
            markerEnd: edge.data?.direction === 'bidirectional'
                ? undefined
                : { type: MarkerType.ArrowClosed, width: markerSize, height: markerSize, color: edge.data?.color },
            data: { ...edge.data!, highlighted, selectionActive: highlight.active },
        }
    }), [highlight, layout.edges])

    const resetLayout = useCallback(() => {
        setActiveType(null)
        // Nothing was moved: there are no new nodes to wait for.
        if (nodes === layout.nodes) {
            fitGraph()
            return
        }
        setNodes(layout.nodes)
        fitOwed.current = 320
    }, [fitGraph, layout.nodes, nodes, setNodes])

    const activeEntry = activeId ? entryById.get(activeId) ?? null : null
    const activeRelations = activeId ? relationsByNode.get(activeId) ?? [] : []
    const empty = layout.nodes.length === 0

    return (
        <ReviewCard
            icon={<Network />}
            title={t('relationshipTitle')}
            hint={t('relationshipHint')}
            className={className}
            actions={empty ? null : (
                <>
                    <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
                        {t('relationSummary', { terms: layout.nodes.length, relations: layout.edges.length })}
                    </span>
                    <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={resetLayout}>
                        <LayoutGrid className="h-3.5 w-3.5" /> {t('resetLayout')}
                    </Button>
                </>
            )}
        >
            <div ref={wrapRef} className="onw-relationship-graph relative h-full min-h-[180px] overflow-hidden rounded-xl border">
                {empty ? (
                    <ReviewEmpty className="border-0">
                        <div className="flex flex-col items-center gap-2">
                            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-orange-500/10 text-orange-600 dark:text-orange-300" aria-hidden="true">
                                <Network className="h-5 w-5" />
                            </span>
                            <p className="font-medium text-foreground/80">{t('relationshipEmpty')}</p>
                            <p className="max-w-xs text-xs leading-5">{t('relationshipEmptyHint')}</p>
                        </div>
                    </ReviewEmpty>
                ) : (
                    <>
                        <ReactFlow<TermGraphNode, TermGraphEdge>
                            nodes={displayedNodes}
                            edges={displayedEdges}
                            nodeTypes={nodeTypes}
                            edgeTypes={edgeTypes}
                            onNodesChange={onNodesChange}
                            onInit={(instance) => {
                                flowRef.current = instance
                                fitGraph(0)
                            }}
                            onNodeClick={(_, node) => dispatchOpenTermEntry({ novelId, entryId: node.id, tab: 'details' })}
                            onNodeMouseEnter={(event, node) => {
                                const box = wrapRef.current?.getBoundingClientRect()
                                if (box) setDetailSide(event.clientX - box.left > box.width / 2 ? 'left' : 'right')
                                onFocusTerm(node.id)
                            }}
                            onNodeMouseLeave={() => onFocusTerm(null)}
                            onNodeDragStart={() => onFocusTerm(null)}
                            onPaneClick={() => setActiveType(null)}
                            nodesConnectable={false}
                            fitView
                            fitViewOptions={FIT_OPTIONS}
                            minZoom={0.12}
                            maxZoom={2.2}
                        >
                            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
                            {/* In the band the fit leaves free for the relation kinds, so it never covers a term. */}
                            <Controls showInteractive={false} position="top-right" orientation="horizontal" />
                        </ReactFlow>

                        <div className="pointer-events-none absolute left-3 right-28 top-3 flex flex-wrap items-center gap-1.5">
                            {coloredTypes.map((type) => (
                                <TypeChip
                                    key={type.key}
                                    label={type.key}
                                    count={type.count}
                                    color={type.color}
                                    active={typeFilter === type.key}
                                    muted={typeFilter !== null && typeFilter !== type.key}
                                    onClick={() => setActiveType(typeFilter === type.key ? null : type.key)}
                                />
                            ))}
                            {otherCount > 0 ? (
                                <TypeChip
                                    label={t('relationOther')}
                                    count={otherCount}
                                    color="var(--muted-foreground)"
                                    active={typeFilter === OTHER_TYPES}
                                    muted={typeFilter !== null && typeFilter !== OTHER_TYPES}
                                    onClick={() => setActiveType(typeFilter === OTHER_TYPES ? null : OTHER_TYPES)}
                                />
                            ) : null}
                        </div>

                        <div
                            className={cn(
                                'pointer-events-none absolute bottom-3 w-[236px] rounded-xl border bg-card/95 p-3 shadow-lg backdrop-blur-sm transition-[opacity,transform] duration-200',
                                detailSide === 'right' ? 'right-3' : 'left-3',
                                activeEntry ? 'translate-y-0 opacity-100' : 'translate-y-1.5 opacity-0'
                            )}
                            aria-hidden={!activeEntry}
                        >
                            {activeEntry ? (
                                <>
                                    <div className="flex items-center gap-2.5">
                                        <TermAvatar entry={activeEntry} className="h-9 w-9" />
                                        <div className="min-w-0">
                                            <div className="truncate text-sm font-semibold">{activeEntry.title}</div>
                                            <div className="truncate text-[11px] tabular-nums text-muted-foreground">
                                                {t('relationDetail', { mentions: (mentionTotals.get(activeEntry.id) ?? 0).toLocaleString(), relations: activeRelations.length })}
                                            </div>
                                        </div>
                                    </div>
                                    <ul className="mt-2.5 space-y-1 border-t pt-2.5">
                                        {activeRelations.slice(0, 8).map((relation) => (
                                            <li key={relation.id} className="flex items-center gap-1.5 text-xs">
                                                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: relation.color }} aria-hidden="true" />
                                                <span className="max-w-[92px] shrink-0 truncate text-muted-foreground">{relation.label ?? t('relationUnlabeled')}</span>
                                                {relation.way === 'both'
                                                    ? <ArrowLeftRight className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                                                    : relation.way === 'out'
                                                        ? <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                                                        : <ArrowLeft className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />}
                                                <span className="min-w-0 truncate font-medium">{relation.other.title}</span>
                                            </li>
                                        ))}
                                        {activeRelations.length > 8 ? (
                                            <li className="text-[11px] text-muted-foreground">{t('relationMore', { count: activeRelations.length - 8 })}</li>
                                        ) : null}
                                    </ul>
                                </>
                            ) : null}
                        </div>
                    </>
                )}
            </div>
        </ReviewCard>
    )
}

function TypeChip({ label, count, color, active, muted, onClick }: {
    label: string
    count: number
    color: string
    active: boolean
    muted: boolean
    onClick: () => void
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={cn(
                'pointer-events-auto flex h-6 items-center gap-1.5 rounded-full border bg-card/90 px-2 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-[opacity,border-color,background-color] hover:bg-card',
                active && 'border-foreground/30 bg-card',
                muted && 'opacity-45 hover:opacity-100'
            )}
        >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
            <span className="max-w-[88px] truncate">{label}</span>
            <span className="tabular-nums text-muted-foreground">{count}</span>
        </button>
    )
}
