'use client'

import { cn } from '@/lib/utils'
import { croppedImageStyle, type ImageCrop } from '@/lib/image-crop'
import { UserImage } from '@/components/image/user-image'

interface CroppedImageProps {
    src: string
    /** Display aspect ratio as width / height (e.g. cover = 1 / 1.6). */
    aspectRatio: number
    crop?: ImageCrop | null
    className?: string
}

/**
 * Read-only image displayed cropped to a fixed-aspect frame.
 *
 * With a `crop`, the chosen region is shown (non-destructive — the original
 * file is untouched). Without one, falls back to centered `object-cover`, so
 * images that have never been cropped still render correctly.
 *
 * Shared by every cover/avatar display site so the cropping rule lives in one
 * place.
 */
export function CroppedImage({
    src,
    aspectRatio,
    crop,
    className,
}: CroppedImageProps) {
    return (
        <div className={cn('relative overflow-hidden', className)} style={{ aspectRatio }}>
            {crop ? (
                <UserImage src={src} alt="" style={croppedImageStyle(crop)} draggable={false} />
            ) : (
                <UserImage
                    src={src}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover"
                    draggable={false}
                />
            )}
        </div>
    )
}
