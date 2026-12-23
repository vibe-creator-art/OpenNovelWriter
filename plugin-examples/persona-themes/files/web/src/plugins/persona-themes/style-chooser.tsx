'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { PersonaWipe, useWipeTiming } from './persona-transitions'
import { playSfx } from './sfx'
import { SKINS } from './skins'
import { usePersonaStore } from './store'
import { usePersonaText } from './text'
import { SKIN_IDS, type SkinId, type WipeModel } from './types'
import { useEntries } from './use-entries'
import { useModalFocus } from './use-modal-focus'

/** How long the chosen theme's scene change stays closed while the page under it changes clothes. */
const DRESS_MS = 320

/** Picks a theme over the whole window: three posters side by side, each in its own theme's hand. */
export function StyleChooser() {
    const { skins: names, chooser: t } = usePersonaText()
    const skin = usePersonaStore((state) => state.skin)
    const setSkin = usePersonaStore((state) => state.setSkin)
    const setOpen = usePersonaStore((state) => state.setChooserOpen)
    const [index, setIndex] = useState(() => Math.max(0, SKIN_IDS.findIndex((id) => id === skin)))
    const [chosen, setChosen] = useState<SkinId | null>(null)
    const [dressed, setDressed] = useState(false)
    const rootRef = useRef<HTMLDivElement>(null)

    const choose = (at: number) => {
        if (chosen) return
        // On its first run the chooser is up only until a theme is set: hold it open for the scene change.
        setOpen(true)
        setIndex(at)
        setChosen(SKIN_IDS[at])
    }

    const keepOriginal = () => {
        setSkin(null)
        setOpen(false)
    }

    const { entry, handleKey, focusEntry } = useEntries({
        count: SKIN_IDS.length,
        index,
        onIndex: setIndex,
        onChoose: choose,
    })
    useModalFocus(rootRef, !dressed, () => focusEntry(index))

    const handleKeyDown = (event: KeyboardEvent) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
            event.preventDefault()
            if (chosen) return
            playSfx('cancel')
            setOpen(false)
            return
        }
        handleKey(event)
    }

    return createPortal(
        <div ref={rootRef} role="dialog" aria-modal="true" aria-label={t.title} className="pt-chooser" onKeyDown={handleKeyDown}>
            {!dressed && (
                <>
                    <div className="pt-chooser-stage pt-motion">
                        {SKIN_IDS.map((id, at) => {
                            const { Poster } = SKINS[id]
                            return (
                                <button
                                    key={id}
                                    className={`pt-chooser-panel pt-scope-${id}`}
                                    aria-label={`${names[id].name} · ${names[id].line}`}
                                    {...entry(at)}
                                >
                                    <span className="pt-chooser-poster" aria-hidden>
                                        <Poster
                                            {...names[id]}
                                            badge={skin === id ? t.using : null}
                                            selected={at === index}
                                        />
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                    <div className="pt-chooser-bar">
                        <strong>{t.title}</strong>
                        <span>{t.note}</span>
                        <button type="button" onClick={keepOriginal}>
                            {t.keep}
                        </button>
                    </div>
                </>
            )}
            {chosen && (
                <Dressing
                    key={chosen}
                    skin={chosen}
                    label={names[chosen].name}
                    onCovered={() => {
                        setSkin(chosen)
                        setDressed(true)
                    }}
                    onDone={() => setOpen(false)}
                />
            )}
        </div>,
        document.body,
    )
}

/** The chosen theme's own scene change; the page under it is dressed while it is closed. */
function Dressing({ skin, label, onCovered, onDone }: {
    skin: SkinId
    label: string
    onCovered: () => void
    onDone: () => void
}) {
    const timing = useWipeTiming(skin)
    const [phase, setPhase] = useState<WipeModel['phase']>('cover')
    const callbacks = useRef({ onCovered, onDone })
    useEffect(() => {
        callbacks.current = { onCovered, onDone }
    })

    useEffect(() => {
        const timer = window.setTimeout(
            () => {
                if (phase === 'cover') {
                    callbacks.current.onCovered()
                    setPhase('hold')
                } else if (phase === 'hold') setPhase('reveal')
                else callbacks.current.onDone()
            },
            phase === 'cover' ? timing.cover : phase === 'hold' ? DRESS_MS : timing.reveal,
        )
        return () => window.clearTimeout(timer)
    }, [phase, timing])

    return <PersonaWipe skin={skin} kind="enter" phase={phase} title={null} label={label} />
}
