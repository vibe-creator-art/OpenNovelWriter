'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
    Check,
    Copy,
    ExternalLink,
    Eye,
    EyeOff,
    KeyRound,
    Loader2,
    LogOut,
    Plus,
    RefreshCw,
    RotateCcw,
    Search,
    Trash2,
    X,
} from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ModelIcon } from '@/components/ai/model-icon'
import { SettingsSkeleton } from '@/components/settings/settings-shell'
import { errorMessage, parsePositive, useReportDirty } from '@/components/settings/settings-utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SearchableChecklist, type ChecklistItem } from '@/components/ui/searchable-checklist'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { agentConnectionApi, type AgentConnectionInput, type AgentRateLimits } from '@/lib/api'
import {
    AGENT_CONNECTION_TYPES,
    AGENT_CUSTOM_APIS,
    AGENT_SESSION_CATEGORIES,
    AGENT_THINKING_LEVELS,
    DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS,
    DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS,
    DEFAULT_AGENT_CONTEXT_WINDOW,
    MULTI_PROTOCOL_CONNECTION_TYPES,
    createAgentModelDefinition,
    emptyAgentConnectionModels,
    type AgentBuiltinConnectionType,
    type AgentCatalogModel,
    type AgentConnectionModels,
    type AgentConnectionSummary,
    type AgentConnectionType,
    type AgentCustomApi,
    type AgentDefaultModels,
    type AgentModelDefinition,
    type AgentModelOverride,
    type AgentThinkingLevel,
    type AgentUpstreamModel,
    type ChatGptLoginMethod,
    type ChatGptLoginStatus,
} from '@/lib/agent-models'
import { getAgentRateLimitSummary, hasMeaningfulAgentRateLimits } from '@/lib/agent-rate-limits'
import { dispatchModelsChangedEvent } from '@/lib/model-events'
import { purposeOfModelId, type ModelPurposeName } from '@/lib/model-purposes'
import { cn } from '@/lib/utils'

type Catalogs = Record<AgentBuiltinConnectionType, AgentCatalogModel[]>

/** What the tab shows, as the settings dialog keeps it between visits to the tab. */
export type ConnectionsSnapshot = {
    connections: AgentConnectionSummary[]
    catalogs: Catalogs
    defaultModels: AgentDefaultModels | null
    /** The connection that was open; null for none, or for a draft not yet created. */
    selectedId: string | null
}

type FormState = {
    id: string | null
    providerType: AgentConnectionType
    name: string
    note: string
    /** Typed key; empty keeps the saved one. */
    apiKey: string
    hasApiKey: boolean
    baseUrl: string
    api: AgentCustomApi | null
    models: AgentConnectionModels
    /** Models offered in pickers, switches flipped since the last save included. */
    shownModelIds: string[]
}

type ModelsPatch = { models?: AgentConnectionModels; shownModelIds?: string[] }

function draftForm(providerType: AgentConnectionType, name: string): FormState {
    return {
        id: null,
        providerType,
        name,
        note: '',
        apiKey: '',
        hasApiKey: false,
        baseUrl: '',
        api: providerType === 'custom' ? 'openai-responses' : null,
        models: emptyAgentConnectionModels(),
        // A built-in connection's catalog starts hidden; the user turns on the models they use.
        shownModelIds: [],
    }
}

function toForm(connection: AgentConnectionSummary): FormState {
    return {
        id: connection.id,
        providerType: connection.providerType,
        name: connection.name,
        note: connection.note ?? '',
        apiKey: '',
        hasApiKey: connection.hasApiKey,
        baseUrl: connection.baseUrl ?? '',
        api: connection.api,
        models: connection.models,
        shownModelIds: connection.shownModelIds,
    }
}

function toInput(form: FormState): AgentConnectionInput {
    return {
        name: form.name,
        providerType: form.providerType,
        note: form.note.trim() || null,
        ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
        ...(form.providerType === 'custom' ? { baseUrl: form.baseUrl, api: form.api ?? undefined } : {}),
        models: form.models,
        shownModelIds: form.shownModelIds,
    }
}

/** The connection a snapshot had open, else its first one. */
function snapshotForm(snapshot: ConnectionsSnapshot | null): FormState | null {
    if (!snapshot) return null
    const connection = snapshot.connections.find((item) => item.id === snapshot.selectedId) ?? snapshot.connections[0]
    return connection ? toForm(connection) : null
}

/** What a save would send, written so that the same values compare equal whatever order they were edited in. */
function formSignature(form: FormState | null) {
    if (!form) return ''
    return JSON.stringify([
        form.name,
        form.note,
        form.apiKey,
        form.baseUrl,
        form.api,
        form.models.models,
        [...form.models.overrides].sort((a, b) => a.id.localeCompare(b.id)),
        [...form.shownModelIds].sort(),
    ])
}

function formatTokens(value: number) {
    if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`
    if (value >= 1_000) return `${Math.round(value / 1_000)}K`
    return String(value)
}

/** An override that changes nothing; saving drops it. */
function emptyOverride(id: string): AgentModelOverride {
    return { id, contextWindow: null, maxTokens: null, compactionReserveTokens: null, compactionKeepRecentTokens: null }
}

/** A model fetched from the service, as a definition on the connection. Pi's catalog has already filled what the service does not report. */
function upstreamDefinition(upstream: AgentUpstreamModel): AgentModelDefinition {
    const base = createAgentModelDefinition(upstream.id, upstream.name)
    return {
        ...base,
        contextWindow: upstream.contextWindow ?? DEFAULT_AGENT_CONTEXT_WINDOW,
        maxTokens: upstream.maxTokens,
        thinkingLevels: upstream.thinkingLevels ?? base.thinkingLevels,
        imageInput: upstream.imageInput ?? false,
    }
}

export function ConnectionsTab({ snapshot, onSnapshot, onDirtyChange }: {
    /** What the tab showed when it was last open. It is painted at once, and the load that follows updates it in place. */
    snapshot: ConnectionsSnapshot | null
    /** The tab's data and open connection, each time either changes. */
    onSnapshot: (snapshot: ConnectionsSnapshot) => void
    /** Whether the open connection has unsaved edits; the settings dialog asks before dropping them. */
    onDirtyChange?: (dirty: boolean) => void
}) {
    const t = useTranslations('settings.agent')
    const tSettings = useTranslations('settings')
    const [connections, setConnections] = useState<AgentConnectionSummary[]>(snapshot?.connections ?? [])
    const [catalogs, setCatalogs] = useState<Catalogs | null>(snapshot?.catalogs ?? null)
    const [defaultModels, setDefaultModels] = useState<AgentDefaultModels | null>(snapshot?.defaultModels ?? null)
    const [form, setForm] = useState<FormState | null>(() => snapshotForm(snapshot))
    /** formSignature of the form as opened or last saved. */
    const [baseline, setBaseline] = useState(() => formSignature(snapshotForm(snapshot)))
    /** Nothing to show yet: the first load, with no snapshot to paint. */
    const [loading, setLoading] = useState(!snapshot)
    const [saving, setSaving] = useState(false)
    const [deleting, setDeleting] = useState(false)
    const [showApiKey, setShowApiKey] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const connectionsRef = useRef(connections)
    useEffect(() => {
        connectionsRef.current = connections
    }, [connections])

    const selected = form?.id ? connections.find((connection) => connection.id === form.id) ?? null : null
    const dirty = useMemo(() => form !== null && formSignature(form) !== baseline, [form, baseline])
    useReportDirty(dirty, onDirtyChange)

    // What the load below finds on screen when it lands, if a snapshot was painted meanwhile.
    const shownRef = useRef({ form, dirty })
    useEffect(() => {
        shownRef.current = { form, dirty }
    }, [form, dirty])
    /** Set once a connection is saved or deleted here: a load already on its way is then older than what is shown. */
    const changedRef = useRef(false)

    useEffect(() => {
        let cancelled = false
        void agentConnectionApi.listConnections()
            .then((result) => {
                if (cancelled || changedRef.current) return
                setConnections(result.connections)
                setCatalogs(result.catalogs)
                setDefaultModels(result.defaultModels)
                // Edits and a draft started on the snapshot stay; anything else is shown as the server has it.
                const shown = shownRef.current
                if (shown.dirty || (shown.form && !shown.form.id)) return
                const open = result.connections.find((item) => item.id === shown.form?.id) ?? result.connections[0]
                const next = open ? toForm(open) : null
                setForm(next)
                setBaseline(formSignature(next))
            })
            .catch((nextError) => {
                if (!cancelled) setError(errorMessage(nextError, t('errors.loadFailed')))
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [t])

    const openId = form?.id ?? null
    useEffect(() => {
        if (catalogs) onSnapshot({ connections, catalogs, defaultModels, selectedId: openId })
    }, [catalogs, connections, defaultModels, openId, onSnapshot])

    /** A connection changed on the server (saved, signed in or out). */
    const applyConnection = useCallback((connection: AgentConnectionSummary) => {
        changedRef.current = true
        const previous = connectionsRef.current.find((item) => item.id === connection.id)
        setConnections((current) => current.some((item) => item.id === connection.id)
            ? current.map((item) => item.id === connection.id ? connection : item)
            : [...current, connection])
        // Signing in or out decides whether pickers can offer the connection's models.
        if (previous && previous.authStatus !== connection.authStatus) dispatchModelsChangedEvent()
    }, [])

    /** Show a connection or draft as it is saved, dropping any edits. */
    function openForm(next: FormState | null) {
        setForm(next)
        setBaseline(formSignature(next))
        setShowApiKey(false)
        setError(null)
        setNotice(null)
    }

    const confirmDiscard = () => !dirty || window.confirm(tSettings('confirmDiscard'))

    function select(connection: AgentConnectionSummary) {
        if (connection.id === form?.id || !confirmDiscard()) return
        openForm(toForm(connection))
    }

    function startDraft(providerType: AgentConnectionType) {
        if (!confirmDiscard()) return
        const base = t(`types.${providerType}`)
        const taken = new Set(connections.map((connection) => connection.name))
        let name = base
        for (let index = 2; taken.has(name); index += 1) name = `${base} ${index}`
        openForm(draftForm(providerType, name))
    }

    function patchForm(patch: Partial<FormState>) {
        setForm((current) => current ? { ...current, ...patch } : current)
        setNotice(null)
    }

    async function save(): Promise<AgentConnectionSummary | null> {
        if (!form) return null
        setSaving(true)
        try {
            const { connection } = form.id
                ? await agentConnectionApi.updateConnection(form.id, toInput(form))
                : await agentConnectionApi.createConnection(toInput(form))
            applyConnection(connection)
            openForm(toForm(connection))
            setNotice(t('saved'))
            dispatchModelsChangedEvent()
            return connection
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.saveFailed')))
            return null
        } finally {
            setSaving(false)
        }
    }

    async function remove() {
        if (!form) return
        if (!form.id) {
            openForm(connections[0] ? toForm(connections[0]) : null)
            return
        }
        if (!window.confirm(t('confirmDelete'))) return
        setDeleting(true)
        try {
            await agentConnectionApi.deleteConnection(form.id)
            changedRef.current = true
            const remaining = connections.filter((item) => item.id !== form.id)
            setConnections(remaining)
            openForm(remaining[0] ? toForm(remaining[0]) : null)
            dispatchModelsChangedEvent()
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.deleteFailed')))
        } finally {
            setDeleting(false)
        }
    }

    const fetchUpstream = async () => {
        if (!form) return []
        if (!form.apiKey.trim() && !form.hasApiKey) throw new Error(t('errors.missingApiKey'))
        const result = await agentConnectionApi.fetchUpstreamModels({
            connectionId: form.id ?? undefined,
            providerType: form.providerType,
            apiKey: form.apiKey.trim() || undefined,
            ...(form.providerType === 'custom' ? { baseUrl: form.baseUrl, api: form.api ?? undefined } : {}),
        })
        return result.models
    }

    const catalog = form && form.providerType !== 'custom' ? catalogs?.[form.providerType] ?? [] : null
    // Signed in, or has a key (typed counts: saving makes it ready).
    const ready = form?.providerType === 'chatgpt'
        ? selected?.authStatus === 'authenticated'
        : Boolean(form && (form.hasApiKey || form.apiKey.trim()))

    return (
        // Side by side, the two cards fill the tab and scroll on their own, so the list stays in view under a long connection.
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:h-full lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
            <Card className="min-w-0 lg:min-h-0">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                    <CardTitle className="min-w-0 truncate">{t('connectionsListTitle')}</CardTitle>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button size="sm" variant="outline" className="shrink-0"><Plus className="h-4 w-4" />{t('newConnection')}</Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                            {AGENT_CONNECTION_TYPES.map((type) => (
                                <DropdownMenuItem key={type} onSelect={() => startDraft(type)}>{t(`types.${type}`)}</DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </CardHeader>
                <CardContent className="flex min-h-0 flex-1 flex-col p-0">
                    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-1 max-lg:max-h-72">
                        <div className="space-y-2">
                            {loading && <SettingsSkeleton label={t('loading')} blocks={['h-14', 'h-14', 'h-14']} className="space-y-2" />}
                            {connections.map((connection) => (
                                <button
                                    key={connection.id}
                                    type="button"
                                    onClick={() => select(connection)}
                                    className={cn(
                                        'flex w-full min-w-0 flex-col items-start gap-1 rounded-lg border p-2.5 text-left',
                                        form?.id === connection.id ? 'border-primary bg-muted/50' : 'hover:bg-muted/30'
                                    )}
                                >
                                    <span className="w-full truncate font-medium">{connection.name}</span>
                                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                        {t(`types.${connection.providerType}`)}
                                        {connection.providerType === 'chatgpt' && (
                                            <Badge variant={connection.authStatus === 'authenticated' ? 'secondary' : 'outline'} className="px-1.5 py-0 text-[11px]">
                                                {connection.authStatus === 'authenticated' ? t('status.signedIn') : t('status.notSignedIn')}
                                            </Badge>
                                        )}
                                        {defaultModels && AGENT_SESSION_CATEGORIES.some((category) => defaultModels[category]?.connectionId === connection.id) && (
                                            <Badge variant="outline" className="px-1.5 py-0 text-[11px]">{t('defaultModel.badge')}</Badge>
                                        )}
                                    </span>
                                </button>
                            ))}
                            {!loading && connections.length === 0 && <div className="p-4 text-sm text-muted-foreground">{t('noConnections')}</div>}
                        </div>
                    </div>
                </CardContent>
            </Card>

            <Card className="min-w-0 lg:min-h-0">
                <CardHeader>
                    <CardTitle className="truncate">{form ? (form.id ? form.name : t('draftTitle', { type: t(`types.${form.providerType}`) })) : t('connectionsListTitle')}</CardTitle>
                    {form && (
                        <p className="text-sm text-muted-foreground">
                            {form.providerType === 'chatgpt' ? t('typeHints.chatgpt') : form.providerType === 'custom' ? t('typeHints.custom') : t('typeHints.builtin')}
                        </p>
                    )}
                </CardHeader>
                {/* The connection's name stays put; only what is under it scrolls, so the save bar can pin to the bottom edge. */}
                <CardContent className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                    {loading ? (
                        <SettingsSkeleton label={t('loading')} blocks={['h-9', 'h-9', 'h-40']} />
                    ) : !form ? (
                        <div className="text-sm text-muted-foreground">{error ?? t('noConnections')}</div>
                    ) : (
                        <div className="space-y-5">
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="connection-name">{t('connectionName')}</Label>
                                    <Input id="connection-name" autoComplete="off" value={form.name} onChange={(event) => patchForm({ name: event.target.value })} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="connection-note">{t('note')}</Label>
                                    <Input id="connection-note" autoComplete="off" value={form.note} placeholder={t('notePlaceholder')} onChange={(event) => patchForm({ note: event.target.value })} />
                                </div>
                            </div>

                            {form.providerType === 'chatgpt' ? (
                                <ChatGptAccount
                                    connection={selected}
                                    ensureSaved={save}
                                    onConnectionChange={applyConnection}
                                />
                            ) : (
                                <>
                                    {form.providerType === 'custom' && (
                                        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
                                            <div className="space-y-2">
                                                <Label htmlFor="connection-base-url">{t('baseUrl')}</Label>
                                                <Input id="connection-base-url" autoComplete="off" value={form.baseUrl} placeholder={t('baseUrlPlaceholder')} onChange={(event) => patchForm({ baseUrl: event.target.value })} />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t('protocol')}</Label>
                                                <ProtocolSelect value={form.api} onChange={(api) => patchForm({ api })} />
                                            </div>
                                        </div>
                                    )}
                                    <div className="space-y-2">
                                        <Label htmlFor="connection-api-key">{t('apiKey')}</Label>
                                        <div className="flex gap-2">
                                            <Input
                                                id="connection-api-key"
                                                type={showApiKey ? 'text' : 'password'}
                                                autoComplete="new-password"
                                                value={form.apiKey}
                                                placeholder={form.hasApiKey ? t('apiKeySavedPlaceholder') : t('apiKeyPlaceholder')}
                                                onChange={(event) => patchForm({ apiKey: event.target.value })}
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                aria-label={showApiKey ? t('hideApiKey') : t('showApiKey')}
                                                onClick={() => setShowApiKey((value) => !value)}
                                            >
                                                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                            </Button>
                                        </div>
                                    </div>
                                </>
                            )}

                            <ModelList
                                key={form.id ?? `draft-${form.providerType}`}
                                providerType={form.providerType}
                                catalog={catalog}
                                models={form.models}
                                shownIds={form.shownModelIds}
                                saved={selected}
                                ready={ready}
                                onChange={patchForm}
                                fetchUpstream={form.providerType === 'chatgpt' ? null : fetchUpstream}
                            />

                            {error && <div className="text-sm text-destructive">{error}</div>}
                            {notice && !error && <div className="text-sm text-muted-foreground">{notice}</div>}
                            {/* With unsaved edits the bar stays in view while the model list scrolls. */}
                            <div className={cn('flex flex-wrap items-center justify-end gap-3', dirty && form.id && 'sticky bottom-0 z-10 -mx-6 border-t bg-card px-6 py-3')}>
                                {dirty && form.id && <span className="mr-auto text-sm text-amber-600">{tSettings('unsavedChanges')}</span>}
                                <Button variant={form.id ? 'destructive' : 'outline'} onClick={() => void remove()} disabled={deleting || saving}>
                                    {form.id ? <Trash2 className="h-4 w-4" /> : <X className="h-4 w-4" />}
                                    {form.id ? t('deleteConnection') : t('discardDraft')}
                                </Button>
                                <Button onClick={() => void save()} disabled={saving || !form.name.trim() || (form.id !== null && !dirty)}>
                                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                                    {form.id ? t('save') : t('create')}
                                </Button>
                            </div>
                            {selected && (
                                <div className="text-xs text-muted-foreground">{t('lastUpdated', { value: new Date(selected.updatedAt).toLocaleString() })}</div>
                            )}
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

function ProtocolSelect({ value, onChange, className }: { value: AgentCustomApi | null; onChange: (api: AgentCustomApi) => void; className?: string }) {
    const t = useTranslations('settings.agent')
    return (
        <Select value={value ?? ''} onValueChange={(next) => onChange(next as AgentCustomApi)}>
            <SelectTrigger className={cn('w-full', className)}><SelectValue placeholder={t('chooseProtocol')} /></SelectTrigger>
            <SelectContent>
                {AGENT_CUSTOM_APIS.map((api) => <SelectItem key={api} value={api}>{t(`protocols.${api}`)}</SelectItem>)}
            </SelectContent>
        </Select>
    )
}

// ---------------------------------------------------------------------------
// ChatGPT sign-in and usage

function ChatGptAccount({ connection, ensureSaved, onConnectionChange }: {
    /** Null while the connection is a draft; signing in saves it first. */
    connection: AgentConnectionSummary | null
    ensureSaved: () => Promise<AgentConnectionSummary | null>
    onConnectionChange: (connection: AgentConnectionSummary) => void
}) {
    const t = useTranslations('settings.agent')
    const [login, setLogin] = useState<ChatGptLoginStatus | null>(null)
    const [busy, setBusy] = useState(false)
    const [code, setCode] = useState('')
    const [copied, setCopied] = useState(false)
    const [usage, setUsage] = useState<AgentRateLimits | null>(null)
    const [usageState, setUsageState] = useState<'idle' | 'loading' | 'error'>('idle')
    const [error, setError] = useState<string | null>(null)
    const connectionId = connection?.id ?? null
    const signedIn = connection?.authStatus === 'authenticated'
    const loginRunning = login?.state === 'starting' || login?.state === 'waiting'

    const applyResult = useCallback((result: { connection: AgentConnectionSummary; login: ChatGptLoginStatus | null }) => {
        // A finished login can expire on the server; keep showing the one this page started.
        setLogin((current) => result.login ?? (current?.state === 'starting' || current?.state === 'waiting' ? null : current))
        onConnectionChange(result.connection)
    }, [onConnectionChange])

    // A login may already be running (started before the page was opened).
    useEffect(() => {
        setLogin(null)
        setCode('')
        setError(null)
        if (!connectionId) return
        let cancelled = false
        void agentConnectionApi.getChatGptLogin(connectionId)
            .then((result) => {
                if (cancelled) return
                setLogin((current) => result.login ?? current)
                onConnectionChange(result.connection)
            })
            .catch(() => undefined)
        return () => {
            cancelled = true
        }
    }, [connectionId, onConnectionChange])

    useEffect(() => {
        if (!connectionId || !loginRunning) return
        let cancelled = false
        const timer = window.setInterval(() => {
            void agentConnectionApi.getChatGptLogin(connectionId)
                .then((result) => {
                    if (!cancelled) applyResult(result)
                })
                .catch(() => undefined)
        }, 1500)
        return () => {
            cancelled = true
            window.clearInterval(timer)
        }
    }, [applyResult, connectionId, loginRunning])

    const loadUsage = useCallback(async (fresh: boolean) => {
        if (!connectionId) return
        setUsageState('loading')
        try {
            const result = await agentConnectionApi.getUsage(connectionId, { fresh })
            setUsage(result.usage)
            setUsageState('idle')
        } catch {
            setUsageState('error')
        }
    }, [connectionId])

    useEffect(() => {
        setUsage(null)
        setUsageState('idle')
        if (signedIn) void loadUsage(false)
    }, [loadUsage, signedIn])

    async function act(run: (id: string) => Promise<{ connection: AgentConnectionSummary; login: ChatGptLoginStatus | null }>, target = connection) {
        setBusy(true)
        setError(null)
        try {
            const saved = target ?? await ensureSaved()
            if (!saved) return
            applyResult(await run(saved.id))
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.signInFailed')))
        } finally {
            setBusy(false)
        }
    }

    const start = (method: ChatGptLoginMethod) => {
        setCode('')
        void act((id) => agentConnectionApi.chatGptLogin(id, { action: 'start', method }))
    }

    const submitCode = (event: FormEvent) => {
        event.preventDefault()
        if (!code.trim()) return
        void act((id) => agentConnectionApi.chatGptLogin(id, { action: 'code', code: code.trim() }))
    }

    const signOut = () => {
        if (!window.confirm(t('signIn.confirmSignOut'))) return
        void act((id) => agentConnectionApi.chatGptLogin(id, { action: 'signout' }))
    }

    const usageLines = getAgentRateLimitSummary(usage, (key, values) => t(key, values as never))
    const plan = usage?.planType || connection?.accountPlan
    const failure = login?.state === 'failed' ? login.error : !signedIn && !loginRunning ? connection?.lastAuthError : null

    return (
        <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{t('signIn.title')}</span>
                <Badge variant={signedIn ? 'secondary' : 'outline'}>{signedIn ? t('status.signedIn') : t('status.notSignedIn')}</Badge>
            </div>
            {signedIn && (connection?.accountEmail || plan) && (
                <div className="space-y-0.5 text-sm">
                    {connection?.accountEmail && <div>{t('signIn.signedInAs', { email: connection.accountEmail })}</div>}
                    {plan && <div className="text-muted-foreground">{t('signIn.plan', { plan })}</div>}
                </div>
            )}

            {loginRunning && login ? (
                <div className="space-y-3 rounded-lg bg-muted/40 p-3">
                    {login.deviceCode && (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <div className="text-sm text-muted-foreground">{t('signIn.deviceCodeTitle')}</div>
                                <div className="font-mono text-2xl font-semibold tracking-wider">{login.deviceCode.userCode}</div>
                                {login.deviceCode.expiresAt && (
                                    <div className="text-xs text-muted-foreground">
                                        {t('signIn.expiresAt', { time: new Date(login.deviceCode.expiresAt).toLocaleTimeString() })}
                                    </div>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        void navigator.clipboard?.writeText(login.deviceCode?.userCode ?? '')
                                        setCopied(true)
                                        window.setTimeout(() => setCopied(false), 1500)
                                    }}
                                >
                                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                    {copied ? t('signIn.copied') : t('signIn.copyCode')}
                                </Button>
                                <Button variant="outline" asChild>
                                    <a href={login.deviceCode.verificationUri} target="_blank" rel="noopener noreferrer">
                                        <ExternalLink className="h-4 w-4" />{t('signIn.openPage')}
                                    </a>
                                </Button>
                            </div>
                        </div>
                    )}
                    {login.authUrl && (
                        <Button variant="outline" asChild>
                            <a href={login.authUrl} target="_blank" rel="noopener noreferrer">
                                <ExternalLink className="h-4 w-4" />{t('signIn.openPage')}
                            </a>
                        </Button>
                    )}
                    {login.acceptsCode && (
                        <form className="space-y-1.5" onSubmit={submitCode}>
                            <Label htmlFor="chatgpt-login-code" className="text-xs text-muted-foreground">{t('signIn.pasteLabel')}</Label>
                            <div className="flex gap-2">
                                <Input
                                    id="chatgpt-login-code"
                                    value={code}
                                    autoComplete="off"
                                    placeholder={t('signIn.pastePlaceholder')}
                                    onChange={(event) => setCode(event.target.value)}
                                />
                                <Button type="submit" disabled={busy || !code.trim()}>{t('signIn.submitCode')}</Button>
                            </div>
                        </form>
                    )}
                    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                        <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />{t('signIn.waiting')}</span>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => void act((id) => agentConnectionApi.chatGptLogin(id, { action: 'cancel' }))}
                        >
                            <X className="h-4 w-4" />{t('signIn.cancel')}
                        </Button>
                    </div>
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button onClick={() => start('device_code')} disabled={busy}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                            {t('signIn.deviceCode')}
                        </Button>
                        <Button variant="outline" onClick={() => start('browser')} disabled={busy}>
                            <ExternalLink className="h-4 w-4" />{t('signIn.browser')}
                        </Button>
                        {signedIn && (
                            <Button variant="ghost" onClick={signOut} disabled={busy}>
                                <LogOut className="h-4 w-4" />{t('signIn.signOut')}
                            </Button>
                        )}
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">{t('signIn.deploymentHint')}</p>
                </>
            )}

            {failure && <div className="text-sm text-destructive">{t('signIn.failed', { error: failure })}</div>}
            {error && <div className="text-sm text-destructive">{error}</div>}

            {signedIn && (
                <div className="space-y-1.5 border-t pt-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{t('usage.title')}</span>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('usage.refresh')}
                            title={t('usage.refresh')}
                            disabled={usageState === 'loading'}
                            onClick={() => void loadUsage(true)}
                        >
                            <RefreshCw className={cn('h-4 w-4', usageState === 'loading' && 'animate-spin')} />
                        </Button>
                    </div>
                    {usageState === 'error' || (usage && !hasMeaningfulAgentRateLimits(usage)) ? (
                        <div className="text-sm text-muted-foreground">{t('usage.unavailable')}</div>
                    ) : (
                        usageLines.map((line) => <div key={line} className="text-sm text-muted-foreground">{line}</div>)
                    )}
                </div>
            )}
        </div>
    )
}

// ---------------------------------------------------------------------------
// Models

type ModelRow =
    | { kind: 'catalog'; key: string; model: AgentCatalogModel; override: AgentModelOverride | null }
    | { kind: 'definition'; key: string; model: AgentModelDefinition; index: number }

function ModelList({ providerType, catalog, models, shownIds, saved, ready, onChange, fetchUpstream }: {
    providerType: AgentConnectionType
    /** Pi's catalog for a built-in type; null for a custom connection. */
    catalog: AgentCatalogModel[] | null
    models: AgentConnectionModels
    /** Ids of the models offered in pickers, as edited. */
    shownIds: readonly string[]
    /** The connection as saved; null for a draft. Rows are ordered by it. */
    saved: AgentConnectionSummary | null
    /** Signed in or has a key, so shown models reach the pickers. */
    ready: boolean
    onChange: (patch: ModelsPatch) => void
    /** Null when the type cannot list upstream models (ChatGPT uses Pi's list only). */
    fetchUpstream: (() => Promise<AgentUpstreamModel[]>) | null
}) {
    const t = useTranslations('settings.agent')
    const [query, setQuery] = useState('')
    const [expanded, setExpanded] = useState<string | null>(null)
    const [fetching, setFetching] = useState(false)
    const [fetched, setFetched] = useState<AgentUpstreamModel[] | null>(null)
    const [picked, setPicked] = useState<string[]>([])
    const [fetchError, setFetchError] = useState<string | null>(null)
    /** Key of the row whose defaults are being read from the service. */
    const [restoring, setRestoring] = useState<string | null>(null)
    const [restoreError, setRestoreError] = useState<{ key: string; message: string } | null>(null)
    const multiProtocol = (MULTI_PROTOCOL_CONNECTION_TYPES as readonly string[]).includes(providerType)
    const shown = useMemo(() => new Set(shownIds), [shownIds])
    const modelsRef = useRef(models)
    useEffect(() => {
        modelsRef.current = models
    }, [models])

    /** Embedding, reranker or image for a model that does no chat. Pi's catalog has chat models only. */
    const rowKind = (row: ModelRow) => row.kind === 'definition' ? purposeOfModelId(row.model.id) : null

    const rows = useMemo<ModelRow[]>(() => {
        const catalogIds = new Set((catalog ?? []).map((model) => model.id))
        const overrides = new Map(models.overrides.map((override) => [override.id, override]))
        const all = [
            ...(catalog ?? []).map((model): ModelRow => ({ kind: 'catalog', key: `catalog:${model.id}`, model, override: overrides.get(model.id) ?? null })),
            ...models.models.flatMap((model, index): ModelRow[] => catalogIds.has(model.id)
                ? []
                : [{ kind: 'definition', key: `definition:${index}`, model, index }]),
        ]
        // Shown models first, judged by what is saved so a row stays put while its switch or id is
        // edited. Models added since the last save count as shown.
        const savedShown = new Set(saved?.shownModelIds ?? [])
        const savedDefinitions = saved?.models.models ?? []
        const hiddenWhenSaved = (row: ModelRow) => row.kind === 'catalog'
            ? !savedShown.has(row.model.id)
            : row.index < savedDefinitions.length && !savedShown.has(savedDefinitions[row.index].id)
        return [...all.filter((row) => !hiddenWhenSaved(row)), ...all.filter(hiddenWhenSaved)]
    }, [catalog, models, saved])

    const needle = query.trim().toLocaleLowerCase()
    const visibleRows = needle
        ? rows.filter((row) => `${row.model.name} ${row.model.id}`.toLocaleLowerCase().includes(needle) || row.key === expanded)
        : rows
    // Only chat models have a Show switch.
    const chatRows = rows.filter((row) => !rowKind(row))
    const shownCount = chatRows.filter((row) => shown.has(row.model.id)).length
    const knownIds = useMemo(() => new Set(rows.map((row) => row.model.id)), [rows])

    const setShown = (id: string, next: boolean) => {
        const rest = shownIds.filter((item) => item !== id)
        onChange({ shownModelIds: next ? [...rest, id] : rest })
    }

    const updateDefinition = (index: number, next: AgentModelDefinition) => {
        const previous = models.models[index]
        const patch: ModelsPatch = { models: { ...models, models: models.models.map((model, position) => position === index ? next : model) } }
        // The switch belongs to the model, so it follows an edited id.
        if (previous && previous.id !== next.id && shown.has(previous.id)) {
            const rest = shownIds.filter((id) => id !== previous.id && id !== next.id)
            patch.shownModelIds = purposeOfModelId(next.id) ? rest : [...rest, next.id]
        }
        onChange(patch)
    }

    /**
     * Back to what adding the model gives: the service's and Pi's values, or the app's defaults for a
     * model neither knows. The id, name and protocol stay.
     */
    const restoreDefinition = async (key: string, index: number) => {
        const id = models.models[index]?.id
        if (!id || !fetchUpstream) return
        setRestoreError(null)
        setRestoring(key)
        let upstream: AgentUpstreamModel | undefined
        try {
            upstream = (await fetchUpstream()).find((model) => model.id === id)
        } catch (error) {
            setRestoreError({ key, message: errorMessage(error, t('errors.fetchModelsFailed')) })
            return
        } finally {
            setRestoring(null)
        }
        const current = modelsRef.current
        const model = current.models[index]
        // The list changed while the service answered.
        if (!model || model.id !== id) return
        const defaults = upstream ? upstreamDefinition(upstream) : createAgentModelDefinition(id)
        onChange({ models: { ...current, models: current.models.map((item, position) => position === index ? { ...defaults, id, name: model.name, api: model.api } : item) } })
    }

    const removeDefinition = (index: number) => {
        const removed = models.models[index]
        const rest = models.models.filter((_, position) => position !== index)
        const idStays = rest.some((model) => model.id === removed?.id) || (catalog ?? []).some((model) => model.id === removed?.id)
        onChange({
            models: { ...models, models: rest },
            ...(removed && !idStays ? { shownModelIds: shownIds.filter((id) => id !== removed.id) } : {}),
        })
        setExpanded(null)
    }

    const updateOverride = (id: string, next: AgentModelOverride) => {
        const rest = models.overrides.filter((override) => override.id !== id)
        const empty = next.contextWindow === null && next.maxTokens === null
            && next.compactionReserveTokens === null && next.compactionKeepRecentTokens === null
        onChange({ models: { ...models, overrides: empty ? rest : [...rest, next] } })
    }

    /** Appends models, chat models shown: a model the user adds is one they mean to use. */
    const addDefinitions = (definitions: AgentModelDefinition[]) => {
        onChange({
            models: { ...models, models: [...models.models, ...definitions] },
            shownModelIds: [...shownIds, ...definitions.map((model) => model.id).filter((id) => !shown.has(id) && !purposeOfModelId(id))],
        })
    }

    const addManual = () => {
        addDefinitions([createAgentModelDefinition(`model-${models.models.length + 1}`)])
        setExpanded(`definition:${models.models.length}`)
    }

    const addPicked = () => {
        const pickedIds = new Set(picked)
        const definitions = (fetched ?? []).filter((model) => pickedIds.has(model.id) && !knownIds.has(model.id)).map(upstreamDefinition)
        if (definitions.length === 0) return
        addDefinitions(definitions)
        // One model opens for editing; on OpenCode the first one opens to pick its protocol.
        if (definitions.length === 1 || multiProtocol) setExpanded(`definition:${models.models.length}`)
        setPicked([])
        setFetched(null)
    }

    const runFetch = async () => {
        if (!fetchUpstream) return
        setFetching(true)
        setFetchError(null)
        try {
            setFetched(await fetchUpstream())
            setPicked([])
        } catch (error) {
            setFetchError(errorMessage(error, t('errors.fetchModelsFailed')))
        } finally {
            setFetching(false)
        }
    }

    const alreadyAdded = t('models.alreadyAdded')
    const embeddingLabel = t('models.kinds.embedding')
    const rerankerLabel = t('models.kinds.reranker')
    const imageLabel = t('models.kinds.image')
    const kindLabels = useMemo<Record<ModelPurposeName, string>>(
        () => ({ embedding: embeddingLabel, reranker: rerankerLabel, image: imageLabel }),
        [embeddingLabel, rerankerLabel, imageLabel],
    )
    const fetchedItems = useMemo<ChecklistItem[]>(() => (fetched ?? []).map((model) => {
        const known = knownIds.has(model.id)
        const kind = purposeOfModelId(model.id)
        const details = [model.name && model.name !== model.id ? model.id : null, kind ? kindLabels[kind] : null, known ? alreadyAdded : null].filter(Boolean)
        return {
            key: model.id,
            label: model.name || model.id,
            description: details.length > 0 ? details.join(' · ') : undefined,
            icon: <ModelIcon modelId={model.id} providerType={providerType} label={model.name} />,
            disabled: known,
        }
    }), [alreadyAdded, fetched, kindLabels, knownIds, providerType])
    // Models already on the connection show as checked and locked.
    const fetchedSelection = useMemo(
        () => [...(fetched ?? []).map((model) => model.id).filter((id) => knownIds.has(id)), ...picked],
        [fetched, knownIds, picked],
    )
    const addableCount = (fetched ?? []).filter((model) => !knownIds.has(model.id)).length

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                    <Label>{t('models.title')}</Label>
                    {chatRows.length > 0 && (
                        <span className="text-xs text-muted-foreground">{t('models.shownCount', { shown: shownCount, total: chatRows.length })}</span>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    {fetchUpstream && (
                        <Button type="button" size="sm" variant="outline" onClick={() => void runFetch()} disabled={fetching} title={t('models.fetchHint')}>
                            {fetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                            {t('models.fetch')}
                        </Button>
                    )}
                    {providerType === 'custom' && (
                        <Button type="button" size="sm" variant="outline" onClick={addManual}>
                            <Plus className="h-4 w-4" />{t('models.addManual')}
                        </Button>
                    )}
                </div>
            </div>
            <p className="text-xs text-muted-foreground">{t('models.showHint')}</p>
            {ready && chatRows.length > 0 && shownCount === 0 && <div className="text-sm text-amber-600">{t('models.noneShown')}</div>}

            {fetchError && <div className="text-sm text-destructive">{fetchError}</div>}
            {fetched && (
                <div className="space-y-2 rounded-lg border p-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{t('models.chooseFetched')}</span>
                        <Button type="button" size="sm" variant="ghost" className="px-2" onClick={() => setFetched(null)}>{t('models.closeFetched')}</Button>
                    </div>
                    {addableCount === 0 ? (
                        <div className="text-sm text-muted-foreground">{t('models.noneFetched')}</div>
                    ) : (
                        <>
                            <SearchableChecklist
                                items={fetchedItems}
                                selectedKeys={fetchedSelection}
                                onChange={(keys) => setPicked(keys.filter((key) => !knownIds.has(key)))}
                                label={t('models.chooseFetched')}
                                searchPlaceholder={t('models.search')}
                            />
                            <div className="flex justify-end">
                                <Button type="button" size="sm" onClick={addPicked} disabled={picked.length === 0}>
                                    <Plus className="h-4 w-4" />{t('models.addPicked', { count: picked.length })}
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            )}

            {rows.length > 8 && (
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={query} autoComplete="off" placeholder={t('models.search')} aria-label={t('models.search')} className="pl-8" onChange={(event) => setQuery(event.target.value)} />
                </div>
            )}

            {rows.length === 0 || visibleRows.length === 0 ? (
                <div className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                    {rows.length === 0 ? t('models.empty') : t('models.noMatch')}
                </div>
            ) : (
                <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
                    {visibleRows.map((row) => {
                        const open = expanded === row.key
                        const nonChat = rowKind(row)
                        const isShown = shown.has(row.model.id)
                        const label = row.model.name || row.model.id
                        const contextWindow = row.kind === 'catalog' ? row.override?.contextWindow ?? row.model.contextWindow : row.model.contextWindow
                        const maxTokens = row.kind === 'catalog' ? row.override?.maxTokens ?? row.model.maxTokens : row.model.maxTokens
                        const reasoningLevels = row.model.thinkingLevels.filter((level) => level !== 'off')
                        return (
                            <div key={row.key} className={cn('rounded-lg border', open && 'border-primary/60')}>
                                <div className="flex items-center gap-2 p-2">
                                    {/* Hidden models are greyed; their switch and editor stay as they are. */}
                                    <div className={cn('flex min-w-0 flex-1 items-center gap-2', !nonChat && !isShown && 'opacity-60')}>
                                        <ModelIcon modelId={row.model.id} providerType={providerType} label={row.model.name} />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                                <span className="truncate text-sm font-medium">{label}</span>
                                                {nonChat && <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">{kindLabels[nonChat]}</Badge>}
                                                {row.kind === 'definition' && catalog && <Badge variant="outline" className="px-1.5 py-0 text-[11px]">{t('models.added')}</Badge>}
                                                {row.kind === 'catalog' && row.override && <Badge variant="outline" className="px-1.5 py-0 text-[11px]">{t('models.adjusted')}</Badge>}
                                                {row.kind === 'definition' && multiProtocol && !row.model.api && (
                                                    <Badge variant="outline" className="border-amber-500 px-1.5 py-0 text-[11px] text-amber-600">{t('models.needsProtocol')}</Badge>
                                                )}
                                            </div>
                                            <div className="truncate text-xs text-muted-foreground">
                                                {(nonChat ? [
                                                    row.model.name && row.model.name !== row.model.id ? row.model.id : null,
                                                    t('models.nonChat'),
                                                ] : [
                                                    row.model.name && row.model.name !== row.model.id ? row.model.id : null,
                                                    contextWindow ? t('models.contextShort', { value: formatTokens(contextWindow) }) : null,
                                                    maxTokens ? t('models.outputShort', { value: formatTokens(maxTokens) }) : null,
                                                    reasoningLevels.length > 0
                                                        ? reasoningLevels.length === 1
                                                            ? t(`thinkingLevels.${reasoningLevels[0]}`)
                                                            : `${t(`thinkingLevels.${reasoningLevels[0]}`)}–${t(`thinkingLevels.${reasoningLevels[reasoningLevels.length - 1]}`)}`
                                                        : t('models.noThinking'),
                                                    row.model.imageInput ? t('models.imageInput') : null,
                                                ]).filter(Boolean).join(' · ')}
                                            </div>
                                        </div>
                                    </div>
                                    {!nonChat && (
                                        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                            <span className="max-md:sr-only">{t('models.show')}</span>
                                            <Switch
                                                checked={isShown}
                                                onCheckedChange={(next) => setShown(row.model.id, next)}
                                                aria-label={t('models.showModel', { model: label })}
                                            />
                                        </label>
                                    )}
                                    <Button type="button" size="sm" variant="ghost" className="shrink-0 px-2" onClick={() => setExpanded(open ? null : row.key)}>
                                        {open ? t('models.done') : t('models.edit')}
                                    </Button>
                                    {row.kind === 'definition' && (
                                        <Button
                                            type="button"
                                            size="icon-sm"
                                            variant="ghost"
                                            className="shrink-0 text-destructive"
                                            aria-label={t('models.remove')}
                                            title={t('models.remove')}
                                            onClick={() => removeDefinition(row.index)}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    )}
                                </div>
                                {open && (row.kind === 'catalog' ? (
                                    <OverrideEditor
                                        model={row.model}
                                        override={row.override ?? emptyOverride(row.model.id)}
                                        adjusted={row.override !== null}
                                        onChange={(next) => updateOverride(row.model.id, next)}
                                    />
                                ) : (
                                    <DefinitionEditor
                                        model={row.model}
                                        showProtocol={multiProtocol}
                                        nonChat={nonChat}
                                        restoring={restoring === row.key}
                                        restoreError={restoreError?.key === row.key ? restoreError.message : null}
                                        onChange={(next) => updateDefinition(row.index, next)}
                                        onRestore={() => void restoreDefinition(row.key, row.index)}
                                    />
                                ))}
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

function NumberField({ label, value, placeholder, onChange }: {
    label: string
    value: number | null
    placeholder?: string
    onChange: (value: number | null) => void
}) {
    return (
        <div className="min-w-0 space-y-1">
            <Label className="text-xs text-muted-foreground">{label}</Label>
            <Input
                type="number"
                min={1}
                inputMode="numeric"
                autoComplete="off"
                value={value ?? ''}
                placeholder={placeholder}
                onChange={(event) => onChange(parsePositive(event.target.value))}
            />
        </div>
    )
}

function RestoreDefaultsButton({ disabled, busy, onClick }: { disabled?: boolean; busy?: boolean; onClick: () => void }) {
    const t = useTranslations('settings.agent')
    return (
        <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={disabled || busy} onClick={onClick}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            {t('models.restoreDefaults')}
        </Button>
    )
}

function OverrideEditor({ model, override, adjusted, onChange }: {
    model: AgentCatalogModel
    override: AgentModelOverride
    /** Whether the model differs from the catalog. */
    adjusted: boolean
    onChange: (override: AgentModelOverride) => void
}) {
    const t = useTranslations('settings.agent')
    return (
        <div className="space-y-2 border-t p-3">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <NumberField label={t('models.contextWindow')} value={override.contextWindow} placeholder={String(model.contextWindow)} onChange={(contextWindow) => onChange({ ...override, contextWindow })} />
                <NumberField label={t('models.maxTokens')} value={override.maxTokens} placeholder={String(model.maxTokens)} onChange={(maxTokens) => onChange({ ...override, maxTokens })} />
                <NumberField label={t('models.compactionReserve')} value={override.compactionReserveTokens} placeholder={t('models.defaultValue', { value: DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS })} onChange={(compactionReserveTokens) => onChange({ ...override, compactionReserveTokens })} />
                <NumberField label={t('models.compactionKeepRecent')} value={override.compactionKeepRecentTokens} placeholder={t('models.defaultValue', { value: DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS })} onChange={(compactionKeepRecentTokens) => onChange({ ...override, compactionKeepRecentTokens })} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{t('models.lowerOnly')}</p>
                <RestoreDefaultsButton disabled={!adjusted} onClick={() => onChange(emptyOverride(model.id))} />
            </div>
        </div>
    )
}

function DefinitionEditor({ model, showProtocol, nonChat, restoring, restoreError, onChange, onRestore }: {
    model: AgentModelDefinition
    /** OpenCode Go / Zen: a model added from upstream must name its protocol. */
    showProtocol: boolean
    /** Set for a model that does no chat: it has an id and a name, and no chat settings. */
    nonChat: ModelPurposeName | null
    restoring: boolean
    restoreError: string | null
    onChange: (model: AgentModelDefinition) => void
    onRestore: () => void
}) {
    const t = useTranslations('settings.agent')
    const toggleLevel = (level: AgentThinkingLevel) => {
        const levels = new Set(model.thinkingLevels)
        if (levels.has(level)) levels.delete(level)
        else levels.add(level)
        onChange({ ...model, thinkingLevels: AGENT_THINKING_LEVELS.filter((item) => levels.has(item)) })
    }
    return (
        <div className="space-y-3 border-t p-3">
            <div className={cn('grid gap-3', showProtocol && !nonChat ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
                <div className="min-w-0 space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('models.id')}</Label>
                    <Input autoComplete="off" value={model.id} onChange={(event) => onChange({ ...model, id: event.target.value })} />
                </div>
                <div className="min-w-0 space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('models.name')}</Label>
                    <Input autoComplete="off" value={model.name} onChange={(event) => onChange({ ...model, name: event.target.value })} />
                </div>
                {showProtocol && !nonChat && (
                    <div className="min-w-0 space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('models.protocol')}</Label>
                        <ProtocolSelect value={model.api} onChange={(api) => onChange({ ...model, api })} className={cn(!model.api && 'border-amber-500')} />
                    </div>
                )}
            </div>
            {nonChat ? (
                <p className="text-xs text-muted-foreground">{t('models.nonChatHint')}</p>
            ) : (
                <>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <NumberField label={t('models.contextWindow')} value={model.contextWindow || null} placeholder={String(DEFAULT_AGENT_CONTEXT_WINDOW)} onChange={(contextWindow) => onChange({ ...model, contextWindow: contextWindow ?? 0 })} />
                        <NumberField label={t('models.maxTokens')} value={model.maxTokens} placeholder={t('models.unset')} onChange={(maxTokens) => onChange({ ...model, maxTokens })} />
                        <NumberField label={t('models.compactionReserve')} value={model.compactionReserveTokens} placeholder={t('models.defaultValue', { value: DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS })} onChange={(compactionReserveTokens) => onChange({ ...model, compactionReserveTokens })} />
                        <NumberField label={t('models.compactionKeepRecent')} value={model.compactionKeepRecentTokens} placeholder={t('models.defaultValue', { value: DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS })} onChange={(compactionKeepRecentTokens) => onChange({ ...model, compactionKeepRecentTokens })} />
                    </div>
                    <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">{t('models.thinkingLevels')}</Label>
                        <div className="flex flex-wrap gap-1.5">
                            {AGENT_THINKING_LEVELS.map((level) => (
                                <button
                                    key={level}
                                    type="button"
                                    aria-pressed={model.thinkingLevels.includes(level)}
                                    className={cn(
                                        'rounded-md border px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring',
                                        model.thinkingLevels.includes(level) ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-accent'
                                    )}
                                    onClick={() => toggleLevel(level)}
                                >
                                    {t(`thinkingLevels.${level}`)}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-sm">
                            <Switch checked={model.imageInput} onCheckedChange={(imageInput) => onChange({ ...model, imageInput })} />
                            {t('models.imageInput')}
                        </label>
                        <RestoreDefaultsButton busy={restoring} onClick={onRestore} />
                    </div>
                    {restoreError && <div className="text-sm text-destructive">{restoreError}</div>}
                </>
            )}
        </div>
    )
}
