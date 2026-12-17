'use client'

import { useState } from 'react'
import { UserImage } from '@/components/image/user-image'
import { useNovelBackground } from '@/plugins/write-background/store'

/**
 * The image behind the scrolling text. It stands still while the text moves, and the veil in the theme's
 * background colour keeps the text readable in every theme.
 */
export function WriteBackground({ active }: { active: boolean }) {
    const { background } = useNovelBackground()
    // An image that was removed from its gallery is deleted some time later: then there is no background.
    const [missingUrl, setMissingUrl] = useState<string | null>(null)

    if (!active || !background || background.url === missingUrl) return null
    return (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <UserImage src={background.url} className="h-full w-full object-cover" onError={() => setMissingUrl(background.url)} />
            <div className="absolute inset-0 bg-background" style={{ opacity: background.veil / 100 }} />
        </div>
    )
}
