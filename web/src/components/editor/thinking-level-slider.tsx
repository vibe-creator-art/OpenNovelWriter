'use client'

import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslations } from 'next-intl'
import type { AgentThinkingLevel } from '@/lib/agent-models'
import { cn } from '@/lib/utils'

/** Thumb diameter in px. Its centre travels from the first dot to the last. */
const THUMB_SIZE = 30

/** The level nearest to a thumb position (0..1) on a bar of `count` levels. */
export function nearestLevelIndex(progress: number, count: number) {
    return Math.round(Math.min(1, Math.max(0, progress)) * (count - 1))
}

/** Sparkles in the fill at the top level; the same spots on every render. */
function createSparkles(count: number) {
    let seed = 9417
    const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 4294967296
    }
    return Array.from({ length: count }, () => ({
        '--sparkle-x': `${4 + random() * 92}%`,
        '--sparkle-y': `${15 + random() * 60}%`,
        '--sparkle-size': `${1.5 + random() * 2}px`,
        '--sparkle-duration': `${1.2 + random() * 1.4}s`,
        '--sparkle-delay': `${-random() * 3}s`,
    }) as CSSProperties)
}

const SPARKLES = createSparkles(12)

/** Sparks thrown out all round the thumb when it reaches the top level. */
const BURST_SPARKS = Array.from({ length: 16 }, (_, index) => ({
    '--spark-index': index,
    '--spark-angle': `${index * 22.5 - 90}deg`,
    '--spark-distance': `${index % 2 ? 26 : 36}px`,
    '--spark-size': `${index % 3 === 0 ? 6 : 4}px`,
}) as CSSProperties)

/**
 * A model's thinking levels as a bar with one dot per level. The thumb follows the pointer while it
 * is held, between dots too, and settles on the nearest level when let go; `onChange` runs then.
 * The fill takes the theme's colour and the top level lights the bar up (the `onw-thinking-*` styles in globals.css).
 */
export function ThinkingLevelSlider({ levels, value, disabled, onChange }: {
    /** At least two levels, lowest first. */
    levels: AgentThinkingLevel[]
    value: AgentThinkingLevel
    disabled?: boolean
    onChange: (level: AgentThinkingLevel) => void
}) {
    const t = useTranslations('editor')
    // Where the thumb is while it is held, 0..1; null when it rests on the selected level.
    const [held, setHeld] = useState<number | null>(null)
    // Set from pointer down to pointer up, so a move right after the press counts before the next render.
    const holding = useRef(false)
    // Counts arrivals at the top level while their burst plays; 0 when none is playing.
    const [burst, setBurst] = useState(0)
    const last = levels.length - 1
    const selectedIndex = Math.max(0, levels.indexOf(value))
    const progress = held ?? selectedIndex / last
    const previewIndex = held === null ? selectedIndex : nearestLevelIndex(held, levels.length)
    const atMaximum = previewIndex === last
    const position = `calc(${THUMB_SIZE / 2}px + (100% - ${THUMB_SIZE}px) * ${progress})`
    const settle = held === null && 'transition-[left,width] duration-150 motion-reduce:transition-none'

    const progressAt = (event: PointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        return Math.min(1, Math.max(0, (event.clientX - rect.left - THUMB_SIZE / 2) / (rect.width - THUMB_SIZE)))
    }
    /** The thumb moves to a level, held or let go: coming to the top level from below sets off the burst. */
    const reach = (index: number) => {
        if (index === last && !atMaximum) setBurst((count) => count + 1)
    }
    const hold = (event: PointerEvent<HTMLDivElement>) => {
        const next = progressAt(event)
        reach(nearestLevelIndex(next, levels.length))
        setHeld(next)
    }
    const choose = (index: number) => {
        const next = Math.min(last, Math.max(0, index))
        reach(next)
        if (levels[next] !== value) onChange(levels[next])
    }

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const next = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? selectedIndex - 1
            : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? selectedIndex + 1
                : event.key === 'Home' ? 0
                    : event.key === 'End' ? last
                        : null
        // Keep these keys, and Tab, from the menu around the bar: it would move its own focus or block the key.
        if (next !== null || event.key === 'Tab') event.stopPropagation()
        if (next === null || disabled) return
        event.preventDefault()
        choose(next)
    }

    return (
        <div className="onw-thinking-bar px-2 pb-2 pt-1.5">
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-muted-foreground">{t('agent.thinking')}</span>
                <span className={cn('font-medium', atMaximum && 'onw-thinking-max-label')}>{t(`agent.thinkingLevels.${levels[previewIndex]}`)}</span>
            </div>
            <div
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={t('agent.thinking')}
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={last}
                aria-valuenow={previewIndex}
                aria-valuetext={t(`agent.thinkingLevels.${levels[previewIndex]}`)}
                aria-disabled={disabled || undefined}
                className={cn(
                    'relative h-[34px] touch-none select-none rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    disabled ? 'opacity-50' : held === null ? 'cursor-grab' : 'cursor-grabbing'
                )}
                onKeyDown={onKeyDown}
                onPointerDown={(event) => {
                    if (disabled || event.button !== 0) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    holding.current = true
                    hold(event)
                }}
                onPointerMove={(event) => {
                    if (holding.current) hold(event)
                }}
                onPointerUp={(event) => {
                    if (!holding.current) return
                    holding.current = false
                    setHeld(null)
                    choose(nearestLevelIndex(progressAt(event), levels.length))
                }}
                onPointerCancel={() => {
                    holding.current = false
                    setHeld(null)
                }}
            >
                <div className="absolute inset-x-0 inset-y-1 overflow-hidden rounded-full bg-foreground/10">
                    <div className={cn('onw-thinking-fill absolute inset-y-0 left-0 overflow-hidden', settle)} style={{ width: position }}>
                        {/* The top level's colours fade in over the plain fill. */}
                        <div
                            aria-hidden="true"
                            className={cn(
                                'onw-thinking-max-fill absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none',
                                atMaximum ? 'onw-thinking-max-on opacity-100' : 'opacity-0'
                            )}
                        >
                            {atMaximum && SPARKLES.map((sparkle, index) => <span key={index} className="onw-thinking-max-sparkle" style={sparkle} />)}
                        </div>
                    </div>
                </div>
                <div className="pointer-events-none absolute inset-x-[13px] top-[15px] flex justify-between" aria-hidden="true">
                    {levels.map((level, index) => (
                        <span
                            key={level}
                            className={cn(
                                'size-1 rounded-full',
                                index / last > progress ? 'bg-foreground/30' : atMaximum ? 'bg-white/60' : 'bg-primary-foreground/50'
                            )}
                        />
                    ))}
                </div>
                {burst > 0 && (
                    <div
                        key={burst}
                        aria-hidden="true"
                        className={cn('onw-thinking-max-burst', settle)}
                        style={{ left: position }}
                        // The last spark starts last, so it ends the burst.
                        onAnimationEnd={(event) => {
                            if (event.target === event.currentTarget.lastElementChild) setBurst(0)
                        }}
                    >
                        <span className="onw-thinking-max-flash" />
                        <span className="onw-thinking-max-ring" />
                        {BURST_SPARKS.map((spark, index) => <span key={index} className="onw-thinking-max-spark" style={spark} />)}
                    </div>
                )}
                <div
                    aria-hidden="true"
                    className={cn(
                        'absolute top-0.5 -translate-x-1/2 rounded-full border border-foreground/10 bg-background shadow-sm',
                        settle,
                        atMaximum && 'onw-thinking-max-thumb'
                    )}
                    style={{ left: position, width: THUMB_SIZE, height: THUMB_SIZE }}
                />
            </div>
        </div>
    )
}
