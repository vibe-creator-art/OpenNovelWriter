import type { Api, Model, ModelThinkingLevel, Provider } from '@earendil-works/pi-ai'
import { builtinProviders } from '@earendil-works/pi-ai/providers/all'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'

import type { AgentConnection } from '@/generated/prisma/client'
import {
    AGENT_SESSION_CATEGORIES,
    BUILTIN_PI_PROVIDER_IDS,
    DEFAULT_AGENT_CHAT_MODEL,
    clampThinkingLevel,
    getConnectionFallbackModel,
    isAgentSessionCategory,
    MULTI_PROTOCOL_CONNECTION_TYPES,
    isAgentConnectionType,
    isAgentCustomApi,
    isAgentThinkingLevel,
    parseAgentConnectionModels,
    parseShownModelIds,
    type AgentBuiltinConnectionType,
    type AgentConnectionModelGroup,
    type AgentConnectionType,
    type AgentDefaultModels,
    type AgentModelChoice,
    type AgentModelDefinition,
    type AgentSessionCategory,
    type AgentModelOverride,
    type AgentThinkingLevel,
} from '@/lib/agent-models'
import { getPrismaClient } from '@/lib/db'
import { purposeOfModelId } from '@/lib/model-purposes'
import { ensureAgentEnvironment } from '@/lib/server/agent/environment'
import { getAgentUserAuthPath } from '@/lib/server/agent/paths'
import { CHATGPT_SEARCH_PROVIDER_ID } from '@/lib/server/agent/web-search-config'
import { decryptApiKey } from '@/lib/server/ai-credentials'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

export type AgentConnectionRecord = AgentConnection

type UserRuntime = {
    runtime: ModelRuntime
    /** provider id -> connection.updatedAt, to re-register only what changed */
    registered: Map<string, number>
    /** Connection behind the openai-codex search alias, and its version. */
    searchAlias: string | null
    sync: Promise<void>
}

const stateKey = Symbol.for('openNovelWriter.agentModelRuntimes')
const state = globalThis as typeof globalThis & { [stateKey]?: Map<string, Promise<UserRuntime>> }
const runtimes = state[stateKey] ??= new Map<string, Promise<UserRuntime>>()

/** Pi provider id of a connection. Every connection is its own provider in the user's runtime. */
export function getConnectionProviderId(connectionId: string) {
    return `conn-${connectionId}`
}

/** Connection id of a `conn-<id>` provider; null for any other provider. */
export function getProviderConnectionId(providerId: string | undefined) {
    return providerId?.startsWith('conn-') ? providerId.slice('conn-'.length) : null
}


export function getConnectionType(connection: Pick<AgentConnectionRecord, 'providerType'>): AgentConnectionType {
    if (!isAgentConnectionType(connection.providerType)) {
        throw new Error(`Unknown connection type "${connection.providerType}".`)
    }
    return connection.providerType
}

/** Fresh, never-registered copies of Pi's built-in providers, to clone per connection. */
let builtinProviderCache: Map<string, Provider> | null = null
function getBuiltinProviders() {
    builtinProviderCache ??= new Map(builtinProviders().map((provider) => [provider.id, provider]))
    return builtinProviderCache
}

function getBuiltinProvider(type: AgentBuiltinConnectionType) {
    const provider = getBuiltinProviders().get(BUILTIN_PI_PROVIDER_IDS[type])
    if (!provider) throw new Error(`Pi provider ${BUILTIN_PI_PROVIDER_IDS[type]} is missing.`)
    return provider
}

/**
 * Pi's catalog entry for a model id, searched across every built-in provider. When several
 * providers list the id, the most conservative one wins: smallest context window, then smallest
 * output limit, then one on `api` (the connection's protocol), then Pi's provider order.
 */
export function findPiCatalogModel(modelId: string, api: string): Model<Api> | undefined {
    const matches = [...getBuiltinProviders().values()].flatMap((provider) => provider.getModels().filter((model) => model.id === modelId))
    return matches
        .map((model, order) => ({ model, order }))
        .sort((a, b) => a.model.contextWindow - b.model.contextWindow
            || a.model.maxTokens - b.model.maxTokens
            || Number(b.model.api === api) - Number(a.model.api === api)
            || a.order - b.order)[0]?.model
}

/** Pi's catalog for a built-in connection type, before the connection's own changes. */
export function getBuiltinCatalog(type: AgentBuiltinConnectionType): readonly Model<Api>[] {
    return getBuiltinProvider(type).getModels()
}

/**
 * Ids of every model a connection has, hidden ones included, in its list order: Pi's catalog plus the
 * models it adds for a built-in type (ChatGPT adds none), its own definitions for a custom one.
 * Matches what the runtime registers (buildBuiltinProvider, toCustomModelConfig).
 */
export function getConnectionModelIds(connection: Pick<AgentConnectionRecord, 'providerType' | 'modelsJson'>): string[] {
    const type = getConnectionType(connection)
    const defined = parseAgentConnectionModels(connection.modelsJson).models.map((model) => model.id)
    if (type === 'custom') return defined
    const catalog = getBuiltinCatalog(type).map((model) => model.id)
    if (type === 'chatgpt') return catalog
    const catalogIds = new Set(catalog)
    return [...catalog, ...defined.filter((id) => !catalogIds.has(id))]
}

/** The user's ModelRuntime with every connection registered and up to date. */
export async function getUserModelRuntime(ownerId: string) {
    const entry = await getUserRuntime(ownerId)
    entry.sync = entry.sync.then(() => syncConnections(ownerId, entry), () => syncConnections(ownerId, entry))
    await entry.sync
    return entry.runtime
}

async function getUserRuntime(ownerId: string) {
    let entry = runtimes.get(ownerId)
    if (!entry) {
        entry = createUserRuntime(ownerId)
        runtimes.set(ownerId, entry)
        entry.catch(() => runtimes.delete(ownerId))
    }
    return entry
}

async function createUserRuntime(ownerId: string): Promise<UserRuntime> {
    await ensureAgentEnvironment()
    const runtime = await ModelRuntime.create({
        authPath: getAgentUserAuthPath(ownerId),
        modelsPath: null,
        allowModelNetwork: false,
        refreshOnCreate: false,
    })
    return { runtime, registered: new Map(), searchAlias: null, sync: Promise.resolve() }
}

async function syncConnections(ownerId: string, entry: UserRuntime) {
    const connections = await prisma.agentConnection.findMany({ where: { ownerId }, orderBy: { createdAt: 'asc' } })
    const seen = new Set<string>()
    for (const connection of connections) {
        const providerId = getConnectionProviderId(connection.id)
        seen.add(providerId)
        const version = connection.updatedAt.getTime()
        if (entry.registered.get(providerId) === version) continue
        await registerConnection(entry.runtime, connection)
        entry.registered.set(providerId, version)
    }
    for (const providerId of [...entry.registered.keys()]) {
        if (seen.has(providerId)) continue
        await entry.runtime.removeRuntimeApiKey(providerId).catch(() => undefined)
        entry.runtime.unregisterProvider(providerId)
        entry.registered.delete(providerId)
    }

    const bypass = connections.find(isSignedInChatGpt)
    const alias = bypass ? `${bypass.id}@${bypass.updatedAt.getTime()}` : null
    if (alias !== entry.searchAlias) {
        if (entry.runtime.getProvider(CHATGPT_SEARCH_PROVIDER_ID)) entry.runtime.unregisterProvider(CHATGPT_SEARCH_PROVIDER_ID)
        if (bypass) entry.runtime.registerNativeProvider(createSearchAlias(entry.runtime, bypass))
        entry.searchAlias = alias
    }
}

function isSignedInChatGpt(connection: AgentConnectionRecord) {
    return connection.providerType === 'chatgpt' && connection.authStatus === 'authenticated'
}

async function registerConnection(runtime: ModelRuntime, connection: AgentConnectionRecord) {
    const providerId = getConnectionProviderId(connection.id)
    const type = getConnectionType(connection)
    if (runtime.getRegisteredProviderIds().includes(providerId) || runtime.getRegisteredNativeProvider(providerId)) {
        runtime.unregisterProvider(providerId)
    }
    const settings = parseAgentConnectionModels(connection.modelsJson)
    if (type === 'custom') {
        runtime.registerProvider(providerId, {
            name: connection.name,
            baseUrl: connection.baseUrl?.trim() || undefined,
            api: isAgentCustomApi(connection.upstreamFormat) ? connection.upstreamFormat : 'openai-responses',
            models: settings.models.map(toCustomModelConfig),
        })
    } else {
        runtime.registerNativeProvider(buildBuiltinProvider(type, providerId, connection.name, settings))
    }
    // ChatGPT keeps its OAuth credential in the user's Pi auth.json; API keys stay in memory only.
    if (type === 'chatgpt') return
    if (connection.encryptedApiKey) await runtime.setRuntimeApiKey(providerId, decryptApiKey(connection.encryptedApiKey))
    else await runtime.removeRuntimeApiKey(providerId).catch(() => undefined)
}

/**
 * A built-in provider under a connection-specific id, so one service can back several connections.
 * The connection's overrides apply to catalog models, and its added models join the catalog.
 */
function buildBuiltinProvider(
    type: AgentBuiltinConnectionType,
    id: string,
    name: string,
    settings: { models: AgentModelDefinition[]; overrides: AgentModelOverride[] },
): Provider {
    const base = getBuiltinProvider(type)
    const overrides = new Map(settings.overrides.map((override) => [override.id, override]))
    const catalog = base.getModels().map((model) => applyOverride({ ...model, provider: id }, overrides.get(model.id)))
    const catalogIds = new Set(catalog.map((model) => model.id))
    const added = type === 'chatgpt'
        ? []
        : settings.models
            .filter((model) => !catalogIds.has(model.id))
            .map((model) => applyOverride(buildAddedModel(type, id, catalog, model), overrides.get(model.id)))
    const chat = [...catalog, ...added]
    const other = (base.getAllModels?.() ?? []).filter((model) => model.type !== 'chat').map((model) => ({ ...model, provider: id }))
    return {
        ...base,
        id,
        name,
        getModels: () => chat,
        getAllModels: () => [...chat, ...other],
        refreshModels: undefined,
    } as Provider
}

function applyOverride(model: Model<Api>, override: AgentModelOverride | undefined): Model<Api> {
    if (!override) return model
    return {
        ...model,
        contextWindow: override.contextWindow ? Math.min(override.contextWindow, model.contextWindow) : model.contextWindow,
        maxTokens: override.maxTokens ? Math.min(override.maxTokens, model.maxTokens) : model.maxTokens,
    }
}

/** A model Pi's catalog does not list yet; endpoint and headers come from a catalog model on the same protocol. */
function buildAddedModel(
    type: AgentBuiltinConnectionType,
    providerId: string,
    catalog: Model<Api>[],
    definition: AgentModelDefinition,
): Model<Api> {
    const template = (definition.api && catalog.find((model) => model.api === definition.api)) || catalog[0]
    if (!template) throw new Error(`Pi has no models for ${type}.`)
    // Compat flags describe one upstream model family; on a multi-protocol gateway they do not carry over.
    const { compat, ...base } = template
    return {
        ...base,
        ...(MULTI_PROTOCOL_CONNECTION_TYPES.includes(type) ? {} : { compat }),
        id: definition.id,
        name: definition.name,
        provider: providerId,
        ...thinkingConfig(definition.thinkingLevels),
        input: definition.imageInput ? ['text', 'image'] : ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: definition.contextWindow,
        maxTokens: definition.maxTokens ?? template.maxTokens,
    } as Model<Api>
}

function toCustomModelConfig(definition: AgentModelDefinition) {
    return {
        id: definition.id,
        name: definition.name,
        ...thinkingConfig(definition.thinkingLevels),
        input: definition.imageInput ? ['text' as const, 'image' as const] : ['text' as const],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: definition.contextWindow,
        maxTokens: definition.maxTokens ?? DEFAULT_CUSTOM_MAX_TOKENS,
    }
}

/** Pi's own fallback when a custom model leaves its output limit unset. */
const DEFAULT_CUSTOM_MAX_TOKENS = 16384

const ADJUSTABLE_LEVELS = ['off', 'minimal', 'low', 'medium', 'high'] as const
const OPT_IN_LEVELS = ['xhigh', 'max'] as const

/** Pi's reasoning flag and level map for a model that accepts the given thinking levels. */
function thinkingConfig(levels: AgentThinkingLevel[]) {
    if (!levels.some((level) => level !== 'off')) return { reasoning: false }
    const thinkingLevelMap: Record<string, string | null> = {}
    for (const level of ADJUSTABLE_LEVELS) {
        if (!levels.includes(level)) thinkingLevelMap[level] = null
    }
    for (const level of OPT_IN_LEVELS) {
        if (levels.includes(level)) thinkingLevelMap[level] = level
    }
    return { reasoning: true, thinkingLevelMap }
}

/**
 * The openai-codex search alias: Pi's ChatGPT provider whose auth is the bypass connection's
 * credential (refreshed by Pi under the connection's own key).
 */
function createSearchAlias(runtime: ModelRuntime, connection: AgentConnectionRecord): Provider {
    const base = getBuiltinProvider('chatgpt')
    const providerId = getConnectionProviderId(connection.id)
    const models = base.getModels().map((model) => ({ ...model, provider: CHATGPT_SEARCH_PROVIDER_ID }))
    return {
        ...base,
        id: CHATGPT_SEARCH_PROVIDER_ID,
        getModels: () => models,
        getAllModels: () => models,
        refreshModels: undefined,
        auth: {
            apiKey: {
                name: `ChatGPT (${connection.name})`,
                resolve: async () => {
                    const result = await runtime.getAuth(providerId)
                    return result ? { auth: result.auth, source: 'OAuth' } : undefined
                },
            },
        },
    } as Provider
}

/** Wait for OAuth token refreshes in flight to be written, so a rotated token is not lost on exit. */
export async function settleAgentCredentialWrites() {
    const entries = await Promise.allSettled([...runtimes.values()])
    await Promise.allSettled(entries.flatMap((entry) => (entry.status === 'fulfilled' ? [entry.value.runtime.settleCredentialWrites()] : [])))
}

export class AgentModelUnavailableError extends Error {}

/** Resolve the connection and Pi model a session runs on. */
export async function resolveAgentModel(input: {
    ownerId: string
    connectionId: string | null
    modelId: string
}): Promise<{ runtime: ModelRuntime; connection: AgentConnectionRecord; model: Model<Api> }> {
    if (!input.connectionId) throw new AgentModelUnavailableError('Choose a model for this session first.')
    const connection = await prisma.agentConnection.findFirst({ where: { id: input.connectionId, ownerId: input.ownerId } })
    if (!connection) throw new AgentModelUnavailableError('This session\'s connection was deleted. Choose another model.')
    const runtime = await getUserModelRuntime(input.ownerId)
    const model = runtime.getModel(getConnectionProviderId(connection.id), input.modelId)
    if (!model) {
        throw new AgentModelUnavailableError(`Model "${input.modelId}" is not available on connection "${connection.name}".`)
    }
    return { runtime, connection, model }
}

/** Compaction token settings for one model, from the connection's model definitions or overrides. */
export function getConnectionCompactionSettings(connection: AgentConnectionRecord, modelId: string) {
    const settings = parseAgentConnectionModels(connection.modelsJson)
    const entry = settings.models.find((model) => model.id === modelId) ?? settings.overrides.find((override) => override.id === modelId)
    return {
        reserveTokens: entry?.compactionReserveTokens ?? null,
        keepRecentTokens: entry?.compactionKeepRecentTokens ?? null,
    }
}

// ---------------------------------------------------------------------------
// Models offered to the user

/** Thinking levels the picker shows: Pi's supported levels, without aliases (ChatGPT's minimal sends low). */
export function getModelThinkingLevels(model: Model<Api>): AgentThinkingLevel[] {
    if (!model.reasoning) return ['off']
    const map = (model.thinkingLevelMap ?? {}) as Record<string, string | null | undefined>
    const supported = (['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const).filter((level) => {
        const mapped = map[level]
        if (mapped === null) return false
        if (level === 'xhigh' || level === 'max') return mapped !== undefined
        return true
    })
    return supported.filter((level) => {
        const mapped = map[level]
        return !(typeof mapped === 'string' && mapped !== level && supported.includes(mapped as AgentThinkingLevel))
    })
}

export function isConnectionReady(connection: AgentConnectionRecord) {
    return connection.providerType === 'chatgpt' ? connection.authStatus === 'authenticated' : Boolean(connection.encryptedApiKey)
}

/**
 * Every connection of the user with the chat models it offers, in creation order, hidden models
 * included (flagged `shown: false`): this list also checks the model a session runs on, and a session
 * may stay on a hidden model. Embedding, reranker and image models (purposeOfModelId) are left out.
 */
export async function listAgentModelGroups(ownerId: string): Promise<AgentConnectionModelGroup[]> {
    const runtime = await getUserModelRuntime(ownerId)
    const connections = await prisma.agentConnection.findMany({ where: { ownerId }, orderBy: { createdAt: 'asc' } })
    return connections.map((connection) => {
        const ready = isConnectionReady(connection)
        const shown = new Set(parseShownModelIds(connection.shownModelIdsJson))
        const models = ready ? runtime.getModels(getConnectionProviderId(connection.id)) : []
        return {
            connectionId: connection.id,
            name: connection.name,
            providerType: getConnectionType(connection),
            ready,
            models: models
                .filter((model) => !purposeOfModelId(model.id))
                .map((model) => ({
                    id: model.id,
                    name: model.name || model.id,
                    contextWindow: model.contextWindow,
                    thinkingLevels: getModelThinkingLevels(model),
                    imageInput: model.input.includes('image'),
                    shown: shown.has(model.id),
                })),
        }
    })
}

// ---------------------------------------------------------------------------
// New-session default model

/** The user's stored default per session category; null where none is set. */
export async function getAgentDefaultModels(ownerId: string): Promise<AgentDefaultModels> {
    const rows = await prisma.agentDefaultModel.findMany({ where: { ownerId } })
    const defaults = Object.fromEntries(AGENT_SESSION_CATEGORIES.map((category) => [category, null])) as AgentDefaultModels
    for (const row of rows) {
        if (!isAgentSessionCategory(row.category)) continue
        defaults[row.category] = {
            connectionId: row.connectionId,
            modelId: row.modelId,
            thinkingLevel: isAgentThinkingLevel(row.thinkingLevel) ? row.thinkingLevel : DEFAULT_AGENT_CHAT_MODEL.thinkingLevel,
        }
    }
    return defaults
}

/**
 * The model a new session of `category` starts on: the category's default, or the general default
 * for a chapter category without its own. null when the user has no usable connection.
 */
export async function resolveNewSessionModel(ownerId: string, category: AgentSessionCategory = 'general'): Promise<AgentModelChoice | null> {
    const [defaults, groups] = await Promise.all([getAgentDefaultModels(ownerId), listAgentModelGroups(ownerId)])
    return chooseNewSessionModel(groups, defaults[category] ?? defaults.general)
}

/**
 * Only shown models are picked. The saved default while its connection is ready; a model the
 * connection no longer offers, or one the user hid, gives way to the connection's fallback model.
 * Without a usable saved default, the first ready connection's fallback model.
 */
export function chooseNewSessionModel(groups: AgentConnectionModelGroup[], saved: AgentModelChoice | null): AgentModelChoice | null {
    const shownModels = (group: AgentConnectionModelGroup) => (group.ready ? group.models.filter((model) => model.shown) : [])
    const usable = (group: AgentConnectionModelGroup) => shownModels(group).length > 0
    const preferred = saved ? groups.find((group) => usable(group) && group.connectionId === saved.connectionId) : undefined
    const group = preferred ?? groups.find(usable)
    if (!group) return null

    const models = shownModels(group)
    const model = (preferred && saved ? models.find((item) => item.id === saved.modelId) : undefined)
        ?? getConnectionFallbackModel(group.providerType, models)!
    const thinking = preferred && saved ? saved.thinkingLevel : DEFAULT_AGENT_CHAT_MODEL.thinkingLevel
    return { connectionId: group.connectionId, modelId: model.id, thinkingLevel: clampThinkingLevel(model.thinkingLevels, thinking) }
}

/** Pi thinking level of a stored session value; unknown values fall back to medium. */
export function toPiThinkingLevel(value: string | null | undefined): ModelThinkingLevel {
    return isAgentThinkingLevel(value) ? value : 'medium'
}
