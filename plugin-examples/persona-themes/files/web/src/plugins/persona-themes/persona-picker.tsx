'use client'

import { useId } from 'react'
import { Maximize2 } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SKINS } from './skins'
import { paperOf, usePersonaStore } from './store'
import { usePersonaText } from './text'
import { SKIN_IDS } from './types'

/** The three themes in the format menu, under the app's own; with the paper and the sounds of the one in use. */
export function PersonaPicker() {
    const { picker: t, skins: names, paperHint } = usePersonaText()
    const { skin, sound, setSkin, setPaper, setSound, setChooserOpen } = usePersonaStore()
    const paper = usePersonaStore((state) => (state.skin ? paperOf(state, state.skin) : null))
    const soundId = useId()

    return (
        <div className="space-y-3" data-pt="picker">
            <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold tracking-wide text-muted-foreground">{t.title}</div>
                <DropdownMenuItem className="h-7 gap-1.5 px-2 text-xs" onSelect={() => setChooserOpen(true)}>
                    <Maximize2 className="h-3.5 w-3.5" />
                    {t.chooser}
                </DropdownMenuItem>
            </div>
            <div className="grid grid-cols-3 gap-2">
                {SKIN_IDS.map((id) => {
                    const { Emblem } = SKINS[id]
                    return (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={skin === id}
                            title={names[id].line}
                            className="pt-pick"
                            onClick={() => setSkin(id)}
                        >
                            <span className={`pt-pick-art pt-scope-${id}`} aria-hidden>
                                <Emblem className="h-10 w-10" />
                            </span>
                            <span className="pt-pick-name">{names[id].name}</span>
                        </button>
                    )
                })}
            </div>
            {skin && paper && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                    <div className="flex items-center gap-2" role="group" aria-label={t.paper}>
                        <span className="text-muted-foreground">{t.paper}</span>
                        <div className="flex rounded-md border p-0.5">
                            {(['light', 'dark'] as const).map((value) => (
                                <button
                                    key={value}
                                    type="button"
                                    aria-pressed={paper === value}
                                    title={paperHint[skin][value]}
                                    className="h-7 min-w-9 rounded-sm px-2 text-xs aria-pressed:bg-secondary aria-pressed:font-medium"
                                    onClick={() => setPaper(value)}
                                >
                                    {value === 'light' ? t.paperLight : t.paperDark}
                                </button>
                            ))}
                        </div>
                    </div>
                    <label htmlFor={soundId} className="flex h-8 items-center gap-2">
                        <input
                            id={soundId}
                            type="checkbox"
                            checked={sound}
                            onChange={(event) => setSound(event.target.checked)}
                            className="h-4 w-4 accent-primary"
                        />
                        {t.sound}
                    </label>
                </div>
            )}
        </div>
    )
}
