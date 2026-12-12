'use client'

import type { CSSProperties } from 'react'
import { CroppedImage } from '@/components/image/cropped-image'
import { parseImageCrop } from '@/lib/image-crop'
import { cn } from '@/lib/utils'
import { getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import type { TermEntry } from '@/components/editor/terms/types'

type TermFace = Pick<TermEntry, 'title' | 'categoryId' | 'color' | 'avatar' | 'avatarCrop'>

const CATEGORY_COLORS: Record<string, { tint: string; ink: string }> = {
    characters: { tint: 'bg-vermilion/[0.12]', ink: 'text-vermilion' },
    locations: { tint: 'bg-emerald-600/[0.12]', ink: 'text-emerald-700 dark:text-emerald-300' },
    items: { tint: 'bg-violet-600/[0.12]', ink: 'text-violet-700 dark:text-violet-300' },
}
const DEFAULT_SEAL = 'bg-foreground/[0.06] text-muted-foreground'

/** The text colour of a category that has one of its own; the other categories have none. */
export function getTermCategoryInk(categoryId: string): string | undefined {
    return CATEGORY_COLORS[categoryId]?.ink
}

/**
 * The seal that stands for a term without a picture: the first character of its name, set in
 * the titles' serif. Its ink is the term's own colour, or else its category's. It fills its
 * box; the text size comes from `style` or from the box around it.
 */
export function TermSeal({ entry, style }: { entry: TermFace; style?: CSSProperties }) {
    const colorId = getTermEntryColorId(entry.color)
    const category = CATEGORY_COLORS[entry.categoryId]
    const ink =
        colorId !== 'black'
            ? getTermEntryColorClasses(colorId).seal
            : category
              ? cn(category.tint, category.ink)
              : DEFAULT_SEAL
    return (
        <span
            className={cn('onw-title-serif flex h-full w-full select-none items-center justify-center font-medium leading-none', ink)}
            style={style}
        >
            {Array.from(entry.title.trim())[0] ?? '?'}
        </span>
    )
}

/**
 * A term's picture, or its seal. A circle that fills the box `className` gives it; the seal's
 * character grows with that box.
 */
export function TermAvatar({ entry, className }: { entry: TermFace; className?: string }) {
    return (
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full [container-type:size]', className)}>
            {entry.avatar
                ? <CroppedImage src={entry.avatar} crop={parseImageCrop(entry.avatarCrop)} aspectRatio={1} className="h-full w-full" />
                : <TermSeal entry={entry} style={{ fontSize: '46cqw' }} />}
        </span>
    )
}
