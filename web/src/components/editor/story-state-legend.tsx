'use client'

import { useTranslations } from 'next-intl'
import { Eye } from 'lucide-react'

import { StoryFactCategoryIcon, storyFactCategoryColor } from '@/components/editor/story-fact-category'
import type { StoryCategoryCount } from '@/components/editor/story-state-visualization-utils'
import { UNCATEGORIZED_STORY_FACT } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'

/**
 * The categories in view, each a chip that hides or shows its facts. Floats over a corner of the canvas;
 * when most of what is drawn is unfiled it says, quietly, how filing would help. On a phone it is always a
 * strip, one line that scrolls sideways, and the word about filing stands in the side column.
 */
export function StoryStateLegend({
    legend,
    hidden,
    onToggle,
    onShowAll,
    unfiledHint,
    inline = false,
}: {
    legend: StoryCategoryCount[]
    hidden: ReadonlySet<string>
    onToggle: (category: string) => void
    onShowAll: () => void
    /** How many unfiled facts are in view, when it is worth a word; null hides the note. */
    unfiledHint: number | null
    /** Sits in a strip of its own instead of floating over the canvas. */
    inline?: boolean
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    if (legend.length === 0) return null
    const anyHidden = legend.some((item) => hidden.has(item.category))

    return (
        <div className={cn(inline ? 'px-3 py-1.5 max-md:p-0' : 'pointer-events-auto max-w-[30rem] rounded-xl border border-ss-border bg-ss-header p-1.5 shadow-[var(--ss-node-shadow)] max-md:hidden')}>
            <div className="flex flex-wrap items-center gap-0.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-1.5 max-md:[scrollbar-width:none]">
                {legend.map(({ category, count }) => {
                    const shown = !hidden.has(category)
                    const name = ts(`categories.${category}`)
                    const color = storyFactCategoryColor(category)
                    return (
                        <button
                            key={category}
                            type="button"
                            aria-pressed={shown}
                            title={shown ? t('legendHide', { name }) : t('legendShow', { name })}
                            onClick={() => onToggle(category)}
                            className={cn(
                                'onw-ss-legend-chip inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] max-md:h-10 max-md:shrink-0 max-md:text-xs',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ss-accent/40',
                                shown ? 'text-ss-text-secondary' : 'text-ss-text-muted'
                            )}
                        >
                            <span
                                className={cn(
                                    'flex h-3.5 w-3.5 items-center justify-center rounded-full',
                                    category === UNCATEGORIZED_STORY_FACT && 'border border-dashed border-current'
                                )}
                                style={{ color: shown ? color : undefined }}
                            >
                                <StoryFactCategoryIcon category={category} className="h-3 w-3" />
                            </span>
                            <span className={cn(!shown && 'line-through decoration-ss-text-faint/60')}>{name}</span>
                            <span className="tabular-nums text-ss-text-faint">{count}</span>
                        </button>
                    )
                })}
                {anyHidden && (
                    <button
                        type="button"
                        onClick={onShowAll}
                        className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-ss-accent-text transition-colors hover:bg-ss-fill-hover max-md:h-10 max-md:shrink-0 max-md:text-xs"
                    >
                        <Eye className="h-3 w-3" />
                        {t('legendShowAll')}
                    </button>
                )}
            </div>
            {unfiledHint !== null && (
                <p className={cn('text-[11px] leading-5 text-ss-text-muted max-md:hidden', inline ? 'mt-1.5 px-1' : 'mt-2 border-t border-ss-border px-1 pt-2')}>
                    {t('unfiledHint', { count: unfiledHint })}
                </p>
            )}
        </div>
    )
}
