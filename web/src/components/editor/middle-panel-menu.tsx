'use client'

import { PlanView, type WriteNavTarget } from './plan-view'
import type { Chapter, NovelLabel } from '@/lib/api'
import type { ChapterPatch } from './chapter-editor'

interface MiddlePanelMenuProps {
    novelId?: string
    chapters: Chapter[]
    actsFromDb: { number: number; title: string | null }[]
    labels: NovelLabel[]
    emptyActs: Set<number>
    onReorderActs: (activeActNumber: number, overActNumber: number) => Promise<boolean>
    onReorderChapters: (updates: { id: string; order: number; actNumber: number }[]) => Promise<void>
    onCreateChapter: (actNumber: number) => void
    onCreateAct: () => void
    onDeleteChapter: (chapter: Chapter) => void
    onDeleteAct: (actNumber: number) => void
    getActDisplayTitle: (actNumber: number) => string
    onChapterChange: (chapterId: string, patch: ChapterPatch) => void
    onManageLabels: () => void
    onNavigateToWrite: (target: WriteNavTarget) => void
}

export function MiddlePanelMenu({
    novelId,
    chapters,
    actsFromDb,
    labels,
    emptyActs,
    onReorderActs,
    onReorderChapters,
    onCreateChapter,
    onCreateAct,
    onDeleteChapter,
    onDeleteAct,
    getActDisplayTitle,
    onChapterChange,
    onManageLabels,
    onNavigateToWrite,
}: MiddlePanelMenuProps) {
    return (
        <PlanView
            novelId={novelId}
            chapters={chapters}
            actsFromDb={actsFromDb}
            labels={labels}
            emptyActs={emptyActs}
            onReorderActs={onReorderActs}
            onReorderChapters={onReorderChapters}
            onCreateChapter={onCreateChapter}
            onCreateAct={onCreateAct}
            onDeleteChapter={onDeleteChapter}
            onDeleteAct={onDeleteAct}
            getActDisplayTitle={getActDisplayTitle}
            onChapterChange={onChapterChange}
            onManageLabels={onManageLabels}
            onNavigateToWrite={onNavigateToWrite}
        />
    )
}
