'use client'

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { PromptInputDefinition } from '@/lib/prompt-inputs'
import { promptApi, type ModelSet, type Prompt } from '@/lib/api'
import type { PromptCategory, PromptMessage } from '@/lib/prompts'
import { useDraftSaver } from '@/components/editor/library/use-draft-saver'
import type { DragEndEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import {
    attachModelRefSelection,
    attachModelSetSelection,
    buildModelSetMembersById,
    detachModelRefSelection,
    detachModelSetSelection,
    setPrimaryModelRefSelection,
    syncModelBindingSelection,
    type ModelBindingResult,
    type ModelBindingSelection,
    type ModelSetMembersById,
} from '@/lib/model-bindings'
import type { ModelRef } from '@/lib/model-refs'

import {
    HISTORY_CATEGORIES,
    coerceCategory,
    createLocalId,
    getNextRole,
    normalizeEditorTabForCategory,
    type PromptDraft,
    type PromptEditorTab,
    type PromptTranslateFn,
} from '@/components/editor/prompts/middle-panel-prompts-shared'
import { sameModelBindings, samePromptDraft, toPromptDraft, toPromptUpdate } from '@/components/editor/prompts/prompt-draft'

function toPromptNameKey(name: string) {
    return name.trim().toLocaleLowerCase()
}

/** Runs one binding edit per item, each on the result of the one before. */
function applyEach<T>(
    selection: ModelBindingSelection,
    items: readonly T[],
    edit: (selection: ModelBindingSelection, item: T) => ModelBindingResult
): ModelBindingResult {
    let result: ModelBindingResult = { modelRefs: selection.modelRefs ?? [], modelSetIds: selection.modelSetIds ?? [], changed: false }
    for (const item of items) {
        const next = edit(result, item)
        if (next.changed) result = next
    }
    return result
}

export function usePromptDraftManager(params: {
    prompts: Prompt[]
    modelSets: ModelSet[]
    modelSetsLoading: boolean
    selectedPromptId: string | null
    setPrompts: React.Dispatch<React.SetStateAction<Prompt[]>>
    setError: React.Dispatch<React.SetStateAction<string | null>>
    setActiveCategory: React.Dispatch<React.SetStateAction<PromptCategory>>
    setEditorTab: React.Dispatch<React.SetStateAction<PromptEditorTab>>
    showItem: (promptId: string) => void
    onPromptChanged: () => void
    readOnly: boolean
    t: PromptTranslateFn
}) {
    const { prompts, modelSets, modelSetsLoading, selectedPromptId, setPrompts, setError, setActiveCategory, setEditorTab, showItem, onPromptChanged, readOnly, t } = params

    const [draft, setDraft] = useState<PromptDraft | null>(null)
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
    const [isEditingName, setIsEditingName] = useState(false)

    // The open prompt as it is stored.
    const lastSavedRef = useRef<PromptDraft | null>(null)
    const latestDraftRef = useRef<PromptDraft | null>(null)
    // Every member counts, hidden models included: the server binds them the same way, and pickers
    // leave hidden ones out when they run the prompt.
    const setMembersById = useMemo(() => buildModelSetMembersById(modelSets), [modelSets])
    const catalogReadyRef = useRef(false)
    const previousSetMembersByIdRef = useRef<ModelSetMembersById>(new Map())

    /** Applies a binding edit to the draft and to the selected prompt in the list. */
    const applyBindingEdit = useCallback((edit: (selection: ModelBindingSelection) => ModelBindingResult) => {
        setDraft((prev) => {
            if (!prev) return prev
            const next = edit(prev)
            if (!next.changed) return prev
            return { ...prev, modelRefs: next.modelRefs, modelSetIds: next.modelSetIds }
        })
        setPrompts((prev) => prev.map((prompt) => {
            if (prompt.id !== selectedPromptId) return prompt
            const next = edit(prompt)
            if (!next.changed) return prompt
            return { ...prompt, modelRefs: next.modelRefs, modelSetIds: next.modelSetIds }
        }))
    }, [selectedPromptId, setPrompts])

    // The server already rewrote every prompt when a set changed; this brings the open one in line.
    useEffect(() => {
        if (modelSetsLoading) return

        if (!catalogReadyRef.current) {
            catalogReadyRef.current = true
            previousSetMembersByIdRef.current = setMembersById
            return
        }

        const previousSetMembersById = previousSetMembersByIdRef.current
        if (previousSetMembersById === setMembersById) return
        previousSetMembersByIdRef.current = setMembersById

        applyBindingEdit((selection) => syncModelBindingSelection({ selection, setMembersById, previousSetMembersById }))
    }, [applyBindingEdit, modelSetsLoading, setMembersById])

    const restorePromptName = useCallback((promptId: string, name: string) => {
        setDraft((prev) => (prev && prev.id === promptId ? { ...prev, name } : prev))
        setPrompts((prev) => prev.map((prompt) => (prompt.id === promptId ? { ...prompt, name } : prompt)))
    }, [setPrompts])

    const getPromptNameError = useCallback((promptDraft: PromptDraft) => {
        const name = promptDraft.name.trim()
        if (!name) return t('errors.nameCannotBeEmpty')

        const nameKey = toPromptNameKey(name)
        const duplicate = prompts.some((prompt) => prompt.id !== promptDraft.id && toPromptNameKey(prompt.name) === nameKey)
        return duplicate ? t('errors.nameAlreadyExists') : null
    }, [prompts, t])

    useEffect(() => {
        if (!selectedPromptId) {
            startTransition(() => {
                setDraft(null)
                setSaveState('idle')
                setIsEditingName(false)
            })
            lastSavedRef.current = null
            return
        }
        const prompt = prompts.find((item) => item.id === selectedPromptId)
        if (!prompt) return

        const lastSaved = lastSavedRef.current
        const isAnother = lastSaved?.id !== prompt.id
        // The open prompt stays as it is being written, unless something else has stored it anew since: an
        // updated preset, an import. What is only changed in the list, and saved later, is no newer.
        if (draft?.id === prompt.id && !isAnother && prompt.updatedAt <= lastSaved.updatedAt) return

        const loaded = toPromptDraft(prompt)
        startTransition(() => {
            setDraft(loaded)
            if (isAnother) showItem(loaded.id)
            setSaveState('idle')
            setIsEditingName(false)
        })
        // Both now, although the draft on screen follows a moment later: a save compares the two, and
        // would put the old text back.
        lastSavedRef.current = loaded
        latestDraftRef.current = loaded

        const category = coerceCategory(String(prompt.category))
        if (category) setActiveCategory(category)
        setEditorTab((prev) => normalizeEditorTabForCategory(prev, category))
    }, [draft?.id, prompts, selectedPromptId, setActiveCategory, setEditorTab, showItem])

    useEffect(() => {
        latestDraftRef.current = draft
    }, [draft])

    /** Sends one state of the draft to the server. Resolves to whether it was saved. */
    const saveDraft = async (sent: PromptDraft) => {
        setSaveState('saving')
        try {
            const { prompt } = readOnly
                ? await promptApi.updateModelBindings(sent.id, { modelRefs: sent.modelRefs, modelSetIds: sent.modelSetIds })
                : await promptApi.update(sent.id, toPromptUpdate(sent))
            setPrompts((prev) => prev.map((item) => (item.id === prompt.id ? prompt : item)))
            onPromptChanged()
            if (lastSavedRef.current?.id !== prompt.id) return true

            const stored = toPromptDraft(prompt)
            lastSavedRef.current = stored
            setError(null)
            if (latestDraftRef.current !== sent) {
                // Typed on meanwhile: that is saved next.
                setSaveState('idle')
                return true
            }
            // The server trims the name and keeps only models that exist.
            latestDraftRef.current = stored
            setDraft((prev) => (prev === sent ? stored : prev))
            setSaveState('saved')
            window.setTimeout(() => setSaveState((state) => (state === 'saved' ? 'idle' : state)), 900)
            return true
        } catch (error) {
            console.error(error)
            const lastSaved = lastSavedRef.current
            if (lastSaved?.id !== sent.id) return false
            setSaveState('error')
            const status = error && typeof error === 'object' && 'status' in error ? (error as { status?: unknown }).status : null
            if (status === 409) {
                if (latestDraftRef.current?.name === sent.name) restorePromptName(sent.id, lastSaved.name)
                setError(t('errors.nameAlreadyExists'))
            } else {
                const detail = error instanceof Error ? error.message : ''
                setError(detail ? `${t('status.saveFailed')}: ${detail}` : t('status.saveFailed'))
            }
            return false
        }
    }

    const draftSaver = useDraftSaver(() => {
        const lastSaved = lastSavedRef.current
        const current = latestDraftRef.current
        if (!current || lastSaved?.id !== current.id) return null
        // Prompts cloned from an official preset are read-only outside authoring mode, and the server
        // (PUT /prompts/[id]) enforces it. The models one runs on stay the author's choice: they are
        // saved through an endpoint of their own.
        if (readOnly) return sameModelBindings(current, lastSaved) ? null : saveDraft(current)
        if (samePromptDraft(current, lastSaved)) return null

        const nameError = current.name === lastSaved.name ? null : getPromptNameError(current)
        if (nameError) {
            setError(nameError)
            setSaveState('error')
            restorePromptName(current.id, lastSaved.name)
            return Promise.resolve(false)
        }
        return saveDraft(current)
    })

    useEffect(() => {
        const lastSaved = lastSavedRef.current
        if (!draft || lastSaved?.id !== draft.id) return
        const nameChanged = draft.name !== lastSaved.name
        // A name is saved once the author is done with it.
        if (nameChanged && isEditingName) draftSaver.cancel()
        else draftSaver.schedule(nameChanged ? 0 : 650)
    }, [draft, draftSaver, isEditingName])

    const handleUpdateDraftName = useCallback((value: string) => {
        setError(null)
        setDraft((prev) => (prev ? { ...prev, name: value } : prev))
        if (!value.trim()) return
        setPrompts((prev) => prev.map((prompt) => (prompt.id === selectedPromptId ? { ...prompt, name: value } : prompt)))
    }, [selectedPromptId, setError, setPrompts])

    const handleStartDraftNameEditing = useCallback(() => {
        setError(null)
        setIsEditingName(true)
    }, [setError])

    const handleEndDraftNameEditing = useCallback(() => {
        setIsEditingName(false)
    }, [])

    const handleUpdateDraftDescription = useCallback((value: string) => {
        setDraft((prev) => (prev ? { ...prev, description: value } : prev))
    }, [])

    const handleUpdateDraftNsfw = useCallback((isNsfw: boolean) => {
        setDraft((prev) => (prev ? { ...prev, isNsfw } : prev))
        setPrompts((prev) => prev.map((prompt) => (prompt.id === selectedPromptId ? { ...prompt, isNsfw } : prompt)))
    }, [selectedPromptId, setPrompts])

    const handleUpdateDraftAgentCallMode = useCallback((agentCallMode: Prompt['agentCallMode']) => {
        setDraft((prev) => (prev ? { ...prev, agentCallMode } : prev))
        setPrompts((prev) => prev.map((prompt) => (prompt.id === selectedPromptId ? { ...prompt, agentCallMode } : prompt)))
    }, [selectedPromptId, setPrompts])

    const handleUpdateDraftInputs = useCallback((inputs: PromptInputDefinition[]) => {
        setDraft((prev) => (prev ? { ...prev, inputs } : prev))
        setPrompts((prev) => prev.map((prompt) => (prompt.id === selectedPromptId ? { ...prompt, inputs } : prompt)))
    }, [selectedPromptId, setPrompts])

    /** Binds the models in the given order; sets whose members are now all bound are tagged too. */
    const handleAttachModelRefs = useCallback((refs: readonly ModelRef[]) => {
        if (refs.length === 0) return
        applyBindingEdit((selection) => applyEach(selection, refs, (current, ref) => attachModelRefSelection({
            selection: current,
            ref,
            modelSets,
            setMembersById,
        })))
    }, [applyBindingEdit, modelSets, setMembersById])

    /** Unbinds the models and untags every set that has one of them. */
    const handleDetachModelRefs = useCallback((refs: readonly ModelRef[]) => {
        if (refs.length === 0) return
        applyBindingEdit((selection) => applyEach(selection, refs, (current, ref) => detachModelRefSelection({
            selection: current,
            ref,
            setMembersById,
        })))
    }, [applyBindingEdit, setMembersById])

    const handleSetPrimaryModelRef = useCallback((ref: ModelRef) => {
        applyBindingEdit((selection) => setPrimaryModelRefSelection({ selection, ref }))
    }, [applyBindingEdit])

    const handleAttachModelSet = useCallback((setId: string) => {
        applyBindingEdit((selection) => attachModelSetSelection({ selection, setId, setMembersById }))
    }, [applyBindingEdit, setMembersById])

    const handleDetachModelSet = useCallback((setId: string) => {
        applyBindingEdit((selection) => detachModelSetSelection({ selection, setId, setMembersById }))
    }, [applyBindingEdit, setMembersById])

    const isComponent = coerceCategory(String(draft?.category ?? '')) === 'component'

    const systemMessage = useMemo(() => {
        if (!draft || isComponent) return null
        const first = draft.messages[0] ?? null
        if (!first || first.role !== 'system') {
            return { id: `${draft.id}-system`, role: 'system' as const, content: '' }
        }
        return first
    }, [draft, isComponent])

    const additionalMessages = useMemo(() => {
        if (!draft || isComponent) return []
        return draft.messages.slice(1)
    }, [draft, isComponent])

    const historyEnabled = useMemo(() => {
        const category = coerceCategory(String(draft?.category ?? ''))
        if (!category) return false
        return HISTORY_CATEGORIES.includes(category)
    }, [draft?.category])

    const historyCurrentValue = useMemo(() => {
        if (!draft) return ''
        if (isComponent) return draft.messages[0]?.content ?? ''
        return systemMessage?.content ?? ''
    }, [draft, isComponent, systemMessage])

    const handleUpdateSystemMessage = useCallback((content: string) => {
        setDraft((prev) => {
            if (!prev) return prev
            const messages = prev.messages.length > 0 ? [...prev.messages] : []
            if (messages.length === 0 || messages[0].role !== 'system') {
                messages.unshift({ id: `${prev.id}-system`, role: 'system', content })
            } else {
                messages[0] = { ...messages[0], content }
            }
            return { ...prev, messages }
        })
    }, [])

    const handleUpdateComponentMessage = useCallback((content: string) => {
        setDraft((prev) => {
            if (!prev) return prev
            if (coerceCategory(String(prev.category)) !== 'component') return prev
            const existing = prev.messages[0]
            const next: PromptMessage = {
                id: existing?.id ?? `${prev.id}-message`,
                role: existing?.role === 'user' || existing?.role === 'assistant' ? existing.role : 'assistant',
                content,
            }
            return { ...prev, messages: [next] }
        })
    }, [])

    const handleAddMessage = useCallback(() => {
        setDraft((prev) => {
            if (!prev) return prev
            if (coerceCategory(String(prev.category)) === 'component') return prev
            const nextRole = getNextRole(prev.messages)
            const next: PromptMessage = { id: createLocalId(), role: nextRole, content: '' }
            return { ...prev, messages: [...prev.messages, next] }
        })
    }, [])

    const handleUpdateAdditionalMessage = useCallback((messageId: string, updates: Partial<Pick<PromptMessage, 'role' | 'content'>>) => {
        setDraft((prev) => {
            if (!prev) return prev
            const index = prev.messages.findIndex((message) => message.id === messageId)
            if (index < 0) return prev
            if (index === 0 && prev.messages[0]?.role === 'system') return prev
            const next = [...prev.messages]
            next[index] = { ...next[index], ...updates }
            return { ...prev, messages: next }
        })
    }, [])

    const handleDeleteAdditionalMessage = useCallback((messageId: string) => {
        setDraft((prev) => {
            if (!prev) return prev
            const index = prev.messages.findIndex((message) => message.id === messageId)
            if (index < 0) return prev
            if (index === 0 && prev.messages[0]?.role === 'system') return prev
            if (coerceCategory(String(prev.category)) === 'component' && prev.messages.length <= 1) return prev
            return { ...prev, messages: prev.messages.filter((message) => message.id !== messageId) }
        })
    }, [])

    const handleCopyMessage = useCallback(async (messageId: string) => {
        if (!draft) return
        const message = draft.messages.find((item) => item.id === messageId)
        if (!message) return
        try {
            await navigator.clipboard.writeText(message.content ?? '')
        } catch (error) {
            console.error(error)
        }
    }, [draft])

    const handleDragEnd = useCallback((event: DragEndEvent) => {
        if (!draft || isComponent) return
        const { active, over } = event
        if (!over || active.id === over.id) return

        const oldIndex = additionalMessages.findIndex((message) => message.id === active.id)
        const newIndex = additionalMessages.findIndex((message) => message.id === over.id)
        if (oldIndex < 0 || newIndex < 0) return

        const reordered = arrayMove(additionalMessages, oldIndex, newIndex)
        setDraft((prev) => {
            if (!prev) return prev
            const first = prev.messages[0]
            return { ...prev, messages: [first, ...reordered] }
        })
    }, [additionalMessages, draft, isComponent])

    return {
        draft,
        draftSaver,
        saveState,
        isComponent,
        systemMessage,
        additionalMessages,
        historyEnabled,
        historyCurrentValue,
        handleStartDraftNameEditing,
        handleEndDraftNameEditing,
        handleUpdateDraftName,
        handleUpdateDraftDescription,
        handleUpdateDraftNsfw,
        handleUpdateDraftAgentCallMode,
        handleUpdateDraftInputs,
        handleAttachModelRefs,
        handleDetachModelRefs,
        handleSetPrimaryModelRef,
        handleAttachModelSet,
        handleDetachModelSet,
        handleUpdateSystemMessage,
        handleUpdateComponentMessage,
        handleAddMessage,
        handleUpdateAdditionalMessage,
        handleDeleteAdditionalMessage,
        handleCopyMessage,
        handleDragEnd,
    }
}
