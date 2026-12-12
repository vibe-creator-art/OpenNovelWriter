'use client'

/** Helpers shared by the review page's hand-drawn charts. */
import { useEffect, useRef, useState } from 'react'
import { shiftDateKey } from '@/components/editor/review/review-data'
import { prefersReducedMotion } from '@/components/editor/review/review-ui'

/**
 * Words removed. A cool grey-blue set against the warm accent, so a day's direction shows in its
 * colour as well as in which way its bar points; it follows the theme through the tokens it mixes.
 */
export const REVIEW_REMOVED = 'color-mix(in srgb, var(--review-series-2) 38%, var(--muted-foreground))'

/** The easing every mark of the page grows in with. */
export const GROW_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function dateKeyToUtc(dateKey: string) {
    const [year, month, day] = dateKey.split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, day))
}

/** Position of the day in its week, Monday first. */
export function weekdayIndex(dateKey: string) {
    return (dateKeyToUtc(dateKey).getUTCDay() + 6) % 7
}

/** Rough width of a short SVG label: enough to keep axis labels from running into each other. */
export function estimateTextWidth(text: string, fontSize = 10) {
    let width = 0
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        if (code >= 0x2e80) width += fontSize
        else if (char === ' ') width += fontSize * 0.3
        else width += fontSize * 0.6
    }
    return width
}

/** About `target` round values inside [lo, hi]; zero is one of them whenever it is in range. */
export function niceTicks(lo: number, hi: number, target = 3) {
    if (!(hi > lo)) return [lo]
    const raw = (hi - lo) / target
    const magnitude = 10 ** Math.floor(Math.log10(raw))
    const residual = raw / magnitude
    // 2.5 only from 25 up, so every tick stays a whole number of words.
    const factor = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 && magnitude >= 10 ? 2.5 : residual <= 5 ? 5 : 10
    const step = Math.max(1, factor * magnitude)
    const ticks: number[] = []
    // `|| 0` keeps a -0 (from ceiling a small negative) from printing as "-0".
    for (let index = Math.ceil(lo / step); index * step <= hi; index++) ticks.push(index * step || 0)
    return ticks
}

/** Axis labels that stay distinct: compact first, more digits only when ticks would read alike. */
export function tickFormatter(locale: string, values: number[]) {
    for (const digits of [1, 2]) {
        const format = new Intl.NumberFormat(locale, { notation: 'compact', compactDisplay: 'short', maximumFractionDigits: digits })
        const labels = values.map((value) => format.format(value))
        if (new Set(labels).size === labels.length) return (value: number) => format.format(value)
    }
    return (value: number) => Math.round(value).toLocaleString(locale)
}

/**
 * A bar standing on `baseY` and reaching `tipY` (above or below it): rounded at the data end,
 * square where it meets the baseline.
 */
export function columnPath(x: number, width: number, baseY: number, tipY: number, radius = 4) {
    const height = Math.abs(baseY - tipY)
    if (height <= 0 || width <= 0) return ''
    const r = Math.min(radius, width / 2, height)
    const toward = tipY < baseY ? 1 : -1
    const right = x + width
    return `M ${x} ${baseY} V ${tipY + toward * r} Q ${x} ${tipY} ${x + r} ${tipY} H ${right - r} Q ${right} ${tipY} ${right} ${tipY + toward * r} V ${baseY} Z`
}

/**
 * Monotone cubic curve (Fritsch–Butland tangents): it passes through every point and never turns
 * back or overshoots between them, so a running total never seems to dip.
 */
export function monotonePath(points: Array<{ x: number; y: number }>) {
    const n = points.length
    if (n === 0) return ''
    if (n === 1) return `M ${points[0].x} ${points[0].y}`
    if (n === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`
    const dx: number[] = []
    const slope: number[] = []
    for (let i = 0; i < n - 1; i++) {
        dx.push(points[i + 1].x - points[i].x)
        slope.push(dx[i] === 0 ? 0 : (points[i + 1].y - points[i].y) / dx[i])
    }
    const tangent = new Array<number>(n)
    tangent[0] = slope[0]
    tangent[n - 1] = slope[n - 2]
    for (let i = 1; i < n - 1; i++) {
        if (slope[i - 1] * slope[i] <= 0) {
            tangent[i] = 0
        } else {
            const w1 = 2 * dx[i] + dx[i - 1]
            const w2 = dx[i] + 2 * dx[i - 1]
            tangent[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i])
        }
    }
    let d = `M ${points[0].x} ${points[0].y}`
    for (let i = 0; i < n - 1; i++) {
        const third = dx[i] / 3
        const p1 = points[i]
        const p2 = points[i + 1]
        d += ` C ${p1.x + third} ${p1.y + tangent[i] * third}, ${p2.x - third} ${p2.y - tangent[i + 1] * third}, ${p2.x} ${p2.y}`
    }
    return d
}

export type AxisLabel = { x: number; text: string; anchor: 'start' | 'middle' | 'end' }

/**
 * Lays labels along a horizontal axis between `left` and `right`. Labels at the edges are anchored
 * inward so they are not cut off; a label that would touch the one after it is dropped, working
 * from the right so the newest one always stays.
 */
export function placeAxisLabels(items: Array<{ x: number; text: string }>, left: number, right: number, gap = 12): AxisLabel[] {
    const boxes = items.map((item) => {
        const width = estimateTextWidth(item.text)
        if (item.x - width / 2 < left) return { x: left, text: item.text, anchor: 'start' as const, from: left, to: left + width }
        if (item.x + width / 2 > right) return { x: right, text: item.text, anchor: 'end' as const, from: right - width, to: right }
        return { x: item.x, text: item.text, anchor: 'middle' as const, from: item.x - width / 2, to: item.x + width / 2 }
    })
    const kept: typeof boxes = []
    for (let index = boxes.length - 1; index >= 0; index--) {
        const box = boxes[index]
        const after = kept[kept.length - 1]
        if (after && box.to + gap > after.from) continue
        kept.push(box)
    }
    return kept.reverse().map(({ x, text, anchor }) => ({ x, text, anchor }))
}

/** A number that glides to each new value instead of jumping; `from` is where it starts on mount. */
export function useTweenedNumber(value: number, duration = 420, from = value) {
    const [display, setDisplay] = useState(from)
    const shownRef = useRef(from)

    useEffect(() => {
        const start = shownRef.current
        if (start === value) return
        const reduced = prefersReducedMotion()
        const started = performance.now()
        let frame = 0
        const tick = (now: number) => {
            const t = reduced ? 1 : Math.min(1, (now - started) / duration)
            // `|| 0` turns -0 into 0, which would otherwise print as "-0".
            const next = Math.round(start + (value - start) * (1 - (1 - t) ** 3)) || 0
            shownRef.current = next
            setDisplay(next)
            if (t < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
    }, [duration, value])

    return display
}

/**
 * Entrance for a freshly drawn chart, run on the DOM so React does not re-render every frame.
 * Marks opt in with data attributes: `data-grow` rises from its baseline (left to right, in DOM
 * order), `data-pop` scales in after `data-delay` (0–1) of the stagger, `data-draw` (a path with
 * pathLength 1 and dasharray 1) draws itself, `data-fade` fades in. Skipped under reduced motion.
 */
export function playEntrance(root: Element | null, duration = 600) {
    if (!root || prefersReducedMotion() || typeof Element.prototype.animate !== 'function') return undefined
    const animations: Animation[] = []
    const grow = root.querySelectorAll<SVGElement>('[data-grow]')
    grow.forEach((mark, index) => {
        animations.push(mark.animate(
            [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }],
            { duration, delay: grow.length > 1 ? (index / (grow.length - 1)) * 420 : 0, easing: GROW_EASE, fill: 'backwards' }
        ))
    })
    root.querySelectorAll<SVGElement>('[data-pop]').forEach((mark) => {
        const delay = Number(mark.dataset.delay ?? 0) * 520
        animations.push(mark.animate(
            [{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
            { duration: duration * 0.7, delay, easing: GROW_EASE, fill: 'backwards' }
        ))
    })
    root.querySelectorAll<SVGElement>('[data-draw]').forEach((path) => {
        animations.push(path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: duration + 420, easing: GROW_EASE, fill: 'backwards' }))
    })
    root.querySelectorAll<SVGElement>('[data-fade]').forEach((node) => {
        animations.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: duration + 420, easing: GROW_EASE, fill: 'backwards' }))
    })
    return () => animations.forEach((animation) => animation.cancel())
}

/** Every calendar day from `fromKey` to `toKey`, both included. */
export function listDateKeys(fromKey: string, toKey: string) {
    if (fromKey > toKey) return [toKey]
    const keys: string[] = []
    // Ten years of days is far more than a window can hold; the cap only guards against a bad key.
    for (let key = fromKey; key <= toKey && keys.length < 3660; key = shiftDateKey(key, 1)) keys.push(key)
    return keys
}

export type DateBucket = { fromKey: string; toKey: string }

const BUCKET_SIZES = [1, 7, 14, 30, 91, 182, 365]

/**
 * Cuts the window's days into equal runs (a day, a week, …) so that each run gets at least `minSlot`
 * px. The runs are counted back from the last day, so the newest one is always whole.
 */
export function bucketDateKeys(dateKeys: string[], width: number, minSlot: number) {
    const fits = (size: number) => Math.ceil(dateKeys.length / size) * minSlot <= width
    const size = width <= 0
        ? 1
        : BUCKET_SIZES.find(fits) ?? Math.ceil(dateKeys.length / Math.max(1, Math.floor(width / minSlot)))
    const offset = (size - (dateKeys.length % size)) % size
    const buckets: DateBucket[] = []
    const bucketByKey = new Map<string, number>()
    dateKeys.forEach((key, index) => {
        const bucket = Math.floor((index + offset) / size)
        if (buckets[bucket]) buckets[bucket].toKey = key
        else buckets[bucket] = { fromKey: key, toKey: key }
        bucketByKey.set(key, bucket)
    })
    return { size, buckets, bucketByKey }
}

/** "2026年12月10日", or a range such as "2026年12月1日至7日". */
export function formatDateSpan(locale: string, fromKey: string, toKey: string) {
    const format = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    return fromKey === toKey ? format.format(dateKeyToUtc(fromKey)) : format.formatRange(dateKeyToUtc(fromKey), dateKeyToUtc(toKey))
}

/** A short axis label for the start of a run of days. */
export function formatDateTick(locale: string, dateKey: string, bucketSize: number) {
    const options: Intl.DateTimeFormatOptions = bucketSize >= 28
        ? { year: '2-digit', month: 'short', timeZone: 'UTC' }
        : { month: 'numeric', day: 'numeric', timeZone: 'UTC' }
    return new Intl.DateTimeFormat(locale, options).format(dateKeyToUtc(dateKey))
}

/**
 * False for the first frames after mount, then true, so marks can start collapsed and transition to
 * their size. Two frames, so the collapsed state is painted even when mounting from a click.
 * Always true under reduced motion.
 */
export function useGrowIn() {
    const [animate] = useState(() => !prefersReducedMotion())
    const [grown, setGrown] = useState(!animate)
    useEffect(() => {
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => setGrown(true))
        })
        return () => cancelAnimationFrame(frame)
    }, [])
    return { grown, animate }
}
