'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, ChevronUp, Pencil, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ManuscriptEdit } from '@/lib/api'
import { useManuscriptEditsStore } from '@/components/editor/manuscript-edits-store'
import { countManuscriptWords } from '@/lib/word-count'
import type { WriteNavTarget } from '@/components/editor/plan-view'

const ACTION = 'h-6 gap-1 px-1.5 text-[11px]'

/**
 * One line above a chapter that has Agent edits waiting: how many, and the actions on all of
 * them. The edits themselves are marked in the text below.
 */
export function ChapterReviewBar({
    novelId,
    chapterId,
    edits,
    notice,
    onUndoAll,
}: {
    novelId: string
    chapterId: string
    /** The chapter's pending edits, in reading order. */
    edits: ManuscriptEdit[]
    /** Something that went wrong with one of the chapter's edits. */
    notice?: string | null
    /** Undo every edit of the chapter in its editor, as one step the author can take back. */
    onUndoAll: () => void
}) {
    const t = useTranslations('editor.manuscriptReview')
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)

    if (edits.length === 0) return null

    // Prose written into an empty chapter is the chapter itself, so the line says how much was written.
    const wroteChapter = edits.length === 1 && edits[0].wholeChapter
    // An edit that can no longer be found in the chapter has nothing to undo.
    const unplaced = edits.filter((edit) => !edit.revertible).length

    const acceptAll = async () => {
        setBusy(true)
        setFailure(null)
        const result = await useManuscriptEditsStore.getState().accept(novelId, edits.map((edit) => edit.id))
        setBusy(false)
        if (!result.ok) setFailure(result.error ?? t('failed'))
    }

    return (
        <div className="mb-2 text-xs" data-chapter-review-bar={chapterId}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                    {wroteChapter
                        ? t('wroteChapter', { words: countManuscriptWords(edits[0].afterText) })
                        : t('title', { count: edits.length })}
                </span>
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    <Button size="sm" variant="ghost" className={ACTION} disabled={busy} onClick={() => void acceptAll()}>
                        <Check className="h-3 w-3" /> {t(edits.length > 1 ? 'acceptAll' : 'accept')}
                    </Button>
                    {unplaced < edits.length && (
                        <Button size="sm" variant="ghost" className={ACTION} disabled={busy} onClick={onUndoAll}>
                            <Undo2 className="h-3 w-3" /> {t(edits.length > 1 ? 'rejectAll' : 'reject')}
                        </Button>
                    )}
                </div>
            </div>
            {unplaced > 0 && <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{t('unplaced', { count: unplaced })}</p>}
            {(failure ?? notice) && <p role="status" className="mt-0.5 text-[11px] leading-4 text-rose-600 dark:text-rose-400">{failure ?? notice}</p>}
        </div>
    )
}

/** The novel's floating review bar: step through the chapters with pending edits, accept or undo them all. */
export function ManuscriptReviewToolbar({
    novelId,
    chapterIds,
    onNavigate,
}: {
    novelId: string
    /** The chapters of the book; edits outside them are not stepped to. */
    chapterIds: string[]
    onNavigate: (target: WriteNavTarget) => void
}) {
    const t = useTranslations('editor.manuscriptReview')
    const edits = useManuscriptEditsStore((state) => state.edits)
    const resolveMany = useManuscriptEditsStore((state) => state.resolveMany)
    // Which of the chapters below the arrows last went to; none until one is pressed.
    const [cursor, setCursor] = useState<number | null>(null)
    const [confirming, setConfirming] = useState<'accept' | 'reject' | null>(null)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)

    // The chapters with pending edits. The edits come in reading order, so their chapters do too.
    const targets = useMemo(() => {
        const known = new Set(chapterIds)
        const seen = new Map<string, { chapterId: string; editIds: string[] }>()
        for (const edit of edits) {
            if (!known.has(edit.chapterId)) continue
            const target = seen.get(edit.chapterId)
            if (target) target.editIds.push(edit.id)
            else seen.set(edit.chapterId, { chapterId: edit.chapterId, editIds: [edit.id] })
        }
        return [...seen.values()]
    }, [edits, chapterIds])

    if (edits.length === 0 || targets.length === 0) return null
    const undoable = edits.filter((edit) => edit.revertible).map((edit) => edit.id)

    const jump = (next: number) => {
        const index = ((next % targets.length) + targets.length) % targets.length
        setCursor(index)
        onNavigate({ kind: 'edits', ...targets[index] })
    }

    const resolveNovel = async (action: 'accept' | 'reject') => {
        setBusy(true)
        setNotice(null)
        const outcome = await resolveMany(novelId, action, action === 'reject' ? { ids: undoable } : {})
        setBusy(false)
        setConfirming(null)
        if (!outcome.ok) setNotice(outcome.error ?? t('failed'))
        else if (outcome.failed > 0) setNotice(t('undoSomeFailed', { count: outcome.failed }))
    }

    return (
        <div className="pointer-events-auto absolute bottom-4 left-1/2 z-20 w-max max-w-[calc(100%_-_1rem)] -translate-x-1/2 rounded-2xl border bg-background/95 px-2 py-1.5 shadow-lg backdrop-blur">
            {confirming ? (
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs">
                    <span className="px-2 text-center font-medium text-foreground">
                        {confirming === 'accept' ? t('confirmAcceptNovel', { count: edits.length }) : t('confirmUndoNovel', { count: undoable.length })}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                        <Button
                            size="sm"
                            variant="ghost"
                            className={cn('h-7 gap-1 px-2', confirming === 'accept' ? 'text-emerald-600' : 'text-rose-600')}
                            disabled={busy}
                            onClick={() => void resolveNovel(confirming)}
                        >
                            {confirming === 'accept' ? <Check className="h-3.5 w-3.5" /> : <Undo2 className="h-3.5 w-3.5" />}
                            {t('confirm')}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={() => setConfirming(null)}>
                            {t('cancel')}
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-center gap-1">
                        <span className="whitespace-nowrap px-2 font-medium text-foreground">
                            {t('novelSummary', { edits: edits.length, chapters: targets.length })}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title={t('previousChapter')} aria-label={t('previousChapter')} onClick={() => jump(cursor === null ? targets.length - 1 : cursor - 1)}>
                                <ChevronUp className="h-4 w-4" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title={t('nextChapter')} aria-label={t('nextChapter')} onClick={() => jump(cursor === null ? 0 : cursor + 1)}>
                                <ChevronDown className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => setConfirming('accept')}>
                            <Check className="h-3.5 w-3.5" /> {t('acceptAll')}
                        </Button>
                        {undoable.length > 0 && (
                            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => setConfirming('reject')}>
                                <Undo2 className="h-3.5 w-3.5" /> {t('rejectAll')}
                            </Button>
                        )}
                    </div>
                </div>
            )}
            {notice && <p role="status" className="px-2 pt-1 text-center text-[11px] leading-4 text-rose-600 dark:text-rose-400">{notice}</p>}
        </div>
    )
}
