'use client'

import { FoldVertical } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { AgentContextWindow } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * The parts of the context that are in use, in the order they are listed and drawn. Each keeps its
 * colour whatever the others hold. The hues are the review charts' (globals.css), in an order whose
 * neighbours were checked for colour-blind separation on each theme's menu surface.
 */
const USED_PARTS = [
    { key: 'messages', color: 'var(--review-series-2)' },
    { key: 'tools', color: 'var(--review-series-1)' },
    { key: 'systemPrompt', color: 'var(--review-series-3)' },
    { key: 'skills', color: 'var(--review-series-4)' },
    { key: 'rules', color: 'var(--review-series-5)' },
    { key: 'agent', color: 'var(--review-series-6)' },
] as const

type ContextRowKey = typeof USED_PARTS[number]['key'] | 'used' | 'compactionReserve' | 'free'

export type ContextWindowRow = {
    key: ContextRowKey
    tokens: number
    /** The colour of the row's mark, here and in the bar. */
    color: string
}

/** The colour of free space; the compaction reserve is a darker step of it. */
const FREE_COLOR = 'color-mix(in oklab, var(--muted-foreground) 18%, transparent)'
const RESERVE_COLOR = 'color-mix(in oklab, var(--muted-foreground) 50%, transparent)'
/** A window recorded before its parts were kept is one block. */
const USED_COLOR = 'color-mix(in oklab, var(--foreground) 65%, transparent)'

/**
 * The window as rows: what is used, part by part, then what is not. Together the rows come to the
 * whole window. `untilAutoCompact` is null when the window does not say what compaction reserves.
 */
export function describeContextWindow(contextWindow: AgentContextWindow) {
    const { breakdown, usedTokens, totalTokens } = contextWindow
    const used: ContextWindowRow[] = breakdown
        ? USED_PARTS.map(({ key, color }) => ({ key, tokens: breakdown[key], color })).filter((row) => row.tokens > 0)
        : [{ key: 'used', tokens: Math.min(usedTokens, totalTokens), color: USED_COLOR }]
    const unused = Math.max(0, totalTokens - usedTokens)
    const reserve = Math.min(breakdown?.compactionReserve ?? 0, unused)
    const rest: ContextWindowRow[] = [
        ...(reserve > 0 ? [{ key: 'compactionReserve' as const, tokens: reserve, color: RESERVE_COLOR }] : []),
        { key: 'free', tokens: unused - reserve, color: FREE_COLOR },
    ]
    const autoCompactAt = breakdown && breakdown.compactionReserve > 0 ? Math.max(0, totalTokens - breakdown.compactionReserve) : null
    return { used, rest, autoCompactAt, untilAutoCompact: autoCompactAt === null ? null : unused - reserve }
}

/** 145, 13.5K, 26K, 1M. */
export function formatContextTokens(value: number) {
    const tokens = Math.max(0, Math.round(value))
    if (tokens >= 999_950) return `${Math.round(tokens / 100_000) / 10}M`
    if (tokens >= 1_000) return `${Math.round(tokens / 100) / 10}K`
    return `${tokens}`
}

function formatShare(tokens: number, totalTokens: number) {
    return `${((tokens / totalTokens) * 100).toFixed(1)}%`
}

function ContextRow({ color, hollow, label, tokens, share }: { color?: string; hollow?: boolean; label: string; tokens: string; share?: string }) {
    return (
        <div className="flex items-center gap-2 py-[3px]">
            {(color || hollow) && (
                <span
                    aria-hidden
                    className={cn('h-2 w-2 shrink-0 rounded-[2px]', hollow && 'border border-muted-foreground/60')}
                    style={color ? { background: color } : undefined}
                />
            )}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="tabular-nums">{tokens}</span>
            {share !== undefined && <span className="w-11 shrink-0 text-right tabular-nums text-muted-foreground">{share}</span>}
        </div>
    )
}

/**
 * How full the model's context is: a ring that turns amber at 80% and red at 95%. Pressing it shows
 * what fills the context and offers to compact, so neither needs a hover or the `/compact` command.
 */
export function ContextWindowIndicator({
    contextWindow,
    onCompact,
    compactBlocked,
}: {
    contextWindow: AgentContextWindow | null
    onCompact: () => void
    /** Why compacting is not possible now, or null when it is. */
    compactBlocked: string | null
}) {
    const t = useTranslations('editor.agent.contextWindow')
    const current = contextWindow && contextWindow.totalTokens > 0 ? contextWindow : null
    const usedPercent = current ? Math.min(100, Math.max(0, Math.round(current.usagePercent))) : 0
    const background = `conic-gradient(currentColor ${usedPercent * 3.6}deg, transparent 0deg)`
    const level = usedPercent >= 95 ? 'full' : usedPercent >= 80 ? 'high' : 'normal'
    const label = current ? t('label', { used: usedPercent }) : t('labelEmpty')
    const view = current ? describeContextWindow(current) : null
    const breakdown = current?.breakdown
    const rowProps = (row: ContextWindowRow) => ({
        color: row.color,
        label: t(`parts.${row.key}`),
        tokens: formatContextTokens(row.tokens),
        share: formatShare(row.tokens, current!.totalTokens),
    })
    const footnote = compactBlocked
        ?? (view && view.untilAutoCompact !== null ? t('untilAutoCompact', { count: formatContextTokens(view.untilAutoCompact) }) : null)

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-9 max-md:w-9"
                    title={label}
                    aria-label={label}
                    data-context-level={level}
                >
                    <span
                        className={cn(
                            'h-4 w-4 rounded-full border',
                            level === 'full'
                                ? 'border-destructive/60 text-destructive'
                                : level === 'high'
                                    ? 'border-amber-500/60 text-amber-500'
                                    : current
                                        ? 'border-muted-foreground/40 text-muted-foreground'
                                        : 'border-muted-foreground/50 text-muted-foreground opacity-70'
                        )}
                        style={{ background }}
                    >
                        <span className="m-[3px] block h-2 w-2 rounded-full bg-background" />
                    </span>
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" collisionPadding={8} className="w-80 max-w-[calc(100vw-1rem)] p-0">
                <div className="px-3 pb-2 pt-2.5 text-xs" data-context-window>
                    <div className="text-muted-foreground">{t('title')}</div>
                    {current && view ? (
                        <>
                            <div className="mt-1 flex items-baseline justify-between gap-3">
                                <span className="text-base font-medium">{t('usage', { used: usedPercent })}</span>
                                <span className="tabular-nums text-muted-foreground">
                                    {t('tokens', { used: formatContextTokens(current.usedTokens), total: formatContextTokens(current.totalTokens) })}
                                </span>
                            </div>
                            {/* The rows below name every part and give its size; the bar only shows the proportions. */}
                            <div className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                                {[...view.used, ...view.rest].filter((row) => row.tokens > 0).map((row) => (
                                    <span
                                        key={row.key}
                                        className="min-w-0.5"
                                        style={{ flex: `${row.tokens} 1 0%`, background: row.color }}
                                        title={`${t(`parts.${row.key}`)}: ${formatContextTokens(row.tokens)} (${formatShare(row.tokens, current.totalTokens)})`}
                                    />
                                ))}
                            </div>
                            {level !== 'normal' && (
                                <div className={cn('mt-2 font-medium', level === 'full' ? 'text-destructive' : 'text-amber-600 dark:text-amber-400')}>
                                    {t(level)}
                                </div>
                            )}
                            {view.autoCompactAt !== null && (
                                <div className="mt-2 flex items-center justify-between gap-3 text-muted-foreground">
                                    <span>{t('autoCompactAt')}</span>
                                    <span className="tabular-nums">{formatContextTokens(view.autoCompactAt)}</span>
                                </div>
                            )}
                            <div className="mt-2">
                                {view.used.map((row) => <ContextRow key={row.key} {...rowProps(row)} />)}
                            </div>
                            <div className="mt-2">
                                {view.rest.map((row) => <ContextRow key={row.key} {...rowProps(row)} />)}
                                {breakdown && breakdown.deferredToolCount > 0 && (
                                    // Not in the window: what loading every remaining tool would add.
                                    <ContextRow hollow label={t('parts.deferredTools')} tokens={formatContextTokens(breakdown.deferredTools)} share="—" />
                                )}
                            </div>
                            {breakdown && (
                                <div className="mt-2 border-t pt-2 text-muted-foreground">
                                    <ContextRow label={t('parts.tools')} tokens={`${breakdown.toolCount}`} />
                                    <ContextRow label={t('parts.skills')} tokens={`${breakdown.skillCount}`} />
                                    {breakdown.deferredToolCount > 0 && <ContextRow label={t('parts.deferredTools')} tokens={`${breakdown.deferredToolCount}`} />}
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="mt-1 text-sm text-muted-foreground">{t('empty')}</div>
                    )}
                </div>
                <div className="flex items-center gap-2 border-t p-1.5 pl-3">
                    <span className="min-w-0 flex-1 text-xs leading-tight text-muted-foreground">{footnote}</span>
                    <DropdownMenuItem
                        disabled={compactBlocked !== null}
                        onSelect={onCompact}
                        className="shrink-0 gap-1.5 rounded-md border px-2.5 py-1 text-xs"
                    >
                        <FoldVertical className="size-3.5" />
                        <span>{t('compact')}</span>
                    </DropdownMenuItem>
                </div>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
