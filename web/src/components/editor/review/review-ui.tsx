'use client'

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { cn } from '@/lib/utils'

/**
 * Chart colours of the review page, set per colour theme in globals.css.
 * The series order is fixed: a series keeps its slot whatever else is shown.
 */
export const REVIEW_SERIES_COLORS = [
    'var(--review-series-1)',
    'var(--review-series-2)',
    'var(--review-series-3)',
    'var(--review-series-4)',
    'var(--review-series-5)',
    'var(--review-series-6)',
    'var(--review-series-7)',
] as const
export const REVIEW_ACCENT = 'var(--review-accent)'
export const REVIEW_GOOD = 'var(--review-good)'
export const REVIEW_BAD = 'var(--review-bad)'
/** Marks that carry no series: empty cells, tracks behind bars, "other". */
export const REVIEW_NEUTRAL = 'var(--review-neutral)'

/** Floating detail next to a hovered mark. Position it with `left` / `top` inside a `relative` parent. */
export const REVIEW_TOOLTIP_CLASS = 'pointer-events-none absolute z-20 rounded-lg border bg-popover/95 px-3 py-2 text-xs shadow-lg backdrop-blur-sm'

export function formatSigned(value: number) {
    if (value > 0) return `+${value.toLocaleString()}`
    return value.toLocaleString()
}

export function signedTone(value: number) {
    if (value > 0) return 'text-emerald-600 dark:text-emerald-400'
    if (value < 0) return 'text-rose-600 dark:text-rose-400'
    return 'text-foreground'
}

export function prefersReducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The element's content box, kept current as it resizes. Zero until it is first measured.
 * The element may mount after the component does (a chart that waits for its data), so the
 * element is looked up after every render and the observer moves to it when it changes.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>) {
    const [size, setSize] = useState({ width: 0, height: 0 })
    const watched = useRef<{ node: HTMLElement; observer: ResizeObserver } | null>(null)
    useEffect(() => {
        const node = ref.current
        if (node === (watched.current?.node ?? null)) return
        watched.current?.observer.disconnect()
        watched.current = null
        if (!node) return
        const observer = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect
            if (!rect) return
            const width = Math.round(rect.width)
            const height = Math.round(rect.height)
            setSize((previous) => previous.width === width && previous.height === height ? previous : { width, height })
        })
        observer.observe(node)
        watched.current = { node, observer }
    })
    useEffect(() => () => {
        watched.current?.observer.disconnect()
        watched.current = null
    }, [])
    return size
}

/** A titled band of the page. Its cards sit in a 12-column grid on wide screens: give each an `xl:col-span-*`. */
export function ReviewSection({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
    return (
        <section className="space-y-3">
            <div className="flex items-center gap-3 px-1">
                <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold text-foreground/85">
                    <span className="h-3.5 w-1 rounded-full bg-orange-400" aria-hidden="true" />
                    {title}
                </h2>
                <div className="h-px flex-1 bg-border/70" aria-hidden="true" />
                {actions}
            </div>
            <div className="grid gap-4 xl:grid-cols-12">{children}</div>
        </section>
    )
}

export function ReviewCard({
    icon,
    title,
    hint,
    actions,
    className,
    bodyClassName,
    children,
}: {
    icon: ReactNode
    title: string
    /** One short line under the title: what the figure shows or how to use it. */
    hint?: string
    /** Controls on the right of the header. */
    actions?: ReactNode
    className?: string
    bodyClassName?: string
    children: ReactNode
}) {
    return (
        <div className={cn('flex min-w-0 flex-col rounded-2xl border bg-card shadow-sm', className)}>
            <div className="flex min-h-[56px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-4">
                <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400 [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">
                        {icon}
                    </span>
                    <div className="min-w-0">
                        <h3 className="truncate text-[15px] font-semibold leading-tight">{title}</h3>
                        {hint ? <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p> : null}
                    </div>
                </div>
                {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
            </div>
            <div className={cn('min-h-0 flex-1 px-5 pb-5 pt-3', bodyClassName)}>{children}</div>
        </div>
    )
}

/** A small row of mutually exclusive choices (a range, a view). */
export function Segmented<T extends string | number>({
    value,
    options,
    onChange,
    ariaLabel,
}: {
    value: T
    options: ReadonlyArray<{ value: T; label: ReactNode; title?: string }>
    onChange: (value: T) => void
    ariaLabel?: string
}) {
    return (
        <div role="group" aria-label={ariaLabel} className="flex rounded-lg border bg-background p-0.5">
            {options.map((option) => {
                const active = option.value === value
                return (
                    <button
                        type="button"
                        key={String(option.value)}
                        title={option.title}
                        aria-label={option.title}
                        aria-pressed={active}
                        onClick={() => onChange(option.value)}
                        className={cn(
                            'flex h-7 min-w-7 items-center justify-center rounded-md px-2.5 text-xs font-medium transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
                            active ? 'bg-secondary text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        {option.label}
                    </button>
                )
            })}
        </div>
    )
}

/** What a card shows when it has nothing to draw yet. */
export function ReviewEmpty({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <div className={cn('flex h-full min-h-[120px] items-center justify-center rounded-xl border border-dashed px-6 text-center text-sm text-muted-foreground', className)}>
            {children}
        </div>
    )
}
