'use client'

import { useParams } from 'next/navigation'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** How much of the theme's background colour lies over the image, in percent. */
export const VEIL_MIN = 50
export const VEIL_MAX = 95
const VEIL_DEFAULT = 80

type Background = { url: string; veil: number }

type WriteBackgroundState = {
    byNovel: Record<string, Background>
    setImage: (novelId: string, url: string) => void
    setVeil: (novelId: string, veil: number) => void
    clear: (novelId: string) => void
}

/** Kept in the browser, like the write format settings, so the plugin needs no change to the database. */
export const useWriteBackgroundStore = create<WriteBackgroundState>()(
    persist(
        (set) => ({
            byNovel: {},
            setImage: (novelId, url) => set(({ byNovel }) => ({
                byNovel: { ...byNovel, [novelId]: { url, veil: byNovel[novelId]?.veil ?? VEIL_DEFAULT } },
            })),
            setVeil: (novelId, veil) => set(({ byNovel }) => (byNovel[novelId]
                ? { byNovel: { ...byNovel, [novelId]: { ...byNovel[novelId], veil } } }
                : {})),
            clear: (novelId) => set(({ byNovel }) => ({
                byNovel: Object.fromEntries(Object.entries(byNovel).filter(([id]) => id !== novelId)),
            })),
        }),
        { name: 'onw-plugin-write-background' }
    )
)

/** The novel open in the editor, and its background. */
export function useNovelBackground() {
    const { novelId } = useParams<{ novelId: string }>()
    const background = useWriteBackgroundStore((state) => state.byNovel[novelId])
    return { novelId, background }
}
