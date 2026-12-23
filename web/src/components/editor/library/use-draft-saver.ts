'use client'

import { useEffect, useState } from 'react'

import { createDraftSaver } from '@/components/editor/library/draft-saver'

/**
 * The draft saver of a library's open item, or of the terms list as a whole. In a library, whatever
 * opens another item, or acts on this one as it is saved (clone, turn on), waits for `flush` first
 * and goes no further when that fails.
 */
export function useDraftSaver(saveChanges: () => Promise<boolean> | null) {
    const [saver] = useState(() => createDraftSaver(saveChanges))
    useEffect(() => {
        saver.saveWith(saveChanges)
    })

    // Closing (another tab of the editor, the bookshelf) is one of the ways out.
    useEffect(() => saver.close, [saver])

    return saver
}
