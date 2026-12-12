/**
 * Creating, changing and deleting agent connections, and the data the settings page needs
 * (plan §5.4). The runtime picks changes up on its next sync (connections.ts).
 */
import {
    AGENT_THINKING_LEVELS,
    MULTI_PROTOCOL_CONNECTION_TYPES,
    clampThinkingLevel,
    isAgentConnectionType,
    isAgentCustomApi,
    isAgentSessionCategory,
    isAgentThinkingLevel,
    normalizeAgentConnectionModels,
    normalizeShownModelIds,
    parseAgentConnectionModels,
    parseShownModelIds,
    serializeAgentConnectionModels,
    type AgentBuiltinConnectionType,
    type AgentCatalogModel,
    type AgentConnectionSummary,
    type AgentConnectionType,
    type AgentCustomApi,
    type AgentDefaultModels,
    type AgentModelChoice,
    type AgentModelDefinition,
    type AgentModelOverride,
    type AgentSessionCategory,
    type AgentThinkingLevel,
    type AgentUpstreamModel,
} from '@/lib/agent-models'
import { getPrismaClient } from '@/lib/db'
import { purposeOfModelId } from '@/lib/model-purposes'
import { forgetChatGptLogin } from '@/lib/server/agent/chatgpt-login'
import {
    findPiCatalogModel,
    getAgentDefaultModels,
    getBuiltinCatalog,
    getConnectionModelIds,
    getConnectionType,
    getModelThinkingLevels,
    listAgentModelGroups,
    resolveNewSessionModel,
    type AgentConnectionRecord,
} from '@/lib/server/agent/connections'
import { finishAgentRun, reserveAgentRun, type AgentRun } from '@/lib/server/agent/runtime'
import { decryptApiKey, encryptApiKey } from '@/lib/server/ai-credentials'
import { removeModelsFromBindings } from '@/lib/server/prompt-model-binding-sync'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

/** A request the user can fix (bad input, or a state that blocks the change). */
export class AgentConnectionError extends Error {
    constructor(message: string, readonly status = 400) {
        super(message)
    }
}

export function serializeAgentConnection(connection: AgentConnectionRecord): AgentConnectionSummary {
    const type = getConnectionType(connection)
    return {
        id: connection.id,
        name: connection.name,
        providerType: type,
        api: type === 'custom' && isAgentCustomApi(connection.upstreamFormat) ? connection.upstreamFormat : null,
        baseUrl: type === 'custom' ? connection.baseUrl : null,
        hasApiKey: Boolean(connection.encryptedApiKey),
        models: parseAgentConnectionModels(connection.modelsJson),
        shownModelIds: parseShownModelIds(connection.shownModelIdsJson),
        note: connection.note,
        authStatus: type !== 'chatgpt' || connection.authStatus === 'authenticated' ? 'authenticated' : 'unauthenticated',
        accountEmail: connection.accountEmail,
        accountPlan: connection.accountPlan,
        lastAuthError: connection.lastAuthError,
        createdAt: connection.createdAt.toISOString(),
        updatedAt: connection.updatedAt.toISOString(),
    }
}

/** Pi's catalog for every built-in connection type, for the settings page. */
export function getAgentCatalogs(): Record<AgentBuiltinConnectionType, AgentCatalogModel[]> {
    const types: AgentBuiltinConnectionType[] = ['chatgpt', 'deepseek', 'opencode-go', 'opencode-zen', 'google', 'anthropic', 'openai']
    return Object.fromEntries(types.map((type) => [type, getBuiltinCatalog(type).map((model) => ({
        id: model.id,
        name: model.name || model.id,
        api: model.api,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        thinkingLevels: getModelThinkingLevels(model),
        imageInput: model.input.includes('image'),
    }))])) as Record<AgentBuiltinConnectionType, AgentCatalogModel[]>
}

// ---------------------------------------------------------------------------
// Create and update

type ConnectionWrite = {
    name: string
    note: string | null
    upstreamFormat: AgentCustomApi | null
    baseUrl: string | null
    /** undefined keeps the stored key. */
    encryptedApiKey?: string | null
    modelsJson: string
    shownModelIdsJson: string
}

export async function createAgentConnection(ownerId: string, body: unknown) {
    const input = asRecord(body)
    const type = input.providerType
    if (!isAgentConnectionType(type)) throw new AgentConnectionError('Unsupported connection type.')
    const data = parseConnectionInput(type, input, null)
    try {
        return await prisma.agentConnection.create({
            data: {
                ownerId,
                providerType: type,
                ...data,
                encryptedApiKey: data.encryptedApiKey ?? null,
                // API-key connections are ready as soon as they have a key; ChatGPT waits for sign-in.
                authStatus: type === 'chatgpt' ? 'unauthenticated' : 'authenticated',
            },
        })
    } catch (error) {
        throw toConnectionError(error)
    }
}

/** The connection type is fixed once created. */
export async function updateAgentConnection(connection: AgentConnectionRecord, body: unknown) {
    const input = asRecord(body)
    const type = getConnectionType(connection)
    if (input.providerType !== undefined && input.providerType !== type) {
        throw new AgentConnectionError('A connection\'s type cannot be changed. Create a new connection instead.')
    }
    const data = parseConnectionInput(type, input, connection)
    const kept = new Set(getConnectionModelIds({ providerType: type, modelsJson: data.modelsJson }))
    const removed = getConnectionModelIds(connection).filter((id) => !kept.has(id))
    try {
        if (removed.length === 0) return await prisma.agentConnection.update({ where: { id: connection.id }, data })
        return await prisma.$transaction(async (tx) => {
            // Prompts and model sets let go of the removed models first, while set members still name them.
            await removeModelsFromBindings(tx, connection.ownerId, { connectionId: connection.id, modelIds: removed })
            // A purpose only uses a model its connection lists.
            await tx.modelPurpose.deleteMany({ where: { connectionId: connection.id, modelId: { in: removed } } })
            return tx.agentConnection.update({ where: { id: connection.id }, data })
        })
    } catch (error) {
        throw toConnectionError(error)
    }
}

function parseConnectionInput(type: AgentConnectionType, input: Record<string, unknown>, existing: AgentConnectionRecord | null): ConnectionWrite {
    const data = parseConnectionFields(type, input, existing)
    const modelIds = getConnectionModelIds({ providerType: type, modelsJson: data.modelsJson })
    return { ...data, shownModelIdsJson: JSON.stringify(resolveShownModelIds(type, input.shownModelIds, modelIds, existing)) }
}

/**
 * The models offered in pickers after a save: ids the connection has, in its model order. Without
 * `shownModelIds` a save keeps the stored list; a new custom connection shows all its models and a
 * new built-in one none, so the user turns on the ones to use (plan D12a). Models that do no chat
 * (embedding, reranker, image) are never shown.
 */
function resolveShownModelIds(type: AgentConnectionType, value: unknown, allModelIds: string[], existing: AgentConnectionRecord | null) {
    const modelIds = allModelIds.filter((id) => !purposeOfModelId(id))
    let shown: Set<string>
    if (value !== undefined) {
        if (!Array.isArray(value)) throw new AgentConnectionError('Invalid list of shown models.')
        shown = new Set(normalizeShownModelIds(value))
    } else if (existing) {
        shown = new Set(parseShownModelIds(existing.shownModelIdsJson))
    } else {
        return type === 'custom' ? modelIds : []
    }
    return modelIds.filter((id) => shown.has(id))
}

function parseConnectionFields(
    type: AgentConnectionType,
    input: Record<string, unknown>,
    existing: AgentConnectionRecord | null,
): Omit<ConnectionWrite, 'shownModelIdsJson'> {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) throw new AgentConnectionError('Enter a name for the connection.')
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    const settings = normalizeAgentConnectionModels(input.models)

    if (type === 'chatgpt') {
        const catalog = getBuiltinCatalog('chatgpt')
        const overrides = checkOverrides(catalog, settings.overrides)
        return {
            name, note,
            upstreamFormat: null,
            baseUrl: null,
            modelsJson: serializeAgentConnectionModels({ models: [], overrides }),
        }
    }

    const encryptedApiKey = apiKey ? encryptApiKey(apiKey) : existing?.encryptedApiKey ?? null
    if (!encryptedApiKey) throw new AgentConnectionError('Enter an API key.')

    if (type === 'custom') {
        const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim().replace(/\/+$/, '') : ''
        if (!/^https?:\/\//i.test(baseUrl)) throw new AgentConnectionError('Enter the endpoint URL (starting with http:// or https://).')
        if (!isAgentCustomApi(input.api)) throw new AgentConnectionError('Choose the endpoint protocol.')
        // No chat model is fine: the connection may only serve embedding, reranking or images.
        const models = settings.models.map((model) => checkDefinition({ ...model, api: null }))
        return {
            name, note,
            upstreamFormat: input.api,
            baseUrl,
            encryptedApiKey: apiKey ? encryptedApiKey : undefined,
            modelsJson: serializeAgentConnectionModels({ models, overrides: [] }),
        }
    }

    const catalog = getBuiltinCatalog(type)
    const catalogIds = new Set(catalog.map((model) => model.id))
    const multiProtocol = MULTI_PROTOCOL_CONNECTION_TYPES.includes(type)
    const added = settings.models
        .filter((model) => !catalogIds.has(model.id))
        .map((model) => {
            if (multiProtocol && !model.api) throw new AgentConnectionError(`Choose the protocol of model "${model.id}".`)
            return checkDefinition({ ...model, api: multiProtocol ? model.api : null })
        })
    return {
        name, note,
        upstreamFormat: null,
        baseUrl: null,
        encryptedApiKey: apiKey ? encryptedApiKey : undefined,
        modelsJson: serializeAgentConnectionModels({ models: added, overrides: checkOverrides(catalog, settings.overrides) }),
    }
}

function checkDefinition(model: AgentModelDefinition) {
    checkCompaction(model.id, model.contextWindow, model)
    return model
}

/** Overrides of models no longer in Pi's catalog are dropped. Context and output limits can only be lowered. */
function checkOverrides(catalog: readonly { id: string; contextWindow: number; maxTokens: number }[], overrides: AgentModelOverride[]) {
    const byId = new Map(catalog.map((model) => [model.id, model]))
    return overrides.filter((override) => {
        const model = byId.get(override.id)
        if (!model) return false
        if (override.contextWindow && override.contextWindow > model.contextWindow) {
            throw new AgentConnectionError(`The context window of "${override.id}" can only be lowered (at most ${model.contextWindow}).`)
        }
        if (override.maxTokens && override.maxTokens > model.maxTokens) {
            throw new AgentConnectionError(`The output limit of "${override.id}" can only be lowered (at most ${model.maxTokens}).`)
        }
        checkCompaction(override.id, override.contextWindow ?? model.contextWindow, override)
        return true
    })
}

function checkCompaction(modelId: string, contextWindow: number, settings: { compactionReserveTokens: number | null; compactionKeepRecentTokens: number | null }) {
    if (settings.compactionReserveTokens && settings.compactionReserveTokens >= contextWindow) {
        throw new AgentConnectionError(`The compaction reserve of "${modelId}" must be smaller than its context window.`)
    }
    if (settings.compactionKeepRecentTokens && settings.compactionKeepRecentTokens >= contextWindow) {
        throw new AgentConnectionError(`The recent context kept by compaction for "${modelId}" must be smaller than its context window.`)
    }
}

function toConnectionError(error: unknown) {
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002') {
        return new AgentConnectionError('Another connection already has this name.', 409)
    }
    return error
}

// ---------------------------------------------------------------------------
// Delete

/**
 * Delete a connection. Prompts and model sets let go of its models. Its sessions move to the
 * new-session default model (history is kept); with no usable connection left they keep no model
 * until the user picks one.
 */
export async function deleteAgentConnection(connection: AgentConnectionRecord) {
    const sessions = await prisma.agentSession.findMany({
        where: { ownerId: connection.ownerId, connectionId: connection.id },
        select: { id: true, category: true },
    })
    const reservations: AgentRun[] = []
    try {
        for (const session of sessions) {
            const reservation = reserveAgentRun(session.id, 'prompt')
            if (!reservation) throw new AgentConnectionError('Stop the running conversations that use this connection first.', 409)
            reservations.push(reservation)
        }
        if (connection.providerType === 'chatgpt') await forgetChatGptLogin(connection.ownerId, connection.id)
        // New-session defaults and model purposes on this connection go with it (both cascade).
        await prisma.$transaction(async (tx) => {
            await removeModelsFromBindings(tx, connection.ownerId, { connectionId: connection.id })
            await tx.agentConnection.delete({ where: { id: connection.id } })
        })
        // Its sessions move to their category's new-session model.
        const byCategory = new Map<AgentSessionCategory, string[]>()
        for (const session of sessions) {
            const category = isAgentSessionCategory(session.category) ? session.category : 'general'
            byCategory.set(category, [...(byCategory.get(category) ?? []), session.id])
        }
        for (const [category, ids] of byCategory) {
            const next = await resolveNewSessionModel(connection.ownerId, category)
            await prisma.agentSession.updateMany({
                where: { id: { in: ids } },
                data: {
                    connectionId: next?.connectionId ?? null,
                    ...(next ? { modelId: next.modelId, reasoningEffort: next.thinkingLevel } : {}),
                },
            })
        }
    } finally {
        reservations.forEach(finishAgentRun)
    }
}

// ---------------------------------------------------------------------------
// New-session default model

/** Set one category's new-session default; `choice: null` makes a chapter category follow general again. */
export async function setAgentDefaultModel(ownerId: string, body: unknown): Promise<AgentDefaultModels> {
    const input = asRecord(body)
    const category = input.category
    if (!isAgentSessionCategory(category)) throw new AgentConnectionError('Unknown session category.')
    if (input.choice === null) {
        if (category === 'general') throw new AgentConnectionError('Choose a model.')
        await prisma.agentDefaultModel.deleteMany({ where: { ownerId, category } })
    } else {
        const choice = asRecord(input.choice)
        // A hidden default would never be used: new sessions start on shown models only.
        const checked = await checkAgentModelChoice(ownerId, choice.connectionId, choice.modelId, choice.thinkingLevel, { requireShown: true })
        const data = { connectionId: checked.connectionId, modelId: checked.modelId, thinkingLevel: checked.thinkingLevel }
        await prisma.agentDefaultModel.upsert({
            where: { ownerId_category: { ownerId, category } },
            create: { ownerId, category, ...data },
            update: data,
        })
    }
    return getAgentDefaultModels(ownerId)
}

/**
 * Check a connection and model the user picked: the connection must be ready and offer the model.
 * A hidden model passes (a session keeps running on it) unless `requireShown`.
 * The thinking level is narrowed to what the model accepts, as Pi does.
 */
export async function checkAgentModelChoice(
    ownerId: string,
    connectionId: unknown,
    modelId: unknown,
    thinkingLevel: unknown,
    options: { requireShown?: boolean } = {},
): Promise<AgentModelChoice> {
    if (typeof connectionId !== 'string' || !connectionId || typeof modelId !== 'string' || !modelId) {
        throw new AgentConnectionError('Choose a model.')
    }
    if (!isAgentThinkingLevel(thinkingLevel)) throw new AgentConnectionError('Unsupported thinking level.')
    const groups = await listAgentModelGroups(ownerId)
    const group = groups.find((item) => item.connectionId === connectionId)
    if (!group) throw new AgentConnectionError('This connection no longer exists.')
    if (!group.ready) throw new AgentConnectionError(`Sign in or add an API key to "${group.name}" first.`)
    const model = group.models.find((item) => item.id === modelId)
    if (!model) throw new AgentConnectionError(`Model "${modelId}" is not available on "${group.name}".`)
    if (options.requireShown && !model.shown) {
        throw new AgentConnectionError(`Model "${model.name}" is hidden. Show it in Settings > Connections first.`)
    }
    return { connectionId, modelId, thinkingLevel: clampThinkingLevel(model.thinkingLevels, thinkingLevel) }
}

// ---------------------------------------------------------------------------
// Models offered upstream (F45)

const UPSTREAM_MODEL_LISTS: Record<Exclude<AgentBuiltinConnectionType, 'chatgpt'>, { url: string; api: AgentCustomApi }> = {
    deepseek: { url: 'https://api.deepseek.com', api: 'openai-completions' },
    'opencode-go': { url: 'https://opencode.ai/inference/go/v1', api: 'openai-completions' },
    'opencode-zen': { url: 'https://opencode.ai/inference/v1', api: 'openai-completions' },
    google: { url: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai' },
    anthropic: { url: 'https://api.anthropic.com/v1', api: 'anthropic-messages' },
    openai: { url: 'https://api.openai.com/v1', api: 'openai-completions' },
}

/**
 * List the models the service offers, so the user can add those Pi's catalog lacks: chat models, and
 * embedding, reranker and image models (purposeOfModelId). The API key, endpoint and protocol come
 * from the request, else from the stored connection. What the service does not report is taken from
 * Pi's catalog when it knows the model id (findPiCatalogModel).
 */
export async function fetchUpstreamModels(ownerId: string, body: unknown): Promise<AgentUpstreamModel[]> {
    const input = asRecord(body)
    const connectionId = typeof input.connectionId === 'string' && input.connectionId ? input.connectionId : null
    const stored = connectionId ? await prisma.agentConnection.findFirst({ where: { id: connectionId, ownerId } }) : null
    if (connectionId && !stored) throw new AgentConnectionError('Connection not found.', 404)
    const type = stored ? getConnectionType(stored) : input.providerType
    if (!isAgentConnectionType(type)) throw new AgentConnectionError('Unsupported connection type.')
    if (type === 'chatgpt') throw new AgentConnectionError('ChatGPT connections use Pi\'s model list.')

    const apiKey = (typeof input.apiKey === 'string' && input.apiKey.trim())
        || (stored?.encryptedApiKey ? decryptApiKey(stored.encryptedApiKey) : '')
    if (!apiKey) throw new AgentConnectionError('Enter an API key.')

    let url: string
    let api: AgentCustomApi
    if (type === 'custom') {
        url = (typeof input.baseUrl === 'string' && input.baseUrl.trim()) || stored?.baseUrl || ''
        const requestedApi = isAgentCustomApi(input.api) ? input.api : stored?.upstreamFormat
        if (!url) throw new AgentConnectionError('Enter the endpoint URL.')
        if (!isAgentCustomApi(requestedApi)) throw new AgentConnectionError('Choose the endpoint protocol.')
        api = requestedApi
    } else {
        ({ url, api } = UPSTREAM_MODEL_LISTS[type])
    }
    url = url.trim().replace(/\/+$/, '')

    const models = api === 'google-generative-ai'
        ? await fetchGoogleModels(url, apiKey)
        : api === 'anthropic-messages'
            ? await fetchAnthropicModels(url, apiKey)
            : await fetchOpenAiModels(url, apiKey)
    if (models.length === 0) throw new AgentConnectionError('The service returned no models.')
    return models.map((model) => fillFromPiCatalog(model, api)).sort((a, b) => a.id.localeCompare(b.id))
}

function fillFromPiCatalog(model: AgentUpstreamModel, api: AgentCustomApi): AgentUpstreamModel {
    const known = findPiCatalogModel(model.id, api)
    if (!known) return model
    return {
        ...model,
        contextWindow: model.contextWindow ?? known.contextWindow,
        maxTokens: model.maxTokens ?? known.maxTokens,
        thinkingLevels: model.thinkingLevels ?? getModelThinkingLevels(known),
        imageInput: model.imageInput ?? known.input.includes('image'),
    }
}

async function fetchJson(url: string, headers: Record<string, string>) {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok) {
        const error = asRecord(body?.error)
        const message = typeof error.message === 'string' ? error.message : typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`
        throw new AgentConnectionError(`Could not list models: ${message}`, 502)
    }
    return body ?? {}
}

/** OpenAI-compatible `/models`. OpenCode also reports limits, image input and reasoning efforts. */
async function fetchOpenAiModels(baseUrl: string, apiKey: string): Promise<AgentUpstreamModel[]> {
    const body = await fetchJson(`${baseUrl}/models`, { Authorization: `Bearer ${apiKey}` })
    return asArray(body.data).flatMap((item) => {
        const model = asRecord(item)
        const id = typeof model.id === 'string' ? model.id.trim() : ''
        // A model the service marks as no chat model is listed only when its id says what it is for.
        if (!id || (model.type !== undefined && model.type !== 'chat' && !purposeOfModelId(id))) return []
        const limit = asRecord(model.limit)
        const modalities = asRecord(model.modalities)
        const reasoning = asRecord(asRecord(model.capabilities).reasoning)
        const inputs = asArray(modalities.input)
        return [{
            id,
            name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : id,
            contextWindow: positiveNumber(limit.context),
            maxTokens: positiveNumber(limit.output),
            thinkingLevels: reasoning.supported === false
                ? []
                : reasoning.supported === true && Array.isArray(reasoning.effort)
                    ? toThinkingLevels(reasoning.effort)
                    : null,
            imageInput: inputs.length > 0 ? inputs.some((value) => typeof value === 'string' && value.startsWith('image')) : null,
        }]
    })
}

async function fetchGoogleModels(baseUrl: string, apiKey: string): Promise<AgentUpstreamModel[]> {
    const body = await fetchJson(`${baseUrl}/models?pageSize=1000`, { 'x-goog-api-key': apiKey })
    return asArray(body.models).flatMap((item) => {
        const model = asRecord(item)
        const id = typeof model.name === 'string' ? model.name.replace(/^models\//, '').trim() : ''
        const methods = asArray(model.supportedGenerationMethods)
        if (!id || (methods.length > 0 && !methods.includes('generateContent') && !purposeOfModelId(id))) return []
        return [{
            id,
            name: typeof model.displayName === 'string' && model.displayName.trim() ? model.displayName.trim() : id,
            contextWindow: positiveNumber(model.inputTokenLimit),
            maxTokens: positiveNumber(model.outputTokenLimit),
            thinkingLevels: model.thinking === true ? null : model.thinking === false ? [] : null,
            imageInput: null,
        }]
    })
}

async function fetchAnthropicModels(baseUrl: string, apiKey: string): Promise<AgentUpstreamModel[]> {
    const root = /\/v1$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`
    const body = await fetchJson(`${root}/models?limit=1000`, { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' })
    return asArray(body.data).flatMap((item) => {
        const model = asRecord(item)
        const id = typeof model.id === 'string' ? model.id.trim() : ''
        if (!id) return []
        return [{
            id,
            name: typeof model.display_name === 'string' && model.display_name.trim() ? model.display_name.trim() : id,
            contextWindow: positiveNumber(model.max_input_tokens),
            maxTokens: positiveNumber(model.max_tokens),
            thinkingLevels: null,
            imageInput: null,
        }]
    })
}

function toThinkingLevels(efforts: unknown[]): AgentThinkingLevel[] {
    const levels = new Set(efforts.filter(isAgentThinkingLevel))
    return AGENT_THINKING_LEVELS.filter((level) => levels.has(level))
}

function positiveNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : []
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
