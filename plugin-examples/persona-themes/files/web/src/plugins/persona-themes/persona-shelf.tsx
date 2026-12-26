'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ExternalWorkspaceDialog } from '@/components/external-workspace-dialog'
import type { Novel } from '@/lib/api'
import { measureCover, useNovelBookStore, type CoverPlace } from '@/lib/novel-book'
import { useClock } from './clock'
import { playSfx } from './sfx'
import { SKINS } from './skins'
import { usePersonaStore } from './store'
import { usePersonaText } from './text'
import type { ShelfBookModel, SkinId } from './types'
import { useEntries } from './use-entries'
import { useReducedMotion } from './use-reduced-motion'

const CATEGORY_KEYS = ['fantasy', 'urban', 'scifi', 'wuxia', 'romance', 'mystery', 'history', 'game'] as const

/** The book last highlighted, so coming back to the shelf finds the same one. */
const LAST_BOOK_KEY = 'onw-plugin-persona-themes-book'

interface PersonaShelfProps {
    skin: SkinId
    novels: Novel[]
    loading: boolean
    username: string
    importing: boolean
    error: string | null
    onOpen: (novel: Novel, cover: CoverPlace) => void
    onCreate: () => void
    onEdit: (novel: Novel) => void
    onDelete: (novel: Novel) => void
    onImportNovelCrafter: () => void
    onImportTavernCard: () => void
    onSettings: () => void
    onHome: () => void
    onLogout: () => void
}

function findDetails() {
    return document.querySelector('[data-pt="shelf-details"]')
}

/** A key press that is meant for something on top of the shelf, or for a field. */
function isElsewhere(event: KeyboardEvent) {
    if (event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return true
    const target = event.target
    return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

/** The bookshelf while a persona theme is on: what is highlighted, the keys and the texts; the theme draws it. */
export function PersonaShelf({
    skin,
    novels,
    loading,
    username,
    importing,
    error,
    onOpen,
    onCreate,
    onEdit,
    onDelete,
    onImportNovelCrafter,
    onImportTavernCard,
    onSettings,
    onHome,
    onLogout,
}: PersonaShelfProps) {
    const { Shelf } = SKINS[skin]
    const { shelf: t } = usePersonaText()
    const tCategories = useTranslations('novel.categories')
    const locale = useLocale()
    const clock = useClock()
    const reducedMotion = useReducedMotion()
    const [selectedId, setSelectedId] = useState<string | null>(() => sessionStorage.getItem(LAST_BOOK_KEY))
    const index = Math.max(0, novels.findIndex((novel) => novel.id === selectedId))
    /** The novel stays while the dialog fades out. */
    const [workspace, setWorkspace] = useState<{ novel: Novel; open: boolean } | null>(null)

    const selectBook = useCallback(
        (at: number) => {
            const novel = novels[at]
            if (!novel) return
            setSelectedId(novel.id)
            sessionStorage.setItem(LAST_BOOK_KEY, novel.id)
        },
        [novels],
    )

    const openBook = (at: number, element: HTMLElement) => {
        // One book at a time.
        if (useNovelBookStore.getState().transition) return
        selectBook(at)
        playSfx('confirm')
        onOpen(novels[at], measureCover(element))
    }

    const { entry, handleKey, entryElement } = useEntries({
        count: novels.length,
        index,
        onIndex: selectBook,
        onChoose: openBook,
        onLook: () => {
            findDetails()?.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'instant' : 'smooth' })
        },
        details: findDetails,
    })

    // The arrow keys work without a click into the shelf first.
    const handleKeyRef = useRef(handleKey)
    const openSelectedRef = useRef(() => {})
    useEffect(() => {
        handleKeyRef.current = handleKey
        openSelectedRef.current = () => {
            const element = entryElement(index)
            if (element) openBook(index, element)
        }
    })
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (isElsewhere(event)) return
            if (event.key === 'Enter' && document.activeElement === document.body) {
                event.preventDefault()
                openSelectedRef.current()
                return
            }
            handleKeyRef.current(event)
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [])

    // Back out of the editor: that book is highlighted, and the scene change over the shelf may clear.
    const closingId = useNovelBookStore((state) =>
        state.transition?.kind === 'closing' ? state.transition.novel.novelId : null,
    )
    useEffect(() => {
        if (loading || !closingId) return
        const at = novels.findIndex((novel) => novel.id === closingId)
        if (at >= 0) entryElement(at)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        useNovelBookStore.getState().setLanding(closingId, 'none')
    }, [loading, closingId, novels, entryElement])

    const dates = useMemo(() => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric' }), [locale])

    const books = novels.map((novel, at): ShelfBookModel => ({
        novel,
        number: at + 1,
        category: novel.category
            ? CATEGORY_KEYS.includes(novel.category as (typeof CATEGORY_KEYS)[number])
                ? tCategories(novel.category)
                : novel.category
            : null,
        chapters: t.chapters(novel._count?.chapters ?? 0),
        updated: dates.format(new Date(novel.updatedAt)),
        selected: at === index,
        entry: entry(at),
        onOpen: () => {
            const element = entryElement(at)
            if (element) openBook(at, element)
        },
        onEdit: () => onEdit(novel),
        onWorkspace: () => setWorkspace({ novel, open: true }),
        onDelete: () => onDelete(novel),
    }))

    return (
        <>
            <Shelf
                loading={loading}
                books={books}
                index={index}
                selected={books[index] ?? null}
                username={username}
                clock={clock}
                importing={importing}
                error={error}
                onCreate={onCreate}
                onImportNovelCrafter={onImportNovelCrafter}
                onImportTavernCard={onImportTavernCard}
                onSettings={onSettings}
                onChooseStyle={() => usePersonaStore.getState().setChooserOpen(true)}
                onHome={onHome}
                onLogout={onLogout}
                text={t}
            />
            {workspace && (
                <ExternalWorkspaceDialog
                    novel={workspace.novel}
                    open={workspace.open}
                    onOpenChange={(open) => setWorkspace({ ...workspace, open })}
                />
            )}
        </>
    )
}
