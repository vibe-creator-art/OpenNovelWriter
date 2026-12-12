'use client'

import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Coins } from 'lucide-react'
import type { AgentModelUsageDay } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
    GROW_EASE,
    bucketDateKeys,
    columnPath,
    formatDateSpan,
    formatDateTick,
    listDateKeys,
    useGrowIn,
} from '@/components/editor/review/chart-utils'
import {
    REVIEW_NEUTRAL,
    REVIEW_SERIES_COLORS,
    REVIEW_TOOLTIP_CLASS,
    ReviewCard,
    ReviewEmpty,
    useElementSize,
} from '@/components/editor/review/review-ui'

type TokenKind = 'cacheRead' | 'input' | 'cacheWrite' | 'output'
type TokenTotals = Record<TokenKind, number> & { requests: number }

/** Stack order, bottom to top: cheap cached input first, the model's own output on top. */
const STACK: TokenKind[] = ['cacheRead', 'input', 'cacheWrite', 'output']
const KIND_COLOR: Record<TokenKind, string> = {
    cacheRead: REVIEW_SERIES_COLORS[2],
    input: REVIEW_SERIES_COLORS[1],
    cacheWrite: REVIEW_SERIES_COLORS[3],
    output: REVIEW_SERIES_COLORS[0],
}

const GAP = 2
const BAR_MIN_SLOT = 6
const PAD = { top: 8, right: 2, bottom: 20 }
/** Below this the model list goes under the chart instead of beside it. */
const SIDE_BY_SIDE_W = 620

function emptyTotals(): TokenTotals {
    return { cacheRead: 0, input: 0, cacheWrite: 0, output: 0, requests: 0 }
}

function addDay(target: TokenTotals, day: AgentModelUsageDay) {
    target.cacheRead += day.cacheReadTokens
    target.input += day.inputTokens
    target.cacheWrite += day.cacheWriteTokens
    target.output += day.outputTokens
    target.requests += day.requests
}

function tokenSum(totals: TokenTotals) {
    return totals.cacheRead + totals.input + totals.cacheWrite + totals.output
}

/** Share of the prompt that the provider served from its cache. */
function cacheHitRate(totals: TokenTotals) {
    const prompt = totals.input + totals.cacheRead + totals.cacheWrite
    return prompt > 0 ? totals.cacheRead / prompt : null
}

/**
 * Short token counts for the figures and model rows: one decimal ("63.8万", "1.2M") unless that makes
 * the number long ("2019.9万"), then none ("2020万").
 */
function compactFormatter(locale: string) {
    const oneDecimal = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
    const whole = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 0 })
    return (value: number) => {
        const text = oneDecimal.format(value)
        return text.replace(/[^\d]/gu, '').length > 3 ? whole.format(value) : text
    }
}

function niceStep(raw: number) {
    const power = 10 ** Math.floor(Math.log10(raw))
    const fraction = raw / power
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
    return nice * power
}

/** Axis labels that stay distinct: compact first, more digits only when ticks would read alike. */
function tickFormatter(locale: string, values: number[]) {
    for (const digits of [0, 1, 2]) {
        const format = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: digits })
        const labels = values.map((value) => format.format(value))
        if (new Set(labels).size === labels.length) return (value: number) => format.format(value)
    }
    return (value: number) => Math.round(value).toLocaleString(locale)
}

/** About three round y ticks from zero to just above the tallest bar, and the width their labels need. */
function yTicksFor(values: TokenTotals[], locale: string) {
    const max = values.reduce((most, total) => Math.max(most, tokenSum(total)), 0)
    const step = Math.max(1, niceStep(Math.max(1, max) / 3))
    const top = Math.max(step, Math.ceil(max / step) * step)
    const tickValues: number[] = []
    for (let value = 0; value <= top + step / 2; value += step) tickValues.push(value)
    const format = tickFormatter(locale, tickValues)
    const labels = tickValues.map(format)
    // The gutter left of the plot: the widest label plus the gap to the plot.
    const labelWidth = Math.ceil(Math.max(...labels.map(labelTextWidth))) + 10
    return { values: tickValues, labels, top, labelWidth }
}

/**
 * Width of a 10px axis label, a little generous. CJK units such as 万 and 亿 are about a full em wide,
 * twice a digit, so counting characters alone cuts off the first digit of "600万".
 */
function labelTextWidth(label: string) {
    let width = 0
    for (const char of label) width += /[\u2e80-\u9fff\uf900-\ufaff]/u.test(char) ? 10.5 : char === '.' || char === ',' ? 3.2 : 6.2
    return width
}

export function AgentTokenUsage({
    modelDays,
    fromDateKey,
    toDateKey,
    className,
}: {
    /** Already limited to the window. */
    modelDays: AgentModelUsageDay[]
    /** Null for "all time": the window then starts on the first recorded day. */
    fromDateKey: string | null
    toDateKey: string
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard.tokens')
    const locale = useLocale()
    const bodyRef = useRef<HTMLDivElement>(null)
    const { width } = useElementSize(bodyRef)

    const data = useMemo(() => {
        const total = emptyTotals()
        const byModel = new Map<string, TokenTotals>()
        let firstDateKey: string | null = null
        for (const day of modelDays) {
            addDay(total, day)
            const model = byModel.get(day.modelId) ?? emptyTotals()
            addDay(model, day)
            byModel.set(day.modelId, model)
            if (!firstDateKey || day.dateKey < firstDateKey) firstDateKey = day.dateKey
        }
        const models = [...byModel.entries()]
            .map(([modelId, totals]) => ({ modelId, totals, tokens: tokenSum(totals) }))
            .filter((model) => model.tokens > 0 || model.totals.requests > 0)
            .sort((a, b) => b.tokens - a.tokens || b.totals.requests - a.totals.requests)
        return { total, models, firstDateKey }
    }, [modelDays])

    const compact = compactFormatter(locale)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    const totalTokens = tokenSum(data.total)
    const hitRate = cacheHitRate(data.total)
    const hasCacheWrite = data.total.cacheWrite > 0
    const kinds = useMemo(() => STACK.filter((kind) => kind !== 'cacheWrite' || hasCacheWrite), [hasCacheWrite])
    const windowStart = fromDateKey ?? data.firstDateKey ?? toDateKey
    const sideBySide = width >= SIDE_BY_SIDE_W
    // Four tiles in a row need about 75px each; below that they pair up, one line per figure.
    const narrow = width > 0 && width < 300
    const empty = totalTokens === 0 && data.total.requests === 0

    return (
        <ReviewCard icon={<Coins />} title={t('title')} hint={t('hint')} className={className} bodyClassName="flex flex-col">
            <div ref={bodyRef} className="relative flex min-h-0 flex-1 flex-col">
                {empty ? (
                    <ReviewEmpty>
                        <div className="space-y-1">
                            <div className="font-medium text-foreground/80">{t('empty')}</div>
                            <div className="text-xs">{t('emptyHint')}</div>
                        </div>
                    </ReviewEmpty>
                ) : (
                    <>
                        <div className={cn('grid shrink-0', narrow ? 'grid-cols-2 gap-1.5' : 'grid-cols-4 gap-2')}>
                            <Figure inline={narrow} label={t('total')} value={compact(totalTokens)} title={totalTokens.toLocaleString()} />
                            <Figure inline={narrow} label={t('output')} value={compact(data.total.output)} title={data.total.output.toLocaleString()} />
                            <Figure inline={narrow} label={t('cacheHit')} value={hitRate === null ? '—' : percent.format(hitRate)} title={t('cacheHitTitle')} />
                            <Figure inline={narrow} label={t('requests')} value={compact(data.total.requests)} title={data.total.requests.toLocaleString()} />
                        </div>
                        <div className={cn('mt-3 flex min-h-0 flex-1 gap-4', sideBySide ? 'flex-row' : 'flex-col gap-3')}>
                            <div className="flex min-h-[100px] min-w-0 flex-1 flex-col">
                                <TokenChart
                                    key={`${windowStart}|${toDateKey}`}
                                    modelDays={modelDays}
                                    fromKey={windowStart}
                                    toKey={toDateKey}
                                    kinds={kinds}
                                />
                                <div className="mt-1.5 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                                    {[...kinds].reverse().map((kind) => (
                                        <span key={kind} className="inline-flex items-center gap-1.5">
                                            <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: KIND_COLOR[kind] }} aria-hidden="true" />
                                            {t(kind)}
                                        </span>
                                    ))}
                                </div>
                            </div>
                            <ModelList
                                models={data.models}
                                kinds={kinds}
                                containerRef={bodyRef}
                                // Under the chart the list gives way first: it shrinks to one row and scrolls.
                                className={sideBySide ? 'w-[40%] shrink-0' : 'max-h-[84px] min-h-[52px] shrink'}
                            />
                        </div>
                    </>
                )}
            </div>
        </ReviewCard>
    )
}

function Figure({ label, value, title, inline = false }: { label: string; value: string; title?: string; inline?: boolean }) {
    if (inline) {
        return (
            <div className="flex min-w-0 items-baseline justify-between gap-2 rounded-lg bg-muted/45 px-2 py-1" title={title}>
                <span className="truncate text-[11px] text-muted-foreground">{label}</span>
                <span className="shrink-0 text-sm font-semibold tracking-tight">{value}</span>
            </div>
        )
    }
    return (
        <div className="min-w-0 rounded-lg bg-muted/45 px-2.5 py-1.5" title={title}>
            <div className="truncate text-[11px] text-muted-foreground">{label}</div>
            <div className="truncate text-base font-semibold leading-snug tracking-tight">{value}</div>
        </div>
    )
}

function TokenChart({
    modelDays,
    fromKey,
    toKey,
    kinds,
}: {
    modelDays: AgentModelUsageDay[]
    fromKey: string
    toKey: string
    kinds: TokenKind[]
}) {
    const t = useTranslations('editor.reviewDashboard.tokens')
    const locale = useLocale()
    const wrapRef = useRef<HTMLDivElement>(null)
    const { width, height } = useElementSize(wrapRef)
    const [hover, setHover] = useState<number | null>(null)

    const chart = useMemo(() => {
        if (width <= 0 || height <= 0) return null
        const keys = listDateKeys(fromKey, toKey)
        const plotH = Math.max(40, height - PAD.top - PAD.bottom)
        const bucketed = (plotWidth: number) => {
            const result = bucketDateKeys(keys, plotWidth, BAR_MIN_SLOT)
            const values = result.buckets.map(() => emptyTotals())
            for (const day of modelDays) {
                const bucket = result.bucketByKey.get(day.dateKey)
                if (bucket !== undefined) addDay(values[bucket], day)
            }
            return { ...result, values }
        }
        // The y labels' width depends on the ticks, the ticks on how days are grouped, and the grouping on
        // the plot's width: guess the labels' width, group, then measure the labels the grouping needs.
        let left = 40
        let pass = bucketed(width - left - PAD.right)
        let ticks = yTicksFor(pass.values, locale)
        const neededLeft = ticks.labelWidth
        if (neededLeft !== left) {
            left = neededLeft
            pass = bucketed(Math.max(20, width - left - PAD.right))
            ticks = yTicksFor(pass.values, locale)
        }
        const plotW = Math.max(20, width - left - PAD.right)
        const { size, buckets, values } = pass
        const yMax = ticks.top
        const scale = plotH / yMax
        const baseline = PAD.top + plotH
        const slot = plotW / buckets.length
        const barW = Math.max(2, Math.min(24, slot * 0.72, slot - GAP))

        const bars = values.map((total, index) => {
            const x = left + index * slot + (slot - barW) / 2
            const present = kinds.filter((kind) => total[kind] > 0)
            const segments: Array<{ kind: TokenKind; d: string }> = []
            let y = baseline
            for (let position = 0; position < present.length; position++) {
                const kind = present[position]
                const h = total[kind] * scale
                const segmentTop = y - h
                const isTop = position === present.length - 1
                // Each segment below the top one gives up GAP px of its height to the surface gap above it.
                const drawn = isTop ? h : h - GAP
                if (drawn >= 0.5) {
                    const drawnTop = isTop ? segmentTop : segmentTop + GAP
                    segments.push({
                        kind,
                        d: isTop
                            ? columnPath(x, barW, drawnTop + drawn, drawnTop, 4)
                            : `M ${x} ${drawnTop} H ${x + barW} V ${drawnTop + drawn} H ${x} Z`,
                    })
                }
                y = segmentTop
            }
            return { x, segments, total, bucket: buckets[index] }
        })

        // Date labels: as many as fit with room to spare, spread evenly, always the first and the last.
        const sampleLabel = formatDateTick(locale, keys[keys.length - 1] ?? toKey, size)
        const labelW = sampleLabel.length * 6.5 + 24
        const labelCount = Math.max(1, Math.min(buckets.length, Math.floor(((buckets.length - 1) * slot) / labelW) + 1))
        const xTicks = labelCount === 1
            ? [buckets.length - 1]
            : Array.from({ length: labelCount }, (_, index) => Math.round((index * (buckets.length - 1)) / (labelCount - 1)))

        return {
            left,
            plotW,
            plotH,
            baseline,
            slot,
            barW,
            size,
            bars,
            yTicks: ticks.values.map((value, index) => ({ y: baseline - value * scale, label: ticks.labels[index] })),
            xTicks: xTicks.map((index) => ({
                x: Math.min(width - PAD.right - labelW / 2 + 12, Math.max(left + labelW / 2 - 12, left + index * slot + slot / 2)),
                label: formatDateTick(locale, buckets[index].fromKey, size),
                key: buckets[index].fromKey,
            })),
        }
    }, [fromKey, height, kinds, locale, modelDays, toKey, width])

    const active = chart && hover !== null ? chart.bars[hover] : null
    const tooltipW = 196
    const tooltipLeft = active && chart
        ? (active.x + chart.barW + 10 + tooltipW <= width ? active.x + chart.barW + 10 : Math.max(0, active.x - 10 - tooltipW))
        : 0

    return (
        <div ref={wrapRef} className="relative min-h-0 flex-1">
            {chart ? (
                <svg
                    width={width}
                    height={height}
                    viewBox={`0 0 ${width} ${height}`}
                    className="absolute inset-0 block"
                    role="img"
                    aria-label={t('chartLabel')}
                    onMouseMove={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        const x = ((event.clientX - rect.left) / rect.width) * width - chart.left
                        if (x < 0) {
                            setHover(null)
                            return
                        }
                        setHover(Math.max(0, Math.min(chart.bars.length - 1, Math.floor(x / chart.slot))))
                    }}
                    onMouseLeave={() => setHover(null)}
                >
                    {chart.yTicks.map((tick) => (
                        <g key={tick.y}>
                            <line x1={chart.left} x2={width - PAD.right} y1={tick.y} y2={tick.y} className="stroke-border" strokeWidth={1} />
                            <text x={chart.left - 6} y={tick.y + 3} textAnchor="end" className="fill-muted-foreground tabular-nums" fontSize="10">
                                {tick.label}
                            </text>
                        </g>
                    ))}
                    {hover !== null ? (
                        <rect
                            x={chart.left + hover * chart.slot}
                            y={PAD.top}
                            width={chart.slot}
                            height={chart.plotH}
                            rx={3}
                            fill={REVIEW_NEUTRAL}
                        />
                    ) : null}
                    <GrowFromBaseline baseline={chart.baseline}>
                        {chart.bars.map((bar, index) => (
                            <g
                                key={bar.bucket.fromKey}
                                opacity={hover === null || hover === index ? 1 : 0.45}
                                style={{ transition: 'opacity 160ms' }}
                            >
                                {bar.segments.map((segment) => (
                                    <path key={segment.kind} d={segment.d} fill={KIND_COLOR[segment.kind]} />
                                ))}
                            </g>
                        ))}
                    </GrowFromBaseline>
                    {chart.xTicks.map((tick) => (
                        <text
                            key={tick.key}
                            x={tick.x}
                            y={height - 5}
                            textAnchor="middle"
                            className="fill-muted-foreground tabular-nums"
                            fontSize="10"
                        >
                            {tick.label}
                        </text>
                    ))}
                </svg>
            ) : null}
            {active && chart ? (
                <div className={REVIEW_TOOLTIP_CLASS} style={{ left: tooltipLeft, top: PAD.top, width: tooltipW }}>
                    <div className="font-medium">{formatDateSpan(locale, active.bucket.fromKey, active.bucket.toKey)}</div>
                    <div className="mt-1 space-y-0.5">
                        {[...kinds].reverse().map((kind) => (
                            <TooltipLine key={kind} color={KIND_COLOR[kind]} label={t(kind)} value={active.total[kind].toLocaleString()} />
                        ))}
                    </div>
                    <div className="mt-1 space-y-0.5 border-t pt-1">
                        <TooltipLine label={t('dayTotal')} value={tokenSum(active.total).toLocaleString()} strong />
                        <TooltipLine label={t('requests')} value={active.total.requests.toLocaleString()} />
                    </div>
                </div>
            ) : null}
        </div>
    )
}

/** Bars rise from the baseline when they first appear (the chart only mounts them once it is measured). */
function GrowFromBaseline({ baseline, children }: { baseline: number; children: ReactNode }) {
    const { grown, animate } = useGrowIn()
    return (
        <g
            style={{
                transform: grown ? 'scaleY(1)' : 'scaleY(0)',
                transformOrigin: `0px ${baseline}px`,
                transition: animate ? `transform 760ms ${GROW_EASE}` : undefined,
            }}
        >
            {children}
        </g>
    )
}

function TooltipLine({ color, label, value, strong = false }: { color?: string; label: string; value: string; strong?: boolean }) {
    return (
        <div className="flex items-center gap-2">
            {color ? <span className="h-0.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" /> : null}
            <span className="flex-1 text-muted-foreground">{label}</span>
            <span className={cn('tabular-nums text-foreground', strong ? 'font-semibold' : 'font-medium')}>{value}</span>
        </div>
    )
}

type ModelRow = { modelId: string; totals: TokenTotals; tokens: number }

function ModelList({
    models,
    kinds,
    containerRef,
    className,
}: {
    models: ModelRow[]
    kinds: TokenKind[]
    /** The card body: tooltips are placed in it so the scrolling list cannot clip them. */
    containerRef: RefObject<HTMLDivElement | null>
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard.tokens')
    const locale = useLocale()
    const [hover, setHover] = useState<{ modelId: string; top: number; left: number; above: boolean } | null>(null)
    const maxTokens = models.reduce((most, model) => Math.max(most, model.tokens), 1)
    const compact = compactFormatter(locale)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    const hovered = hover ? models.find((model) => model.modelId === hover.modelId) ?? null : null
    const tooltipW = 220

    const showTooltip = (modelId: string, target: HTMLElement) => {
        const container = containerRef.current
        if (!container) return
        const box = container.getBoundingClientRect()
        const rect = target.getBoundingClientRect()
        // The tooltip is about 170px tall: put it above the row unless the row is near the card's top.
        const above = rect.top - box.top > 176
        setHover({
            modelId,
            top: above ? rect.top - box.top - 4 : rect.bottom - box.top + 4,
            left: Math.max(0, Math.min(box.width - tooltipW, rect.left - box.left)),
            above,
        })
    }

    return (
        <div className={cn('flex min-h-0 flex-col', className)}>
            <div className="mb-1 shrink-0 text-[11px] font-medium text-muted-foreground">{t('byModel')}</div>
            <div
                role="list"
                className="onw-editor-scrollbar -mx-1.5 min-h-0 flex-1 overflow-y-auto px-1.5"
                onScroll={() => setHover(null)}
            >
                {models.map((model) => (
                    <div
                        key={model.modelId}
                        role="listitem"
                        tabIndex={0}
                        className="rounded-md px-1.5 py-1 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40"
                        onMouseEnter={(event) => showTooltip(model.modelId, event.currentTarget)}
                        onMouseLeave={() => setHover(null)}
                        onFocus={(event) => showTooltip(model.modelId, event.currentTarget)}
                        onBlur={() => setHover(null)}
                    >
                        <div className="flex items-baseline gap-2 text-xs">
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{model.modelId || t('unknownModel')}</span>
                            <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{t('requestsCount', { count: model.totals.requests })}</span>
                            <span className="min-w-12 shrink-0 whitespace-nowrap text-right font-medium tabular-nums">{compact(model.tokens)}</span>
                        </div>
                        <div className="mt-1 flex h-1 gap-[2px]" style={{ width: `${Math.max(1, (model.tokens / maxTokens) * 100)}%` }}>
                            {kinds.filter((kind) => model.totals[kind] > 0).map((kind, index, present) => (
                                <span
                                    key={kind}
                                    className={cn('block h-full min-w-px', index === present.length - 1 && 'rounded-r-full')}
                                    style={{ flexGrow: model.totals[kind], flexBasis: 0, backgroundColor: KIND_COLOR[kind] }}
                                />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
            {hover && hovered ? (
                <div
                    className={REVIEW_TOOLTIP_CLASS}
                    style={{ left: hover.left, top: hover.top, width: tooltipW, transform: hover.above ? 'translateY(-100%)' : undefined }}
                >
                    <div className="break-all font-mono text-[11px] font-medium">{hovered.modelId || t('unknownModel')}</div>
                    <div className="mt-1 space-y-0.5">
                        {[...kinds].reverse().map((kind) => (
                            <TooltipLine key={kind} color={KIND_COLOR[kind]} label={t(kind)} value={hovered.totals[kind].toLocaleString()} />
                        ))}
                    </div>
                    <div className="mt-1 space-y-0.5 border-t pt-1">
                        <TooltipLine label={t('total')} value={hovered.tokens.toLocaleString()} strong />
                        <TooltipLine label={t('requests')} value={hovered.totals.requests.toLocaleString()} />
                        <TooltipLine
                            label={t('cacheHit')}
                            value={(() => {
                                const rate = cacheHitRate(hovered.totals)
                                return rate === null ? '—' : percent.format(rate)
                            })()}
                        />
                    </div>
                </div>
            ) : null}
        </div>
    )
}
