'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Wrench } from 'lucide-react'
import type { AgentToolUsageDay } from '@/lib/api'
import { AGENT_TOOL_KINDS, type AgentToolKind } from '@/lib/agent-work-events'
import { cn } from '@/lib/utils'
import { GROW_EASE, bucketDateKeys, columnPath, formatDateSpan, listDateKeys, useGrowIn } from '@/components/editor/review/chart-utils'
import {
    REVIEW_BAD,
    REVIEW_NEUTRAL,
    REVIEW_SERIES_COLORS,
    REVIEW_TOOLTIP_CLASS,
    ReviewCard,
    ReviewEmpty,
    Segmented,
    useElementSize,
} from '@/components/editor/review/review-ui'

/* ---------- Tool groups ---------- */

export type ToolGroupId = 'manuscript' | 'read' | 'setting' | 'web' | 'image' | 'system' | 'other'

const GROUP_ORDER: ToolGroupId[] = ['manuscript', 'read', 'setting', 'web', 'image', 'system', 'other']

const GROUP_BY_KIND: Record<AgentToolKind, ToolGroupId> = {
    manuscript: 'manuscript',
    read: 'read',
    browse: 'read',
    search: 'read',
    outline: 'setting',
    snippet: 'setting',
    term: 'setting',
    story: 'setting',
    library: 'setting',
    web: 'web',
    image: 'image',
    pet: 'image',
    shell: 'system',
    file: 'system',
    ask: 'other',
    model: 'other',
    remove: 'other',
}

/** Fixed slots: a group keeps its colour whichever groups the window happens to contain. */
const GROUP_COLOR: Record<ToolGroupId, string> = {
    manuscript: REVIEW_SERIES_COLORS[0],
    read: REVIEW_SERIES_COLORS[1],
    setting: REVIEW_SERIES_COLORS[2],
    web: REVIEW_SERIES_COLORS[3],
    image: REVIEW_SERIES_COLORS[4],
    system: REVIEW_SERIES_COLORS[6],
    other: REVIEW_NEUTRAL,
}

/** The neutral fill is barely there on its own; an outline keeps "other" bars visible. */
const NEUTRAL_OUTLINE = 'inset 0 0 0 1px color-mix(in srgb, var(--muted-foreground) 45%, transparent)'

export function toolGroupOf(toolName: string): ToolGroupId {
    if (!Object.hasOwn(AGENT_TOOL_KINDS, toolName)) return 'other'
    return GROUP_BY_KIND[AGENT_TOOL_KINDS[toolName as keyof typeof AGENT_TOOL_KINDS]]
}

/** Rough width of 12px text: CJK characters are a full em, everything else a little over half. */
function labelTextWidth(text: string) {
    let width = 0
    for (const char of text) width += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/u.test(char) ? 12 : 6.8
    return width
}

/** "update_plan" → "update plan": an unlabelled tool still reads as a name, not as a stray identifier. */
function humanizeToolName(name: string) {
    const words = name.replace(/[_-]+/gu, ' ').trim()
    return words || name
}

/* ---------- Card ---------- */

const TOP_TOOLS = 10
const STRIP_H = 36
/** The daily strip is a total of every group, so it takes no group's colour: a quiet grey that darkens on hover. */
const STRIP_COLOR = 'color-mix(in srgb, var(--muted-foreground) 42%, transparent)'
const STRIP_HOVER_COLOR = 'var(--muted-foreground)'

type View = 'tool' | 'group'

type BarRow = {
    key: string
    kind: 'tool' | 'group' | 'fold'
    label: string
    color: string
    outlined: boolean
    calls: number
    errors: number
    lastDateKey: string
    /** Raw tool names behind the row: the tool itself, a group's tools, or the folded tail. */
    members: string[]
}

type ToolTotals = { name: string; group: ToolGroupId; calls: number; errors: number; lastDateKey: string }

function summarise(toolDays: AgentToolUsageDay[]) {
    const byTool = new Map<string, ToolTotals>()
    const byDay = new Map<string, { calls: number; errors: number }>()
    let calls = 0
    let errors = 0
    let firstDateKey: string | null = null
    for (const day of toolDays) {
        if (day.calls <= 0 && day.errors <= 0) continue
        calls += day.calls
        errors += day.errors
        if (!firstDateKey || day.dateKey < firstDateKey) firstDateKey = day.dateKey
        const tool = byTool.get(day.toolName)
        if (tool) {
            tool.calls += day.calls
            tool.errors += day.errors
            if (day.dateKey > tool.lastDateKey) tool.lastDateKey = day.dateKey
        } else {
            byTool.set(day.toolName, { name: day.toolName, group: toolGroupOf(day.toolName), calls: day.calls, errors: day.errors, lastDateKey: day.dateKey })
        }
        const total = byDay.get(day.dateKey)
        if (total) {
            total.calls += day.calls
            total.errors += day.errors
        } else {
            byDay.set(day.dateKey, { calls: day.calls, errors: day.errors })
        }
    }
    const tools = [...byTool.values()]
        .filter((tool) => tool.calls > 0)
        .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name))
    return { tools, byDay, calls, errors, firstDateKey }
}

export function AgentToolUsage({
    toolDays,
    fromDateKey,
    toDateKey,
    className,
}: {
    /** Already limited to the window. */
    toolDays: AgentToolUsageDay[]
    /** Null for "all time": the window then starts on the first recorded day. */
    fromDateKey: string | null
    toDateKey: string
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard.tools')
    const tTools = useTranslations('editor.agent.tools')
    const locale = useLocale()
    const [view, setView] = useState<View>('tool')
    const bodyRef = useRef<HTMLDivElement>(null)
    const { width } = useElementSize(bodyRef)

    const summary = useMemo(() => summarise(toolDays), [toolDays])
    // Tool names come from the panel's own labels; the few tools the panel never shows as a step
    // (update_plan) have one here. Anything else, such as a tool from an older version, reads as words.
    const toolLabel = useCallback((name: string) => {
        if (tTools.has(name)) return tTools(name)
        if (/^[a-z0-9_]+$/u.test(name) && t.has(`names.${name}`)) return t(`names.${name}`)
        return humanizeToolName(name)
    }, [t, tTools])

    const rows = useMemo<BarRow[]>(() => {
        if (view === 'group') {
            const byGroup = new Map<ToolGroupId, BarRow>()
            for (const tool of summary.tools) {
                const row = byGroup.get(tool.group)
                if (row) {
                    row.calls += tool.calls
                    row.errors += tool.errors
                    row.members.push(tool.name)
                    if (tool.lastDateKey > row.lastDateKey) row.lastDateKey = tool.lastDateKey
                } else {
                    byGroup.set(tool.group, {
                        key: `group:${tool.group}`,
                        kind: 'group',
                        label: t(`groups.${tool.group}`),
                        color: GROUP_COLOR[tool.group],
                        outlined: tool.group === 'other',
                        calls: tool.calls,
                        errors: tool.errors,
                        lastDateKey: tool.lastDateKey,
                        members: [tool.name],
                    })
                }
            }
            return [...byGroup.values()].sort((a, b) => b.calls - a.calls)
        }
        const toRow = (tool: ToolTotals): BarRow => ({
            key: `tool:${tool.name}`,
            kind: 'tool',
            label: toolLabel(tool.name),
            color: GROUP_COLOR[tool.group],
            outlined: tool.group === 'other',
            calls: tool.calls,
            errors: tool.errors,
            lastDateKey: tool.lastDateKey,
            members: [tool.name],
        })
        // A single leftover tool gets its own row: "1 other tool" would hide its name for nothing.
        if (summary.tools.length <= TOP_TOOLS + 1) return summary.tools.map(toRow)
        const rest = summary.tools.slice(TOP_TOOLS)
        return [
            ...summary.tools.slice(0, TOP_TOOLS).map(toRow),
            {
                key: 'fold',
                kind: 'fold',
                label: t('otherTools', { count: rest.length }),
                color: REVIEW_NEUTRAL,
                outlined: true,
                calls: rest.reduce((sum, tool) => sum + tool.calls, 0),
                errors: rest.reduce((sum, tool) => sum + tool.errors, 0),
                lastDateKey: rest.reduce((last, tool) => tool.lastDateKey > last ? tool.lastDateKey : last, ''),
                members: rest.map((tool) => tool.name),
            },
        ]
    }, [summary.tools, t, toolLabel, view])

    const groupsPresent = GROUP_ORDER.filter((group) => summary.tools.some((tool) => tool.group === group))
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    const strong = (chunks: ReactNode) => <span className="font-semibold tabular-nums text-foreground">{chunks}</span>
    const windowStart = fromDateKey ?? summary.firstDateKey ?? toDateKey

    return (
        <ReviewCard
            icon={<Wrench />}
            title={t('title')}
            hint={t('hint')}
            className={className}
            bodyClassName="flex flex-col"
            actions={summary.calls > 0 ? (
                <Segmented
                    value={view}
                    onChange={setView}
                    ariaLabel={t('viewLabel')}
                    options={[
                        { value: 'tool', label: t('byTool') },
                        { value: 'group', label: t('byGroup') },
                    ]}
                />
            ) : undefined}
        >
            <div ref={bodyRef} className="relative flex min-h-0 flex-1 flex-col">
                {summary.calls === 0 ? (
                    <ReviewEmpty>
                        <div className="space-y-1">
                            <div className="font-medium text-foreground/80">{t('empty')}</div>
                            <div className="text-xs">{t('emptyHint')}</div>
                        </div>
                    </ReviewEmpty>
                ) : (
                    <>
                        <p className="truncate text-xs text-muted-foreground">
                            {t.rich('summaryCalls', { count: summary.calls, b: strong })}
                            <span className="mx-1.5 text-muted-foreground/50">·</span>
                            {summary.errors > 0
                                ? t.rich('summaryFailed', { count: summary.errors, rate: percent.format(summary.errors / summary.calls), b: strong })
                                : t('summaryNoFailures')}
                            <span className="mx-1.5 text-muted-foreground/50">·</span>
                            {t.rich('summaryTools', { count: summary.tools.length, b: strong })}
                        </p>
                        <DailyStrip
                            byDay={summary.byDay}
                            fromKey={windowStart}
                            toKey={toDateKey}
                            width={width}
                        />
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                            {view === 'tool' ? groupsPresent.map((group) => (
                                <span key={group} className="inline-flex items-center gap-1.5">
                                    <Swatch color={GROUP_COLOR[group]} outlined={group === 'other'} />
                                    {t(`groups.${group}`)}
                                </span>
                            )) : null}
                            {summary.errors > 0 ? (
                                <span className="inline-flex items-center gap-1.5">
                                    <Swatch color={REVIEW_BAD} />
                                    {t('failed')}
                                </span>
                            ) : null}
                        </div>
                        <BarList
                            key={view}
                            rows={rows}
                            width={width}
                            containerRef={bodyRef}
                            toolLabel={toolLabel}
                        />
                    </>
                )}
            </div>
        </ReviewCard>
    )
}

function Swatch({ color, outlined = false }: { color: string; outlined?: boolean }) {
    return (
        <span
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: color, boxShadow: outlined ? NEUTRAL_OUTLINE : undefined }}
            aria-hidden="true"
        />
    )
}

/** Calls per day (or per week when the window is long) as a row of small bars: the trend, without an axis. */
function DailyStrip({
    byDay,
    fromKey,
    toKey,
    width,
}: {
    byDay: Map<string, { calls: number; errors: number }>
    fromKey: string
    toKey: string
    width: number
}) {
    const t = useTranslations('editor.reviewDashboard.tools')
    const locale = useLocale()
    const [hover, setHover] = useState<number | null>(null)
    const strip = useMemo(() => {
        const keys = listDateKeys(fromKey, toKey)
        const { buckets, bucketByKey } = bucketDateKeys(keys, width, 4)
        const totals = buckets.map(() => ({ calls: 0, errors: 0 }))
        for (const [dateKey, day] of byDay) {
            const bucket = bucketByKey.get(dateKey)
            if (bucket === undefined) continue
            totals[bucket].calls += day.calls
            totals[bucket].errors += day.errors
        }
        const max = totals.reduce((most, total) => Math.max(most, total.calls), 1)
        return { buckets, totals, max }
    }, [byDay, fromKey, toKey, width])

    if (width <= 0) return <div className="mt-2.5" style={{ height: STRIP_H }} />

    const slot = width / strip.buckets.length
    const barW = Math.max(1.5, Math.min(10, slot - 2))
    const active = hover === null ? null : { bucket: strip.buckets[hover], total: strip.totals[hover] }
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })

    return (
        <div className="relative mt-2.5" style={{ height: STRIP_H }}>
            <svg
                width={width}
                height={STRIP_H}
                viewBox={`0 0 ${width} ${STRIP_H}`}
                className="block"
                role="img"
                aria-label={t('stripLabel')}
                onMouseMove={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    const index = Math.floor(((event.clientX - rect.left) / rect.width) * strip.buckets.length)
                    setHover(Math.max(0, Math.min(strip.buckets.length - 1, index)))
                }}
                onMouseLeave={() => setHover(null)}
            >
                <line x1={0} x2={width} y1={STRIP_H - 0.5} y2={STRIP_H - 0.5} className="stroke-border" strokeWidth={1} />
                {strip.totals.map((total, index) => {
                    if (total.calls <= 0) return null
                    const height = Math.max(2, (total.calls / strip.max) * (STRIP_H - 2))
                    return (
                        <path
                            key={strip.buckets[index].fromKey}
                            d={columnPath(index * slot + (slot - barW) / 2, barW, STRIP_H - 1, STRIP_H - 1 - height, 2)}
                            fill={hover === index ? STRIP_HOVER_COLOR : STRIP_COLOR}
                            opacity={hover === null || hover === index ? 1 : 0.55}
                        />
                    )
                })}
            </svg>
            {active ? (
                <div
                    className={cn(REVIEW_TOOLTIP_CLASS, 'min-w-[148px]')}
                    style={{ left: Math.max(0, Math.min(width - 160, (hover ?? 0) * slot + slot / 2 - 74)), top: STRIP_H + 6 }}
                >
                    <div className="font-medium">{formatDateSpan(locale, active.bucket.fromKey, active.bucket.toKey)}</div>
                    <TooltipLine label={t('calls')} value={active.total.calls.toLocaleString()} />
                    {active.total.errors > 0 ? (
                        <TooltipLine
                            label={t('failed')}
                            value={`${active.total.errors.toLocaleString()} (${percent.format(active.total.errors / Math.max(1, active.total.calls))})`}
                        />
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}

function TooltipLine({ label, value }: { label: string; value: string }) {
    return (
        <div className="mt-0.5 flex justify-between gap-4">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium tabular-nums text-foreground">{value}</span>
        </div>
    )
}

type HoverSpot = { key: string; top: number; left: number; above: boolean }

function BarList({
    rows,
    width,
    containerRef,
    toolLabel,
}: {
    rows: BarRow[]
    width: number
    /** The card body: tooltips are placed in it so the scrolling list cannot clip them. */
    containerRef: RefObject<HTMLDivElement | null>
    toolLabel: (name: string) => string
}) {
    const t = useTranslations('editor.reviewDashboard.tools')
    const locale = useLocale()
    const { grown, animate } = useGrowIn()
    const [hover, setHover] = useState<HoverSpot | null>(null)
    const maxCalls = rows.reduce((most, row) => Math.max(most, row.calls), 1)
    const anyErrors = rows.some((row) => row.errors > 0)
    // The label column fits the longest label (12px text), but never takes more than a third of the row.
    const longest = rows.reduce((most, row) => Math.max(most, labelTextWidth(row.label)), 0)
    const labelWidth = Math.round(Math.min(Math.max(120, width * 0.34), Math.max(56, longest + 6)))
    // Room kept at the end of the longest bar for its value and failure note, which sit at the bar's tip.
    const reserve = 14 + maxCalls.toLocaleString().length * 7.5 + (anyErrors ? 64 : 0)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    const hovered = hover ? rows.find((row) => row.key === hover.key) ?? null : null

    const showTooltip = (key: string, target: HTMLElement) => {
        const container = containerRef.current
        if (!container) return
        const box = container.getBoundingClientRect()
        const rect = target.getBoundingClientRect()
        const below = rect.bottom - box.top + 4
        // The tooltip is about 120px tall; flip it above the row when it would run past the card.
        const above = below + 124 > box.height
        setHover({
            key,
            top: above ? rect.top - box.top - 4 : below,
            left: Math.max(0, Math.min(box.width - 224, rect.left - box.left + labelWidth + 16)),
            above,
        })
    }

    return (
        <>
            <div
                role="list"
                aria-label={t('barsLabel')}
                className="onw-editor-scrollbar -mx-1.5 mt-2 min-h-0 flex-1 overflow-y-auto px-1.5"
                onScroll={() => setHover(null)}
            >
                {rows.map((row, index) => {
                    const share = row.calls / maxCalls
                    const dim = hover !== null && hover.key !== row.key
                    return (
                        <div
                            key={row.key}
                            role="listitem"
                            tabIndex={0}
                            aria-label={`${row.label}: ${row.calls}${row.errors > 0 ? `, ${t('failedNote', { count: row.errors })}` : ''}`}
                            className="flex h-7 items-center gap-3 rounded-md px-1.5 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40"
                            onMouseEnter={(event) => showTooltip(row.key, event.currentTarget)}
                            onMouseLeave={() => setHover(null)}
                            onFocus={(event) => showTooltip(row.key, event.currentTarget)}
                            onBlur={() => setHover(null)}
                        >
                            <span
                                className={cn('shrink-0 truncate text-xs', row.kind === 'fold' ? 'text-muted-foreground' : 'text-foreground/85')}
                                style={{ width: labelWidth }}
                            >
                                {row.label}
                            </span>
                            <div className="flex min-w-0 flex-1 items-center">
                                <div
                                    className="flex h-2.5 shrink-0 items-stretch gap-[2px] transition-opacity duration-200"
                                    style={{
                                        width: grown ? `calc((100% - ${reserve}px) * ${share})` : 0,
                                        minWidth: grown ? (row.errors > 0 ? 6 : 3) : 0,
                                        opacity: dim ? 0.45 : 1,
                                        transition: animate
                                            ? `width 760ms ${GROW_EASE} ${index * 35}ms, min-width 760ms ${GROW_EASE} ${index * 35}ms, opacity 200ms`
                                            : 'opacity 200ms',
                                    }}
                                >
                                    {row.calls > row.errors ? (
                                        <span
                                            className={cn('block h-full min-w-px', row.errors > 0 ? 'rounded-none' : 'rounded-r-[4px]')}
                                            style={{
                                                flexGrow: row.calls - row.errors,
                                                flexBasis: 0,
                                                backgroundColor: row.color,
                                                boxShadow: row.outlined ? NEUTRAL_OUTLINE : undefined,
                                            }}
                                        />
                                    ) : null}
                                    {row.errors > 0 ? (
                                        <span
                                            className="block h-full rounded-r-[4px]"
                                            style={{ flexGrow: row.errors, flexBasis: 0, minWidth: 2, backgroundColor: REVIEW_BAD }}
                                        />
                                    ) : null}
                                </div>
                                <span className="ml-2 shrink-0 text-xs font-medium tabular-nums">{row.calls.toLocaleString()}</span>
                                {row.errors > 0 ? (
                                    <span className="ml-1.5 shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                        {t('failedNote', { count: row.errors })}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    )
                })}
            </div>
            {hover && hovered ? (
                <div
                    className={cn(REVIEW_TOOLTIP_CLASS, 'w-[220px]')}
                    style={{ left: hover.left, top: hover.top, transform: hover.above ? 'translateY(-100%)' : undefined }}
                >
                    <div className="flex items-center gap-1.5">
                        <Swatch color={hovered.color} outlined={hovered.outlined} />
                        <span className="truncate font-medium">{hovered.label}</span>
                    </div>
                    {hovered.kind === 'tool' ? (
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">{hovered.members[0]}</div>
                    ) : (
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                            {t('includes', {
                                names: hovered.members.slice(0, 5).map(toolLabel).join(t('listSeparator')),
                                more: Math.max(0, hovered.members.length - 5),
                            })}
                        </div>
                    )}
                    <div className="mt-1.5 border-t pt-1.5">
                        <TooltipLine label={t('calls')} value={hovered.calls.toLocaleString()} />
                        <TooltipLine
                            label={t('failed')}
                            value={hovered.errors > 0
                                ? `${hovered.errors.toLocaleString()} (${percent.format(hovered.errors / hovered.calls)})`
                                : t('none')}
                        />
                        {hovered.lastDateKey ? (
                            <TooltipLine label={t('lastUsed')} value={formatDateSpan(locale, hovered.lastDateKey, hovered.lastDateKey)} />
                        ) : null}
                    </div>
                </div>
            ) : null}
        </>
    )
}
