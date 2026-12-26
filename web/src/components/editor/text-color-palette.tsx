'use client'

import { Ban } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'

/** Of a middle lightness, so that each can be read on the light, the eye-care and the dark page. */
const TEXT_COLORS = [
    { id: 'red', value: '#e5484d' },
    { id: 'orange', value: '#d9680b' },
    { id: 'gold', value: '#a87b00' },
    { id: 'green', value: '#2b9a57' },
    { id: 'blue', value: '#2f80ed' },
    { id: 'purple', value: '#9b5de0' },
    { id: 'pink', value: '#d6409f' },
    { id: 'gray', value: '#7d828a' },
] as const

const swatchClass = 'flex size-7 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring'

/** The colors of the selected text: none, eight to pick from, or one of the author's own. */
export function TextColorPalette({ color, onSelect, onCustom }: {
    /** The color the selected text has, or null. */
    color: string | null
    onSelect: (color: string | null) => void
    onCustom: (button: HTMLElement) => void
}) {
    const t = useTranslations('editor.textColor')
    const isCustom = color !== null && !TEXT_COLORS.some((item) => item.value === color)
    const ring = 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-popover'

    return (
        <div role="group" aria-label={t('label')} className="flex items-center">
            <button type="button" aria-label={t('none')} title={t('none')} aria-pressed={color === null} className={swatchClass} onClick={() => onSelect(null)}>
                <Ban className="size-4.5 text-muted-foreground" />
            </button>
            {TEXT_COLORS.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    aria-label={t(`colors.${item.id}`)}
                    title={t(`colors.${item.id}`)}
                    aria-pressed={color === item.value}
                    className={swatchClass}
                    onClick={() => onSelect(item.value)}
                >
                    <span className={cn('size-4 rounded-full', color === item.value && ring)} style={{ backgroundColor: item.value }} />
                </button>
            ))}
            <button type="button" aria-label={t('custom')} title={t('custom')} aria-pressed={isCustom} className={swatchClass} onClick={(event) => onCustom(event.currentTarget)}>
                <span
                    className={cn('size-4 rounded-full', isCustom && ring)}
                    style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
                />
            </button>
        </div>
    )
}
