'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ScrollBar } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { X } from 'lucide-react'
import { FLOATING_PANEL_KICKER } from '@/components/editor/floating-panel'
import { TermAvatar } from '@/components/editor/terms/term-avatar'
import type { TermEntry, TermEntryColorId } from '@/components/editor/terms/types'
import { getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import { Markdown } from '@/components/markdown/markdown'
import { dispatchOpenTermEntry } from '@/components/editor/terms/term-entry-events'
import { useTermEntriesStore } from '@/components/editor/terms/term-entries-store'

type AnchorPosition = { top: number; left: number }

type TermMentionPreviewPopoverProps = {
    novelId?: string
    open: boolean
    anchorEl: HTMLElement | null
    entry: TermEntry | null
    onClose: () => void
}

const DEFAULT_CATEGORY_LABEL_KEYS: Record<string, string> = {
    characters: 'terms.categories.characters',
    locations: 'terms.categories.locations',
    items: 'terms.categories.items',
    lore: 'terms.categories.lore',
    preset_skills: 'terms.presetCategories.items.skills',
    preset_talents: 'terms.presetCategories.items.talents',
    preset_realms: 'terms.presetCategories.items.realms',
}

function getTextAccentColorId(color?: TermEntryColorId) {
    const id = getTermEntryColorId(color)
    return id === 'black' ? null : id
}

export function TermMentionPreviewPopover({ novelId, open, anchorEl, entry, onClose }: TermMentionPreviewPopoverProps) {
    const t = useTranslations('editor')
    const meta = useTermEntriesStore((s) => (novelId ? s.metaByNovelId[novelId] : undefined))

    const popoverRef = useRef<HTMLDivElement | null>(null)
    const [position, setPosition] = useState<AnchorPosition | null>(null)

    const categoryLabel = useMemo(() => {
        if (!entry) return null
        const key = DEFAULT_CATEGORY_LABEL_KEYS[entry.categoryId]
        if (key) return t(key)
        return meta?.customCategories?.find((c) => c.id === entry.categoryId)?.label ?? String(entry.categoryId)
    }, [entry, meta?.customCategories, t])

    const titleAccentId = useMemo(() => getTextAccentColorId(entry?.color), [entry?.color])
    const titleClasses = useMemo(() => (titleAccentId ? getTermEntryColorClasses(titleAccentId) : null), [titleAccentId])

    const tags = useMemo(() => (entry?.tags ?? []).filter(Boolean), [entry?.tags])
    const updatePosition = useCallback(() => {
        if (!anchorEl || !popoverRef.current) return
        if (!anchorEl.isConnected) {
            onClose()
            return
        }

        const anchorRect = anchorEl.getBoundingClientRect()
        const popoverRect = popoverRef.current.getBoundingClientRect()

        const margin = 8
        let left = anchorRect.left
        let top = anchorRect.bottom + 8

        if (left + popoverRect.width > window.innerWidth - margin) {
            left = window.innerWidth - margin - popoverRect.width
        }
        left = Math.max(margin, left)

        if (top + popoverRect.height > window.innerHeight - margin) {
            const aboveTop = anchorRect.top - 8 - popoverRect.height
            if (aboveTop >= margin) {
                top = aboveTop
            } else {
                top = Math.max(margin, window.innerHeight - margin - popoverRect.height)
            }
        }

        setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }, [anchorEl, onClose])

    useLayoutEffect(() => {
        if (!open) return
        if (!anchorEl) return
        if (!entry) return
        updatePosition()
    }, [anchorEl, entry, open, updatePosition])

    useEffect(() => {
        if (!open) return

        const onScrollOrResize = () => updatePosition()
        window.addEventListener('resize', onScrollOrResize)
        window.addEventListener('scroll', onScrollOrResize, true)

        const ro = new ResizeObserver(onScrollOrResize)
        if (popoverRef.current) ro.observe(popoverRef.current)

        return () => {
            ro.disconnect()
            window.removeEventListener('resize', onScrollOrResize)
            window.removeEventListener('scroll', onScrollOrResize, true)
        }
    }, [open, updatePosition])

    useEffect(() => {
        if (!open) return

        const onPointerDownCapture = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null
            if (!target) return
            if (popoverRef.current?.contains(target)) return
            if (anchorEl?.contains(target)) return
            onClose()
        }

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose()
        }

        document.addEventListener('pointerdown', onPointerDownCapture, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('pointerdown', onPointerDownCapture, true)
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [anchorEl, onClose, open])

    if (!open || !anchorEl || !entry || !categoryLabel) return null

    const fallbackRect = anchorEl.getBoundingClientRect()
    const fallbackPosition: AnchorPosition = {
        top: Math.max(8, fallbackRect.bottom + 8),
        left: Math.max(8, Math.min(fallbackRect.left, window.innerWidth - 8 - 380)),
    }
    const appliedPosition = position ?? fallbackPosition

    return createPortal(
        <div
            ref={popoverRef}
            className="fixed z-[60] w-[380px] max-w-[calc(100vw-16px)]"
            style={{ top: appliedPosition.top, left: appliedPosition.left }}
            role="dialog"
            aria-label={entry.title}
            data-term-floating-panel="true"
        >
            <div className="rounded-xl border bg-card shadow-2xl overflow-hidden">
                <div className="flex items-start gap-3 p-4 pb-3">
                    <TermAvatar entry={entry} className="h-12 w-12" />
                    <div className="min-w-0 flex-1">
                        <div className={FLOATING_PANEL_KICKER}>{categoryLabel}</div>
                        <div className={cn('onw-title-serif mt-0.5 truncate text-2xl font-medium leading-tight', titleClasses?.text)}>{entry.title}</div>
                        {entry.subtitle?.trim() && <div className="truncate text-[13px] leading-5 text-muted-foreground">{entry.subtitle.trim()}</div>}
                        {tags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {tags.map((tag) => (
                                    <span key={tag} className="inline-flex h-6 items-center rounded-full bg-foreground/[0.06] px-2.5 text-xs text-foreground/80">
                                        {tag}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                    <Button variant="ghost" size="icon" className="-mr-1.5 -mt-1.5 h-8 w-8 shrink-0 text-muted-foreground" onClick={onClose} aria-label={t('terms.panel.close')}>
                        <X className="h-4 w-4" />
                    </Button>
                </div>

                <Separator />

                <ScrollAreaPrimitive.Root type="auto" className="max-h-[45vh] overflow-hidden">
                    <ScrollAreaPrimitive.Viewport className="max-h-[45vh] w-full overscroll-contain">
                        <div
                            className={cn(
                                'p-4 pt-3 text-sm',
                                entry.description?.trim() ? 'text-foreground' : 'text-muted-foreground'
                            )}
                        >
                            {entry.description?.trim() ? <Markdown content={entry.description.trim()} className="leading-7" /> : '—'}
                        </div>
                    </ScrollAreaPrimitive.Viewport>
                    <ScrollBar />
                    <ScrollAreaPrimitive.Corner />
                </ScrollAreaPrimitive.Root>

                <Separator />

                <div className="p-3 flex items-center justify-end gap-2 bg-muted/20">
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            dispatchOpenTermEntry({ novelId, entryId: entry.id, tab: 'details' })
                            onClose()
                        }}
                    >
                        {t('terms.panel.mentions.open')}
                    </Button>
                </div>
            </div>
        </div>,
        document.body
    )
}
