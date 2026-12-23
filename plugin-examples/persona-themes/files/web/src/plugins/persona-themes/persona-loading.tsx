'use client'

import { SKINS } from './skins'
import type { SkinId } from './types'

/** Fills the window while a page has nothing to show yet. */
export function PersonaLoading({ skin, label }: { skin: SkinId; label: string }) {
    const { Loading } = SKINS[skin]
    return (
        <div role="status" className={`pt-loading pt-scope-${skin}`}>
            <Loading label={label} />
        </div>
    )
}
