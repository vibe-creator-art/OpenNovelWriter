import type { Edge, Node } from '@xyflow/react'
import type { TermEntry, TermEntryRelationDirection } from '@/components/editor/terms/types'

export type TermImportanceTier = 'core' | 'important' | 'minor'
export type TermLinkEmphasis = 'core' | 'important' | 'normal'

export type TermGraphNodeData = {
    entry: TermEntry
    size: number
    tier: TermImportanceTier
    /** How often the manuscript names the term. */
    mentionCount: number
    /** Position by importance, most important first; staggers the entrance. */
    rank: number
    motionDelayMs: number
    selected: boolean
    dimmed: boolean
    /** Show the name whatever the zoom: the graph is small, or the node is part of what is highlighted. */
    labelPinned: boolean
}

export type TermGraphNode = Node<TermGraphNodeData, 'term'>

export type TermGraphEdgeData = {
    label?: string
    /** The label cut to its first tie, shown on the line until the relation is highlighted. */
    shortLabel?: string
    /** How far along the line (0–1) the label sits, picked so labels keep clear of nodes and each other. */
    labelAt: number
    direction: TermEntryRelationDirection
    sourceSize: number
    targetSize: number
    emphasis: TermLinkEmphasis
    /** The kind of relation this is (see `TermRelationType`); empty when the relation has no label. */
    typeKey: string
    /** The colour of its kind. */
    color: string
    motionDelayMs: number
    highlighted: boolean
    selectionActive: boolean
    /** Few enough relations that every label can be shown without crowding. */
    sparse: boolean
}

export type TermGraphEdge = Edge<TermGraphEdgeData, 'relationship'>

/** One kind of relation in the graph, e.g. every relation labelled 师徒. */
export type TermRelationType = {
    /** The first part of the label: "友人、交易伙伴" counts as 友人. Empty for unlabelled relations. */
    key: string
    count: number
    color: string
}
