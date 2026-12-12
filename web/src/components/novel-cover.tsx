'use client'

import { BookOpen } from 'lucide-react'
import { CroppedImage } from '@/components/image/cropped-image'
import { parseImageCrop } from '@/lib/image-crop'
import { cn } from '@/lib/utils'

/** Width / height of a novel's cover. */
const NOVEL_COVER_ASPECT = 1 / 1.6

// Placeholder gradient (used when a novel has no cover) tinted by category.
const CATEGORY_GRADIENTS: Record<string, string> = {
    fantasy: 'from-purple-500 to-indigo-600',
    urban: 'from-sky-500 to-blue-600',
    scifi: 'from-cyan-500 to-blue-700',
    wuxia: 'from-amber-500 to-orange-600',
    romance: 'from-pink-500 to-rose-600',
    mystery: 'from-slate-600 to-gray-800',
    history: 'from-stone-500 to-amber-700',
    game: 'from-emerald-500 to-teal-600',
}
const DEFAULT_COVER_GRADIENT = 'from-purple-500 to-indigo-600'

function coverGradient(category: string | null) {
    return (category && CATEGORY_GRADIENTS[category]) || DEFAULT_COVER_GRADIENT
}

interface NovelCoverProps {
    category: string | null
    coverImage: string | null
    coverCrop: string | null
    className?: string
}

/**
 * A novel's cover: its image, or a placeholder tinted by category. Everything
 * in it is sized relative to the cover, so it looks the same at any size (the
 * bookshelf card, and the book that opens out of it).
 */
export function NovelCover({ category, coverImage, coverCrop, className }: NovelCoverProps) {
    return (
        <div
            className={cn('relative overflow-hidden bg-gradient-to-br', coverGradient(category), className)}
            style={{ aspectRatio: NOVEL_COVER_ASPECT }}
        >
            {coverImage ? (
                <CroppedImage
                    src={coverImage}
                    crop={parseImageCrop(coverCrop)}
                    aspectRatio={NOVEL_COVER_ASPECT}
                    className="absolute inset-0 h-full w-full"
                />
            ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                    <BookOpen className="h-auto w-[17%] text-white/50" />
                </div>
            )}
        </div>
    )
}
