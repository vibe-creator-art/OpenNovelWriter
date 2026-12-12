/**
 * Agent connection types and per-connection model settings (AgentConnection.modelsJson).
 * Shared by the server runtime, the API routes and the settings UI.
 */

export const AGENT_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type AgentThinkingLevel = (typeof AGENT_THINKING_LEVELS)[number]

export function isAgentThinkingLevel(value: unknown): value is AgentThinkingLevel {
    return AGENT_THINKING_LEVELS.includes(value as AgentThinkingLevel)
}

/** The level a model supports closest to the requested one, preferring higher levels. */
export function clampThinkingLevel(levels: readonly AgentThinkingLevel[], level: AgentThinkingLevel): AgentThinkingLevel {
    if (levels.includes(level)) return level
    const index = AGENT_THINKING_LEVELS.indexOf(level)
    for (let i = index + 1; i < AGENT_THINKING_LEVELS.length; i += 1) if (levels.includes(AGENT_THINKING_LEVELS[i])) return AGENT_THINKING_LEVELS[i]
    for (let i = index - 1; i >= 0; i -= 1) if (levels.includes(AGENT_THINKING_LEVELS[i])) return AGENT_THINKING_LEVELS[i]
    return 'off'
}

export const AGENT_CONNECTION_TYPES = [
    'chatgpt',
    'deepseek',
    'opencode-go',
    'opencode-zen',
    'google',
    'anthropic',
    'openai',
    'custom',
] as const
export type AgentConnectionType = (typeof AGENT_CONNECTION_TYPES)[number]
export type AgentBuiltinConnectionType = Exclude<AgentConnectionType, 'custom'>

export function isAgentConnectionType(value: unknown): value is AgentConnectionType {
    return AGENT_CONNECTION_TYPES.includes(value as AgentConnectionType)
}

/** The Pi built-in provider each connection type copies. */
export const BUILTIN_PI_PROVIDER_IDS: Record<AgentBuiltinConnectionType, string> = {
    chatgpt: 'openai-codex',
    deepseek: 'deepseek',
    'opencode-go': 'opencode-go',
    'opencode-zen': 'opencode',
    google: 'google',
    anthropic: 'anthropic',
    openai: 'openai',
}

/** Built-in types whose catalog mixes protocols per model; a model added from upstream must name its protocol. */
export const MULTI_PROTOCOL_CONNECTION_TYPES: readonly AgentBuiltinConnectionType[] = ['opencode-go', 'opencode-zen']

export const AGENT_CUSTOM_APIS = [
    'openai-responses',
    'openai-completions',
    'anthropic-messages',
    'google-generative-ai',
] as const
export type AgentCustomApi = (typeof AGENT_CUSTOM_APIS)[number]

export function isAgentCustomApi(value: unknown): value is AgentCustomApi {
    return AGENT_CUSTOM_APIS.includes(value as AgentCustomApi)
}

/**
 * A model the connection defines itself: every model of a custom connection, or a model a built-in
 * connection adds from upstream because Pi's catalog does not have it yet.
 */
export type AgentModelDefinition = {
    id: string
    name: string
    /** Only for models added to OpenCode Go / Zen; null uses the connection's protocol. */
    api: AgentCustomApi | null
    contextWindow: number
    /** null: Pi's default output limit. */
    maxTokens: number | null
    /** Thinking levels the model accepts; empty for a model without reasoning. */
    thinkingLevels: AgentThinkingLevel[]
    imageInput: boolean
    compactionReserveTokens: number | null
    compactionKeepRecentTokens: number | null
}

/** What the user changed on a catalog model of a built-in connection. Only set values are stored. */
export type AgentModelOverride = {
    id: string
    /** Can only lower the catalog value. */
    contextWindow: number | null
    maxTokens: number | null
    compactionReserveTokens: number | null
    compactionKeepRecentTokens: number | null
}

export type AgentConnectionModels = {
    models: AgentModelDefinition[]
    overrides: AgentModelOverride[]
}

/** A connection as the settings page and the model picker see it. The API key never leaves the server. */
export type AgentConnectionSummary = {
    id: string
    name: string
    providerType: AgentConnectionType
    /** Protocol of a custom connection; null for built-in types. */
    api: AgentCustomApi | null
    /** Endpoint of a custom connection; null for built-in types. */
    baseUrl: string | null
    hasApiKey: boolean
    models: AgentConnectionModels
    /** Ids of the models offered in model pickers; the connection's other models are hidden. */
    shownModelIds: string[]
    note: string | null
    /** ChatGPT only: 'authenticated' once signed in. API-key connections are always 'authenticated'. */
    authStatus: 'authenticated' | 'unauthenticated'
    accountEmail: string | null
    accountPlan: string | null
    lastAuthError: string | null
    createdAt: string
    updatedAt: string
}

/** A model in Pi's catalog for a built-in connection type, before the connection's overrides. */
export type AgentCatalogModel = {
    id: string
    name: string
    api: string
    contextWindow: number
    maxTokens: number
    thinkingLevels: AgentThinkingLevel[]
    imageInput: boolean
}

/** A model listed by the upstream service. Fields the service does not report are null. */
export type AgentUpstreamModel = {
    id: string
    name: string
    contextWindow: number | null
    maxTokens: number | null
    thinkingLevels: AgentThinkingLevel[] | null
    imageInput: boolean | null
}

export type AgentModelOption = {
    id: string
    name: string
    contextWindow: number
    thinkingLevels: AgentThinkingLevel[]
    imageInput: boolean
    /** false: hidden by the user. Still usable (a session may run on it), but pickers leave it out. */
    shown: boolean
}

export type AgentConnectionModelGroup = {
    connectionId: string
    name: string
    providerType: AgentConnectionType
    /** Signed in, or has an API key. A group that is not ready lists no models. */
    ready: boolean
    models: AgentModelOption[]
}

/** Connection, model and thinking level: a session's model, or the user's new-session default. */
export type AgentModelChoice = {
    connectionId: string
    modelId: string
    thinkingLevel: AgentThinkingLevel
}

/** Session categories. Each has its own new-session default model. */
export const AGENT_SESSION_CATEGORIES = ['general', 'chapter_operation', 'chapter_continuation'] as const
export type AgentSessionCategory = (typeof AGENT_SESSION_CATEGORIES)[number]

export function isAgentSessionCategory(value: unknown): value is AgentSessionCategory {
    return typeof value === 'string' && (AGENT_SESSION_CATEGORIES as readonly string[]).includes(value)
}

/** The user's new-session default per category; null where none is set. A chapter category without one follows general. */
export type AgentDefaultModels = Record<AgentSessionCategory, AgentModelChoice | null>

export type ChatGptLoginMethod = 'device_code' | 'browser'

export type ChatGptLoginStatus = {
    id: string
    method: ChatGptLoginMethod
    state: 'starting' | 'waiting' | 'succeeded' | 'failed' | 'cancelled'
    deviceCode: { userCode: string; verificationUri: string; expiresAt: number | null } | null
    authUrl: string | null
    /** The browser flow accepts a pasted redirect URL or code. */
    acceptsCode: boolean
    error: string | null
    startedAt: number
    finishedAt: number | null
}

/** Pi's default context window for a model it knows nothing about. */
export const DEFAULT_AGENT_CONTEXT_WINDOW = 128_000

/**
 * Compaction defaults for a model that sets none (plan §5.4.1). Compaction starts once the context
 * passes the model's context window minus the reserve. The recent conversation kept verbatim is
 * counted the way Pi estimates tokens, four characters per token, so Chinese counts about 4x low:
 * 8000 keeps roughly 20k–30k real tokens.
 */
export const DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS = 16_384
export const DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS = 8_000

export const DEFAULT_AGENT_CHAT_MODEL = { modelId: 'gpt-6.3-astra', thinkingLevel: 'medium' as AgentThinkingLevel }

/**
 * The model picked for a built-in connection when the user has not chosen one. Pi's
 * catalog order is no preference: Google's list starts with deep-research models and
 * gemini-2.5-flash, which is closed to new users. Types not listed use their first model.
 */
export const AGENT_FALLBACK_MODEL_IDS: Partial<Record<AgentBuiltinConnectionType, string>> = {
    chatgpt: DEFAULT_AGENT_CHAT_MODEL.modelId,
    openai: DEFAULT_AGENT_CHAT_MODEL.modelId,
    google: 'gemini-3.5-flash',
    anthropic: 'claude-sonnet-5-5',
}

/** The model picked for a connection when the user has not chosen one: the type's fallback, else its first model. */
export function getConnectionFallbackModel<T extends { id: string }>(
    providerType: AgentConnectionType,
    models: readonly T[],
): T | undefined {
    const fallbackId = providerType === 'custom' ? undefined : AGENT_FALLBACK_MODEL_IDS[providerType]
    return models.find((model) => model.id === fallbackId) ?? models[0]
}

export function createAgentModelDefinition(id: string, name = id): AgentModelDefinition {
    return {
        id,
        name,
        api: null,
        contextWindow: DEFAULT_AGENT_CONTEXT_WINDOW,
        maxTokens: null,
        thinkingLevels: ['off', 'low', 'medium', 'high'],
        imageInput: false,
        compactionReserveTokens: null,
        compactionKeepRecentTokens: null,
    }
}

export function emptyAgentConnectionModels(): AgentConnectionModels {
    return { models: [], overrides: [] }
}

export function parseAgentConnectionModels(json: string | null | undefined): AgentConnectionModels {
    try {
        return normalizeAgentConnectionModels(JSON.parse(json || '{}'))
    } catch {
        return emptyAgentConnectionModels()
    }
}

export function serializeAgentConnectionModels(value: AgentConnectionModels) {
    return JSON.stringify(normalizeAgentConnectionModels(value))
}

/** Model ids of a list in order: strings only, trimmed, without blanks and repeats. */
export function normalizeShownModelIds(value: unknown): string[] {
    const ids = new Set<string>()
    for (const item of asArray(value)) {
        const id = typeof item === 'string' ? item.trim() : ''
        if (id) ids.add(id)
    }
    return [...ids]
}

/** AgentConnection.shownModelIdsJson. Only string elements count. */
export function parseShownModelIds(json: string | null | undefined): string[] {
    try {
        return normalizeShownModelIds(JSON.parse(json || '[]'))
    } catch {
        return []
    }
}

export function normalizeAgentConnectionModels(value: unknown): AgentConnectionModels {
    const record = isRecord(value) ? value : {}
    return {
        models: uniqueById(asArray(record.models).map(normalizeDefinition)),
        overrides: uniqueById(asArray(record.overrides).map(normalizeOverride)).filter(hasOverrideValue),
    }
}

function normalizeDefinition(value: unknown): AgentModelDefinition | null {
    if (!isRecord(value)) return null
    const id = typeof value.id === 'string' ? value.id.trim() : ''
    if (!id) return null
    const levels = new Set(asArray(value.thinkingLevels).filter(isAgentThinkingLevel))
    return {
        id,
        name: typeof value.name === 'string' && value.name.trim() ? value.name.trim() : id,
        api: isAgentCustomApi(value.api) ? value.api : null,
        contextWindow: positiveInteger(value.contextWindow) ?? DEFAULT_AGENT_CONTEXT_WINDOW,
        maxTokens: positiveInteger(value.maxTokens),
        thinkingLevels: AGENT_THINKING_LEVELS.filter((level) => levels.has(level)),
        imageInput: value.imageInput === true,
        compactionReserveTokens: positiveInteger(value.compactionReserveTokens),
        compactionKeepRecentTokens: positiveInteger(value.compactionKeepRecentTokens),
    }
}

function normalizeOverride(value: unknown): AgentModelOverride | null {
    if (!isRecord(value)) return null
    const id = typeof value.id === 'string' ? value.id.trim() : ''
    if (!id) return null
    return {
        id,
        contextWindow: positiveInteger(value.contextWindow),
        maxTokens: positiveInteger(value.maxTokens),
        compactionReserveTokens: positiveInteger(value.compactionReserveTokens),
        compactionKeepRecentTokens: positiveInteger(value.compactionKeepRecentTokens),
    }
}

function hasOverrideValue(override: AgentModelOverride) {
    return override.contextWindow !== null
        || override.maxTokens !== null
        || override.compactionReserveTokens !== null
        || override.compactionKeepRecentTokens !== null
}

function uniqueById<T extends { id: string }>(items: Array<T | null>): T[] {
    const seen = new Set<string>()
    const result: T[] = []
    for (const item of items) {
        if (!item || seen.has(item.id)) continue
        seen.add(item.id)
        result.push(item)
    }
    return result
}

function positiveInteger(value: unknown) {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : null
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
