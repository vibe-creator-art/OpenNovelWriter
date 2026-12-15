'use client'

import { useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ImagePlus } from 'lucide-react'
import { DynamicIcon } from 'lucide-react/dynamic.mjs'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PanelScroll, PanelSearch } from '@/components/editor/panel-list'
import { searchTermIcons, termIconLabel } from '@/components/editor/terms/term-icons'
import type { CustomCategoryIcon } from '@/components/editor/terms/types'
import { cropImageFileToSquareDataUrl, renderIconSpec } from '@/components/editor/terms/utils'
import { cn } from '@/lib/utils'

/** A button that shows a category's icon and opens the icons to choose another from. */
export function TermIconPicker({ icon, onPick }: { icon: CustomCategoryIcon | undefined; onPick: (icon: CustomCategoryIcon) => void }) {
    const t = useTranslations('editor.terms.iconPicker')
    const locale = useLocale()
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const uploadRef = useRef<HTMLInputElement | null>(null)

    const groups = searchTermIcons(query, (id) => t(`groups.${id}`))
    const pick = (next: CustomCategoryIcon) => {
        onPick(next)
        setOpen(false)
    }

    return (
        // Modal, or the dialog it opens from keeps the wheel from scrolling it.
        <Popover
            modal
            open={open}
            onOpenChange={(next) => {
                setOpen(next)
                if (next) setQuery('')
            }}
        >
            <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="icon" className="shrink-0" title={t('title')} aria-label={t('title')}>
                    {renderIconSpec(icon, 'h-[18px] w-[18px] rounded-sm text-muted-foreground')}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" aria-label={t('title')} className="w-[22rem]">
                <div className="p-2">
                    <PanelSearch value={query} onChange={setQuery} placeholder={t('searchPlaceholder')} />
                </div>
                <div className="flex h-[min(18rem,calc(var(--radix-popover-content-available-height)-6.5rem))] flex-col border-y">
                    <PanelScroll className="space-y-2 pr-3 pt-1.5">
                        {groups.map((group) => (
                            <section key={group.id} aria-label={group.label}>
                                <div className="px-2 py-1 text-xs text-muted-foreground">{group.label}</div>
                                <div className="grid grid-cols-9">
                                    {group.icons.map((item) => {
                                        const selected = icon?.type === 'lucide' && icon.name === item.name
                                        const label = termIconLabel(item, locale)
                                        return (
                                            <button
                                                key={item.name}
                                                type="button"
                                                title={label}
                                                aria-label={label}
                                                aria-pressed={selected}
                                                className={cn(
                                                    'flex aspect-square items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                                                    selected
                                                        ? 'bg-vermilion/[0.12] text-vermilion'
                                                        : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground'
                                                )}
                                                onClick={() => pick({ type: 'lucide', name: item.name })}
                                            >
                                                <DynamicIcon name={item.name} className="h-5 w-5" strokeWidth={1.75} />
                                            </button>
                                        )
                                    })}
                                </div>
                            </section>
                        ))}
                        {groups.length === 0 && <div className="px-2 py-8 text-center text-xs text-muted-foreground">{t('empty')}</div>}
                    </PanelScroll>
                </div>
                <div className="flex items-center justify-between gap-3 py-1.5 pl-4 pr-2">
                    <span className="min-w-0 text-xs text-muted-foreground">{t('uploadHelp')}</span>
                    <input
                        ref={uploadRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (event) => {
                            const file = event.target.files?.[0]
                            event.target.value = ''
                            if (!file?.type.startsWith('image/')) return
                            try {
                                pick({ type: 'image', dataUrl: await cropImageFileToSquareDataUrl(file, 64) })
                            } catch {
                                // Not an image the browser can read: the icon stays as it is.
                            }
                        }}
                    />
                    <Button type="button" variant="ghost" size="sm" onClick={() => uploadRef.current?.click()}>
                        <ImagePlus />
                        {t('upload')}
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    )
}
