'use client'

import { useCallback, useState } from 'react'

import type { LibraryKind } from '@/lib/library-cleanup'

/**
 * Whether a phone, which has room for one side of a library, shows the open item rather than the
 * list. Remembered per novel, as the selection is, so coming back to the tab shows the same side.
 * A wider screen shows both.
 */
export function useLibraryItemOpen(library: LibraryKind, novelId?: string) {
    const storageKey = `editor_library_item_open_${library}_${novelId ?? 'global'}`
    const [itemOpen, setItemOpen] = useState(
        () => typeof window !== 'undefined' && window.localStorage.getItem(storageKey) === '1'
    )

    const changeItemOpen = useCallback((open: boolean) => {
        setItemOpen(open)
        window.localStorage.setItem(storageKey, open ? '1' : '0')
    }, [storageKey])

    return [itemOpen, changeItemOpen] as const
}
