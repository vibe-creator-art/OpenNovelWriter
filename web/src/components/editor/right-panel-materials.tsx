'use client'

import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { FolderOpen, Loader2, Search, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { MaterialReader, type MaterialReaderTarget } from '@/components/editor/material-reader'
import { enqueueMaterialImports, onMaterialImported, useMaterialImportStore } from '@/components/editor/materials-import'
import { MaterialImportRows } from '@/components/editor/materials-import-rows'
import { MaterialList } from '@/components/editor/materials-list'
import { MaterialSearchResults } from '@/components/editor/materials-search-results'
import { PanelEmpty, PanelLoading, PanelScroll, PanelToolbar } from '@/components/editor/panel-list'
import { useSearchQuery } from '@/hooks/use-search-query'
import { materialApi } from '@/lib/api'
import {
    MATERIAL_FILE_FORMATS,
    MATERIAL_SEARCH_QUERY_MAX_LENGTH,
    type MaterialListItem,
    type NovelMaterialSearchResult,
} from '@/lib/materials'

// Mobile pickers grey out files by type rather than by name, so the types are named too.
const FILE_ACCEPT = [...Object.keys(MATERIAL_FILE_FORMATS), 'text/plain', 'text/markdown'].join(',')

interface RightPanelMaterialsProps {
    novelId?: string
}

/** One finished search. `result` is null when the search failed. */
interface SearchState {
    novelId: string
    query: string
    attempt: number
    result: NovelMaterialSearchResult | null
}

function carriesFiles(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes('Files')
}

export function RightPanelMaterials({ novelId }: RightPanelMaterialsProps) {
    const t = useTranslations('editor')

    // Null until the list has loaded.
    const [materials, setMaterials] = useState<MaterialListItem[] | null>(null)
    const [listError, setListError] = useState(false)
    const [listAttempt, setListAttempt] = useState(0)
    const [listNovelId, setListNovelId] = useState(novelId)

    const [pendingDelete, setPendingDelete] = useState<MaterialListItem | null>(null)

    const search = useSearchQuery()
    const query = search.query
    const [searchAttempt, setSearchAttempt] = useState(0)
    const [searchState, setSearchState] = useState<SearchState | null>(null)
    const searchInputRef = useRef<HTMLInputElement>(null)

    // The open material's id is kept in the shared store, per novel, so it survives this tab
    // unmounting when the author switches tabs and comes back.
    const materialsOpenId = useInfoPanelStore((s) => s.materialsOpenId)
    const setMaterialsOpenId = useInfoPanelStore((s) => s.setMaterialsOpenId)
    const openId = novelId ? (materialsOpenId[novelId] ?? null) : null
    // Set only when a search hit opened the material.
    const [readerTarget, setReaderTarget] = useState<{ materialId: string; target: MaterialReaderTarget } | null>(null)

    const importItems = useMaterialImportStore((s) => s.items)
    const novelImports = useMemo(() => importItems.filter((item) => item.novelId === novelId), [importItems, novelId])

    const fileInputRef = useRef<HTMLInputElement>(null)
    const dragDepthRef = useRef(0)
    const [dragActive, setDragActive] = useState(false)

    if (listNovelId !== novelId) {
        setListNovelId(novelId)
        setMaterials(null)
        setListError(false)
        setSearchState(null)
    }
    if (!query && searchState) setSearchState(null)

    useEffect(() => {
        if (!novelId) return
        let cancelled = false
        materialApi.list(novelId).then(
            (items) => {
                if (cancelled) return
                setMaterials(items)
                setListError(false)
            },
            (error) => {
                if (cancelled) return
                console.error('Failed to load materials:', error)
                setListError(true)
            }
        )
        return () => {
            cancelled = true
        }
    }, [novelId, listAttempt])

    const reloadList = useCallback(() => setListAttempt((n) => n + 1), [])

    useEffect(() => {
        if (!novelId) return
        return onMaterialImported((material, importNovelId) => {
            if (importNovelId !== novelId) return
            setMaterials((prev) => (prev === null || prev.some((m) => m.id === material.id) ? prev : [...prev, material]))
        })
    }, [novelId])

    useEffect(() => {
        if (!novelId || !query) return
        const controller = new AbortController()
        materialApi.searchNovel(novelId, query, controller.signal).then(
            (result) => {
                if (!controller.signal.aborted) setSearchState({ novelId, query, attempt: searchAttempt, result })
            },
            (error) => {
                if (controller.signal.aborted) return
                console.error('Failed to search materials:', error)
                setSearchState({ novelId, query, attempt: searchAttempt, result: null })
            }
        )
        return () => controller.abort()
    }, [novelId, query, searchAttempt])

    const openMaterial = useCallback(
        (materialId: string, target: MaterialReaderTarget | null = null) => {
            if (!novelId) return
            setReaderTarget(target ? { materialId, target } : null)
            setMaterialsOpenId(novelId, materialId)
        },
        [novelId, setMaterialsOpenId]
    )

    const closeReader = useCallback(() => {
        setReaderTarget(null)
        if (novelId) setMaterialsOpenId(novelId, null)
    }, [novelId, setMaterialsOpenId])

    const handleMissing = useCallback(() => {
        closeReader()
        reloadList()
        if (query) setSearchAttempt((n) => n + 1)
    }, [closeReader, reloadList, query])

    const importFiles = useCallback(
        (files: File[]) => {
            if (novelId) enqueueMaterialImports(novelId, files)
        },
        [novelId]
    )

    // The list shows the change at once, then what the server kept of it (it tidies spaces and cuts
    // what is too long), and is loaded again if the server does not take it.
    const saveMaterial = async (id: string, change: { name: string } | { note: string }) => {
        setMaterials((prev) => prev?.map((m) => (m.id === id ? { ...m, ...change } : m)) ?? prev)
        try {
            const saved = await materialApi.update(id, change)
            // Only the field that was changed: another one may have been edited since.
            const kept = 'name' in change ? { name: saved.name } : { note: saved.note }
            setMaterials((prev) => prev?.map((m) => (m.id === id ? { ...m, ...kept } : m)) ?? prev)
        } catch (error) {
            console.error('Failed to save material:', error)
            reloadList()
        }
    }

    const updateReadOffset = (id: string, readOffset: number) => {
        setMaterials((prev) => prev?.map((m) => (m.id === id ? { ...m, readOffset } : m)) ?? prev)
    }

    const confirmDelete = async () => {
        if (!pendingDelete) return
        const id = pendingDelete.id
        setPendingDelete(null)
        setMaterials((prev) => prev?.filter((m) => m.id !== id) ?? prev)
        try {
            await materialApi.delete(id)
        } catch (error) {
            console.error('Failed to delete material:', error)
            reloadList()
        }
    }

    const clearSearch = () => {
        search.setValue('')
        searchInputRef.current?.focus()
    }

    const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        dragDepthRef.current += 1
        setDragActive(true)
    }

    const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
    }

    const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
        if (!carriesFiles(event)) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setDragActive(false)
    }

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        dragDepthRef.current = 0
        setDragActive(false)
        importFiles(Array.from(event.dataTransfer.files))
    }

    if (!novelId) {
        return <PanelEmpty description={t('infoPanel.materials.noNovel')} />
    }

    if (openId) {
        return (
            <MaterialReader
                key={openId}
                materialId={openId}
                novelId={novelId}
                initialTarget={readerTarget?.materialId === openId ? readerTarget.target : null}
                onBack={closeReader}
                onMissing={handleMissing}
                onReadOffsetChange={(readOffset) => updateReadOffset(openId, readOffset)}
            />
        )
    }

    const current = searchState && searchState.novelId === novelId ? searchState : null
    const searchLoading = Boolean(query) && (current?.query !== query || current.attempt !== searchAttempt)
    const searchResult = current?.result ?? null

    let content
    if (query) {
        if (!searchLoading && current && !current.result) {
            content = (
                <PanelEmpty
                    description={<span className="text-destructive">{t('infoPanel.materials.search.error')}</span>}
                    action={
                        <Button type="button" variant="outline" size="sm" onClick={() => setSearchAttempt((n) => n + 1)}>
                            {t('infoPanel.materials.retry')}
                        </Button>
                    }
                />
            )
        } else if (searchResult && searchResult.materials.length > 0) {
            content = (
                <MaterialSearchResults
                    result={searchResult}
                    stale={searchLoading}
                    onOpen={(materialId, target) => openMaterial(materialId, target)}
                />
            )
        } else if (searchResult && !searchLoading) {
            content = <PanelEmpty description={t('infoPanel.materials.search.noMatch', { query: searchResult.query })} />
        } else {
            content = <PanelLoading label={t('infoPanel.materials.search.searching')} />
        }
    } else if (materials === null) {
        content = listError ? (
            <PanelEmpty
                description={<span className="text-destructive">{t('infoPanel.materials.loadError')}</span>}
                action={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            setListError(false)
                            reloadList()
                        }}
                    >
                        {t('infoPanel.materials.retry')}
                    </Button>
                }
            />
        ) : (
            <PanelLoading label={t('infoPanel.materials.loading')} />
        )
    } else if (materials.length === 0) {
        content =
            novelImports.length > 0 ? null : (
                <PanelEmpty
                    icon={<FolderOpen />}
                    title={t('infoPanel.materials.emptyTitle')}
                    description={t('infoPanel.materials.empty')}
                    action={
                        <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => fileInputRef.current?.click()}>
                            <Upload className="h-3.5 w-3.5" />
                            {t('infoPanel.materials.importLabel')}
                        </Button>
                    }
                />
            )
    } else {
        content = (
            <>
                {listError && (
                    <div className="px-2 pb-1 text-xs text-destructive">{t('infoPanel.materials.loadError')}</div>
                )}
                <MaterialList
                    materials={materials}
                    onOpen={(material) => openMaterial(material.id)}
                    onRename={(material, name) => void saveMaterial(material.id, { name })}
                    onNoteChange={(material, note) => void saveMaterial(material.id, { note })}
                    onDelete={setPendingDelete}
                />
            </>
        )
    }

    return (
        <div
            className="relative flex h-full min-h-0 flex-col"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                multiple
                className="hidden"
                onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                    // Lets the same file be picked again later.
                    event.target.value = ''
                    importFiles(files)
                }}
            />

            <PanelToolbar>
                <div className="relative min-w-0 flex-1">
                    {searchLoading ? (
                        <Loader2 className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                    ) : (
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    )}
                    <Input
                        ref={searchInputRef}
                        {...search.inputProps}
                        maxLength={MATERIAL_SEARCH_QUERY_MAX_LENGTH}
                        placeholder={t('infoPanel.materials.search.placeholder')}
                        aria-label={t('infoPanel.materials.search.placeholder')}
                        className={cn('h-8 pl-8 text-sm', search.value && 'pr-8')}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape' && search.value && !event.nativeEvent.isComposing) {
                                event.preventDefault()
                                search.setValue('')
                            }
                        }}
                    />
                    {search.value && (
                        <button
                            type="button"
                            className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                            title={t('infoPanel.materials.search.clear')}
                            aria-label={t('infoPanel.materials.search.clear')}
                            onClick={clearSearch}
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    )}
                </div>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0 gap-1"
                    onClick={() => fileInputRef.current?.click()}
                >
                    <Upload className="h-3.5 w-3.5" />
                    {t('infoPanel.materials.importLabel')}
                </Button>
            </PanelToolbar>

            <PanelScroll>
                <MaterialImportRows items={novelImports} />
                {content}
            </PanelScroll>

            {dragActive && (
                <div className="pointer-events-none absolute inset-1 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-ss-accent bg-background/95 px-6 text-center backdrop-blur-sm">
                    <div className="flex flex-col items-center gap-2 text-ss-accent-text">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ss-accent-soft">
                            <Upload className="h-5 w-5" />
                        </span>
                        <div className="text-sm font-medium">{t('infoPanel.materials.import.dropTitle')}</div>
                        <div className="text-xs text-muted-foreground">{t('infoPanel.materials.import.dropDescription')}</div>
                    </div>
                </div>
            )}

            <AlertDialog open={pendingDelete !== null} onOpenChange={(open) => !open && setPendingDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('infoPanel.materials.deleteConfirmTitle')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('infoPanel.materials.deleteConfirmDescription', { name: pendingDelete?.name ?? '' })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('infoPanel.materials.cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => void confirmDelete()}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {t('infoPanel.materials.delete')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
