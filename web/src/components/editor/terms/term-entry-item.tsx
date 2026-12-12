import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { PanelRow } from '@/components/editor/panel-list'
import { TermAvatar } from '@/components/editor/terms/term-avatar'
import { getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import { EyeOff, Zap } from 'lucide-react'
import type { TermEntry } from '@/components/editor/terms/types'

type TermEntryItemProps = {
    entry: TermEntry
    selected: boolean
    isCompact: boolean
    onSelect: () => void
    /** How often the manuscript names the term; undefined while that is still being counted. */
    mentions?: number
    /** The manuscript names other terms but not this one: the row steps back. */
    unmentioned?: boolean
}

export function TermEntryItem({ entry, selected, isCompact, onSelect, mentions, unmentioned = false }: TermEntryItemProps) {
    const t = useTranslations('editor')
    const colorId = getTermEntryColorId(entry.color)
    const colorClasses = getTermEntryColorClasses(colorId)
    const aiContextPolicy = entry.aiContextPolicy ?? 'detected'
    const policyMark =
        aiContextPolicy === 'always' ? (
            <span role="img" aria-label={t('terms.filters.alwaysInclude')} title={t('terms.filters.alwaysInclude')}>
                <Zap className="h-3.5 w-3.5 text-vermilion" />
            </span>
        ) : aiContextPolicy === 'never' ? (
            <span role="img" aria-label={t('terms.filters.neverInclude')} title={t('terms.filters.neverInclude')}>
                <EyeOff className="h-3.5 w-3.5 text-muted-foreground/70" />
            </span>
        ) : null
    const mentioned = mentions !== undefined && mentions > 0

    return (
        <PanelRow
            data-term-entry-trigger="true"
            data-term-entry-id={entry.id}
            selected={selected}
            onSelect={onSelect}
            leading={<TermAvatar entry={entry} className={cn('transition-opacity', unmentioned && 'opacity-60')} />}
            title={entry.title}
            titleClassName={cn(
                'font-medium',
                colorId !== 'black' && colorClasses.text,
                unmentioned && 'font-normal opacity-60'
            )}
            secondary={!isCompact && entry.subtitle ? entry.subtitle : undefined}
            meta={
                policyMark || mentioned ? (
                    <span className="flex items-center gap-1.5">
                        {policyMark}
                        {mentioned && (
                            <span className="text-muted-foreground/70" title={t('terms.panel.mentionsCount', { count: mentions })}>
                                {mentions.toLocaleString()}
                            </span>
                        )}
                    </span>
                ) : undefined
            }
            tooltip={unmentioned ? t('terms.panel.stats.none') : undefined}
        />
    )
}
