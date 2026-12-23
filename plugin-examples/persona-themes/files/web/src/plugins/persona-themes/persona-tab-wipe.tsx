'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import { SKINS } from './skins'
import { usePersonaSkin } from './store'
import { NAV_WORDS } from './text'
import type { SkinId } from './types'

/** Plays a theme's short scene change over the editor's middle whenever the tab changes. The new page is there at once, under it. */
export function PersonaTabWipe({ tab }: { tab: string }) {
    const skin = usePersonaSkin()
    const [seen, setSeen] = useState({ tab, changes: 0 })
    // During the render, so the cover comes up in the same frame as the new page.
    if (seen.tab !== tab) setSeen({ tab, changes: seen.changes + 1 })
    if (!skin || seen.changes === 0) return null
    return <Wipe key={`${skin}:${seen.changes}`} skin={skin} word={NAV_WORDS[tab as keyof typeof NAV_WORDS] ?? ''} />
}

function Wipe({ skin, word }: { skin: SkinId; word: string }) {
    const { TabWipe, timing } = SKINS[skin]
    const [over, setOver] = useState(false)
    useEffect(() => {
        const timer = window.setTimeout(() => setOver(true), timing.tab)
        return () => window.clearTimeout(timer)
    }, [timing.tab])
    if (over) return null
    return (
        <div className={`pt-tab-wipe pt-scope-${skin}`} style={{ '--pt-tab': `${timing.tab}ms` } as CSSProperties} aria-hidden>
            <TabWipe word={word} />
        </div>
    )
}
