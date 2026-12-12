'use client'

import { useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useSearchQuery } from '@/hooks/use-search-query'
import type { MaterialHeading } from '@/lib/materials'
import { cn } from '@/lib/utils'

interface MaterialContentsProps {
    headings: readonly MaterialHeading[]
    /** The heading the author is under, -1 before the first. */
    current: number
    onPick: (index: number) => void
}

/**
 * The material's headings, in place of the page. A book can have thousands, so the rows have a
 * fixed height and the ones out of view are not laid out (`content-visibility`).
 */
export function MaterialContents({ headings, current, onPick }: MaterialContentsProps) {
    const t = useTranslations('editor')
    const filter = useSearchQuery('', 0)
    const listRef = useRef<HTMLDivElement>(null)
    const needle = filter.query.toLowerCase()
    const rows = useMemo(() => {
        const all = headings.map((heading, index) => ({ heading, index }))
        return needle ? all.filter(({ heading }) => heading.title.toLowerCase().includes(needle)) : all
    }, [headings, needle])
    const topLevel = useMemo(() => headings.reduce((level, heading) => Math.min(level, heading.level), Infinity), [headings])

    // Opens on the author's place.
    useLayoutEffect(() => {
        const list = listRef.current
        const row = list?.querySelector<HTMLElement>(`[data-heading-index="${current}"]`)
        if (!list || !row) return
        list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
    }, [current])

    return (
        <div className="flex h-full min-h-0 flex-col bg-background">
            <div className="shrink-0 border-b px-2 py-1.5">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        {...filter.inputProps}
                        placeholder={t('infoPanel.materials.reader.contentsFilter')}
                        aria-label={t('infoPanel.materials.reader.contentsFilter')}
                        className="h-7 pl-7 text-sm"
                    />
                </div>
            </div>
            <div ref={listRef} className="relative min-h-0 flex-1 overflow-y-auto py-1">
                {rows.map(({ heading, index }) => (
                    <button
                        key={index}
                        type="button"
                        data-heading-index={index}
                        aria-current={index === current ? 'location' : undefined}
                        title={heading.title}
                        className={cn(
                            'flex h-7 w-full items-center pr-3 text-left text-sm [contain-intrinsic-size:auto_1.75rem] [content-visibility:auto] hover:bg-accent/60',
                            index === current && 'bg-accent font-medium hover:bg-accent',
                            heading.level > topLevel && index !== current && 'text-muted-foreground'
                        )}
                        style={{ paddingLeft: `${0.75 + Math.min(4, heading.level - topLevel) * 0.875}rem` }}
                        onClick={() => onPick(index)}
                    >
                        <span className="truncate">{heading.title}</span>
                    </button>
                ))}
                {rows.length === 0 && (
                    <div className="px-3 py-4 text-sm text-muted-foreground">{t('infoPanel.materials.reader.contentsNoMatch')}</div>
                )}
            </div>
        </div>
    )
}
