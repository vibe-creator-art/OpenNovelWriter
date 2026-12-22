'use client'

import { useState } from 'react'
import { Wallpaper } from 'lucide-react'
import { UserImage } from '@/components/image/user-image'
import { Button } from '@/components/ui/button'
import { useNovelBackground, useWriteBackgroundStore, VEIL_MAX, VEIL_MIN } from '@/plugins/write-background/store'
import { useText } from '@/plugins/write-background/text'

/** In the viewer of a gallery image, next to "set as avatar". */
export function SetWriteBackgroundButton({ url, onDone }: { url: string; onDone: () => void }) {
    const text = useText()
    const { novelId, background } = useNovelBackground()
    const setImage = useWriteBackgroundStore((state) => state.setImage)
    const clear = useWriteBackgroundStore((state) => state.clear)
    const isCurrent = background?.url === url
    return (
        <Button
            type="button"
            variant={isCurrent ? 'secondary' : 'outline'}
            onClick={() => {
                if (isCurrent) clear(novelId)
                else setImage(novelId, url)
                onDone()
            }}
        >
            <Wallpaper className="mr-2 h-4 w-4" />
            {isCurrent ? text.unset : text.set}
        </Button>
    )
}

/** In the theme tab of the format menu. */
export function WriteBackgroundSettings() {
    const text = useText()
    const { novelId, background } = useNovelBackground()
    const { setVeil, clear } = useWriteBackgroundStore()
    const [missingUrl, setMissingUrl] = useState<string | null>(null)
    return (
        <div className="space-y-3">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground">{text.title}</div>
            {background ? (
                <div className="flex items-center gap-3">
                    {background.url !== missingUrl && (
                        <UserImage
                            src={background.url}
                            alt={text.current}
                            className="h-14 w-20 shrink-0 rounded-md border object-cover"
                            onError={() => setMissingUrl(background.url)}
                        />
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                        {background.url === missingUrl ? (
                            <div className="text-sm text-muted-foreground">{text.missing}</div>
                        ) : (
                            <label className="flex items-center gap-2 text-sm">
                                <span className="shrink-0">{text.veil}</span>
                                <input
                                    type="range"
                                    min={VEIL_MIN}
                                    max={VEIL_MAX}
                                    value={background.veil}
                                    className="min-w-0 flex-1 accent-foreground"
                                    onChange={(event) => setVeil(novelId, Number(event.target.value))}
                                />
                                <span className="w-9 text-right tabular-nums text-muted-foreground">{background.veil}%</span>
                            </label>
                        )}
                        <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7 px-2" onClick={() => clear(novelId)}>
                            {text.clear}
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="text-sm text-muted-foreground">{text.hint}</div>
            )}
        </div>
    )
}
