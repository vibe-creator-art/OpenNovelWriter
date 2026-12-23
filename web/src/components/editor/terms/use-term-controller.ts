import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { closingSave } from '@/components/editor/library/draft-saver'
import { useDraftSaver } from '@/components/editor/library/use-draft-saver'
import { keepCaret } from '@/components/editor/terms/keep-caret'
import { mergeTermState, type TermState } from '@/components/editor/terms/merge-term-state'
import type {
    AnchorRect,
    CustomCategoryIcon,
    CustomTermCategory,
    StoredTerms,
    TermCategory,
    TermCategoryId,
    TermEntry,
    TermEntrySortBy,
    TermEntryRelation,
    TermEntryRelationDirection,
} from '@/components/editor/terms/types'
import type { CategoryNameError } from '@/components/editor/terms/term-categories-dialog'
import { getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import { TERM_GALLERY_UPDATED_EVENT, useTermEntriesStore } from '@/components/editor/terms/term-entries-store'
import {
    createId,
    getAnchorRect,
    normalizeCategoryName,
    normalizeTagKey,
    safeParseTerms,
} from '@/components/editor/terms/utils'
import { ApiError, termsApi, type NovelTermsStateResponse } from '@/lib/api'
import { NOVEL_REFRESH_REQUESTED_EVENT } from '@/lib/novel-refresh-events'
import type { TermEntryPanelTab } from '@/components/editor/terms/term-entry-events'
import { useAuthStore } from '@/lib/store'
import { recordRevisionHistory } from '@/lib/revision-history'
import { normalizeTermTitleKey } from '@/lib/term-state'

type UseTermControllerParams = {
    novelId?: string
    locale?: string
    defaultCategoryLabels: {
        characters: string
        locations: string
        items: string
        lore: string
    }
    createErrorLabels: {
        duplicateTitle: string
    }
}

type TermEntryFilters = {
    hasRelations: boolean
    hasNotes: boolean
    hasDescription: boolean
    hasThumbnail: boolean
    hasTags: boolean
    alwaysInclude: boolean
    neverInclude: boolean
    tagKeys: string[]
    typeCategoryIds: TermCategoryId[]
}

const DEFAULT_TERM_ENTRY_FILTERS: TermEntryFilters = {
    hasRelations: false,
    hasNotes: false,
    hasDescription: false,
    hasThumbnail: false,
    hasTags: false,
    alwaysInclude: false,
    neverInclude: false,
    tagKeys: [],
    typeCategoryIds: [],
}

function readTerms(stored: StoredTerms | null): TermState {
    const parsed = safeParseTerms(stored) ?? { entries: [] }
    return {
        entries: parsed.entries,
        expandedCategoryIds: new Set<TermCategoryId>(parsed.expandedCategoryIds ?? ['characters']),
        customCategories: parsed.customCategories ?? [],
        sortBy: parsed.sortBy ?? 'name',
    }
}

const toStoredTerms = (state: TermState): StoredTerms => ({ ...state, expandedCategoryIds: Array.from(state.expandedCategoryIds) })

/** The terms as they are on the server, when a save was refused because they are not the ones it started from. */
function changedTerms(error: unknown) {
    const data = error instanceof ApiError ? error.data as (NovelTermsStateResponse & { code?: string }) | undefined : undefined
    return data?.code === 'TERMS_CHANGED' ? data : null
}

export function useTermController({
    novelId,
    locale,
    defaultCategoryLabels,
    createErrorLabels,
}: UseTermControllerParams) {
    const token = useAuthStore((s) => s.token)
    const isHydrated = useAuthStore((s) => s.isHydrated)
    const rootRef = useRef<HTMLDivElement | null>(null)
    const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null)
    const [loadStatus, setLoadStatus] = useState<'loading' | 'loaded' | 'error'>('loading')

    const setMentionEntries = useTermEntriesStore((s) => s.setEntries)
    const setMentionEntriesStatus = useTermEntriesStore((s) => s.setStatus)
    const setMentionMeta = useTermEntriesStore((s) => s.setMeta)

    const [termState, setShownTermState] = useState<TermState>(() => {
        return {
            entries: [] as TermEntry[],
            expandedCategoryIds: new Set<TermCategoryId>(),
            customCategories: [] as CustomTermCategory[],
            sortBy: 'name',
        }
    })
    const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null)
    const latestTermStateRef = useRef(termState)
    /** What the server has, as far as this page knows. Null until the terms were loaded. */
    const savedRef = useRef<{ state: TermState; updatedAt: string | null } | null>(null)
    /** What was sent since and got no answer: the server may have stored any of it. */
    const unansweredRef = useRef<TermState[]>([])

    /** Takes in what the server has now, and puts on top of it what was changed here and is not saved yet. */
    const takeTerms = useCallback((response: NovelTermsStateResponse) => {
        const { updatedAt } = response
        const stored = JSON.stringify(response.state)
        let state = readTerms(response.state)
        let next = state
        if (savedRef.current) {
            // Terms this page sent itself are not a change from elsewhere, though it did not hear of them.
            const base = unansweredRef.current.find((sent) => JSON.stringify(toStoredTerms(sent)) === stored) ?? savedRef.current.state
            // How the list is shown is up to each window.
            state = { ...state, expandedCategoryIds: base.expandedCategoryIds, sortBy: base.sortBy }
            next = mergeTermState(base, latestTermStateRef.current, state)
        }
        savedRef.current = { state, updatedAt }
        unansweredRef.current = []
        latestTermStateRef.current = next
        // At once: a key pressed before the merged text is in the editor would write over it.
        keepCaret(() => flushSync(() => setShownTermState(next)))
    }, [])

    const saveTerms = async (novelId: string) => {
        for (;;) {
            const latest = latestTermStateRef.current
            // Terms that could not be loaded are never saved: that would replace all of them.
            if (!savedRef.current || latest === savedRef.current.state) return true
            try {
                const { updatedAt } = await termsApi.saveState(novelId, toStoredTerms(latest), savedRef.current.updatedAt)
                savedRef.current = { state: latest, updatedAt }
                unansweredRef.current = []
                // After an Agent's write the other readers load the terms too, maybe from before this save.
                setMentionEntries(novelId, latestTermStateRef.current.entries)
                return true
            } catch (error) {
                const changed = changedTerms(error)
                if (changed) {
                    // An Agent, or the author in another window, was faster: saved again on top of that.
                    takeTerms(changed)
                    continue
                }
                console.error('Failed to save terms to server:', error)
                if (!(error instanceof ApiError) || error.status >= 500) unansweredRef.current.push(latest)
                return false
            }
        }
    }
    const draftSaver = useDraftSaver(() => {
        if (!novelId || !savedRef.current || latestTermStateRef.current === savedRef.current.state) return null
        return saveTerms(novelId)
    })

    const setTermState = useCallback((change: (prev: TermState) => TermState) => {
        latestTermStateRef.current = change(latestTermStateRef.current)
        setShownTermState(latestTermStateRef.current)
        draftSaver.schedule(1200)
    }, [draftSaver])

    const [searchQuery, setSearchQuery] = useState('')
    const normalizedQuery = searchQuery.trim().toLowerCase()
    const isSearching = normalizedQuery.length > 0

    const [filters, setFilters] = useState<TermEntryFilters>(() => DEFAULT_TERM_ENTRY_FILTERS)
    const filterActiveCount = useMemo(() => {
        return (
            (filters.hasRelations ? 1 : 0) +
            (filters.hasNotes ? 1 : 0) +
            (filters.hasDescription ? 1 : 0) +
            (filters.hasThumbnail ? 1 : 0) +
            (filters.hasTags ? 1 : 0) +
            (filters.alwaysInclude ? 1 : 0) +
            (filters.neverInclude ? 1 : 0) +
            filters.tagKeys.length +
            filters.typeCategoryIds.length
        )
    }, [filters])
    const isFiltering = filterActiveCount > 0

    const [createOpen, setCreateOpen] = useState(false)
    const [createTitle, setCreateTitle] = useState('')
    const [createSubtitle, setCreateSubtitle] = useState('')
    const [createCategoryId, setCreateCategoryId] = useState<TermCategoryId>('characters')
    const [createError, setCreateError] = useState<string | null>(null)

    const [customCategoriesOpen, setCustomCategoriesOpen] = useState(false)
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
    const [deleteTargetEntryId, setDeleteTargetEntryId] = useState<string | null>(null)

    const [panelInitialTab, setPanelInitialTab] = useState<TermEntryPanelTab>('details')

    const nameCollator = useMemo(
        () =>
            new Intl.Collator(locale ? [locale, 'zh-Hans', 'zh', 'en'] : undefined, {
                numeric: true,
                sensitivity: 'base',
            }),
        [locale]
    )

    const isLatinLeading = (value: string) => /^[A-Za-z0-9]/.test(value.trim())

    const defaultCategories = useMemo(
        () =>
            [
                {
                    id: 'characters' as const,
                    label: defaultCategoryLabels.characters,
                    icon: { type: 'lucide' as const, name: 'user-round' },
                },
                {
                    id: 'locations' as const,
                    label: defaultCategoryLabels.locations,
                    icon: { type: 'lucide' as const, name: 'map-pin' },
                },
                {
                    id: 'items' as const,
                    label: defaultCategoryLabels.items,
                    icon: { type: 'lucide' as const, name: 'shapes' },
                },
                {
                    id: 'lore' as const,
                    label: defaultCategoryLabels.lore,
                    icon: { type: 'lucide' as const, name: 'book-text' },
                },
            ] as const,
        [defaultCategoryLabels.characters, defaultCategoryLabels.items, defaultCategoryLabels.locations, defaultCategoryLabels.lore]
    )

    const categories = useMemo(() => {
        const custom = (termState.customCategories as CustomTermCategory[]).map((c) => ({
            id: c.id as TermCategoryId,
            label: c.label,
            icon: (c.icon ?? ({ type: 'lucide', name: 'shapes' } as const)) as CustomCategoryIcon,
        }))

        return [...defaultCategories, ...custom]
    }, [defaultCategories, termState.customCategories])

    const categoryById = useMemo(() => {
        const map = new Map<TermCategoryId, TermCategory>()
        for (const c of categories) map.set(c.id, c)
        return map
    }, [categories])

    useLayoutEffect(() => {
        const root = rootRef.current
        const aside = root?.closest('aside') as HTMLElement | null
        if (!aside) return

        const update = () => setAnchorRect(getAnchorRect(aside))
        update()

        const ro = new ResizeObserver(update)
        ro.observe(aside)
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)

        return () => {
            ro.disconnect()
            window.removeEventListener('resize', update)
            window.removeEventListener('scroll', update, true)
        }
    }, [])

    useEffect(() => {
        if (!novelId) return
        if (!isHydrated || !token) return

        let canceled = false
        // A reading that has not begun yet also serves whoever asks for one now.
        let waiting = false

        const load = async () => {
            if (waiting) return
            waiting = true
            // What was typed just before the editor was left may still be on its way to the server.
            await closingSave()
            await draftSaver.reload(async () => {
                waiting = false
                if (canceled) return
                try {
                    const known = savedRef.current
                    const response = await termsApi.getState(novelId, known?.updatedAt)
                    // Also when the editor was left meanwhile: what was typed is then saved on top of this.
                    if (!known || response.updatedAt !== known.updatedAt) takeTerms(response)
                    setLoadStatus('loaded')
                } catch (error) {
                    console.error('Failed to load terms from server:', error)
                    setLoadStatus((current) => current === 'loaded' ? current : 'error')
                }
            })
        }

        void load()

        // An Agent's tools and an import into a gallery write on the server, which this page is told of.
        const handleServerWrite = (event: Event) => {
            if ((event as CustomEvent<{ novelId?: string } | undefined>).detail?.novelId === novelId) void load()
        }
        // The author may go on in another window or on another device: what was typed here is saved
        // for it at once, and what was written there is read on coming back.
        const handleLeave = () => void draftSaver.flush()
        const handleReturn = () => void load()
        const handleVisibility = () => (document.visibilityState === 'hidden' ? handleLeave() : handleReturn())

        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handleServerWrite)
        window.addEventListener(TERM_GALLERY_UPDATED_EVENT, handleServerWrite)
        window.addEventListener('blur', handleLeave)
        window.addEventListener('focus', handleReturn)
        document.addEventListener('visibilitychange', handleVisibility)

        return () => {
            canceled = true
            window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handleServerWrite)
            window.removeEventListener(TERM_GALLERY_UPDATED_EVENT, handleServerWrite)
            window.removeEventListener('blur', handleLeave)
            window.removeEventListener('focus', handleReturn)
            document.removeEventListener('visibilitychange', handleVisibility)
        }
    }, [draftSaver, isHydrated, novelId, takeTerms, token])

    useEffect(() => {
        if (!novelId || loadStatus !== 'loaded') return
        setMentionEntries(novelId, termState.entries)
        setMentionEntriesStatus(novelId, 'loaded')
    }, [loadStatus, novelId, setMentionEntries, setMentionEntriesStatus, termState.entries])

    useEffect(() => {
        if (!novelId) return
        setMentionMeta(novelId, { customCategories: termState.customCategories })
    }, [novelId, setMentionMeta, termState.customCategories])

    const entriesByCategory = useMemo(() => {
        const byCategory: Record<string, TermEntry[]> = {}
        for (const c of categories) byCategory[c.id] = []

        const visibleEntries = termState.entries.filter((entry) => !entry.archived)

        const selectedTagKeySet = new Set(filters.tagKeys)
        const selectedTypeIdSet = new Set(filters.typeCategoryIds)

        const matchesSearch = (entry: TermEntry) => {
            if (!isSearching) return true
            const q = normalizedQuery
            const title = entry.title.toLowerCase()
            if (title.includes(q)) return true
            const subtitle = (entry.subtitle ?? '').toLowerCase()
            if (subtitle.includes(q)) return true
            const aliases = (entry.aliases ?? '').toLowerCase()
            if (aliases.includes(q)) return true
            const description = (entry.description ?? '').toLowerCase()
            if (description.includes(q)) return true
            return false
        }

        const matchesFilters = (entry: TermEntry) => {
            if (!isFiltering) return true
            if (filters.hasRelations && (entry.relations ?? []).length === 0) return false
            if (filters.hasNotes && !(entry.researchNotes ?? '').trim()) return false
            if (filters.hasDescription && !(entry.description ?? '').trim()) return false
            if (filters.hasThumbnail && !entry.avatar) return false
            if (filters.hasTags && (entry.tags ?? []).length === 0) return false
            if (filters.alwaysInclude && (entry.aiContextPolicy ?? 'detected') !== 'always') return false
            if (filters.neverInclude && (entry.aiContextPolicy ?? 'detected') !== 'never') return false

            if (selectedTagKeySet.size > 0) {
                const entryTags = entry.tags ?? []
                const matchesTag = entryTags.some((tag) => selectedTagKeySet.has(normalizeTagKey(tag)))
                if (!matchesTag) return false
            }

            if (selectedTypeIdSet.size > 0 && !selectedTypeIdSet.has(entry.categoryId)) return false

            return true
        }

        const source = visibleEntries.filter((entry) => matchesSearch(entry) && matchesFilters(entry))

        for (const entry of source) {
            const key = entry.categoryId
            if (!byCategory[key]) byCategory[key] = []
            byCategory[key].push(entry)
        }

        const tagCount = (entry: TermEntry) => {
            const tags = entry.tags ?? []
            if (tags.length === 0) return 0
            const unique = new Set(tags.map((tag) => normalizeTagKey(tag)))
            return unique.size
        }

        const policyRank = (entry: TermEntry) => {
            const policy = entry.aiContextPolicy ?? 'detected'
            if (policy === 'always') return 0
            if (policy === 'never') return 2
            return 1
        }

        const hasNonBlackColor = (entry: TermEntry) => getTermEntryColorId(entry.color) !== 'black'

        const compareName = (a: TermEntry, b: TermEntry) => {
            const aTitle = a.title ?? ''
            const bTitle = b.title ?? ''

            const aLatin = isLatinLeading(aTitle)
            const bLatin = isLatinLeading(bTitle)
            if (aLatin !== bLatin) return aLatin ? -1 : 1

            return nameCollator.compare(aTitle, bTitle)
        }

        const compareByName = compareName
        const compareByPriority = (a: TermEntry, b: TermEntry) => {
            const aPolicy = policyRank(a)
            const bPolicy = policyRank(b)
            if (aPolicy !== bPolicy) return aPolicy - bPolicy

            const aColored = hasNonBlackColor(a)
            const bColored = hasNonBlackColor(b)
            if (aColored !== bColored) return aColored ? -1 : 1

            const tagDiff = tagCount(b) - tagCount(a)
            if (tagDiff !== 0) return tagDiff

            return compareName(a, b)
        }

        const compare = termState.sortBy === 'priority' ? compareByPriority : compareByName
        for (const categoryId of Object.keys(byCategory)) {
            byCategory[categoryId].sort(compare)
        }
        return byCategory
    }, [categories, filters, isFiltering, isSearching, nameCollator, normalizedQuery, termState.entries, termState.sortBy])

    const toggleCategory = (categoryId: TermCategoryId) => {
        setTermState((prev) => {
            const next = new Set(prev.expandedCategoryIds)
            if (next.has(categoryId)) next.delete(categoryId)
            else next.add(categoryId)
            return { ...prev, expandedCategoryIds: next }
        })
    }

    const anyCategoryExpanded = categories.some((c) => termState.expandedCategoryIds.has(c.id))

    /** Folds every category while any is open, and opens them all once none is. */
    const toggleAllCategories = () => {
        setTermState((prev) => ({
            ...prev,
            expandedCategoryIds: new Set(anyCategoryExpanded ? [] : categories.map((c) => c.id)),
        }))
    }

    const setSortBy = (sortBy: TermEntrySortBy) => {
        setTermState((prev) => ({ ...prev, sortBy }))
    }

    const clearFilters = () => {
        setFilters(DEFAULT_TERM_ENTRY_FILTERS)
    }

    const handleCreate = () => {
        const title = createTitle.trim()
        if (!title) return

        const titleKey = normalizeTermTitleKey(title)
        const duplicate = termState.entries.some((entry) => !entry.archived && normalizeTermTitleKey(entry.title) === titleKey)
        if (duplicate) {
            setCreateError(createErrorLabels.duplicateTitle)
            return
        }

        const newEntry: TermEntry = {
            id: createId(),
            categoryId: createCategoryId,
            title,
            subtitle: createSubtitle.trim() || undefined,
        }

        setTermState((prev) => {
            const expanded = new Set(prev.expandedCategoryIds)
            expanded.add(newEntry.categoryId)
            return {
                ...prev,
                entries: [newEntry, ...prev.entries],
                expandedCategoryIds: expanded,
            }
        })

        setSelectedEntryId(newEntry.id)
        setCreateTitle('')
        setCreateSubtitle('')
        setCreateCategoryId('characters')
        setCreateError(null)
        setCreateOpen(false)
    }

    const setCreateTitleValue = (value: string) => {
        setCreateTitle(value)
        if (createError) setCreateError(null)
    }

    const selectedEntry = useMemo(() => {
        if (!selectedEntryId) return null
        return termState.entries.find((e) => e.id === selectedEntryId) ?? null
    }, [selectedEntryId, termState.entries])

    const archivedEntries = useMemo(
        () => termState.entries.filter((entry) => entry.archived).sort((a, b) => a.title.localeCompare(b.title)),
        [termState.entries]
    )

    const allTags = useMemo(() => {
        const byKey = new Map<string, { label: string; count: number }>()
        for (const entry of termState.entries) {
            const tags = entry.tags
            if (!tags) continue
            for (const rawTag of tags) {
                if (typeof rawTag !== 'string') continue
                const tag = rawTag.trim()
                if (!tag) continue
                const key = normalizeTagKey(tag)
                const existing = byKey.get(key)
                if (existing) existing.count += 1
                else byKey.set(key, { label: tag, count: 1 })
            }
        }
        return [...byKey.values()]
            .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
            .map((item) => item.label)
    }, [termState.entries])

    const deleteTargetEntry = useMemo(() => {
        if (!deleteTargetEntryId) return null
        return termState.entries.find((e) => e.id === deleteTargetEntryId) ?? null
    }, [deleteTargetEntryId, termState.entries])

    const selectedCategory = useMemo(() => {
        if (!selectedEntry) return null
        return categoryById.get(selectedEntry.categoryId) ?? null
    }, [categoryById, selectedEntry])

    const updateSelectedEntry = (patch: Partial<TermEntry>) => {
        if (!selectedEntry) return
        setTermState((prev) => {
            const nextExpanded = patch.categoryId ? new Set(prev.expandedCategoryIds).add(patch.categoryId) : prev.expandedCategoryIds
            return {
                ...prev,
                entries: prev.entries.map((e) => (e.id === selectedEntry.id ? { ...e, ...patch } : e)),
                expandedCategoryIds: nextExpanded,
            }
        })
    }

    const openEntry = (entryId: string | null, tab: typeof panelInitialTab = 'details') => {
        setPanelInitialTab(tab)
        setSelectedEntryId(entryId)
        if (!entryId) return
        setTermState((prev) => {
            const target = prev.entries.find((e) => e.id === entryId) ?? null
            if (!target || prev.expandedCategoryIds.has(target.categoryId)) return prev
            const expanded = new Set(prev.expandedCategoryIds)
            expanded.add(target.categoryId)
            return { ...prev, expandedCategoryIds: expanded }
        })
    }

    const archiveEntry = (entryId: string) => {
        setTermState((prev) => {
            const exists = prev.entries.some((e) => e.id === entryId)
            if (!exists) return prev
            return {
                ...prev,
                entries: prev.entries.map((e) => (e.id === entryId ? { ...e, archived: true } : e)),
            }
        })
        setSelectedEntryId((prev) => (prev === entryId ? null : prev))
    }

    const invertRelationDirection = (direction: TermEntryRelationDirection): TermEntryRelationDirection => {
        if (direction === 'outgoing') return 'incoming'
        if (direction === 'incoming') return 'outgoing'
        return 'bidirectional'
    }

    const addRelation = (fromEntryId: string, toEntryId: string) => {
        if (fromEntryId === toEntryId) return
        setTermState((prev) => {
            const from = prev.entries.find((e) => e.id === fromEntryId) ?? null
            const to = prev.entries.find((e) => e.id === toEntryId) ?? null
            if (!from || !to) return prev

            const existing = (from.relations ?? []).some((rel) => rel.otherId === toEntryId)
            if (existing) return prev

            const id = createId()
            const relA: TermEntryRelation = { id, otherId: toEntryId, direction: 'outgoing' }
            const relB: TermEntryRelation = { id, otherId: fromEntryId, direction: 'incoming' }

            return {
                ...prev,
                entries: prev.entries.map((entry) => {
                    if (entry.id === fromEntryId) return { ...entry, relations: [...(entry.relations ?? []), relA] }
                    if (entry.id === toEntryId) return { ...entry, relations: [...(entry.relations ?? []), relB] }
                    return entry
                }),
            }
        })
    }

    const updateRelation = (
        fromEntryId: string,
        relationId: string,
        patch: Partial<Pick<TermEntryRelation, 'direction' | 'label'>>
    ) => {
        setTermState((prev) => {
            const from = prev.entries.find((e) => e.id === fromEntryId) ?? null
            if (!from) return prev
            const fromRel = (from.relations ?? []).find((rel) => rel.id === relationId) ?? null
            if (!fromRel) return prev
            const toEntryId = fromRel.otherId

            const nextDirectionA = patch.direction ?? fromRel.direction
            const nextDirectionB = invertRelationDirection(nextDirectionA)

            return {
                ...prev,
                entries: prev.entries.map((entry) => {
                    if (entry.id !== fromEntryId && entry.id !== toEntryId) return entry

                    const isA = entry.id === fromEntryId
                    const nextDir = isA ? nextDirectionA : nextDirectionB

                    const nextRelations = (entry.relations ?? []).map((rel) => {
                        if (rel.id !== relationId) return rel
                        const updated: TermEntryRelation = { ...rel, direction: nextDir }
                        if (typeof patch.label === 'string') {
                            const trimmed = patch.label.trim()
                            if (trimmed) updated.label = trimmed
                            else delete updated.label
                        }
                        return updated
                    })

                    return { ...entry, relations: nextRelations }
                }),
            }
        })
    }

    const deleteRelation = (fromEntryId: string, relationId: string) => {
        setTermState((prev) => {
            const from = prev.entries.find((e) => e.id === fromEntryId) ?? null
            if (!from) return prev
            const fromRel = (from.relations ?? []).find((rel) => rel.id === relationId) ?? null
            if (!fromRel) return prev
            const toEntryId = fromRel.otherId

            return {
                ...prev,
                entries: prev.entries.map((entry) => {
                    if (entry.id !== fromEntryId && entry.id !== toEntryId) return entry
                    const nextRelations = (entry.relations ?? []).filter((rel) => rel.id !== relationId)
                    return { ...entry, relations: nextRelations.length ? nextRelations : undefined }
                }),
            }
        })
    }

    const restoreArchivedEntries = (entryIds: string[]) => {
        if (!entryIds.length) return
        const restoreSet = new Set(entryIds)
        setTermState((prev) => {
            let changed = false
            const nextExpanded = new Set(prev.expandedCategoryIds)
            const nextEntries = prev.entries.map((entry) => {
                if (!restoreSet.has(entry.id)) return entry
                if (!entry.archived) return entry
                changed = true
                nextExpanded.add(entry.categoryId)
                return { ...entry, archived: false }
            })
            if (!changed) return prev
            return { ...prev, entries: nextEntries, expandedCategoryIds: nextExpanded }
        })
    }

    const entryCountsByCategoryId = useMemo(() => {
        const counts = new Map<TermCategoryId, number>()
        for (const c of categories) counts.set(c.id, 0)
        for (const e of termState.entries) {
            counts.set(e.categoryId, (counts.get(e.categoryId) ?? 0) + 1)
        }
        return counts
    }, [categories, termState.entries])

    const updateCustomCategory = (id: string, patch: Partial<CustomTermCategory>) => {
        setTermState((prev) => ({
            ...prev,
            customCategories: prev.customCategories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        }))
    }

    /** Why a category may not take `label`; `ownId` is the one being renamed. */
    const getCategoryNameError = (label: string, ownId?: string): CategoryNameError | null => {
        const wanted = normalizeCategoryName(label)
        if (defaultCategories.some((c) => normalizeCategoryName(c.label) === wanted)) return 'reserved'
        if (termState.customCategories.some((c) => c.id !== ownId && normalizeCategoryName(c.label) === wanted)) return 'taken'
        return null
    }

    const addCustomCategory = (label: string, icon: CustomCategoryIcon) => {
        const error = getCategoryNameError(label)
        if (error) return error
        const id = createId()
        setTermState((prev) => ({
            ...prev,
            customCategories: [...prev.customCategories, { id, label, icon }],
            expandedCategoryIds: new Set(prev.expandedCategoryIds).add(id),
        }))
        return null
    }

    const renameCustomCategory = (id: string, label: string) => {
        const error = getCategoryNameError(label, id)
        if (!error) updateCustomCategory(id, { label })
        return error
    }

    const setCustomCategoryIcon = (id: string, icon: CustomCategoryIcon) => updateCustomCategory(id, { icon })

    const deleteCustomCategory = (categoryId: TermCategoryId) => {
        const count = entryCountsByCategoryId.get(categoryId) ?? 0
        if (count > 0) return
        setTermState((prev) => ({
            ...prev,
            customCategories: prev.customCategories.filter((c) => c.id !== categoryId),
            expandedCategoryIds: new Set(Array.from(prev.expandedCategoryIds).filter((id) => id !== categoryId)),
        }))
        setCreateCategoryId((prev) => (prev === categoryId ? 'characters' : prev))
    }

    const deleteEntry = (entryId: string) => {
        setTermState((prev) => {
            const target = prev.entries.find((entry) => entry.id === entryId)
            if (!target) return prev

            return {
                ...prev,
                entries: prev.entries
                    .filter((entry) => entry.id !== entryId)
                    .map((entry) => {
                        const relations = entry.relations ?? []
                        if (relations.length === 0) return entry
                        const nextRelations = relations.filter((rel) => rel.otherId !== entryId)
                        if (nextRelations.length === relations.length) return entry
                        return { ...entry, relations: nextRelations.length ? nextRelations : undefined }
                    }),
            }
        })
        setSelectedEntryId((prev) => (prev === entryId ? null : prev))
    }

    useEffect(() => {
        if (!selectedEntryId) return

        const onPointerDownCapture = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null
            if (!target) return
            if (target.closest('[data-slot="dialog-content"]')) return
            if (target.closest('[data-slot="dialog-overlay"]')) return
            if (target.closest('[data-slot="popover-content"]')) return
            if (target.closest('[data-slot="alert-dialog-content"]')) return
            if (target.closest('[data-slot="alert-dialog-overlay"]')) return
            if (target.closest('[data-term-floating-panel="true"]')) return
            if (target.closest('[data-note-editor-menu="true"], [data-editor-command-menu="true"]')) return
            if (target.closest('[data-term-entry-trigger="true"]')) return
            setSelectedEntryId(null)
        }

        document.addEventListener('pointerdown', onPointerDownCapture, true)
        return () => document.removeEventListener('pointerdown', onPointerDownCapture, true)
    }, [selectedEntryId])

    const MIN_HISTORY_VERSION_INTERVAL_MS = 10_000
    const HISTORY_DEBOUNCE_MS = 1_200

    const descHistoryDebounceRef = useRef<number | null>(null)
    const lastDescChangeRef = useRef<{ entryId: string; value: string } | null>(null)

    const notesHistoryDebounceRef = useRef<number | null>(null)
    const lastNotesChangeRef = useRef<{ entryId: string; value: string } | null>(null)

    const selectedDescription = selectedEntry?.description ?? ''
    const selectedResearchNotes = selectedEntry?.researchNotes ?? ''

    useEffect(() => {
        if (!selectedEntryId) {
            lastDescChangeRef.current = null
            if (descHistoryDebounceRef.current) window.clearTimeout(descHistoryDebounceRef.current)
            descHistoryDebounceRef.current = null
            return
        }
        const current = { entryId: selectedEntryId, value: selectedDescription }
        const prev = lastDescChangeRef.current
        lastDescChangeRef.current = current

        if (!prev || prev.entryId !== current.entryId) return
        if (prev.value === current.value) return

        if (descHistoryDebounceRef.current) window.clearTimeout(descHistoryDebounceRef.current)
        descHistoryDebounceRef.current = window.setTimeout(() => {
            setTermState((prevState) => {
                const entryId = current.entryId
                let changed = false
                const nextEntries = prevState.entries.map((e) => {
                    if (e.id !== entryId) return e
                    const value = (e.description ?? '').trim()
                    if (!value) return e

                    const history = e.history ?? []
                    const now = Date.now()
                    const { history: nextHistory, recorded } = recordRevisionHistory(history, value, {
                        now,
                        idPrefix: 'term',
                        minIntervalMs: MIN_HISTORY_VERSION_INTERVAL_MS,
                        normalize: (next) => next.trim(),
                    })
                    if (!recorded) return e

                    changed = true
                    return { ...e, history: nextHistory }
                })

                if (!changed) return prevState
                return { ...prevState, entries: nextEntries }
            })
        }, HISTORY_DEBOUNCE_MS)

        return () => {
            if (descHistoryDebounceRef.current) window.clearTimeout(descHistoryDebounceRef.current)
        }
    }, [selectedDescription, selectedEntryId, setTermState])

    useEffect(() => {
        if (!selectedEntryId) {
            lastNotesChangeRef.current = null
            if (notesHistoryDebounceRef.current) window.clearTimeout(notesHistoryDebounceRef.current)
            notesHistoryDebounceRef.current = null
            return
        }
        const current = { entryId: selectedEntryId, value: selectedResearchNotes }
        const prev = lastNotesChangeRef.current
        lastNotesChangeRef.current = current

        if (!prev || prev.entryId !== current.entryId) return
        if (prev.value === current.value) return

        if (notesHistoryDebounceRef.current) window.clearTimeout(notesHistoryDebounceRef.current)
        notesHistoryDebounceRef.current = window.setTimeout(() => {
            setTermState((prevState) => {
                const entryId = current.entryId
                let changed = false
                const nextEntries = prevState.entries.map((e) => {
                    if (e.id !== entryId) return e
                    const value = (e.researchNotes ?? '').trim()
                    if (!value) return e

                    const history = e.researchNotesHistory ?? []
                    const now = Date.now()
                    const { history: nextHistory, recorded } = recordRevisionHistory(history, value, {
                        now,
                        idPrefix: 'term',
                        minIntervalMs: MIN_HISTORY_VERSION_INTERVAL_MS,
                        normalize: (next) => next.trim(),
                    })
                    if (!recorded) return e

                    changed = true
                    return { ...e, researchNotesHistory: nextHistory }
                })

                if (!changed) return prevState
                return { ...prevState, entries: nextEntries }
            })
        }, HISTORY_DEBOUNCE_MS)

        return () => {
            if (notesHistoryDebounceRef.current) window.clearTimeout(notesHistoryDebounceRef.current)
        }
    }, [selectedEntryId, selectedResearchNotes, setTermState])

    return {
        panelInitialTab,
        rootRef,
        anchorRect,
        termState,
        loadStatus,
        sortBy: termState.sortBy,
        setSortBy,
        anyCategoryExpanded,
        toggleAllCategories,
        filters,
        setFilters,
        clearFilters,
        filterActiveCount,
        isFiltering,
        searchQuery,
        setSearchQuery,
        isSearching,
        createOpen,
        setCreateOpen,
        createTitle,
        setCreateTitle: setCreateTitleValue,
        createSubtitle,
        setCreateSubtitle,
        createCategoryId,
        setCreateCategoryId,
        createError,
        setCreateError,
        customCategoriesOpen,
        setCustomCategoriesOpen,
        deleteDialogOpen,
        setDeleteDialogOpen,
        deleteTargetEntryId,
        setDeleteTargetEntryId,
        categories,
        entriesByCategory,
        toggleCategory,
        handleCreate,
        selectedEntryId,
        selectedEntry,
        archivedEntries,
        allTags,
        deleteTargetEntry,
        selectedCategory,
        updateSelectedEntry,
        openEntry,
        archiveEntry,
        restoreArchivedEntries,
        addRelation,
        updateRelation,
        deleteRelation,
        entryCountsByCategoryId,
        addCustomCategory,
        renameCustomCategory,
        setCustomCategoryIcon,
        deleteCustomCategory,
        deleteEntry,
    }
}
