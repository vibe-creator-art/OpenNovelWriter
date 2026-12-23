'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Bot, Check, Copy, MoreVertical, Plus, Sparkles, Trash2, Upload } from 'lucide-react'

import {
    agentApi,
    agentPresetApi,
    ApiError,
    type Agent,
    type BuiltinAgentPreset,
} from '@/lib/api'
import { findLibraryCleanupItems } from '@/lib/library-cleanup'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AgentPresetPublishDialog } from '@/components/editor/agents/agent-preset-publish-dialog'
import {
    LIBRARY_MENU,
    LibraryChip,
    LibraryDetail,
    LibraryDocEditor,
    LibraryEmptyDetail,
    LibraryHeader,
    LibraryLayout,
    LibraryLockMark,
    LibraryPresetSource,
    LibraryRow,
    LibrarySaveStatus,
    LibrarySidebar,
    LibrarySkeleton,
    LibraryTitleInput,
} from '@/components/editor/library/library-frame'
import { LibraryCleanup, type LibraryCleanupEntry } from '@/components/editor/library/library-cleanup'
import { closingSave } from '@/components/editor/library/draft-saver'
import { useDraftSaver } from '@/components/editor/library/use-draft-saver'
import { useItemKey } from '@/components/editor/library/use-item-key'
import { useLibraryItemOpen } from '@/components/editor/library/use-library-item-open'
import { LibraryPresetSection } from '@/components/editor/library/library-preset-section'
import { PanelEmpty, PanelRowAction, PanelSearch, toPreviewLine } from '@/components/editor/panel-list'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

type MiddlePanelAgentsProps = {
    novelId?: string
}

type AgentDraft = Pick<Agent, 'name' | 'content'>

function sortAgents(list: Agent[]) {
    return [...list].sort(
        (left, right) =>
            Number(right.enabled) - Number(left.enabled)
            || right.updatedAt.localeCompare(left.updatedAt)
            || left.name.localeCompare(right.name)
    )
}

export function MiddlePanelAgents({ novelId }: MiddlePanelAgentsProps) {
    const t = useTranslations('agents')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [agents, setAgents] = useState<Agent[]>([])
    const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
    const [searchQuery, setSearchQuery] = useState('')
    const [draftName, setDraftName] = useState('')
    const [draftContent, setDraftContent] = useState('')
    const [saveState, setSaveState] = useState<SaveState>('idle')

    const [builtinPresets, setBuiltinPresets] = useState<BuiltinAgentPreset[]>([])
    const [builtinPresetsLoading, setBuiltinPresetsLoading] = useState(true)
    const [builtinPresetsError, setBuiltinPresetsError] = useState<string | null>(null)
    const [presetAuthoringEnabled, setPresetAuthoringEnabled] = useState(false)
    const [cloningPresetId, setCloningPresetId] = useState<string | null>(null)
    const [cloningAllPresets, setCloningAllPresets] = useState(false)
    const [cloneOverwritePresetId, setCloneOverwritePresetId] = useState<string | null>(null)
    const [cloneConflictNames, setCloneConflictNames] = useState<string[]>([])
    const [cloneOverwriteConfirmOpen, setCloneOverwriteConfirmOpen] = useState(false)
    const [publishDialogOpen, setPublishDialogOpen] = useState(false)
    const [publishDialogMode, setPublishDialogMode] = useState<'create' | 'overwrite'>('create')
    const [publishPresetName, setPublishPresetName] = useState('')
    const [publishDescription, setPublishDescription] = useState('')
    const [publishOverwritePresetId, setPublishOverwritePresetId] = useState('')
    const [publishBusy, setPublishBusy] = useState(false)
    const [publishError, setPublishError] = useState<string | null>(null)

    const lastSavedRef = useRef<(AgentDraft & Pick<Agent, 'id'>) | null>(null)
    const latestDraftRef = useRef<AgentDraft>({ name: '', content: '' })
    const hasRestoredViewStateRef = useRef(false)
    const hasInitializedPersistenceRef = useRef(false)

    const storageKey = useMemo(() => `editor_agent_view_state_${novelId ?? 'global'}`, [novelId])
    const [itemOpen, setItemOpen] = useLibraryItemOpen('agents', novelId)
    const { itemKey, expectCopy, showItem } = useItemKey()

    const loadAgents = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            await closingSave()
            const { agents: list } = await agentApi.list()
            const sorted = sortAgents(list)
            setAgents(sorted)
            setSelectedAgentId((prevSelected) => {
                if (prevSelected && sorted.some((agent) => agent.id === prevSelected)) return prevSelected
                return sorted[0]?.id ?? null
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : t('errors.loadFailed')
            setError(message)
        } finally {
            setLoading(false)
        }
    }, [t])

    useEffect(() => {
        void loadAgents()
    }, [loadAgents])

    const loadBuiltinPresets = useCallback(async () => {
        setBuiltinPresetsLoading(true)
        setBuiltinPresetsError(null)
        try {
            const { authoringEnabled, presets } = await agentPresetApi.list()
            setPresetAuthoringEnabled(authoringEnabled)
            setBuiltinPresets(presets)
            setPublishOverwritePresetId((prev) => {
                if (prev && presets.some((preset) => preset.presetId === prev)) return prev
                return presets[0]?.presetId ?? ''
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load presets'
            setBuiltinPresetsError(message)
        } finally {
            setBuiltinPresetsLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadBuiltinPresets()
    }, [loadBuiltinPresets])

    useEffect(() => {
        if (typeof window === 'undefined') return
        if (hasRestoredViewStateRef.current) return

        const raw = window.localStorage.getItem(storageKey)
        if (raw) {
            try {
                const parsed = JSON.parse(raw) as { selectedAgentId?: string | null }
                if (typeof parsed.selectedAgentId === 'string' && parsed.selectedAgentId.trim()) {
                    setSelectedAgentId(parsed.selectedAgentId)
                }
            } catch {
                // Ignore invalid local state.
            }
        }

        hasRestoredViewStateRef.current = true
    }, [storageKey])

    useEffect(() => {
        if (typeof window === 'undefined') return
        if (!hasRestoredViewStateRef.current) return
        if (!hasInitializedPersistenceRef.current) {
            hasInitializedPersistenceRef.current = true
            return
        }

        window.localStorage.setItem(
            storageKey,
            JSON.stringify({
                selectedAgentId,
            })
        )
    }, [selectedAgentId, storageKey])

    const selectedAgent = useMemo(
        () => agents.find((agent) => agent.id === selectedAgentId) ?? null,
        [agents, selectedAgentId]
    )
    const editorReadOnly = useMemo(
        () => Boolean(selectedAgent?.sourcePresetId) && !presetAuthoringEnabled,
        [presetAuthoringEnabled, selectedAgent?.sourcePresetId]
    )
    const agentPresetUpdate = useMemo(() => {
        const sourceId = selectedAgent?.sourcePresetId ?? null
        const clonedRevision = selectedAgent?.sourcePresetRevision ?? null
        if (!sourceId) return { sourceId: null as string | null, clonedRevision: null as number | null, newerRevision: null as number | null }
        const current = builtinPresets.find((preset) => preset.presetId === sourceId) ?? null
        const newerRevision = current != null && clonedRevision != null && current.revision > clonedRevision ? current.revision : null
        return { sourceId, clonedRevision, newerRevision }
    }, [builtinPresets, selectedAgent?.sourcePresetId, selectedAgent?.sourcePresetRevision])

    useEffect(() => {
        if (!selectedAgent) {
            setDraftName('')
            setDraftContent('')
            setSaveState('idle')
            lastSavedRef.current = null
            return
        }

        const { id, name, content } = selectedAgent
        const lastSaved = lastSavedRef.current
        // The text this editor saved itself, or the same text on an agent that was turned on or off.
        // The author may have typed on since, so the draft stays.
        if (lastSaved?.id === id && lastSaved.name === name && lastSaved.content === content) return

        if (lastSaved?.id !== id) showItem(id)
        setDraftName(name)
        setDraftContent(content)
        latestDraftRef.current = { name, content }
        lastSavedRef.current = { id, name, content }
        setSaveState('idle')
    }, [selectedAgent, showItem])

    /** Sends one state of the draft to the server. Resolves to whether it was saved. */
    const saveDraft = async (agentId: string, draft: AgentDraft) => {
        setSaveState('saving')
        try {
            const { agent } = await agentApi.update(agentId, draft)
            setAgents((prev) => sortAgents(prev.map((item) => (item.id === agentId ? agent : item))))
            if (lastSavedRef.current?.id !== agentId) return true

            const { name, content } = agent
            lastSavedRef.current = { id: agentId, name, content }
            setError(null)
            if (latestDraftRef.current !== draft) {
                // Typed on meanwhile: that is saved next.
                setSaveState('idle')
                return true
            }
            // The server trims the name and ends the text with a newline.
            latestDraftRef.current = { name, content }
            setDraftName(name)
            setDraftContent(content)
            setSaveState('saved')
            window.setTimeout(() => setSaveState((state) => (state === 'saved' ? 'idle' : state)), 900)
            return true
        } catch (err) {
            console.error(err)
            if (lastSavedRef.current?.id !== agentId) return false
            setSaveState('error')
            const status = err && typeof err === 'object' && 'status' in err ? (err as { status?: unknown }).status : null
            if (status === 409) {
                setError(t('errors.nameAlreadyExists'))
            } else if (status === 400) {
                setError(t('errors.nameCannotBeEmpty'))
            } else {
                setError(err instanceof Error ? err.message : t('errors.saveFailed'))
            }
            return false
        }
    }

    const draftSaver = useDraftSaver(() => {
        const lastSaved = lastSavedRef.current
        const draft = latestDraftRef.current
        if (!lastSaved || editorReadOnly) return null
        if (draft.name === lastSaved.name && draft.content === lastSaved.content) return null
        return saveDraft(lastSaved.id, draft)
    })

    const editDraft = (changes: Partial<AgentDraft>) => {
        const draft = { ...latestDraftRef.current, ...changes }
        latestDraftRef.current = draft
        setError(null)
        setDraftName(draft.name)
        setDraftContent(draft.content)
        draftSaver.schedule(650)
    }

    /** Opens an agent once the one that is open has saved. If that fails, the open one stays. */
    const openAgent = useCallback(async (agentId: string) => {
        if (agentId !== selectedAgentId && !(await draftSaver.flush())) return
        setSelectedAgentId(agentId)
        setItemOpen(true)
    }, [draftSaver, selectedAgentId, setItemOpen])

    const filteredAgents = useMemo(() => {
        const normalized = searchQuery.trim().toLowerCase()
        if (!normalized) return agents

        return agents.filter((agent) => {
            const name = agent.name.toLowerCase()
            const content = agent.content.toLowerCase()
            return name.includes(normalized) || content.includes(normalized)
        })
    }, [agents, searchQuery])

    const handleCreate = useCallback(async () => {
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            const { agent } = await agentApi.create({ name: t('actions.newAgentName') })
            setAgents((prev) => sortAgents([agent, ...prev]))
            await openAgent(agent.id)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.createFailed')}: ${detail}` : t('errors.createFailed'))
        }
    }, [draftSaver, openAgent, t])

    const handleEnable = useCallback(async (agent: Agent) => {
        if (agent.enabled) return
        // The server writes the whole agent back: a save running meanwhile could be undone.
        if (!(await draftSaver.flush())) return

        try {
            setError(null)
            const { agent: updated } = await agentApi.update(agent.id, { enabled: true })
            setAgents((prev) =>
                sortAgents(
                    prev.map((item) => {
                        if (item.id === updated.id) return updated
                        return item.enabled ? { ...item, enabled: false } : item
                    })
                )
            )
        } catch (err) {
            console.error(err)
            setError(err instanceof Error ? err.message : t('errors.enableFailed'))
        }
    }, [draftSaver, t])

    const handleDelete = useCallback(async () => {
        if (!selectedAgent) return
        draftSaver.cancel()

        try {
            setError(null)
            await agentApi.delete(selectedAgent.id)
            const remaining = agents.filter((agent) => agent.id !== selectedAgent.id)
            const sorted = sortAgents(remaining)
            setAgents(sorted)
            setSelectedAgentId((prevSelected) => (prevSelected === selectedAgent.id ? sorted[0]?.id ?? null : prevSelected))
            setItemOpen(false)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.deleteFailed')}: ${detail}` : t('errors.deleteFailed'))
        }
    }, [agents, draftSaver, selectedAgent, setItemOpen, t])

    const handleCloneAgent = useCallback(async () => {
        if (!selectedAgent) return
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            const { agent } = await agentApi.clone(selectedAgent.id)
            expectCopy(agent.id)
            setAgents((prev) => sortAgents([agent, ...prev]))
            await openAgent(agent.id)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.cloneFailed')}: ${detail}` : t('errors.cloneFailed'))
        }
    }, [draftSaver, expectCopy, openAgent, selectedAgent, t])

    const handleClonePreset = useCallback(async (presetId: string, overwriteExisting = false) => {
        if (!(await draftSaver.flush())) return
        setCloningPresetId(presetId)
        setBuiltinPresetsError(null)
        try {
            const { agents: importedAgents } = await agentPresetApi.clone(presetId, { overwriteExisting })
            const importedIds = new Set(importedAgents.map((agent) => agent.id))
            setAgents((prev) => sortAgents([...importedAgents, ...prev.filter((agent) => !importedIds.has(agent.id))]))

            const preset = builtinPresets.find((item) => item.presetId === presetId) ?? null
            const entryKey = (preset?.name ?? importedAgents[0]?.name ?? '').trim().toLowerCase()
            const entryAgent = importedAgents.find((agent) => agent.name.trim().toLowerCase() === entryKey) ?? importedAgents[0] ?? null
            if (entryAgent) await openAgent(entryAgent.id)

            setCloneOverwriteConfirmOpen(false)
            setCloneOverwritePresetId(null)
            setCloneConflictNames([])
        } catch (err) {
            if (err instanceof ApiError) {
                const data = err.data as { code?: unknown; names?: unknown } | undefined
                const names = Array.isArray(data?.names)
                    ? data.names.filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
                    : []

                if (err.status === 409 && data?.code === 'AGENT_NAME_ALREADY_EXISTS' && names.length > 0 && !overwriteExisting) {
                    setCloneOverwritePresetId(presetId)
                    setCloneConflictNames(names)
                    setCloneOverwriteConfirmOpen(true)
                    return
                }
            }

            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningPresetId((prev) => (prev === presetId ? null : prev))
        }
    }, [builtinPresets, draftSaver, openAgent, t])

    const handleConfirmCloneOverwrite = useCallback(async () => {
        if (!cloneOverwritePresetId) return
        await handleClonePreset(cloneOverwritePresetId, true)
    }, [cloneOverwritePresetId, handleClonePreset])

    const handleCloneAllPresets = useCallback(async () => {
        setCloningAllPresets(true)
        setBuiltinPresetsError(null)
        try {
            const allImported: Agent[] = []
            for (const preset of builtinPresets) {
                const { agents: importedAgents } = await agentPresetApi.clone(preset.presetId, { overwriteExisting: true })
                allImported.push(...importedAgents)
            }
            if (allImported.length > 0) {
                const importedIds = new Set(allImported.map((agent) => agent.id))
                setAgents((prev) => sortAgents([...allImported, ...prev.filter((agent) => !importedIds.has(agent.id))]))
            }
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningAllPresets(false)
        }
    }, [builtinPresets, t])

    const handleOpenPublishDialog = useCallback((mode: 'create' | 'overwrite') => {
        if (!selectedAgent) return

        const agentName = draftName.trim() || t('actions.newAgentName')
        const key = agentName.trim().toLowerCase()
        const matchingPreset =
            (selectedAgent.sourcePresetId
                ? builtinPresets.find((preset) => preset.presetId === selectedAgent.sourcePresetId)
                : null)
            ?? builtinPresets.find(
                (preset) => preset.name.trim().toLowerCase() === key
            )
            ?? builtinPresets[0]
            ?? null

        setPublishDialogMode(mode)
        setPublishPresetName(agentName)
        setPublishDescription(matchingPreset?.description ?? '')
        setPublishOverwritePresetId(matchingPreset?.presetId ?? '')
        setPublishError(null)
        setPublishDialogOpen(true)
    }, [builtinPresets, draftName, selectedAgent, t])

    const handlePublishDialogOpenChange = useCallback((open: boolean) => {
        setPublishDialogOpen(open)
        if (!open) setPublishError(null)
    }, [])

    const handleSubmitPublishDialog = useCallback(async () => {
        if (!selectedAgent) return

        setPublishBusy(true)
        setPublishError(null)
        try {
            const description = publishDescription.trim() ? publishDescription.trim() : null
            if (publishDialogMode === 'create') {
                await agentPresetApi.publish({
                    agentId: selectedAgent.id,
                    name: publishPresetName,
                    description,
                })
            } else {
                if (!publishOverwritePresetId) {
                    throw new Error(t('presets.errors.selectPreset'))
                }
                await agentPresetApi.update(publishOverwritePresetId, {
                    agentId: selectedAgent.id,
                    name: publishPresetName,
                    description,
                })
            }

            await loadBuiltinPresets()
            setPublishDialogOpen(false)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setPublishError(detail || t('presets.errors.publishFailed'))
        } finally {
            setPublishBusy(false)
        }
    }, [loadBuiltinPresets, publishDescription, publishDialogMode, publishOverwritePresetId, publishPresetName, selectedAgent, t])

    const saveLabel = useMemo(() => {
        if (saveState === 'saving') return t('status.saving')
        if (saveState === 'saved') return t('status.saved')
        if (saveState === 'error') return t('status.saveFailed')
        return ''
    }, [saveState, t])

    const presetItems = useMemo(
        () => builtinPresets.map((preset) => ({
            id: preset.presetId,
            name: preset.name,
            description: preset.description,
            meta: t('presets.revision', { revision: preset.revision.toFixed(1) }),
        })),
        [builtinPresets, t]
    )

    // What the clean-up would delete: every agent that is not a clone of a current official preset,
    // which is an agent named after it.
    const cleanupEntries = useMemo<LibraryCleanupEntry[]>(
        () => findLibraryCleanupItems(agents, builtinPresets.map((preset) => preset.name)).map(({ item, reason }) => ({
            id: item.id,
            name: item.name,
            reason,
            icon: Bot,
            detail: toPreviewLine(item.content),
            note: item.enabled ? 'inUse' : undefined,
        })),
        [agents, builtinPresets]
    )

    const handleCleaned = useCallback((deletedIds: string[]) => {
        const deleted = new Set(deletedIds)
        const remaining = agents.filter((agent) => !deleted.has(agent.id))
        setAgents(remaining)
        setSelectedAgentId((prevSelected) => (prevSelected && !deleted.has(prevSelected) ? prevSelected : remaining[0]?.id ?? null))
    }, [agents])

    if (loading) return <LibrarySkeleton label={t('library.loading')} width="doc" />

    const newButton = (
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void handleCreate()}>
            <Plus className="h-4 w-4" />
            {t('actions.new')}
        </Button>
    )

    return (
        <>
        <LibraryLayout
            itemOpen={itemOpen && selectedAgent !== null}
            backLabel={t('library.backToList')}
            onBack={() => setItemOpen(false)}
            error={error}
            itemKey={itemKey}
        >
            <LibrarySidebar
                error={error}
                toolbar={
                    <>
                        <PanelSearch
                            className="max-md:h-10"
                            value={searchQuery}
                            onChange={setSearchQuery}
                            placeholder={t('library.searchPlaceholder')}
                        />
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0 max-md:size-10"
                            title={t('actions.new')}
                            aria-label={t('actions.new')}
                            onClick={() => void handleCreate()}
                        >
                            <Plus className="h-4 w-4" />
                        </Button>
                    </>
                }
                footer={
                    <>
                        <LibraryPresetSection
                            title={t('presets.title')}
                            description={t('presets.description')}
                            presets={presetItems}
                            loading={builtinPresetsLoading}
                            error={builtinPresetsError}
                            cloningId={cloningPresetId}
                            cloningAll={cloningAllPresets}
                            labels={{
                                loading: t('presets.loading'),
                                empty: t('presets.empty'),
                                clone: t('presets.clone'),
                                cloneAll: t('presets.cloneAll'),
                            }}
                            onClone={(presetId) => void handleClonePreset(presetId, false)}
                            onCloneAll={() => void handleCloneAllPresets()}
                            overwrite={{
                                open: cloneOverwriteConfirmOpen,
                                names: cloneConflictNames,
                                title: t('presets.overwriteDialog.title'),
                                description: t('presets.overwriteDialog.description'),
                                confirm: t('presets.overwriteDialog.confirm'),
                                confirming: t('presets.cloning'),
                                cancel: t('presets.cancel'),
                                onOpenChange: (open) => {
                                    setCloneOverwriteConfirmOpen(open)
                                    if (!open) {
                                        setCloneOverwritePresetId(null)
                                        setCloneConflictNames([])
                                    }
                                },
                                onConfirm: () => void handleConfirmCloneOverwrite(),
                            }}
                        />
                        {builtinPresets.length > 0 && (
                            <LibraryCleanup
                                kind="agents"
                                entries={cleanupEntries}
                                keptCount={agents.length - cleanupEntries.length}
                                onCleaned={handleCleaned}
                            />
                        )}
                    </>
                }
            >
                {agents.length === 0 ? (
                    <PanelEmpty
                        icon={<Bot />}
                        title={t('library.empty')}
                        description={builtinPresets.length > 0 ? t('presets.description') : undefined}
                        action={
                            builtinPresets.length > 0 ? (
                                <Button
                                    size="sm"
                                    className="gap-1.5"
                                    disabled={cloningAllPresets}
                                    onClick={() => void handleCloneAllPresets()}
                                >
                                    <Sparkles className="h-4 w-4" />
                                    {t('presets.cloneAll')}
                                </Button>
                            ) : newButton
                        }
                    />
                ) : filteredAgents.length === 0 ? (
                    <PanelEmpty description={t('library.noMatches')} />
                ) : (
                    <div className="space-y-px">
                        {filteredAgents.map((agent) => (
                            <LibraryRow
                                key={agent.id}
                                title={agent.name}
                                selected={agent.id === selectedAgentId}
                                onSelect={() => void openAgent(agent.id)}
                                badge={
                                    <>
                                        {agent.sourcePresetId && <LibraryLockMark label={t('editor.presetChip')} />}
                                        {agent.enabled && (
                                            <LibraryChip tone="indigo" className="h-[18px] px-1.5 text-[11px]">
                                                {t('actions.enabled')}
                                            </LibraryChip>
                                        )}
                                    </>
                                }
                                secondary={toPreviewLine(agent.content) || undefined}
                                actions={
                                    !agent.enabled && (
                                        <PanelRowAction label={t('actions.enableAgent')} onClick={() => void handleEnable(agent)}>
                                            <Check />
                                        </PanelRowAction>
                                    )
                                }
                            />
                        ))}
                    </div>
                )}
            </LibrarySidebar>

            <LibraryDetail>
                {!selectedAgent ? (
                    <LibraryEmptyDetail icon={<Bot />} title={t('editor.emptyState')} action={newButton} />
                ) : (
                    <>
                        <LibraryHeader
                            width="doc"
                            title={
                                <LibraryTitleInput
                                    value={draftName}
                                    disabled={editorReadOnly}
                                    onChange={(event) => editDraft({ name: event.target.value })}
                                    placeholder={t('editor.namePlaceholder')}
                                    aria-label={t('editor.name')}
                                />
                            }
                            status={<LibrarySaveStatus state={saveState} label={saveLabel} />}
                            actions={
                                <>
                                    {selectedAgent.enabled ? (
                                        <LibraryChip tone="indigo">
                                            <Check />
                                            {t('actions.enabled')}
                                        </LibraryChip>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 gap-1.5 px-2.5 text-xs"
                                            onClick={() => void handleEnable(selectedAgent)}
                                        >
                                            <Check className="size-3.5" />
                                            {t('actions.enableAgent')}
                                        </Button>
                                    )}
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8"
                                                title={t('actions.more')}
                                                aria-label={t('actions.more')}
                                            >
                                                <MoreVertical className="h-4 w-4" />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className={LIBRARY_MENU}>
                                            {presetAuthoringEnabled && (
                                                <>
                                                    <DropdownMenuItem onClick={() => handleOpenPublishDialog('create')}>
                                                        <Upload />
                                                        {t('presets.publish.createMenu')}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem onClick={() => handleOpenPublishDialog('overwrite')}>
                                                        <Upload />
                                                        {t('presets.publish.overwriteMenu')}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuSeparator />
                                                </>
                                            )}
                                            <DropdownMenuItem onClick={() => void handleCloneAgent()}>
                                                <Copy />
                                                {t('actions.cloneAgent')}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem variant="destructive" onClick={() => void handleDelete()}>
                                                <Trash2 />
                                                {t('actions.deleteAgent')}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </>
                            }
                            meta={
                                editorReadOnly ? (
                                    <LibraryPresetSource
                                        label={
                                            agentPresetUpdate.clonedRevision != null
                                                ? t('editor.presetChipVersioned', { revision: agentPresetUpdate.clonedRevision.toFixed(1) })
                                                : t('editor.presetChip')
                                        }
                                        hint={t('editor.presetReadOnlyNotice')}
                                        cloneLabel={t('editor.cloneToEdit')}
                                        onClone={() => void handleCloneAgent()}
                                        updateLabel={
                                            agentPresetUpdate.newerRevision != null
                                                ? t('editor.presetUpdate', { revision: agentPresetUpdate.newerRevision.toFixed(1) })
                                                : undefined
                                        }
                                        onUpdate={() => {
                                            if (agentPresetUpdate.sourceId) void handleClonePreset(agentPresetUpdate.sourceId, true)
                                        }}
                                    />
                                ) : undefined
                            }
                        />

                        <LibraryDocEditor
                            fileName="AGENTS.md"
                            countLabel={t('editor.charCount', { count: draftContent.replace(/\s/g, '').length })}
                            value={draftContent}
                            readOnly={editorReadOnly}
                            onChange={(content) => editDraft({ content })}
                            placeholder={t('editor.placeholder')}
                        />
                    </>
                )}
            </LibraryDetail>
        </LibraryLayout>

        <AgentPresetPublishDialog
            open={publishDialogOpen}
            mode={publishDialogMode}
            presets={builtinPresets}
            presetName={publishPresetName}
            description={publishDescription}
            overwritePresetId={publishOverwritePresetId}
            busy={publishBusy}
            error={publishError}
            onOpenChange={handlePublishDialogOpenChange}
            onPresetNameChange={setPublishPresetName}
            onDescriptionChange={setPublishDescription}
            onOverwritePresetIdChange={setPublishOverwritePresetId}
            onSubmit={() => void handleSubmitPublishDialog()}
        />
        </>
    )
}
