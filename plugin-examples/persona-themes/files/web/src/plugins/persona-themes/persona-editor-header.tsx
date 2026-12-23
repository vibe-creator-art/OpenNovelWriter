'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftToLine, Palette, Settings } from 'lucide-react'
import { novelReviewApi, type Chapter, type Novel } from '@/lib/api'
import { useClock } from './clock'
import { PersonaCommandMenu, type CommandMenuItem } from './persona-command-menu'
import { SKINS } from './skins'
import { usePersonaStore } from './store'
import { NAV_WORDS, usePersonaText, type PersonaText } from './text'
import type { NavItemModel, SkinId } from './types'

type NavId = keyof PersonaText['nav']

interface PersonaEditorHeaderProps {
    skin: SkinId
    novel: Novel | null
    chapters: Chapter[]
    totalWords: number
    tabs: { id: string; label: string; icon: ReactNode }[]
    activeTab: string
    onTabChange: (id: string) => void
    /** The view filter, the word count and the format menu; null on the pages that are not for writing. */
    tools: ReactNode
    onBack: () => void
    onSettings: () => void
    onFocusMode: (() => void) | null
}

/** The chapter being read or written, as the bar above the manuscript names it. */
function readCurrentChapter() {
    return document.querySelector('[data-pt="context-bar"]')?.getAttribute('data-pt-chapter') || null
}

/** Words written today; null until the first answer. Asked for again each time the menu opens. */
function useTodayWords(novelId: string | undefined, wanted: boolean) {
    const [today, setToday] = useState<{ novelId: string; words: number } | null>(null)
    useEffect(() => {
        if (!novelId || !wanted) return
        let current = true
        novelReviewApi.get(novelId).then(
            (review) => {
                if (current) setToday({ novelId, words: review.todayWordCount })
            },
            // The menu does without the number.
            () => {},
        )
        return () => {
            current = false
        }
    }, [novelId, wanted])
    return today && today.novelId === novelId ? today.words : null
}

/** Stands in for the editor's header while a persona theme is on, and holds the command menu. */
export function PersonaEditorHeader({
    skin,
    novel,
    chapters,
    totalWords,
    tabs,
    activeTab,
    onTabChange,
    tools,
    onBack,
    onSettings,
    onFocusMode,
}: PersonaEditorHeaderProps) {
    const { EditorHeader } = SKINS[skin]
    const text = usePersonaText()
    const clock = useClock()
    const menuOpen = usePersonaStore((state) => state.menuOpen)
    const setMenuOpen = usePersonaStore((state) => state.setMenuOpen)
    const today = useTodayWords(novel?.id, menuOpen)

    const openMenu = useCallback(() => setMenuOpen(true), [setMenuOpen])
    const handleMenuClosed = useCallback(() => setMenuOpen(false), [setMenuOpen])

    // Leaving the editor with the menu open does not leave it open for the next book.
    useEffect(() => () => setMenuOpen(false), [setMenuOpen])

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== '/' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
            // Not over an open dialog.
            if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
            event.preventDefault()
            setMenuOpen(true)
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [setMenuOpen])

    const navTabs: NavItemModel[] = tabs.map((tab) => ({
        id: tab.id,
        // A tab this plugin does not know yet goes by its own name.
        word: NAV_WORDS[tab.id as NavId] ?? tab.label,
        label: tab.label,
        hint: text.nav[tab.id as NavId]?.hint ?? '',
        icon: tab.icon,
        active: tab.id === activeTab,
        onSelect: () => onTabChange(tab.id),
    }))

    const acts = useMemo(() => new Set(chapters.map((chapter) => chapter.actNumber)).size, [chapters])

    const figuresOf = (id: string): CommandMenuItem['figures'] => {
        const t = text.figures
        const count = (value: number) => value.toLocaleString()
        const signed = (value: number) => (value > 0 ? `+${count(value)}` : count(value))
        if (id === 'write') {
            const chapter = readCurrentChapter()
            return chapter ? [{ label: t.chapter, value: chapter }] : []
        }
        if (id === 'menu') {
            return [
                { label: t.acts, value: count(acts) },
                { label: t.chapters, value: count(chapters.length) },
            ]
        }
        if (id === 'review') {
            return [
                ...(today === null ? [] : [{ label: t.today, value: signed(today) }]),
                { label: t.total, value: count(totalWords) },
            ]
        }
        return []
    }

    const action = (id: 'settings' | 'style' | 'shelf', icon: ReactNode, onSelect: () => void): CommandMenuItem => ({
        id,
        word: NAV_WORDS[id],
        label: text.nav[id].label,
        hint: text.nav[id].hint,
        icon,
        active: false,
        onSelect,
        figures: [],
    })

    return (
        <>
            {/* A phone has its own header, and the menu button in it. */}
            <div className="hidden md:contents">
                <EditorHeader
                    novel={novel}
                    tabs={navTabs}
                    activeTab={activeTab}
                    clock={clock}
                    tools={tools}
                    menuOpen={menuOpen}
                    onOpenMenu={openMenu}
                    onBack={onBack}
                    onSettings={onSettings}
                    onFocusMode={onFocusMode}
                    text={{ menu: text.menu.open, ...text.header }}
                />
            </div>
            {menuOpen && (
                <PersonaCommandMenu
                    skin={skin}
                    novel={novel}
                    items={[
                        ...navTabs.map((tab) => ({ ...tab, figures: figuresOf(tab.id) })),
                        action('settings', <Settings className="h-4 w-4" />, onSettings),
                        action('style', <Palette className="h-4 w-4" />, () => usePersonaStore.getState().setChooserOpen(true)),
                        action('shelf', <ArrowLeftToLine className="h-4 w-4" />, onBack),
                    ]}
                    onClosed={handleMenuClosed}
                />
            )}
        </>
    )
}

/** Opens the command menu from the phone's header, where the big header is not. */
export function PersonaMenuButton() {
    const skin = usePersonaStore((state) => state.skin)
    const setMenuOpen = usePersonaStore((state) => state.setMenuOpen)
    const text = usePersonaText()
    if (!skin) return null
    const { Emblem } = SKINS[skin]
    return (
        <button
            type="button"
            className="pt-menu-button"
            aria-label={text.menu.title}
            onClick={() => setMenuOpen(true)}
        >
            <Emblem className="h-7 w-7" />
        </button>
    )
}
