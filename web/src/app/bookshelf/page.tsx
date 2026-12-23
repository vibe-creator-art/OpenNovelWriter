'use client'

import { useState, useEffect, useCallback, useRef, type ChangeEvent, type CSSProperties, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { actApi, Novel, novelApi, snippetApi, termsApi, chapterApi, uploadApi } from '@/lib/api'
import { useAuthStore } from '@/lib/store'
import { novelBookCover, useNovelBookStore, type CoverPlace } from '@/lib/novel-book'
import { useShelfPortalStore } from '@/lib/shelf-portal'
import { NovelCard } from '@/components/novel-card'
import { NovelFormDialog } from '@/components/novel-form-dialog'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { importNovelCrafterProject } from '@/lib/novelcrafter-import'
import {
    parseSillyTavernCard,
    buildSillyTavernImport,
    type ParsedTavernCard,
    type TavernMacroOptions,
} from '@/lib/sillytavern-import'
import { Plus, LogOut, BookOpen, Settings, ChevronDown, Import, Loader2, MoreHorizontal } from 'lucide-react'
import { SettingsDialog } from '@/components/settings-dialog'
import { TavernImportDialog } from '@/components/tavern-import-dialog'

/**
 * The shelf's books land one after another on the way in from the front pages, and take off one
 * after another on the way back out; past this many they go together.
 */
const LAST_STAGGERED_SLOT = 15

export default function BookshelfPage() {
    const router = useRouter()
    const { token, user, logout, isHydrated } = useAuthStore()
    const [novels, setNovels] = useState<Novel[]>([])
    const [loading, setLoading] = useState(true)
    const [formOpen, setFormOpen] = useState(false)
    const [editingNovel, setEditingNovel] = useState<Novel | null>(null)
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
    const [deletingNovel, setDeletingNovel] = useState<Novel | null>(null)
    const [importing, setImporting] = useState(false)
    const [importError, setImportError] = useState<string | null>(null)

    // Settings dialog state
    const [settingsOpen, setSettingsOpen] = useState(false)
    const importInputRef = useRef<HTMLInputElement | null>(null)
    const tavernImportInputRef = useRef<HTMLInputElement | null>(null)
    const [tavernCard, setTavernCard] = useState<ParsedTavernCard | null>(null)
    const [tavernDialogOpen, setTavernDialogOpen] = useState(false)
    const [tavernCardSeq, setTavernCardSeq] = useState(0)
    const directoryPickerProps: Record<string, string> = {
        webkitdirectory: '',
        directory: '',
    }

    // Translations
    const t = useTranslations('bookshelf')
    const tAuth = useTranslations('auth')
    const tCommon = useTranslations('common')
    const locale = useLocale()
    const defaultNovelLanguage = locale?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'

    useEffect(() => {
        // Wait for hydration, then redirect to login if no token
        if (isHydrated && !token) {
            router.replace('/login')
        }
    }, [token, isHydrated, router])

    const loadNovels = useCallback(async () => {
        try {
            const data = await novelApi.list()
            setNovels(data)
        } catch (error: unknown) {
            // If we get a 401 (Not authenticated), the token is invalid - logout and redirect
            if (error && typeof error === 'object' && 'status' in error && error.status === 401) {
                logout()
                router.replace('/login')
                return
            }
            // Only log non-auth errors
            console.error('Failed to load novels:', error)
        } finally {
            setLoading(false)
        }
    }, [logout, router])

    useEffect(() => {
        // Only load novels after the store has finished rehydrating
        // and we have a valid token
        if (isHydrated && token) {
            loadNovels()
        }
    }, [token, isHydrated, loadNovels])

    const handleCreate = async (data: { title: string; description?: string; category?: string; coverImage?: string; coverCrop?: string | null }) => {
        const novel = await novelApi.create({ ...data, language: defaultNovelLanguage })
        setNovels((prev) => [novel, ...prev])
    }

    const handleEdit = async (data: { title: string; description?: string; category?: string; coverImage?: string; coverCrop?: string | null }) => {
        if (!editingNovel) return
        const updated = await novelApi.update(editingNovel.id, data)
        setNovels((prev) => prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n)))
    }

    const handleDelete = async () => {
        if (!deletingNovel) return
        await novelApi.delete(deletingNovel.id)
        setNovels((prev) => prev.filter((n) => n.id !== deletingNovel.id))
        setDeleteConfirmOpen(false)
        setDeletingNovel(null)
    }

    // The way back out to the homepage (ShelfPortalLayer): the shelf's books fly into a light
    // at the window's centre, so each is told how far that is from it.
    const gridRef = useRef<HTMLDivElement | null>(null)
    const leaveShelf = (signOut: boolean) => {
        for (const slot of gridRef.current?.children ?? []) {
            const box = slot.getBoundingClientRect()
            const style = (slot as HTMLElement).style
            style.setProperty('--to-x', `${window.innerWidth / 2 - (box.left + box.width / 2)}px`)
            style.setProperty('--to-y', `${window.innerHeight / 2 - (box.top + box.height / 2)}px`)
        }
        useShelfPortalStore.getState().leave({ signOut })
    }

    // The account is signed out once the bookshelf is left behind.
    const handleLogout = () => leaveShelf(true)

    // A plain click on the name goes out through the portal; any other (a new tab) is the link's own.
    const handleHomeClick = (event: MouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        leaveShelf(false)
    }

    // NovelBookLayer opens the book from here and goes to the editor.
    const handleNovelOpen = (novel: Novel, cover: CoverPlace) => {
        useNovelBookStore.getState().startOpening(novelBookCover(novel), cover)
    }

    // A book closing out of the editor lands on its card (NovelCard says where). Once
    // the shelf has loaded without that novel, the book is told it has nowhere to land.
    const closingNovelId = useNovelBookStore((state) =>
        state.transition?.kind === 'closing' ? state.transition.novel.novelId : null,
    )
    useEffect(() => {
        if (loading || !closingNovelId) return
        if (!novels.some((novel) => novel.id === closingNovelId)) {
            useNovelBookStore.getState().setLanding(closingNovelId, 'none')
        }
    }, [loading, closingNovelId, novels])

    // On the way in from the front pages (ShelfPortalLayer) the page over the shelf clears once
    // the novels are here, and the shelf's books land while it does.
    const arriving = useShelfPortalStore((state) => state.passage?.direction === 'in' && state.passage.revealing)
    const leaving = useShelfPortalStore((state) => state.passage?.direction === 'out')
    useEffect(() => {
        if (!loading) useShelfPortalStore.getState().markReady('in')
    }, [loading])

    const openCreateDialog = () => {
        setEditingNovel(null)
        setFormOpen(true)
    }

    const handleImportNovelCrafter = () => {
        if (importing) return
        setImportError(null)
        if (importInputRef.current) {
            importInputRef.current.value = ''
            importInputRef.current.click()
        }
    }

    const handleImportInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length === 0) return

        setImporting(true)
        setImportError(null)

        let createdNovel: Novel | null = null

        try {
            const imported = await importNovelCrafterProject(files, {
                invalidProject: t('importErrors.invalidProject'),
                missingImportContent: t('importErrors.missingImportContent'),
            })

            const novel = await novelApi.create({
                title: imported.novelTitle,
                language: defaultNovelLanguage,
            })
            createdNovel = novel

            if (imported.authorName) {
                await novelApi.update(novel.id, { authorName: imported.authorName })
            }

            await termsApi.saveState(novel.id, imported.termState, null)
            await Promise.all(
                imported.snippets.map((snippet) =>
                    snippetApi.create(novel.id, {
                        title: snippet.title,
                        content: snippet.content,
                        pinned: snippet.pinned,
                    })
                )
            )
            await Promise.all(
                imported.manuscript.acts.map((act) =>
                    actApi.upsert(novel.id, {
                        number: act.number,
                        title: act.title,
                    })
                )
            )
            for (const chapter of imported.manuscript.chapters) {
                await chapterApi.create(novel.id, {
                    title: chapter.title,
                    actNumber: chapter.actNumber,
                    order: chapter.order,
                    content: chapter.content,
                    summary: chapter.summary,
                })
            }
            setNovels((prev) => [novel, ...prev])
        } catch (error) {
            if (createdNovel) {
                try {
                    await novelApi.delete(createdNovel.id)
                } catch (cleanupError) {
                    console.error('Failed to rollback imported novel:', cleanupError)
                }
            }
            console.error('Failed to import NovelCrafter project:', error)
            setImportError(error instanceof Error ? error.message : tCommon('operationFailed'))
        } finally {
            setImporting(false)
        }
    }

    const handleImportTavernCard = () => {
        if (importing) return
        setImportError(null)
        if (tavernImportInputRef.current) {
            tavernImportInputRef.current.value = ''
            tavernImportInputRef.current.click()
        }
    }

    const runTavernImport = async (card: ParsedTavernCard, options: TavernMacroOptions) => {
        setImporting(true)
        setImportError(null)

        let createdNovel: Novel | null = null

        try {
            const imported = buildSillyTavernImport(card, options, {
                firstChapterTitle: t('tavernImport.firstChapterTitle'),
                characterProfileTitle: t('tavernImport.characterProfileTitle'),
                descriptionLabel: t('tavernImport.descriptionLabel'),
                personalityLabel: t('tavernImport.personalityLabel'),
                scenarioLabel: t('tavernImport.scenarioLabel'),
                loreFallbackTitle: t('tavernImport.loreFallbackTitle'),
            })

            // The card image is the cover. Cover upload failures are non-fatal.
            let coverImage: string | undefined
            try {
                const uploaded = await uploadApi.image(card.coverFile)
                coverImage = uploaded.url
            } catch (coverError) {
                console.error('Failed to upload tavern card cover:', coverError)
            }

            const novel = await novelApi.create({
                title: imported.novelTitle,
                language: defaultNovelLanguage,
                coverImage,
            })
            createdNovel = novel

            if (imported.termState.entries.length > 0) {
                await termsApi.saveState(novel.id, imported.termState, null)
            }

            if (imported.snippet) {
                await snippetApi.create(novel.id, {
                    title: imported.snippet.title,
                    content: imported.snippet.content,
                    pinned: true,
                })
            }

            await chapterApi.create(novel.id, {
                title: imported.firstChapter.title,
                actNumber: 1,
                order: 1,
                content: imported.firstChapter.contentHtml,
            })

            setNovels((prev) => [novel, ...prev])
        } catch (error) {
            if (createdNovel) {
                try {
                    await novelApi.delete(createdNovel.id)
                } catch (cleanupError) {
                    console.error('Failed to rollback imported tavern novel:', cleanupError)
                }
            }
            console.error('Failed to import tavern card:', error)
            setImportError(error instanceof Error ? error.message : tCommon('operationFailed'))
        } finally {
            setImporting(false)
        }
    }

    const handleTavernInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return

        setImportError(null)

        let card: ParsedTavernCard
        try {
            card = await parseSillyTavernCard(file, {
                invalidCard: t('importErrors.invalidTavernCard'),
            })
        } catch (error) {
            console.error('Failed to parse tavern card:', error)
            setImportError(error instanceof Error ? error.message : tCommon('operationFailed'))
            return
        }

        if (card.hasCharMacro || card.hasUserMacro) {
            setTavernCard(card)
            setTavernCardSeq((seq) => seq + 1)
            setTavernDialogOpen(true)
            return
        }

        await runTavernImport(card, { char: 'keep', user: 'keep' })
    }

    const handleTavernDialogConfirm = async (options: TavernMacroOptions) => {
        const card = tavernCard
        setTavernDialogOpen(false)
        setTavernCard(null)
        if (card) {
            await runTavernImport(card, options)
        }
    }

    const renderPrimaryActions = () => (
        <div className="flex items-center gap-3">
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button variant="outline" disabled={importing}>
                        {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Import className="h-4 w-4 mr-2" />}
                        {importing ? t('importing') : t('importNovel')}
                        <ChevronDown className="h-4 w-4 ml-2" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={handleImportNovelCrafter} disabled={importing}>
                        {t('importOptions.fromNovelCrafter')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={handleImportTavernCard} disabled={importing}>
                        {t('importOptions.fromTavernCard')}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>

            <Button onClick={openCreateDialog}>
                <Plus className="h-4 w-4 mr-2" />
                {t('createNovel')}
            </Button>
        </div>
    )

    if (!isHydrated || !token) {
        return (
            <div className="min-h-dvh flex items-center justify-center">
                <div className="text-lg">{tCommon('loading')}</div>
            </div>
        )
    }

    return (
        <div
            className="onw-shelf min-h-dvh bg-background"
            data-arriving={arriving ? '' : undefined}
            data-leaving={leaving ? '' : undefined}
        >
            {/* Header */}
            <header className="onw-shelf-header border-b bg-card sticky top-0 z-10">
                <div className="container mx-auto flex items-center justify-between gap-2 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] md:py-4">
                    <Link href="/" className="flex min-w-0 items-center gap-2" onClick={handleHomeClick}>
                        <BookOpen className="h-6 w-6 shrink-0 text-primary" />
                        <h1 className="truncate text-lg font-bold md:text-xl">OpenNovelWriter</h1>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1 md:gap-4">
                        <span className="hidden text-sm text-muted-foreground md:inline">
                            {t('welcome', { username: user?.username ?? '' })}
                        </span>
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 md:h-9 md:w-9"
                            onClick={() => setSettingsOpen(true)}
                        >
                            <Settings className="h-4 w-4" />
                            <span className="sr-only">{t('settings')}</span>
                        </Button>
                        <Button variant="ghost" size="sm" className="hidden md:inline-flex" onClick={handleLogout}>
                            <LogOut className="h-4 w-4 mr-2" />
                            {tAuth('logout')}
                        </Button>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-11 w-11 md:hidden"
                                    aria-label={t('more')}
                                >
                                    <MoreHorizontal className="h-5 w-5" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-48">
                                <DropdownMenuItem
                                    className="min-h-11"
                                    disabled={importing}
                                    onSelect={handleImportTavernCard}
                                >
                                    <Import className="h-4 w-4" />
                                    {importing ? t('importing') : t('importOptions.fromTavernCard')}
                                </DropdownMenuItem>
                                <DropdownMenuItem className="min-h-11" disabled>
                                    {t('importOptions.fromNovelCrafterUnavailable')}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="min-h-11" onSelect={handleLogout}>
                                    <LogOut className="h-4 w-4" />
                                    {tAuth('logout')}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <main className="container mx-auto px-4 py-6 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:py-8 md:pb-8">
                <div className="onw-shelf-rise mb-4 flex items-center justify-between md:mb-8">
                    <h2 className="text-xl font-bold md:text-2xl">{t('title')}</h2>
                    <div className="hidden md:block">{renderPrimaryActions()}</div>
                </div>

                <input
                    ref={importInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleImportInputChange}
                    {...directoryPickerProps}
                />

                <input
                    ref={tavernImportInputRef}
                    type="file"
                    accept="image/png"
                    className="hidden"
                    onChange={handleTavernInputChange}
                />

                {importError && (
                    <div className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                        {importError}
                    </div>
                )}

                {loading ? (
                    <div className="onw-shelf-rise text-center py-12 text-muted-foreground">
                        {tCommon('loading')}
                    </div>
                ) : novels.length === 0 ? (
                    <div className="onw-shelf-rise text-center py-12">
                        <BookOpen className="h-16 w-16 mx-auto text-muted-foreground/50 mb-4" />
                        <p className="text-muted-foreground mb-4">
                            {t('empty')}
                        </p>
                        <div className="hidden justify-center md:flex">{renderPrimaryActions()}</div>
                        <Button className="h-11 md:hidden" onClick={openCreateDialog}>
                            <Plus className="h-4 w-4 mr-2" />
                            {t('createNovel')}
                        </Button>
                    </div>
                ) : (
                    <div ref={gridRef} className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
                        {novels.map((novel, index) => (
                            <div
                                key={novel.id}
                                className="onw-shelf-slot grid"
                                style={{ '--slot': Math.min(index, LAST_STAGGERED_SLOT) } as CSSProperties}
                            >
                                <NovelCard
                                    novel={novel}
                                    onOpen={handleNovelOpen}
                                    onEdit={(n) => {
                                        setEditingNovel(n)
                                        setFormOpen(true)
                                    }}
                                    onDelete={(n) => {
                                        setDeletingNovel(n)
                                        setDeleteConfirmOpen(true)
                                    }}
                                />
                            </div>
                        ))}
                    </div>
                )}
            </main>

            {/* Novel Form Dialog */}
            <NovelFormDialog
                open={formOpen}
                onOpenChange={setFormOpen}
                novel={editingNovel}
                onSubmit={editingNovel ? handleEdit : handleCreate}
            />

            {/* Delete Confirmation Dialog */}
            <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('deleteConfirm.title')}</DialogTitle>
                        <DialogDescription>
                            {t('deleteConfirm.description', { title: deletingNovel?.title ?? '' })}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)}>
                            {tCommon('cancel')}
                        </Button>
                        <Button variant="destructive" onClick={handleDelete}>
                            {tCommon('delete')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Button
                type="button"
                size="icon"
                className="onw-shelf-fab fixed z-40 h-14 w-14 rounded-full shadow-lg md:hidden right-[max(1rem,env(safe-area-inset-right,0px))] bottom-[max(1rem,env(safe-area-inset-bottom,0px))]"
                onClick={openCreateDialog}
                aria-label={t('createNovel')}
            >
                <Plus className="h-6 w-6" />
            </Button>

            {/* Settings Dialog */}
            <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

            {/* Tavern card macro options */}
            <TavernImportDialog
                key={tavernCardSeq}
                open={tavernDialogOpen}
                cardName={tavernCard?.data.name?.trim() || ''}
                hasCharMacro={Boolean(tavernCard?.hasCharMacro)}
                hasUserMacro={Boolean(tavernCard?.hasUserMacro)}
                onConfirm={handleTavernDialogConfirm}
                onOpenChange={(open) => {
                    if (!open) {
                        setTavernDialogOpen(false)
                        setTavernCard(null)
                    }
                }}
            />
        </div>
    )
}
