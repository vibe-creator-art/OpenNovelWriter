'use client'

import { useTranslations } from 'next-intl'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { storyMomentOrdinal, type StoryMomentActivity } from '@/components/editor/story-state-visualization-utils'
import type { StoryStateMoment } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'

/** Tallest activity mark above a moment, in pixels. */
const ACTIVITY_HEIGHT = 12

/**
 * The story's moments along a track. Above each one, a small stack says how much happens (ochre), begins
 * (green) and ends (grey) there, so the busy stretches of the story show at a glance.
 */
export function StoryStateScrubber({
    moments,
    activity,
    momentIndex,
    playing,
    onSelect,
    onTogglePlay,
}: {
    moments: StoryStateMoment[]
    activity: StoryMomentActivity[]
    /** -1 when there are no moments. */
    momentIndex: number
    playing: boolean
    onSelect: (index: number) => void
    onTogglePlay: () => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const moment = moments[momentIndex] ?? null
    const busiest = Math.max(1, ...activity.map((item) => item.happens + item.starts + item.ends))
    const left = (index: number) => `${moments.length <= 1 ? 0 : (index / (moments.length - 1)) * 100}%`

    return (
        <div className="relative z-20 shrink-0 border-t border-ss-border bg-ss-header px-5 pb-3 pt-2">
            <div className="flex items-center gap-4">
                <div className="flex shrink-0 items-center gap-1">
                    <Button type="button" variant="ghost" size="icon-sm" className="text-ss-text-muted hover:bg-ss-fill-hover hover:text-ss-text" disabled={momentIndex <= 0} onClick={() => onSelect(momentIndex - 1)} title={t('previousMoment')} aria-label={t('previousMoment')}>
                        <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 rounded-full bg-ss-accent text-ss-canvas hover:bg-ss-accent/85 hover:text-ss-canvas" disabled={moments.length < 2} onClick={onTogglePlay} title={playing ? t('pause') : t('play')} aria-label={playing ? t('pause') : t('play')}>
                        {playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 translate-x-px fill-current" />}
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" className="text-ss-text-muted hover:bg-ss-fill-hover hover:text-ss-text" disabled={momentIndex >= moments.length - 1} onClick={() => onSelect(momentIndex + 1)} title={t('nextMoment')} aria-label={t('nextMoment')}>
                        <ChevronRight className="h-4 w-4" />
                    </Button>
                </div>

                <div className="min-w-0 flex-1">
                    <div className="relative mx-2" style={{ height: ACTIVITY_HEIGHT + 2 }}>
                        {moments.map((item, index) => {
                            const counts = activity[index]
                            const total = counts ? counts.happens + counts.starts + counts.ends : 0
                            if (!counts || total === 0) return null
                            const height = Math.max(3, Math.round((total / busiest) * ACTIVITY_HEIGHT))
                            return (
                                <div
                                    key={item.id}
                                    className={cn('absolute bottom-0 flex w-1.5 -translate-x-1/2 flex-col-reverse overflow-hidden rounded-full transition-opacity', index === momentIndex ? 'opacity-100' : 'opacity-55')}
                                    style={{ left: left(index), height }}
                                >
                                    <span className="bg-ss-starts" style={{ flexGrow: counts.starts }} />
                                    <span className="bg-ss-episodes" style={{ flexGrow: counts.happens }} />
                                    <span className="bg-ss-ends" style={{ flexGrow: counts.ends }} />
                                </div>
                            )
                        })}
                    </div>
                    <div className="relative mx-2 h-6">
                        {moments.map((item, index) => {
                            const counts = activity[index] ?? { happens: 0, starts: 0, ends: 0 }
                            const busy = counts.happens + counts.starts + counts.ends > 0
                            const label = `${ts('momentOrdinal', { n: storyMomentOrdinal(item) })} · ${item.label} · ${t('tickChanges', counts)}`
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => onSelect(index)}
                                    className="absolute top-1/2 z-20 flex h-[17px] w-[17px] -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                                    style={{ left: left(index) }}
                                    title={label}
                                    aria-label={label}
                                >
                                    {index === momentIndex && <span className="onw-story-state-moment-thumb pointer-events-none absolute inset-0" />}
                                    <span className={cn('relative rounded-full', busy ? 'h-[7px] w-[7px] bg-ss-text-muted' : 'h-[5px] w-[5px] bg-ss-border-strong')} />
                                </button>
                            )
                        })}
                        <input
                            type="range"
                            min={0}
                            max={Math.max(0, moments.length - 1)}
                            step={1}
                            value={Math.max(0, momentIndex)}
                            disabled={moments.length < 2}
                            onChange={(event) => onSelect(Number(event.target.value))}
                            className="onw-story-state-range absolute inset-0 z-10 w-full"
                            aria-label={t('storyTimeline')}
                            aria-valuetext={moment ? `${ts('momentOrdinal', { n: storyMomentOrdinal(moment) })} · ${moment.label}` : ts('now')}
                        />
                    </div>
                    <div className="mx-2 flex items-center justify-between gap-3 text-[10px] text-ss-text-faint">
                        <span className="max-w-[40%] truncate">{moments[0]?.label ?? ''}</span>
                        <span className="max-w-[40%] truncate text-right">{moments.length > 1 ? moments.at(-1)?.label : ''}</span>
                    </div>
                </div>

                <div className="w-56 shrink-0 text-right">
                    <div className="truncate text-[13px] font-medium text-ss-text-secondary" title={moment?.label}>{moment?.label ?? ts('now')}</div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-ss-text-faint">
                        {moment
                            ? <>{ts('momentOrdinal', { n: storyMomentOrdinal(moment) })} <span className="opacity-70">/ {moments.length}</span></>
                            : t('noMomentsYet')}
                    </div>
                </div>
            </div>
        </div>
    )
}
