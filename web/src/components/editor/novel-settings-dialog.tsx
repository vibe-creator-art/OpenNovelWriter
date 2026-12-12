'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    labelApi,
    modelPurposeApi,
    Novel,
    NovelLabel,
    novelApi,
    retrievalApi,
    type RetrievalStatusResponse,
} from '@/lib/api'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import {
    DndContext,
    DragEndEvent,
    KeyboardSensor,
    PointerSensor,
    closestCorners,
    useSensor,
    useSensors,
} from '@dnd-kit/core'
import {
    SortableContext,
    arrayMove,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDownAZ, Ban, Bot, Brain, Check, Database, Download, GripVertical, Info, Loader2, PenLine, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { AgentPetSettings } from '@/components/editor/agent-pet-settings'
import { NovelCoverField } from '@/components/editor/novel-cover-field'
import { NovelExportTab } from '@/components/editor/novel-export-tab'
import {
    SettingGroup,
    SettingRow,
    SettingSection,
    SettingsBody,
    SettingsDialogShell,
    SettingsFooter,
    type SettingsTabItem,
} from '@/components/settings/settings-shell'
import { useLocale, useTranslations } from 'next-intl'
import {
    DEFAULT_AGENT_SESSION_RETENTION_LIMIT,
    MIN_AGENT_SESSION_RETENTION_LIMIT,
} from '@/lib/agent-session-retention'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import type { ModelPurposeSettings } from '@/lib/model-purposes'
import { dispatchNovelSettingsChanged } from '@/lib/novel-settings-events'
import { dispatchRetrievalStatusChanged } from '@/lib/retrieval-events'
import { DEFAULT_PET_ID } from '@/lib/pets'
import { cn } from '@/lib/utils'

type NovelSettingsTab = 'metadata' | 'writing' | 'memory' | 'agent' | 'export'

interface NovelSettingsDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    novel: Novel | null
    onUpdate: (novel: Novel) => void
    labels: NovelLabel[]
    onLabelsChange: (labels: NovelLabel[]) => void
    initialTab?: NovelSettingsTab
}

const LANGUAGES = [
    { value: 'en', label: 'English' },
    { value: 'zh-CN', label: 'Chinese (Simplified)' },
    { value: 'zh-TW', label: 'Chinese (Traditional)' },
    { value: 'ja', label: 'Japanese' },
    { value: 'ko', label: 'Korean' },
    { value: 'es', label: 'Spanish' },
    { value: 'fr', label: 'French' },
    { value: 'de', label: 'German' },
]

const LABEL_COLORS = [
    '#111827', // slate-900
    '#1e3a8a', // blue-900
    '#0c4a6e', // sky-900
    '#064e3b', // emerald-900
    '#14532d', // green-900
    '#7f1d1d', // red-900
    '#7c2d12', // orange-900
    '#78350f', // amber-900
    '#4c1d95', // purple-900
    '#701a75', // fuchsia-900
]

/** Everything the Save button writes, as the fields hold it. Numbers stay text until saved, so a half-typed one is kept. */
type NovelForm = {
    title: string
    authorName: string
    series: string
    seriesIndex: string
    description: string
    coverImage: string
    language: string
    outlineCollapsesChapters: boolean
    termContextIncludesRelations: boolean
    termContextIncludesExperiences: boolean
    retrievalEmbeddingEnabled: boolean
    retrievalRerankerEnabled: boolean
    retrievalAutoEmbedding: boolean
    retrievalTopK: string
    agentSessionAutoCleanup: boolean
    agentSessionRetentionLimit: string
    agentPetEnabled: boolean
    agentUserInputEnabled: boolean
    agentShowReasoning: boolean
    agentPetId: string
}

/** The form as the novel is saved. */
function formOf(novel: Novel, fallbackLanguage: string): NovelForm {
    return {
        title: novel.title || '',
        authorName: novel.authorName || '',
        series: novel.series || '',
        seriesIndex: novel.seriesIndex?.toString() || '',
        description: novel.description || '',
        coverImage: novel.coverImage || '',
        language: novel.language || fallbackLanguage,
        outlineCollapsesChapters: novel.outlineActSummaryCollapsesChapters ?? true,
        termContextIncludesRelations: novel.termContextIncludesRelations,
        termContextIncludesExperiences: novel.termContextIncludesExperiences,
        retrievalEmbeddingEnabled: novel.retrievalEmbeddingEnabled,
        retrievalRerankerEnabled: novel.retrievalRerankerEnabled,
        retrievalAutoEmbedding: novel.retrievalAutoEmbedding,
        retrievalTopK: novel.retrievalTopK.toString(),
        agentSessionAutoCleanup: novel.agentSessionAutoCleanup,
        agentSessionRetentionLimit: novel.agentSessionRetentionLimit.toString(),
        agentPetEnabled: novel.agentPetEnabled,
        agentUserInputEnabled: novel.agentUserInputEnabled,
        agentShowReasoning: novel.agentShowReasoning,
        agentPetId: novel.agentPetId,
    }
}

/** What the fields hold before a novel is there to fill them. */
function emptyForm(language: string): NovelForm {
    return {
        title: '',
        authorName: '',
        series: '',
        seriesIndex: '',
        description: '',
        coverImage: '',
        language,
        outlineCollapsesChapters: true,
        termContextIncludesRelations: true,
        termContextIncludesExperiences: true,
        retrievalEmbeddingEnabled: false,
        retrievalRerankerEnabled: false,
        retrievalAutoEmbedding: true,
        retrievalTopK: '10',
        agentSessionAutoCleanup: false,
        agentSessionRetentionLimit: DEFAULT_AGENT_SESSION_RETENTION_LIMIT.toString(),
        agentPetEnabled: false,
        agentUserInputEnabled: true,
        agentShowReasoning: false,
        agentPetId: DEFAULT_PET_ID,
    }
}

const LABEL_SWATCH = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border sm:h-5 sm:w-5'
const LABEL_SWATCH_SELECTED = 'ring-2 ring-foreground ring-offset-2 ring-offset-background'

function normalizeLabelOrder(list: NovelLabel[]) {
    return list.map((label, idx) => ({ ...label, sortOrder: idx }))
}

function SortableLabelRow({
    label,
    savedName,
    labelsBusy,
    tCommon,
    t,
    onNameChange,
    onNameCommit,
    onDelete,
    onColorChange,
}: {
    label: NovelLabel
    savedName: string
    labelsBusy: boolean
    tCommon: (key: string) => string
    t: (key: string) => string
    onNameChange: (labelId: string, value: string) => void
    onNameCommit: (labelId: string, value: string) => void
    onDelete: (labelId: string) => void
    onColorChange: (labelId: string, color: string | null) => void
}) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: label.id, disabled: labelsBusy })

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    }
    const currentColor = label.color ?? null

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={cn(
                'flex flex-wrap items-center gap-2 px-2 py-2',
                isDragging && 'relative z-10 rounded-lg bg-background opacity-80 shadow-lg ring-2 ring-muted'
            )}
        >
            <button
                type="button"
                className="order-1 shrink-0 cursor-grab p-1.5 text-muted-foreground hover:text-foreground active:cursor-grabbing disabled:opacity-40"
                {...attributes}
                {...listeners}
                disabled={labelsBusy}
                aria-label={t('writing.dragToSort')}
                title={t('writing.dragToSort')}
            >
                <GripVertical className="h-4 w-4" />
            </button>

            <Input
                value={label.name}
                onChange={(e) => onNameChange(label.id, e.target.value)}
                onBlur={(e) => onNameCommit(label.id, e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        ; (e.target as HTMLInputElement).blur()
                    }
                    if (e.key === 'Escape') {
                        e.preventDefault()
                        onNameChange(label.id, savedName)
                        ; (e.target as HTMLInputElement).value = savedName
                        ; (e.target as HTMLInputElement).blur()
                    }
                }}
                placeholder={t('writing.labelsNamePlaceholder')}
                className="order-2 h-8 min-w-[160px] flex-1"
                disabled={labelsBusy}
            />

            <Button
                variant="ghost"
                size="icon"
                className="order-3 h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive sm:order-4"
                onClick={() => onDelete(label.id)}
                disabled={labelsBusy}
                title={tCommon('delete')}
            >
                <Trash2 className="h-4 w-4" />
            </Button>

            {/* One line of swatches beside the name; on a phone they wrap under it and grow to finger size. */}
            <div className="order-4 flex w-full flex-wrap items-center gap-1.5 pl-9 sm:order-3 sm:w-auto sm:px-1">
                <button
                    type="button"
                    className={cn(LABEL_SWATCH, currentColor === null && LABEL_SWATCH_SELECTED)}
                    onClick={() => onColorChange(label.id, null)}
                    disabled={labelsBusy}
                    aria-label={t('writing.clearColor')}
                    aria-pressed={currentColor === null}
                    title={t('writing.clearColor')}
                >
                    <Ban className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
                {LABEL_COLORS.map((color) => (
                    <button
                        key={color}
                        type="button"
                        className={cn(LABEL_SWATCH, currentColor === color && LABEL_SWATCH_SELECTED)}
                        // The theme's own border stays on, so the darkest swatches still show on a dark dialog.
                        style={{ backgroundColor: color }}
                        onClick={() => onColorChange(label.id, color)}
                        disabled={labelsBusy}
                        aria-label={t('writing.setColor')}
                        aria-pressed={currentColor === color}
                        title={t('writing.setColor')}
                    >
                        {currentColor === color ? <Check className="h-3 w-3 text-white" /> : null}
                    </button>
                ))}
            </div>
        </div>
    )
}

export function NovelSettingsDialog({
    open,
    onOpenChange,
    novel,
    onUpdate,
    labels,
    onLabelsChange,
    initialTab = 'metadata',
}: NovelSettingsDialogProps) {
    const t = useTranslations('novelSettings')
    const tCommon = useTranslations('common')
    const tSettings = useTranslations('settings')
    const locale = useLocale()
    const defaultNovelLanguage = useMemo(() => {
        if (locale?.toLowerCase().startsWith('zh')) return 'zh-CN'
        return 'en'
    }, [locale])
    const [activeTab, setActiveTab] = useState<NovelSettingsTab>('metadata')
    const [saving, setSaving] = useState(false)
    const [saveError, setSaveError] = useState('')
    const [labelsBusy, setLabelsBusy] = useState(false)

    const [form, setForm] = useState<NovelForm>(() => novel ? formOf(novel, defaultNovelLanguage) : emptyForm(defaultNovelLanguage))
    const patch = useCallback((changes: Partial<NovelForm>) => {
        setForm((current) => ({ ...current, ...changes }))
    }, [])
    const dirty = useMemo(
        () => novel !== null && JSON.stringify(form) !== JSON.stringify(formOf(novel, defaultNovelLanguage)),
        [defaultNovelLanguage, form, novel]
    )
    // The embedding and reranker models are chosen once for all novels (Settings > Model usage); null until loaded.
    const [modelPurposes, setModelPurposes] = useState<ModelPurposeSettings | null>(null)
    const [retrievalStatus, setRetrievalStatus] = useState<RetrievalStatusResponse | null>(null)
    const [embeddingUpdating, setEmbeddingUpdating] = useState(false)
    const [retrievalError, setRetrievalError] = useState('')
    const [draftLabels, setDraftLabels] = useState<NovelLabel[]>([])
    const draftLabelsRef = useRef<NovelLabel[]>([])

    useEffect(() => {
        if (!open) return
        setActiveTab(initialTab)
    }, [open, initialTab])

    // Show the novel as saved whenever it changes.
    useEffect(() => {
        if (novel) setForm(formOf(novel, defaultNovelLanguage))
    }, [defaultNovelLanguage, novel])

    const refreshRetrievalStatus = useCallback(async () => {
        if (!novel) return
        const status = await retrievalApi.status(novel.id)
        setRetrievalStatus(status)
        return status
    }, [novel])

    useEffect(() => {
        if (!open || !novel) return
        let cancelled = false
        const novelId = novel.id
        const load = () => {
            setRetrievalError('')
            void Promise.all([
                modelPurposeApi.get().then(({ purposes }) => {
                    if (!cancelled) setModelPurposes(purposes)
                }),
                retrievalApi.status(novelId).then((status) => {
                    if (!cancelled) setRetrievalStatus(status)
                }),
            ]).catch((error) => {
                if (cancelled) return
                console.error('Failed to load retrieval settings:', error)
                setRetrievalError(t('memory.retrievalLoadFailed'))
            })
        }
        load()
        // Choosing or clearing a model in settings turns the switches on or off; a new embedding
        // model also makes the cached vectors stale.
        window.addEventListener(MODELS_CHANGED_EVENT, load)
        return () => {
            cancelled = true
            window.removeEventListener(MODELS_CHANGED_EVENT, load)
        }
    }, [novel, open, t])

    useEffect(() => {
        if (!open) return
        setDraftLabels([...labels].sort((a, b) => a.sortOrder - b.sortOrder))
    }, [labels, open])

    useEffect(() => {
        draftLabelsRef.current = draftLabels
    }, [draftLabels])

    const labelIds = useMemo(() => draftLabels.map((l) => l.id), [draftLabels])
    const savedLabelNamesById = useMemo(() => new Map(labels.map((l) => [l.id, l.name])), [labels])

    const handleAddLabel = async () => {
        if (!novel || labelsBusy) return
        setLabelsBusy(true)
        try {
            const baseName = t('writing.labelsNewDefault')
            const existingNames = new Set(draftLabels.map((l) => l.name.toLowerCase()))
            let name = baseName
            let counter = 2
            while (existingNames.has(name.toLowerCase())) {
                name = `${baseName} ${counter}`
                counter += 1
            }

            const created = await labelApi.create(novel.id, { name })
            const next = [...draftLabels, created]
            setDraftLabels(next)
            onLabelsChange(next)
        } catch (error) {
            console.error('Failed to add label:', error)
        } finally {
            setLabelsBusy(false)
        }
    }

    const handleRenameLabel = async (labelId: string, nextNameRaw: string) => {
        if (!novel) return
        const nextName = nextNameRaw.trim()
        const saved = labels.find((l) => l.id === labelId)
        if (!saved) return
        if (!nextName) {
            // Reset invalid name
            setDraftLabels((prev) => prev.map((l) => (l.id === labelId ? { ...l, name: saved.name } : l)))
            return
        }
        if (nextName === saved.name) return

        try {
            const updated = await labelApi.update(novel.id, labelId, { name: nextName })
            const latest = draftLabelsRef.current
            const next = latest.map((l) => (l.id === labelId ? { ...l, name: updated.name, updatedAt: updated.updatedAt } : l))
            setDraftLabels(next)
            onLabelsChange(next)
        } catch (error) {
            console.error('Failed to rename label:', error)
            // Revert on failure
            setDraftLabels((prev) => prev.map((l) => (l.id === labelId ? { ...l, name: saved.name } : l)))
        }
    }

    const persistLabelOrder = useCallback(async (nextLabels: NovelLabel[], previousLabels: NovelLabel[]) => {
        if (!novel) return
        const previousOrder = new Map(previousLabels.map((l) => [l.id, l.sortOrder]))
        const changed = nextLabels.filter((l) => previousOrder.get(l.id) !== l.sortOrder)
        if (changed.length === 0) return

        await Promise.all(changed.map((label) => labelApi.update(novel.id, label.id, { sortOrder: label.sortOrder })))
    }, [novel])

    const commitLabelOrder = useCallback(async (nextOrdered: NovelLabel[], previous: NovelLabel[]) => {
        const normalized = normalizeLabelOrder(nextOrdered)
        setDraftLabels(normalized)
        onLabelsChange(normalized)

        if (!novel) return
        setLabelsBusy(true)
        try {
            await persistLabelOrder(normalized, previous)
        } catch (error) {
            console.error('Failed to reorder labels:', error)
            setDraftLabels(previous)
            onLabelsChange(previous)
        } finally {
            setLabelsBusy(false)
        }
    }, [novel, onLabelsChange, persistLabelOrder])

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    )

    const handleDragEnd = useCallback(async (event: DragEndEvent) => {
        const { active, over } = event
        if (!over) return
        if (active.id === over.id) return

        const previous = draftLabels
        const oldIndex = previous.findIndex((l) => l.id === active.id)
        const newIndex = previous.findIndex((l) => l.id === over.id)
        if (oldIndex === -1 || newIndex === -1) return

        const next = arrayMove(previous, oldIndex, newIndex)
        await commitLabelOrder(next, previous)
    }, [commitLabelOrder, draftLabels])

    const handleSortLabels = useCallback(async () => {
        const previous = draftLabels
        const next = [...previous].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        await commitLabelOrder(next, previous)
    }, [commitLabelOrder, draftLabels])

    const handleChangeLabelColor = useCallback(async (labelId: string, color: string | null) => {
        if (!novel || labelsBusy) return
        const previous = draftLabels
        const next = previous.map((l) => (l.id === labelId ? { ...l, color } : l))
        setDraftLabels(next)
        onLabelsChange(next)

        setLabelsBusy(true)
        try {
            await labelApi.update(novel.id, labelId, { color })
        } catch (error) {
            console.error('Failed to update label color:', error)
            setDraftLabels(previous)
            onLabelsChange(previous)
        } finally {
            setLabelsBusy(false)
        }
    }, [draftLabels, labelsBusy, novel, onLabelsChange])

    const handleDeleteLabel = async (labelId: string) => {
        if (!novel || labelsBusy) return
        setLabelsBusy(true)
        try {
            const previous = draftLabels
            await labelApi.delete(novel.id, labelId)
            const next = normalizeLabelOrder(previous.filter((l) => l.id !== labelId))
            setDraftLabels(next)
            onLabelsChange(next)
            await persistLabelOrder(next, previous)
        } catch (error) {
            console.error('Failed to delete label:', error)
        } finally {
            setLabelsBusy(false)
        }
    }

    const handleSave = async () => {
        if (!novel) return

        const parsedRetentionLimit = Number(form.agentSessionRetentionLimit)
        const retentionLimit = Number.isInteger(parsedRetentionLimit)
            ? Math.max(MIN_AGENT_SESSION_RETENTION_LIMIT, parsedRetentionLimit)
            : DEFAULT_AGENT_SESSION_RETENTION_LIMIT
        const parsedTopK = Number(form.retrievalTopK)
        const topK = Number.isInteger(parsedTopK) ? Math.max(1, Math.min(50, parsedTopK)) : 10
        patch({ agentSessionRetentionLimit: retentionLimit.toString(), retrievalTopK: topK.toString() })

        setSaving(true)
        setSaveError('')
        try {
            const updated = await novelApi.update(novel.id, {
                title: form.title,
                authorName: form.authorName || null,
                series: form.series || null,
                seriesIndex: form.seriesIndex ? parseInt(form.seriesIndex) : null,
                description: form.description || null,
                coverImage: form.coverImage || null,
                language: form.language,
                outlineActSummaryCollapsesChapters: form.outlineCollapsesChapters,
                termContextIncludesRelations: form.termContextIncludesRelations,
                termContextIncludesExperiences: form.termContextIncludesExperiences,
                retrievalEmbeddingEnabled: form.retrievalEmbeddingEnabled,
                retrievalRerankerEnabled: form.retrievalRerankerEnabled,
                retrievalAutoEmbedding: form.retrievalAutoEmbedding,
                retrievalTopK: topK,
                agentSessionAutoCleanup: form.agentSessionAutoCleanup,
                agentSessionRetentionLimit: retentionLimit,
                agentPetEnabled: form.agentPetEnabled,
                agentUserInputEnabled: form.agentUserInputEnabled,
                agentShowReasoning: form.agentShowReasoning,
                agentPetId: form.agentPetId,
            })
            onUpdate(updated)
            dispatchNovelSettingsChanged({ novelId: updated.id })
            onOpenChange(false) // Close dialog after successful save
        } catch (error) {
            console.error('Failed to save settings:', error)
            setSaveError(error instanceof Error && error.message ? error.message : t('saveFailed'))
        } finally {
            setSaving(false)
        }
    }

    const handleUpdateAllEmbeddings = useCallback(async () => {
        if (!novel || embeddingUpdating) return
        setEmbeddingUpdating(true)
        setRetrievalError('')
        try {
            await retrievalApi.updateEmbeddings(novel.id)
            const status = await refreshRetrievalStatus()
            if (status) dispatchRetrievalStatusChanged({ novelId: novel.id, status })
        } catch (error) {
            console.error('Failed to update embeddings:', error)
            setRetrievalError(error instanceof Error ? error.message : t('memory.embeddingUpdateFailed'))
            const status = await refreshRetrievalStatus().catch(() => undefined)
            if (status) dispatchRetrievalStatusChanged({ novelId: novel.id, status })
        } finally {
            setEmbeddingUpdating(false)
        }
    }, [embeddingUpdating, novel, refreshRetrievalStatus, t])

    const embeddingModel = modelPurposes?.embedding ?? null
    const rerankerModel = modelPurposes?.reranker ?? null

    /** Which model a retrieval stage uses, or where to choose one. Nothing until the models are loaded. */
    const renderRetrievalModelNote = (purpose: 'embedding' | 'reranker') => {
        if (!modelPurposes) return null
        const model = modelPurposes[purpose]
        if (model) {
            return <p className="break-all">{t('memory.modelInUse', { model: model.modelId })}</p>
        }
        return <p>{purpose === 'embedding' ? t('memory.embeddingModelMissing') : t('memory.rerankerModelMissing')}</p>
    }

    const embeddingCacheSummary = (scope: string, counts: RetrievalStatusResponse['counts']) => t(
        'memory.embeddingCacheSummary',
        {
            scope,
            total: counts.fresh + counts.stale + counts.missing + counts.error,
            fresh: counts.fresh,
            stale: counts.stale,
            missing: counts.missing,
            error: counts.error,
        }
    )

    const tabs: SettingsTabItem<NovelSettingsTab>[] = [
        { id: 'metadata', label: t('tabs.metadata'), icon: <Info /> },
        { id: 'writing', label: t('tabs.writing'), icon: <PenLine /> },
        { id: 'memory', label: t('tabs.memory'), icon: <Brain /> },
        { id: 'agent', label: t('tabs.agent'), icon: <Bot /> },
        { id: 'export', label: t('tabs.export'), icon: <Download /> },
    ]

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <SettingsDialogShell
                title={t('title')}
                tabs={tabs}
                activeTab={activeTab}
                onTabChange={setActiveTab}
                className="sm:max-w-2xl md:h-[min(85dvh,42rem)]"
            >
                {activeTab === 'export' ? (
                    <NovelExportTab novel={novel} />
                ) : (
                    <>
                        <SettingsBody key={activeTab}>
                            {activeTab === 'metadata' && (
                                <div className="grid gap-5 sm:grid-cols-[9rem_minmax(0,1fr)]">
                                    <NovelCoverField value={form.coverImage} onChange={(coverImage) => patch({ coverImage })} />

                                    <div className="space-y-4">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="title">{t('metadata.novelTitle')}</Label>
                                            <Input
                                                id="title"
                                                value={form.title}
                                                onChange={(e) => patch({ title: e.target.value })}
                                                placeholder={t('metadata.novelTitlePlaceholder')}
                                            />
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label htmlFor="author">{t('metadata.author')}</Label>
                                            <Input
                                                id="author"
                                                value={form.authorName}
                                                onChange={(e) => patch({ authorName: e.target.value })}
                                                placeholder={t('metadata.authorPlaceholder')}
                                            />
                                        </div>

                                        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="series">{t('metadata.series')}</Label>
                                                <Input
                                                    id="series"
                                                    value={form.series}
                                                    onChange={(e) => patch({ series: e.target.value })}
                                                    placeholder={t('metadata.seriesPlaceholder')}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="seriesIndex">{t('metadata.seriesIndex')}</Label>
                                                <Input
                                                    id="seriesIndex"
                                                    type="number"
                                                    value={form.seriesIndex}
                                                    onChange={(e) => patch({ seriesIndex: e.target.value })}
                                                    placeholder={t('metadata.seriesIndexPlaceholder')}
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label htmlFor="description">{t('metadata.descriptionLabel')}</Label>
                                            <Textarea
                                                id="description"
                                                value={form.description}
                                                onChange={(e) => patch({ description: e.target.value })}
                                                placeholder={t('metadata.descriptionPlaceholder')}
                                                className="min-h-[120px]"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'writing' && (
                                <div className="space-y-6">
                                    <SettingSection title={t('writing.labelsTitle')} description={t('writing.labelsDescription')}>
                                        <SettingGroup>
                                            {draftLabels.length === 0 ? (
                                                <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                                                    {t('writing.labelsEmpty')}
                                                </p>
                                            ) : (
                                                <DndContext
                                                    sensors={sensors}
                                                    collisionDetection={closestCorners}
                                                    onDragEnd={handleDragEnd}
                                                >
                                                    <SortableContext items={labelIds} strategy={verticalListSortingStrategy}>
                                                        <div className="divide-y">
                                                            {draftLabels.map((label) => (
                                                                <SortableLabelRow
                                                                    key={label.id}
                                                                    label={label}
                                                                    savedName={savedLabelNamesById.get(label.id) ?? label.name}
                                                                    labelsBusy={labelsBusy}
                                                                    tCommon={tCommon}
                                                                    t={t}
                                                                    onNameChange={(labelId, value) => {
                                                                        setDraftLabels((prev) => prev.map((l) => (l.id === labelId ? { ...l, name: value } : l)))
                                                                    }}
                                                                    onNameCommit={handleRenameLabel}
                                                                    onDelete={handleDeleteLabel}
                                                                    onColorChange={handleChangeLabelColor}
                                                                />
                                                            ))}
                                                        </div>
                                                    </SortableContext>
                                                </DndContext>
                                            )}

                                            <div className="flex flex-wrap gap-2 p-2">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={handleAddLabel}
                                                    disabled={!novel || labelsBusy}
                                                >
                                                    <Plus className="h-4 w-4" />
                                                    {t('writing.addLabel')}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={handleSortLabels}
                                                    disabled={draftLabels.length < 2 || labelsBusy}
                                                >
                                                    <ArrowDownAZ className="h-4 w-4" />
                                                    {t('writing.sortLabels')}
                                                </Button>
                                            </div>
                                        </SettingGroup>
                                    </SettingSection>

                                    <SettingSection title={t('writing.proseTitle')}>
                                        <SettingGroup>
                                            <SettingRow
                                                label={t('writing.language')}
                                                htmlFor="novel-language"
                                                description={t('writing.languageDescription')}
                                                control={(
                                                    <Select value={form.language} onValueChange={(language) => patch({ language })}>
                                                        <SelectTrigger id="novel-language" className="w-52">
                                                            <SelectValue placeholder={t('writing.languagePlaceholder')} />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {LANGUAGES.map((lang) => (
                                                                <SelectItem key={lang.value} value={lang.value}>
                                                                    {lang.label}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                )}
                                            />
                                        </SettingGroup>
                                    </SettingSection>
                                </div>
                            )}

                            {activeTab === 'memory' && (
                                <div className="space-y-6">
                                    <SettingSection title={t('memory.outlineTitle')} description={t('memory.outlineDescription')}>
                                        <SettingGroup>
                                            <SettingRow
                                                label={t('memory.collapseChaptersLabel')}
                                                htmlFor="outline-collapses-chapters"
                                                description={t('memory.collapseChaptersDescription')}
                                                control={(
                                                    <Switch
                                                        id="outline-collapses-chapters"
                                                        checked={form.outlineCollapsesChapters}
                                                        onCheckedChange={(outlineCollapsesChapters) => patch({ outlineCollapsesChapters })}
                                                    />
                                                )}
                                            />
                                        </SettingGroup>
                                    </SettingSection>

                                    <SettingSection title={t('memory.termsTitle')} description={t('memory.termsDescription')}>
                                        <SettingGroup>
                                            <SettingRow
                                                label={t('memory.termsRelationsLabel')}
                                                htmlFor="term-context-relations"
                                                description={t('memory.termsRelationsDescription')}
                                                control={(
                                                    <Switch
                                                        id="term-context-relations"
                                                        checked={form.termContextIncludesRelations}
                                                        onCheckedChange={(termContextIncludesRelations) => patch({ termContextIncludesRelations })}
                                                    />
                                                )}
                                            />
                                            <SettingRow
                                                label={t('memory.termsExperiencesLabel')}
                                                htmlFor="term-context-experiences"
                                                description={t('memory.termsExperiencesDescription')}
                                                control={(
                                                    <Switch
                                                        id="term-context-experiences"
                                                        checked={form.termContextIncludesExperiences}
                                                        onCheckedChange={(termContextIncludesExperiences) => patch({ termContextIncludesExperiences })}
                                                    />
                                                )}
                                            />
                                        </SettingGroup>
                                    </SettingSection>

                                    <SettingSection title={t('memory.retrievalTitle')} description={t('memory.retrievalDescription')}>
                                        <SettingGroup>
                                            <SettingRow
                                                label={t('memory.bm25Label')}
                                                description={t('memory.bm25Description')}
                                                control={<span className="text-xs text-muted-foreground">{t('memory.bm25AlwaysOn')}</span>}
                                            />

                                            <SettingRow
                                                label={t('memory.embeddingLabel')}
                                                htmlFor="retrieval-embedding-enabled"
                                                description={(
                                                    <>
                                                        <p>{t('memory.embeddingDescription')}</p>
                                                        {renderRetrievalModelNote('embedding')}
                                                    </>
                                                )}
                                                control={(
                                                    // Without a model it can only be switched off, never on.
                                                    <Switch
                                                        id="retrieval-embedding-enabled"
                                                        checked={form.retrievalEmbeddingEnabled}
                                                        onCheckedChange={(retrievalEmbeddingEnabled) => patch({ retrievalEmbeddingEnabled })}
                                                        disabled={!form.retrievalEmbeddingEnabled && !embeddingModel}
                                                    />
                                                )}
                                            >
                                                {/* Laid out like a row of its own; greyed out with the switch above it, which it depends on. */}
                                                <div
                                                    className={cn(
                                                        'mt-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2',
                                                        !form.retrievalEmbeddingEnabled && 'opacity-50'
                                                    )}
                                                >
                                                    <div className="min-w-[12rem] flex-1 space-y-1">
                                                        <Label htmlFor="retrieval-auto-embedding" className="text-sm leading-5 font-medium">
                                                            {t('memory.autoEmbeddingLabel')}
                                                        </Label>
                                                        <p className="text-xs leading-5 text-muted-foreground">{t('memory.autoEmbeddingDescription')}</p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center">
                                                        <Switch
                                                            id="retrieval-auto-embedding"
                                                            checked={form.retrievalAutoEmbedding}
                                                            onCheckedChange={(retrievalAutoEmbedding) => patch({ retrievalAutoEmbedding })}
                                                            disabled={!form.retrievalEmbeddingEnabled}
                                                            // The line is already greyed out; fading the switch again would all but hide it.
                                                            className="disabled:opacity-100"
                                                        />
                                                    </div>
                                                </div>
                                                {form.retrievalEmbeddingEnabled && (
                                                    <div className="mt-3 rounded-md bg-muted/40 p-3">
                                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                                            <div>
                                                                <div className="flex items-center gap-2 text-xs font-medium">
                                                                    <Database className="h-3.5 w-3.5" />
                                                                    {t('memory.embeddingCacheTitle')}
                                                                </div>
                                                                {retrievalStatus ? (
                                                                    <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                                                                        <p>{embeddingCacheSummary(t('memory.embeddingCacheChapter'), retrievalStatus.counts)}</p>
                                                                        <p>{embeddingCacheSummary(t('memory.embeddingCacheEntity'), retrievalStatus.storyStateCounts.ENTITY)}</p>
                                                                        <p>{embeddingCacheSummary(t('memory.embeddingCacheFact'), retrievalStatus.storyStateCounts.FACT)}</p>
                                                                        <p>{embeddingCacheSummary(t('memory.embeddingCacheEpisode'), retrievalStatus.storyStateCounts.EPISODE)}</p>
                                                                    </div>
                                                                ) : (
                                                                    <p className="mt-1 text-xs text-muted-foreground">{t('memory.embeddingCacheUnknown')}</p>
                                                                )}
                                                            </div>
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => void handleUpdateAllEmbeddings()}
                                                                disabled={embeddingUpdating || !novel?.retrievalEmbeddingEnabled || !embeddingModel}
                                                            >
                                                                {embeddingUpdating
                                                                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                                    : <RefreshCw className="h-3.5 w-3.5" />}
                                                                {t('memory.updateAllEmbeddings')}
                                                            </Button>
                                                        </div>
                                                        {!novel?.retrievalEmbeddingEnabled && (
                                                            <p className="mt-2 text-xs text-muted-foreground">{t('memory.saveBeforeEmbeddingUpdate')}</p>
                                                        )}
                                                    </div>
                                                )}
                                            </SettingRow>

                                            <SettingRow
                                                label={t('memory.rerankerLabel')}
                                                htmlFor="retrieval-reranker-enabled"
                                                description={(
                                                    <>
                                                        <p>{t('memory.rerankerDescription')}</p>
                                                        {renderRetrievalModelNote('reranker')}
                                                    </>
                                                )}
                                                control={(
                                                    <Switch
                                                        id="retrieval-reranker-enabled"
                                                        checked={form.retrievalRerankerEnabled}
                                                        onCheckedChange={(retrievalRerankerEnabled) => patch({ retrievalRerankerEnabled })}
                                                        disabled={!form.retrievalRerankerEnabled && !rerankerModel}
                                                    />
                                                )}
                                            />

                                            <SettingRow
                                                label={t('memory.topKLabel')}
                                                htmlFor="retrieval-top-k"
                                                description={t('memory.topKDescription')}
                                                control={(
                                                    <Input
                                                        id="retrieval-top-k"
                                                        type="number"
                                                        min={1}
                                                        max={50}
                                                        step={1}
                                                        value={form.retrievalTopK}
                                                        onChange={(event) => patch({ retrievalTopK: event.target.value })}
                                                        className="w-20"
                                                    />
                                                )}
                                            />
                                        </SettingGroup>

                                        {retrievalError && <p className="text-xs text-destructive">{retrievalError}</p>}
                                    </SettingSection>
                                </div>
                            )}

                            {activeTab === 'agent' && (
                                <div className="space-y-6">
                                    <SettingSection title={t('agent.title')}>
                                        <SettingGroup>
                                            <SettingRow
                                                label={t('agent.showReasoningLabel')}
                                                htmlFor="agent-show-reasoning"
                                                description={t('agent.showReasoningDescription')}
                                                control={(
                                                    <Switch
                                                        id="agent-show-reasoning"
                                                        checked={form.agentShowReasoning}
                                                        onCheckedChange={(agentShowReasoning) => patch({ agentShowReasoning })}
                                                    />
                                                )}
                                            />
                                            <SettingRow
                                                label={t('agent.userInputLabel')}
                                                htmlFor="agent-user-input"
                                                description={t('agent.userInputDescription')}
                                                control={(
                                                    <Switch
                                                        id="agent-user-input"
                                                        checked={form.agentUserInputEnabled}
                                                        onCheckedChange={(agentUserInputEnabled) => patch({ agentUserInputEnabled })}
                                                    />
                                                )}
                                            />
                                            <SettingRow
                                                label={t('agent.autoCleanupLabel')}
                                                htmlFor="agent-session-auto-cleanup"
                                                description={t('agent.autoCleanupDescription')}
                                                control={(
                                                    <Switch
                                                        id="agent-session-auto-cleanup"
                                                        checked={form.agentSessionAutoCleanup}
                                                        onCheckedChange={(agentSessionAutoCleanup) => patch({ agentSessionAutoCleanup })}
                                                    />
                                                )}
                                            />
                                            <SettingRow
                                                label={t('agent.retentionLimitLabel')}
                                                htmlFor="agent-session-retention-limit"
                                                description={t('agent.retentionLimitDescription', { min: MIN_AGENT_SESSION_RETENTION_LIMIT })}
                                                dimmed={!form.agentSessionAutoCleanup}
                                                control={(
                                                    <Input
                                                        id="agent-session-retention-limit"
                                                        type="number"
                                                        min={MIN_AGENT_SESSION_RETENTION_LIMIT}
                                                        step={1}
                                                        value={form.agentSessionRetentionLimit}
                                                        onChange={(event) => patch({ agentSessionRetentionLimit: event.target.value })}
                                                        onBlur={() => {
                                                            const value = Number(form.agentSessionRetentionLimit)
                                                            const normalized = Number.isInteger(value)
                                                                ? Math.max(MIN_AGENT_SESSION_RETENTION_LIMIT, value)
                                                                : DEFAULT_AGENT_SESSION_RETENTION_LIMIT
                                                            patch({ agentSessionRetentionLimit: normalized.toString() })
                                                        }}
                                                        disabled={!form.agentSessionAutoCleanup}
                                                        // The row is already greyed out; fading the field again would all but hide it.
                                                        className="w-24 disabled:opacity-100"
                                                    />
                                                )}
                                            />
                                        </SettingGroup>
                                    </SettingSection>

                                    <AgentPetSettings
                                        enabled={form.agentPetEnabled}
                                        selectedPetId={form.agentPetId}
                                        onEnabledChange={(agentPetEnabled) => patch({ agentPetEnabled })}
                                        onSelectedPetChange={(agentPetId) => patch({ agentPetId })}
                                        onPetDeleted={(petId) => {
                                            if (novel?.agentPetId === petId) {
                                                onUpdate({ ...novel, agentPetId: DEFAULT_PET_ID })
                                            }
                                        }}
                                    />
                                </div>
                            )}
                        </SettingsBody>

                        <SettingsFooter
                            status={saveError
                                ? <span className="text-destructive">{saveError}</span>
                                : dirty && <span className="text-amber-600">{tSettings('unsavedChanges')}</span>}
                        >
                            <Button onClick={handleSave} disabled={saving}>
                                {saving ? t('saving') : t('saveChanges')}
                            </Button>
                        </SettingsFooter>
                    </>
                )}
            </SettingsDialogShell>
        </Dialog>
    )
}
