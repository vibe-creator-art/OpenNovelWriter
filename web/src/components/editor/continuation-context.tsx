'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { Chapter, Prompt } from '@/lib/api'
import type { TermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'

export type ContinuationContextValue = {
    novelId?: string
    chapterId: string
    chapterTitle?: string
    /** The chapter's prose as the editor holds it now, unsaved edits included. */
    content: string
    ensureComponentPrompts: () => Promise<Prompt[]>
    termMentionMatcher?: TermMentionMatcher | null
    termEntries: TermEntry[]
    onOpenRightSidebar?: () => void
}

const ContinuationContext = createContext<ContinuationContextValue | null>(null)

export function ContinuationContextProvider({
    value,
    children,
}: {
    value: ContinuationContextValue
    children: ReactNode
}) {
    return <ContinuationContext.Provider value={value}>{children}</ContinuationContext.Provider>
}

export function useContinuationContext() {
    const ctx = useContext(ContinuationContext)
    if (!ctx) {
        throw new Error('useContinuationContext must be used within ContinuationContextProvider')
    }
    return ctx
}

// The novel's chapters as the writing page holds them, given once for every chapter editor so a
// change in one chapter re-renders only the continuation panels, not the other editors.
const ContinuationChaptersContext = createContext<Chapter[] | null>(null)

export function ContinuationChaptersProvider({
    chapters,
    children,
}: {
    chapters: Chapter[]
    children: ReactNode
}) {
    return <ContinuationChaptersContext.Provider value={chapters}>{children}</ContinuationChaptersContext.Provider>
}

/** The novel's chapters as stored, with each change the page has taken in. */
export function useContinuationChapters() {
    const chapters = useContext(ContinuationChaptersContext)
    if (!chapters) {
        throw new Error('useContinuationChapters must be used within ContinuationChaptersProvider')
    }
    return chapters
}
