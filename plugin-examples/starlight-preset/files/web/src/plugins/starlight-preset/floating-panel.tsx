'use client'

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from 'next-intl'
import {
    BookmarkPlus,
    Check,
    ChevronDown,
    ChevronRight,
    Download,
    ExternalLink,
    EyeOff,
    HelpCircle,
    Info,
    Loader2,
    RotateCcw,
    Sparkles,
    Star,
    Trash2,
    X,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fetchApi } from '@/lib/api'
import { dispatchPromptsChangedEvent, PROMPTS_CHANGED_EVENT } from '@/lib/prompt-events'
import { cn } from '@/lib/utils'
import {
    matchesFeatureProfile,
    profileSnapshotToValues,
    STARLIGHT_AUTHOR,
    STARLIGHT_BUILTIN_PROFILES,
    STARLIGHT_FACTORY_DEFAULTS,
    STARLIGHT_LICENSE_LABEL,
    STARLIGHT_REPO_URL,
    STARLIGHT_SECTIONS,
    STARLIGHT_VERSION,
    valuesToProfileSnapshot,
    type StarlightControlInput,
    type StarlightFeatureProfile,
    type StarlightInputId,
    type StarlightInputValue,
    type StarlightPluginStateResponse,
    type StarlightPromptSummary,
    type StarlightSectionKey,
    type StarlightValuesMap,
} from '@/plugins/starlight-preset/constants'
import { useStarlightText } from '@/plugins/starlight-preset/text'
import { useStarlightUiStore, type StarlightFabPosition } from '@/plugins/starlight-preset/ui-store'

const ROUTE = '/plugins/starlight-preset'
const FAB_SIZE = 44
const VIEWPORT_MARGIN = 12
const DRAG_THRESHOLD = 4
const PANEL_WIDTH = 384
const PANEL_MAX_HEIGHT = 600

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

type DragState = {
    pointerId: number
    startX: number
    startY: number
    origin: StarlightFabPosition
    current: StarlightFabPosition
    moved: boolean
}

function clampFabPosition(pos: StarlightFabPosition, width: number, height: number): StarlightFabPosition {
    const maxX = Math.max(VIEWPORT_MARGIN, width - FAB_SIZE - VIEWPORT_MARGIN)
    const maxY = Math.max(VIEWPORT_MARGIN, height - FAB_SIZE - VIEWPORT_MARGIN)
    return {
        x: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(pos.x)), maxX),
        y: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(pos.y)), maxY),
    }
}

function defaultFabPosition(width: number, height: number): StarlightFabPosition {
    // Dock near right mid-lower edge so it stays clear of the top bar and bottom-right AgentPet.
    return clampFabPosition(
        { x: width - FAB_SIZE - 18, y: Math.round(height * 0.62) },
        width,
        height
    )
}

function countActiveInSection(values: StarlightValuesMap, inputIds: readonly StarlightInputId[]): number {
    let count = 0
    for (const id of inputIds) {
        const value = values[id]
        if (!value) continue
        if (value.kind === 'checkbox') {
            if (value.checked) count += 1
        } else if (value.dropdownOptionIds.length > 0 || value.text.trim().length > 0) {
            count += value.dropdownOptionIds.length > 0 ? value.dropdownOptionIds.length : 1
        }
    }
    return count
}

export function StarlightFloatingPanel() {
    const text = useStarlightText()
    const locale = useLocale()
    const isZh = locale.startsWith('zh')

    const {
        fabVisible,
        fabPosition,
        expandedSections,
        selectedPromptId,
        panelOpen,
        setFabVisible,
        setFabPosition,
        toggleSection,
        setSelectedPromptId,
        closePanel,
        togglePanel,
    } = useStarlightUiStore()

    const [mounted, setMounted] = useState(false)
    const [viewport, setViewport] = useState({ width: 1280, height: 800 })
    const [dragPos, setDragPos] = useState<StarlightFabPosition | null>(null)
    const dragRef = useRef<DragState | null>(null)

    const [data, setData] = useState<StarlightPluginStateResponse | null>(null)
    const [loading, setLoading] = useState(false)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
    const [saveErrorDetail, setSaveErrorDetail] = useState<string | null>(null)

    const [installSetDefault, setInstallSetDefault] = useState(true)
    const [installing, setInstalling] = useState(false)
    const [settingDefault, setSettingDefault] = useState(false)

    const [openHelpId, setOpenHelpId] = useState<StarlightInputId | null>(null)
    const [aboutOpen, setAboutOpen] = useState(false)
    const [confirmReset, setConfirmReset] = useState(false)
    const [saveProfileOpen, setSaveProfileOpen] = useState(false)
    const [newProfileName, setNewProfileName] = useState('')
    const [profileBusy, setProfileBusy] = useState(false)
    const [customLengthDraft, setCustomLengthDraft] = useState('')

    const saveSeqRef = useRef(0)
    const selfEventAtRef = useRef(0)
    const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const lengthTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
        setMounted(true)
        const syncViewport = () => setViewport({ width: window.innerWidth, height: window.innerHeight })
        syncViewport()
        window.addEventListener('resize', syncViewport)
        return () => window.removeEventListener('resize', syncViewport)
    }, [])

    useEffect(() => {
        return () => {
            if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
            if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
        }
    }, [])

    const fetchState = useCallback(async (opts?: { silent?: boolean }) => {
        if (!opts?.silent) setLoading(true)
        setLoadError(null)
        try {
            const result = await fetchApi<StarlightPluginStateResponse>(ROUTE)
            setData(result)
        } catch (err) {
            setLoadError(err instanceof Error ? err.message : 'Failed to load Starlight preset')
        } finally {
            if (!opts?.silent) setLoading(false)
        }
    }, [])

    // Initial lightweight fetch so the orb knows install status; also refresh whenever opened.
    useEffect(() => {
        if (!mounted) return
        void fetchState({ silent: !panelOpen })
    }, [mounted, panelOpen, fetchState])

    // Stay synced if the user clones/deletes/edits prompts on the Prompts tab.
    useEffect(() => {
        const handlePromptsChanged = () => {
            if (Date.now() - selfEventAtRef.current < 400) return
            void fetchState({ silent: true })
        }
        window.addEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
        return () => window.removeEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
    }, [fetchState])

    // Close on Escape when panel is open.
    useEffect(() => {
        if (!panelOpen) return
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                if (openHelpId) setOpenHelpId(null)
                else if (aboutOpen) setAboutOpen(false)
                else if (saveProfileOpen) setSaveProfileOpen(false)
                else closePanel()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [panelOpen, openHelpId, aboutOpen, saveProfileOpen, closePanel])

    const activePrompt: StarlightPromptSummary | null = useMemo(() => {
        const list = data?.prompts ?? []
        if (list.length === 0) return null
        if (selectedPromptId) {
            const matched = list.find((item) => item.id === selectedPromptId)
            if (matched) return matched
        }
        return list[0] ?? null
    }, [data?.prompts, selectedPromptId])

    // Sync local custom length text input when active prompt or its saved length changes externally.
    const savedCustomLength =
        activePrompt?.values.sl_length?.kind === 'custom' ? activePrompt.values.sl_length.text : ''
    useEffect(() => {
        setCustomLengthDraft(savedCustomLength)
    }, [activePrompt?.id, savedCustomLength])

    const allProfiles: StarlightFeatureProfile[] = useMemo(
        () => [...STARLIGHT_BUILTIN_PROFILES, ...(data?.customProfiles ?? [])],
        [data?.customProfiles]
    )

    const missingSkills = useMemo(
        () => (data?.skills ?? []).filter((skill) => !skill.installed),
        [data?.skills]
    )

    const needsPromptUpdate = useMemo(() => {
        if (!activePrompt || !data?.presetRevision) return false
        return (
            activePrompt.sourcePresetId === 'preset-starlight'
            && activePrompt.sourcePresetRevision != null
            && activePrompt.sourcePresetRevision < data.presetRevision
        )
    }, [activePrompt, data?.presetRevision])

    const notifyPromptsChanged = useCallback(() => {
        selfEventAtRef.current = Date.now()
        dispatchPromptsChangedEvent()
    }, [])

    const persistDefaults = useCallback(async (promptId: string, patch: StarlightValuesMap) => {
        // Optimistic update on local state immediately.
        setData((prev) => {
            if (!prev) return prev
            return {
                ...prev,
                prompts: prev.prompts.map((prompt) =>
                    prompt.id === promptId
                        ? { ...prompt, values: { ...prompt.values, ...patch } }
                        : prompt
                ),
            }
        })

        const seq = ++saveSeqRef.current
        setSaveStatus('saving')
        setSaveErrorDetail(null)
        try {
            const nextState = await fetchApi<StarlightPluginStateResponse>(ROUTE, {
                method: 'PUT',
                body: JSON.stringify({ promptId, values: patch }),
            })
            if (saveSeqRef.current === seq) {
                setData(nextState)
                setSaveStatus('saved')
                if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
                savedTimerRef.current = setTimeout(() => {
                    if (saveSeqRef.current === seq) setSaveStatus('idle')
                }, 1800)
            }
            notifyPromptsChanged()
        } catch (err) {
            if (saveSeqRef.current === seq) {
                setSaveStatus('error')
                setSaveErrorDetail(err instanceof Error ? err.message : text.saveError)
                void fetchState({ silent: true })
            }
        }
    }, [fetchState, notifyPromptsChanged, text.saveError])

    const handleToggleOption = useCallback((control: StarlightControlInput, optionId: string) => {
        if (!activePrompt || control.type !== 'custom') return
        const current = activePrompt.values[control.id]
        const curIds = current?.kind === 'custom' ? current.dropdownOptionIds : []
        let nextIds: string[]
        if (control.allowMultiple) {
            nextIds = curIds.includes(optionId)
                ? curIds.filter((id) => id !== optionId)
                : [...curIds, optionId]
        } else {
            // Single-select optional: clicking the already selected option turns it off.
            nextIds = curIds.includes(optionId) ? [] : [optionId]
        }
        if (control.id === 'sl_length') {
            if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
            setCustomLengthDraft('')
        }
        const nextValue: StarlightInputValue = { kind: 'custom', dropdownOptionIds: nextIds, text: '' }
        void persistDefaults(activePrompt.id, { [control.id]: nextValue })
    }, [activePrompt, persistDefaults])

    const commitCustomLength = useCallback((rawText: string) => {
        if (!activePrompt) return
        const trimmed = rawText.trim()
        const current = activePrompt.values.sl_length
        const curIds = current?.kind === 'custom' ? current.dropdownOptionIds : []
        const nextValue: StarlightInputValue = trimmed
            ? { kind: 'custom', dropdownOptionIds: [], text: trimmed }
            : { kind: 'custom', dropdownOptionIds: curIds, text: '' }
        void persistDefaults(activePrompt.id, { sl_length: nextValue })
    }, [activePrompt, persistDefaults])

    const handleCustomLengthChange = useCallback((nextText: string) => {
        setCustomLengthDraft(nextText)
        if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
        lengthTimerRef.current = setTimeout(() => {
            commitCustomLength(nextText)
        }, 420)
    }, [commitCustomLength])

    const handleToggleCheckbox = useCallback((control: StarlightControlInput) => {
        if (!activePrompt || control.type !== 'checkbox') return
        const current = activePrompt.values[control.id]
        const checked = current?.kind === 'checkbox' ? current.checked : false
        void persistDefaults(activePrompt.id, {
            [control.id]: { kind: 'checkbox', checked: !checked },
        })
    }, [activePrompt, persistDefaults])

    const handleApplyProfile = useCallback((profile: StarlightFeatureProfile) => {
        if (!activePrompt) return
        if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
        setCustomLengthDraft('')
        void persistDefaults(activePrompt.id, profileSnapshotToValues(profile.snapshot))
    }, [activePrompt, persistDefaults])

    const handleFactoryReset = useCallback(() => {
        if (!activePrompt) return
        if (!confirmReset) {
            setConfirmReset(true)
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
            resetTimerRef.current = setTimeout(() => setConfirmReset(false), 3200)
            return
        }
        setConfirmReset(false)
        if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
        setCustomLengthDraft('')
        void persistDefaults(activePrompt.id, STARLIGHT_FACTORY_DEFAULTS)
    }, [activePrompt, confirmReset, persistDefaults])

    const handleInstall = useCallback(async (opts: { installPrompt: boolean; installSkills: boolean; setAsDefault?: boolean }) => {
        setInstalling(true)
        setSaveErrorDetail(null)
        try {
            const nextState = await fetchApi<StarlightPluginStateResponse>(ROUTE, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'install',
                    installPrompt: opts.installPrompt,
                    installSkills: opts.installSkills,
                    setAsDefault: opts.setAsDefault === true,
                    preserveDefaults: true,
                }),
            })
            setData(nextState)
            if (nextState.prompts[0]) setSelectedPromptId(nextState.prompts[0].id)
            notifyPromptsChanged()
        } catch (err) {
            setSaveErrorDetail(err instanceof Error ? err.message : text.saveError)
        } finally {
            setInstalling(false)
        }
    }, [notifyPromptsChanged, setSelectedPromptId, text.saveError])

    const handleSetDefaultPrompt = useCallback(async () => {
        if (!activePrompt) return
        setSettingDefault(true)
        try {
            const nextState = await fetchApi<StarlightPluginStateResponse>(ROUTE, {
                method: 'POST',
                body: JSON.stringify({ action: 'set_default_prompt', promptId: activePrompt.id }),
            })
            setData(nextState)
            notifyPromptsChanged()
        } catch (err) {
            setSaveErrorDetail(err instanceof Error ? err.message : text.saveError)
        } finally {
            setSettingDefault(false)
        }
    }, [activePrompt, notifyPromptsChanged, text.saveError])

    const handleSaveCustomProfile = useCallback(async () => {
        if (!activePrompt) return
        const label = newProfileName.trim()
        if (!label) return
        setProfileBusy(true)
        try {
            const nextState = await fetchApi<StarlightPluginStateResponse>(ROUTE, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'save_profile',
                    label,
                    snapshot: valuesToProfileSnapshot(activePrompt.values),
                }),
            })
            setData(nextState)
            setNewProfileName('')
            setSaveProfileOpen(false)
        } catch (err) {
            setSaveErrorDetail(err instanceof Error ? err.message : text.saveError)
        } finally {
            setProfileBusy(false)
        }
    }, [activePrompt, newProfileName, text.saveError])

    const handleDeleteCustomProfile = useCallback(async (profileId: string) => {
        setProfileBusy(true)
        try {
            const nextState = await fetchApi<StarlightPluginStateResponse>(ROUTE, {
                method: 'POST',
                body: JSON.stringify({ action: 'delete_profile', id: profileId }),
            })
            setData(nextState)
        } catch (err) {
            setSaveErrorDetail(err instanceof Error ? err.message : text.saveError)
        } finally {
            setProfileBusy(false)
        }
    }, [text.saveError])

    // ---- Draggable FAB pointer handlers ----
    const resolvedFabPos = useMemo(() => {
        const raw = dragPos ?? fabPosition ?? defaultFabPosition(viewport.width, viewport.height)
        return clampFabPosition(raw, viewport.width, viewport.height)
    }, [dragPos, fabPosition, viewport.height, viewport.width])

    const handleFabPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            origin: resolvedFabPos,
            current: resolvedFabPos,
            moved: false,
        }
    }

    const handleFabPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        drag.moved = true
        const next = clampFabPosition(
            { x: drag.origin.x + dx, y: drag.origin.y + dy },
            viewport.width,
            viewport.height
        )
        drag.current = next
        setDragPos(next)
    }

    const handleFabPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        if (drag.moved) {
            setFabPosition(drag.current)
            setDragPos(null)
        } else {
            togglePanel()
        }
    }

    const handleFabPointerCancel = () => {
        dragRef.current = null
        setDragPos(null)
    }

    // Compute anchored desktop panel position relative to orb (or right edge if orb is hidden).
    const panelStyle = useMemo(() => {
        if (viewport.width < 768) return undefined
        const maxH = Math.min(PANEL_MAX_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2)
        const width = Math.min(PANEL_WIDTH, viewport.width - VIEWPORT_MARGIN * 2)
        if (!fabVisible) {
            return {
                width,
                maxHeight: maxH,
                right: VIEWPORT_MARGIN + 4,
                top: Math.max(VIEWPORT_MARGIN, Math.round((viewport.height - maxH) / 2)),
            }
        }
        const openLeft = resolvedFabPos.x + FAB_SIZE / 2 > viewport.width / 2
        const left = openLeft
            ? Math.max(VIEWPORT_MARGIN, resolvedFabPos.x - width - 10)
            : Math.min(viewport.width - width - VIEWPORT_MARGIN, resolvedFabPos.x + FAB_SIZE + 10)
        const idealTop = resolvedFabPos.y + FAB_SIZE / 2 - maxH / 2
        const top = Math.min(Math.max(VIEWPORT_MARGIN, Math.round(idealTop)), Math.max(VIEWPORT_MARGIN, viewport.height - maxH - VIEWPORT_MARGIN))
        return { width, maxHeight: maxH, left, top }
    }, [fabVisible, resolvedFabPos.x, resolvedFabPos.y, viewport.height, viewport.width])

    if (!mounted) return null
    if (!fabVisible && !panelOpen) return null

    const controlById = new Map<StarlightInputId, StarlightControlInput>(
        (activePrompt?.controls ?? []).map((control) => [control.id, control])
    )
    const notInstalledYet = data !== null && data.prompts.length === 0

    return createPortal(
        <>
            {fabVisible && (
                <button
                    type="button"
                    aria-label={panelOpen ? text.closeAria : text.openAria}
                    aria-expanded={panelOpen}
                    title={text.title}
                    onPointerDown={handleFabPointerDown}
                    onPointerMove={handleFabPointerMove}
                    onPointerUp={handleFabPointerUp}
                    onPointerCancel={handleFabPointerCancel}
                    style={{ left: resolvedFabPos.x, top: resolvedFabPos.y, width: FAB_SIZE, height: FAB_SIZE }}
                    className={cn(
                        'fixed z-40 flex select-none touch-none items-center justify-center rounded-full border shadow-lg transition-shadow',
                        'bg-card/95 text-foreground backdrop-blur-md hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        panelOpen ? 'border-primary/60 ring-2 ring-primary/20' : 'border-border/80'
                    )}
                >
                    <Sparkles className={cn('h-5 w-5 transition-colors', panelOpen ? 'text-primary' : 'text-amber-500 dark:text-amber-400')} />
                    {(notInstalledYet || missingSkills.length > 0) && !panelOpen && (
                        <span
                            aria-hidden="true"
                            className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-card"
                        />
                    )}
                </button>
            )}

            {panelOpen && (
                <div
                    role="dialog"
                    aria-label={text.title}
                    style={panelStyle}
                    className={cn(
                        'fixed z-[45] flex flex-col overflow-hidden rounded-xl border bg-card/98 text-card-foreground shadow-2xl backdrop-blur-md',
                        'max-md:inset-x-2 max-md:bottom-2 max-md:top-14 max-md:max-h-none'
                    )}
                >
                    {/* Header */}
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                            <Sparkles className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                            <span className="truncate text-sm font-semibold">{text.title}</span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                v{STARLIGHT_VERSION}
                            </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                            {fabVisible && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                    title={`${text.hideFab}（${text.hideFabHint}）`}
                                    aria-label={text.hideFab}
                                    onClick={() => {
                                        setFabVisible(false)
                                        closePanel()
                                    }}
                                >
                                    <EyeOff className="h-3.5 w-3.5" />
                                </Button>
                            )}
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                aria-label={text.closeAria}
                                onClick={closePanel}
                            >
                                <X className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>

                    {/* Body */}
                    <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
                        {loading && !data ? (
                            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>{text.loading}</span>
                            </div>
                        ) : loadError && !data ? (
                            <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
                                <div className="text-destructive">{loadError}</div>
                                <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void fetchState()}>
                                    {text.retry}
                                </Button>
                            </div>
                        ) : !activePrompt ? (
                            /* Onboarding install card */
                            <div className="space-y-3 rounded-lg border bg-muted/30 p-3.5">
                                <div className="space-y-1">
                                    <div className="text-sm font-semibold">{text.installTitle}</div>
                                    <p className="text-xs leading-relaxed text-muted-foreground">{text.installDesc}</p>
                                </div>
                                <ul className="space-y-1.5 text-xs text-foreground/90">
                                    <li className="flex items-start gap-1.5">
                                        <span className="mt-0.5 text-amber-500">•</span>
                                        <span>{text.installItemPrompt}</span>
                                    </li>
                                    <li className="flex items-start gap-1.5">
                                        <span className="mt-0.5 text-amber-500">•</span>
                                        <span>{text.installItemDirect}</span>
                                    </li>
                                    <li className="flex items-start gap-1.5">
                                        <span className="mt-0.5 text-amber-500">•</span>
                                        <span>{text.installItemModel}</span>
                                    </li>
                                </ul>
                                <label className="flex cursor-pointer items-center gap-2 text-xs">
                                    <input
                                        type="checkbox"
                                        className="h-3.5 w-3.5 rounded border-input accent-foreground"
                                        checked={installSetDefault}
                                        onChange={(e) => setInstallSetDefault(e.target.checked)}
                                    />
                                    <span>{text.installSetDefault}</span>
                                </label>
                                {saveErrorDetail && (
                                    <div className="text-xs text-destructive">{saveErrorDetail}</div>
                                )}
                                <Button
                                    type="button"
                                    size="sm"
                                    className="w-full gap-1.5"
                                    disabled={installing}
                                    onClick={() => void handleInstall({ installPrompt: true, installSkills: true, setAsDefault: installSetDefault })}
                                >
                                    {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                                    {installing ? text.installing : text.installBtn}
                                </Button>
                            </div>
                        ) : (
                            <>
                                {/* Target Starlight prompt bar */}
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-2.5 py-2">
                                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                        {(data?.prompts.length ?? 0) > 1 ? (
                                            <select
                                                aria-label={text.title}
                                                value={activePrompt.id}
                                                onChange={(e) => setSelectedPromptId(e.target.value)}
                                                className="min-w-0 flex-1 truncate rounded border bg-background px-2 py-1 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-ring"
                                            >
                                                {(data?.prompts ?? []).map((item) => (
                                                    <option key={item.id} value={item.id}>
                                                        {item.name}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : (
                                            <span className="truncate text-xs font-medium">{activePrompt.name}</span>
                                        )}
                                    </div>
                                    {activePrompt.isDefaultContinuation ? (
                                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                                            <Star className="h-3 w-3 fill-current" />
                                            {text.defaultPromptBadge}
                                        </span>
                                    ) : (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-6 shrink-0 px-2 text-[11px]"
                                            disabled={settingDefault}
                                            onClick={() => void handleSetDefaultPrompt()}
                                        >
                                            {settingDefault ? text.settingDefault : text.setAsDefault}
                                        </Button>
                                    )}
                                </div>

                                {/* Partial install or preset update banners */}
                                {missingSkills.length > 0 && (
                                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs">
                                        <span className="min-w-0 flex-1 text-foreground/90">{text.missingSkillsNotice}</span>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            className="h-6 shrink-0 px-2 text-[11px]"
                                            disabled={installing}
                                            onClick={() => void handleInstall({ installPrompt: false, installSkills: true })}
                                        >
                                            {installing ? text.installing : text.installMissingSkills}
                                        </Button>
                                    </div>
                                )}

                                {needsPromptUpdate && data?.presetRevision && (
                                    <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs">
                                        <span className="min-w-0 flex-1 text-foreground/90">{text.updateNotice(data.presetRevision)}</span>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            className="h-6 shrink-0 px-2 text-[11px]"
                                            disabled={installing}
                                            onClick={() => void handleInstall({ installPrompt: true, installSkills: true })}
                                        >
                                            {text.updateBtn}
                                        </Button>
                                    </div>
                                )}

                                {/* Feature Profiles bar */}
                                <div className="space-y-2 rounded-lg border bg-muted/20 p-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-semibold text-muted-foreground">{text.profilesLabel}</span>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                                            onClick={() => setSaveProfileOpen((open) => !open)}
                                        >
                                            <BookmarkPlus className="h-3 w-3" />
                                            {text.saveProfileBtn}
                                        </Button>
                                    </div>

                                    {saveProfileOpen && (
                                        <div className="flex items-center gap-1.5">
                                            <Input
                                                value={newProfileName}
                                                maxLength={24}
                                                placeholder={text.saveProfilePlaceholder}
                                                className="h-7 flex-1 text-xs"
                                                onChange={(e) => setNewProfileName(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault()
                                                        void handleSaveCustomProfile()
                                                    }
                                                }}
                                            />
                                            <Button
                                                type="button"
                                                size="sm"
                                                className="h-7 px-2.5 text-xs"
                                                disabled={profileBusy || !newProfileName.trim()}
                                                onClick={() => void handleSaveCustomProfile()}
                                            >
                                                {text.save}
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 px-2 text-xs"
                                                onClick={() => {
                                                    setSaveProfileOpen(false)
                                                    setNewProfileName('')
                                                }}
                                            >
                                                {text.cancel}
                                            </Button>
                                        </div>
                                    )}

                                    <div className="flex flex-wrap gap-1.5">
                                        {allProfiles.map((profile) => {
                                            const active = matchesFeatureProfile(activePrompt.values, profile)
                                            const displayLabel = !isZh && profile.labelEn ? profile.labelEn : profile.label
                                            return (
                                                <div key={profile.id} className="inline-flex items-center">
                                                    <button
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => handleApplyProfile(profile)}
                                                        className={cn(
                                                            'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors',
                                                            active
                                                                ? 'border-primary bg-primary text-primary-foreground font-medium shadow-xs'
                                                                : 'border-border/80 bg-background hover:bg-muted text-foreground/90',
                                                            !profile.builtin && 'rounded-r-none border-r-0'
                                                        )}
                                                    >
                                                        {active && <Check className="h-3 w-3" />}
                                                        <span>{displayLabel}</span>
                                                    </button>
                                                    {!profile.builtin && (
                                                        <button
                                                            type="button"
                                                            aria-label={text.deleteProfileAria}
                                                            disabled={profileBusy}
                                                            onClick={() => void handleDeleteCustomProfile(profile.id)}
                                                            className={cn(
                                                                'inline-flex h-full items-center rounded-r-md border px-1.5 py-1 text-xs transition-colors',
                                                                active
                                                                    ? 'border-primary bg-primary/90 text-primary-foreground hover:bg-destructive hover:border-destructive'
                                                                    : 'border-border/80 bg-background text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                                                            )}
                                                        >
                                                            <Trash2 className="h-3 w-3" />
                                                        </button>
                                                    )}
                                                </div>
                                            )
                                        })}
                                    </div>
                                </div>

                                {/* Collapsible sections */}
                                <div className="space-y-2.5">
                                    {STARLIGHT_SECTIONS.map((section) => {
                                        const expanded = expandedSections[section.key]
                                        const activeCount = countActiveInSection(activePrompt.values, section.inputIds)
                                        return (
                                            <div key={section.key} className="overflow-hidden rounded-lg border bg-background/60">
                                                <button
                                                    type="button"
                                                    aria-expanded={expanded}
                                                    onClick={() => toggleSection(section.key)}
                                                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold hover:bg-muted/40 transition-colors"
                                                >
                                                    <span className="inline-flex items-center gap-1.5">
                                                        {expanded ? (
                                                            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                                                        ) : (
                                                            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                                                        )}
                                                        <span>{text.sections[section.key]}</span>
                                                    </span>
                                                    <span className="text-[11px] font-normal text-muted-foreground">
                                                        {activeCount > 0 ? text.activeCount(activeCount) : text.noneSelected}
                                                    </span>
                                                </button>

                                                {expanded && (
                                                    <div className="divide-y border-t">
                                                        {section.inputIds.map((inputId) => {
                                                            const control = controlById.get(inputId)
                                                            if (!control) return null
                                                            const currentValue = activePrompt.values[inputId]
                                                            const helpOpen = openHelpId === inputId
                                                            const helpLines = text.helpTopics[inputId]

                                                            if (control.type === 'checkbox') {
                                                                const checked = currentValue?.kind === 'checkbox' ? currentValue.checked : false
                                                                return (
                                                                    <div key={inputId} className="space-y-1.5 px-3 py-2.5">
                                                                        <div className="flex items-center justify-between gap-2">
                                                                            <div className="flex items-center gap-1.5">
                                                                                <span className="text-xs font-medium">{control.name}</span>
                                                                                <span className="text-[10px] text-muted-foreground">{text.ruleToggle}</span>
                                                                                <button
                                                                                    type="button"
                                                                                    aria-label={`${control.name} ?`}
                                                                                    aria-expanded={helpOpen}
                                                                                    onClick={() => setOpenHelpId(helpOpen ? null : inputId)}
                                                                                    className="text-muted-foreground hover:text-foreground"
                                                                                >
                                                                                    <HelpCircle className="h-3.5 w-3.5" />
                                                                                </button>
                                                                            </div>
                                                                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                                                                                <input
                                                                                    type="checkbox"
                                                                                    className="h-4 w-4 rounded border-input accent-foreground"
                                                                                    checked={checked}
                                                                                    onChange={() => handleToggleCheckbox(control)}
                                                                                />
                                                                            </label>
                                                                        </div>
                                                                        {control.checkboxDisplayName && (
                                                                            <div className="text-[11px] text-muted-foreground">
                                                                                {control.checkboxDisplayName}
                                                                            </div>
                                                                        )}
                                                                        {helpOpen && helpLines && (
                                                                            <div className="space-y-1 rounded-md border bg-muted/40 p-2 text-[11px] leading-relaxed text-muted-foreground">
                                                                                {helpLines.map((line) => (
                                                                                    <div key={line.k}>
                                                                                        <span className="font-medium text-foreground">{line.k}：</span>
                                                                                        <span>{line.v}</span>
                                                                                    </div>
                                                                                ))}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                )
                                                            }

                                                            const selectedIds = currentValue?.kind === 'custom' ? currentValue.dropdownOptionIds : []
                                                            const selectedOptions = (control.options ?? []).filter((opt) => selectedIds.includes(opt.id))

                                                            return (
                                                                <div key={inputId} className="space-y-2 px-3 py-2.5">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <div className="flex items-center gap-1.5">
                                                                            <span className="text-xs font-medium">{control.name}</span>
                                                                            <span className="text-[10px] text-muted-foreground">
                                                                                {control.allowMultiple ? text.ruleMulti : text.ruleSingleOptional}
                                                                            </span>
                                                                            <button
                                                                                type="button"
                                                                                aria-label={`${control.name} ?`}
                                                                                aria-expanded={helpOpen}
                                                                                onClick={() => setOpenHelpId(helpOpen ? null : inputId)}
                                                                                className="text-muted-foreground hover:text-foreground"
                                                                            >
                                                                                <HelpCircle className="h-3.5 w-3.5" />
                                                                            </button>
                                                                        </div>
                                                                    </div>

                                                                    {helpOpen && helpLines && (
                                                                        <div className="space-y-1 rounded-md border bg-muted/40 p-2 text-[11px] leading-relaxed text-muted-foreground">
                                                                            {helpLines.map((line) => (
                                                                                <div key={line.k}>
                                                                                    <span className="font-medium text-foreground">{line.k}：</span>
                                                                                    <span>{line.v}</span>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    )}

                                                                    <div className="flex flex-wrap gap-1.5">
                                                                        {(control.options ?? []).map((opt) => {
                                                                            const selected = selectedIds.includes(opt.id)
                                                                            return (
                                                                                <button
                                                                                    key={opt.id}
                                                                                    type="button"
                                                                                    title={opt.description ?? undefined}
                                                                                    aria-pressed={selected}
                                                                                    onClick={() => handleToggleOption(control, opt.id)}
                                                                                    className={cn(
                                                                                        'rounded-md border px-2 py-1 text-xs transition-colors',
                                                                                        selected
                                                                                            ? 'border-primary/80 bg-primary/12 text-foreground font-medium'
                                                                                            : 'border-border/70 bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                                                                                    )}
                                                                                >
                                                                                    {opt.label}
                                                                                </button>
                                                                            )
                                                                        })}
                                                                    </div>

                                                                    {control.textEnabled && (
                                                                        <div className="flex items-center gap-1.5 pt-0.5">
                                                                            <span className="shrink-0 text-[11px] text-muted-foreground">
                                                                                {text.customLengthLabel}
                                                                            </span>
                                                                            <Input
                                                                                value={customLengthDraft}
                                                                                placeholder={text.customLengthPlaceholder}
                                                                                className="h-7 flex-1 text-xs"
                                                                                onChange={(e) => handleCustomLengthChange(e.target.value)}
                                                                                onBlur={() => {
                                                                                    if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
                                                                                    if (customLengthDraft.trim() !== savedCustomLength.trim()) {
                                                                                        commitCustomLength(customLengthDraft)
                                                                                    }
                                                                                }}
                                                                                onKeyDown={(e) => {
                                                                                    if (e.key === 'Enter') {
                                                                                        e.preventDefault()
                                                                                        if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
                                                                                        commitCustomLength(customLengthDraft)
                                                                                    }
                                                                                }}
                                                                            />
                                                                            {customLengthDraft.trim() && (
                                                                                <Button
                                                                                    type="button"
                                                                                    size="sm"
                                                                                    variant="ghost"
                                                                                    className="h-7 px-2 text-[11px]"
                                                                                    onClick={() => {
                                                                                        if (lengthTimerRef.current) clearTimeout(lengthTimerRef.current)
                                                                                        setCustomLengthDraft('')
                                                                                        commitCustomLength('')
                                                                                    }}
                                                                                >
                                                                                    {text.clearCustomLength}
                                                                                </Button>
                                                                            )}
                                                                        </div>
                                                                    )}

                                                                    {selectedOptions.length > 0 && selectedOptions[0]?.description && (
                                                                        <div className="text-[11px] leading-relaxed text-muted-foreground">
                                                                            {selectedOptions.length === 1
                                                                                ? selectedOptions[0].description
                                                                                : selectedOptions
                                                                                    .map((opt) => `${opt.label}：${opt.description ?? ''}`)
                                                                                    .join('；')}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            )
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        )
                                    })}
                                </div>
                            </>
                        )}

                        {/* Inline About / License card */}
                        {aboutOpen && (
                            <div className="space-y-2 rounded-lg border bg-muted/35 p-3 text-[11px] leading-relaxed text-muted-foreground">
                                <div className="flex items-center justify-between">
                                    <span className="font-semibold text-foreground">{text.aboutTitle}</span>
                                    <button
                                        type="button"
                                        aria-label={text.closeAria}
                                        onClick={() => setAboutOpen(false)}
                                        className="text-muted-foreground hover:text-foreground"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                                <p>{text.aboutLine1}</p>
                                <p>{text.aboutLine2}</p>
                                {(data?.skills.length ?? 0) > 0 && (
                                    <div className="space-y-1 border-t pt-2">
                                        <div className="font-medium text-foreground">{text.skillsStatus}</div>
                                        {(data?.skills ?? []).map((skill) => (
                                            <div key={skill.presetId} className="flex items-center justify-between">
                                                <span>{skill.name}</span>
                                                <span className={cn(
                                                    skill.installed && skill.enabled
                                                        ? 'text-emerald-600 dark:text-emerald-400'
                                                        : 'text-amber-600 dark:text-amber-400'
                                                )}>
                                                    {!skill.installed ? text.skillMissing : skill.enabled ? text.skillReady : text.skillDisabled}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <a
                                    href={STARLIGHT_REPO_URL}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                >
                                    <span>{text.aboutRepo}</span>
                                    <ExternalLink className="h-3 w-3" />
                                </a>
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="flex shrink-0 flex-col gap-1.5 border-t bg-muted/20 px-3.5 py-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="min-w-0 truncate text-muted-foreground">
                                {saveStatus === 'saving' ? (
                                    <span className="inline-flex items-center gap-1">
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                        {text.saving}
                                    </span>
                                ) : saveStatus === 'saved' ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                        <Check className="h-3 w-3" />
                                        {text.saved}
                                    </span>
                                ) : saveStatus === 'error' ? (
                                    <span className="text-destructive">{saveErrorDetail ?? text.saveError}</span>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setAboutOpen((open) => !open)}
                                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                                    >
                                        <Info className="h-3 w-3" />
                                        <span>{STARLIGHT_AUTHOR} · {STARLIGHT_LICENSE_LABEL}</span>
                                    </button>
                                )}
                            </div>
                            {activePrompt && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={confirmReset ? 'destructive' : 'ghost'}
                                    className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                                    onClick={handleFactoryReset}
                                >
                                    <RotateCcw className="h-3 w-3" />
                                    {confirmReset ? text.confirmReset : text.resetDefaults}
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>,
        document.body
    )
}
