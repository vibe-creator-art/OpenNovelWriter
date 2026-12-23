'use client'

import { useCallback, useRef, useState } from 'react'

/**
 * Tells the item side of a library when it shows another item: `itemKey` goes up, and that item starts
 * at its top. A copy that was just made of the open item does not count as another. It opens where that
 * one was being read, because this is where the author goes on.
 */
export function useItemKey() {
    const [itemKey, setItemKey] = useState(0)
    const copyIdRef = useRef<string | null>(null)

    /** Announces the copy, before it is opened. */
    const expectCopy = useCallback((itemId: string) => {
        copyIdRef.current = itemId
    }, [])

    /** To be called when an item takes the place of another. One that only has a new name does not. */
    const showItem = useCallback((itemId: string) => {
        if (copyIdRef.current !== itemId) setItemKey((key) => key + 1)
        copyIdRef.current = null
    }, [])

    return { itemKey, expectCopy, showItem }
}
