'use client'

import { useMemo, useState, type MouseEvent } from 'react'
import { useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

export type ConversationTurnNavigatorEntry = {
    id: string
    userText: string
    assistantText: string
}

type ConversationTurnNavigatorProps = {
    entries: ConversationTurnNavigatorEntry[]
    activeIndex: number
    height: number
    onJump: (index: number) => void
    /**
     * For a conversation whose text runs to the left edge: the marks stay inside the margin and
     * only that strip takes the pointer, so the text beside it can still be selected.
     */
    slim?: boolean
}

const HOVER_MARK_WIDTH = 46
const WAVE_RADIUS = 58

export function ConversationTurnNavigator({
    entries,
    activeIndex,
    height,
    onJump,
    slim = false,
}: ConversationTurnNavigatorProps) {
    const baseMarkWidth = slim ? 4 : 9
    const activeMarkWidth = slim ? 8 : 22
    const t = useTranslations('editor.conversationNavigation')
    const [mouseY, setMouseY] = useState<number | null>(null)
    const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

    const markPositions = useMemo(() => {
        if (entries.length === 1) return [height / 2]
        const spacing = Math.min(20, Math.max(7, (height - 32) / Math.max(1, entries.length - 1)))
        const groupHeight = spacing * (entries.length - 1)
        const start = (height - groupHeight) / 2
        return entries.map((_, index) => start + index * spacing)
    }, [entries, height])

    if (entries.length === 0 || height <= 0) return null

    const updatePointer = (event: MouseEvent<HTMLElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const nextY = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
        setMouseY(nextY)

        let nearestIndex = 0
        let nearestDistance = Number.POSITIVE_INFINITY
        markPositions.forEach((position, index) => {
            const distance = Math.abs(position - nextY)
            if (distance < nearestDistance) {
                nearestDistance = distance
                nearestIndex = index
            }
        })
        setHoveredIndex(nearestIndex)
    }

    const previewTop = hoveredIndex === null
        ? 0
        : Math.max(70, Math.min(height - 70, markPositions[hoveredIndex] ?? 0))
    const preview = hoveredIndex === null ? null : entries[hoveredIndex]

    return (
        <nav
            aria-label={t('label')}
            className={cn('pointer-events-auto absolute left-0 top-0 select-none', slim ? 'w-4' : 'w-14')}
            style={{ height }}
            onMouseMove={updatePointer}
            onMouseLeave={() => {
                setMouseY(null)
                setHoveredIndex(null)
            }}
        >
            {entries.map((entry, index) => {
                const position = markPositions[index] ?? 0
                const distance = mouseY === null ? Number.POSITIVE_INFINITY : Math.abs(position - mouseY)
                const influence = Math.max(0, 1 - distance / WAVE_RADIUS)
                const waveWidth = baseMarkWidth + (HOVER_MARK_WIDTH - baseMarkWidth) * influence * influence
                const width = index === hoveredIndex
                    ? HOVER_MARK_WIDTH
                    : Math.max(index === activeIndex ? activeMarkWidth : baseMarkWidth, waveWidth)
                const emphasized = index === hoveredIndex || index === activeIndex

                return (
                    <button
                        key={entry.id}
                        type="button"
                        aria-label={t('jumpToTurn', { number: index + 1 })}
                        aria-current={index === activeIndex ? 'step' : undefined}
                        className={cn('group absolute left-0 flex h-5 -translate-y-1/2 items-center rounded-r-full outline-none', slim ? 'w-4' : 'w-14')}
                        style={{ top: position }}
                        onClick={() => onJump(index)}
                        onFocus={() => {
                            setMouseY(position)
                            setHoveredIndex(index)
                        }}
                        onBlur={() => {
                            setMouseY(null)
                            setHoveredIndex(null)
                        }}
                    >
                        <span
                            className={cn(
                                'block h-[3px] rounded-r-full transition-[width,background-color,opacity] duration-100 ease-out',
                                index === hoveredIndex || (emphasized && !slim)
                                    ? 'bg-foreground opacity-95'
                                    : emphasized
                                        ? 'bg-muted-foreground/70'
                                        : 'bg-muted-foreground/35 group-hover:bg-muted-foreground/60'
                            )}
                            style={{ width }}
                        />
                    </button>
                )
            })}

            {preview && (
                <div
                    className={cn(
                        'pointer-events-none absolute z-50 w-[min(28rem,calc(100vw-8rem))] -translate-y-1/2 overflow-hidden rounded-2xl border border-border/80 bg-background/95 px-4 py-3 shadow-[0_18px_48px_-22px_rgba(15,23,42,0.55)] backdrop-blur-xl',
                        slim ? 'left-16' : 'left-14'
                    )}
                    style={{ top: previewTop }}
                >
                    <div className="line-clamp-1 text-sm font-semibold leading-6 text-foreground">
                        {preview.userText || t('imageMessage')}
                    </div>
                    <div className="mt-1 line-clamp-3 text-sm leading-6 text-muted-foreground">
                        {preview.assistantText || t('noReply')}
                    </div>
                </div>
            )}
        </nav>
    )
}
