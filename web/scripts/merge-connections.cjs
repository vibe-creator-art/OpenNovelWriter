/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of the connection merge (migration 20261206220000_merge_connections,
 * WorkingPlan/connection-merge-2026-12-06.md §7.7), run by `scripts/data-migration.cjs finish` after the
 * Codex -> agent step. The SQL migration leaves three shapes that need Pi's model catalog or the decrypted
 * API keys:
 * - model definitions with only an id and a name (models of the old model groups): context window, output
 *   limit, thinking levels and image input come from Pi's catalog, else the defaults of a new model;
 * - objects {id, api, name} in shownModelIdsJson (models merged into OpenCode Go): a model the connection's
 *   catalog lacks gets a definition with that protocol and name, then only the id stays;
 * - custom connections without a protocol (old GPT Image connections): when the same user has another
 *   connection with the same endpoint and API key, the image purpose moves there and this one is deleted;
 *   otherwise it gets the openai-responses protocol.
 * Last, a purpose's model is picked from the models added to its connection, so an embedding, reranker
 * or image model its connection does not list yet is added there.
 * Each shape is gone once handled, so running it again changes nothing.
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// The app's own values: src/lib/agent-models.ts and src/lib/server/agent/connections.ts.
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const CUSTOM_APIS = new Set(['openai-responses', 'openai-completions', 'anthropic-messages', 'google-generative-ai'])
const BUILTIN_PI_PROVIDER_IDS = {
    chatgpt: 'openai-codex',
    deepseek: 'deepseek',
    'opencode-go': 'opencode-go',
    'opencode-zen': 'opencode',
    google: 'google',
    anthropic: 'anthropic',
    openai: 'openai',
}
const MULTI_PROTOCOL_TYPES = new Set(['opencode-go', 'opencode-zen'])
/** createAgentModelDefinition: a model nobody knows anything about. */
const DEFAULT_CONTEXT_WINDOW = 128_000
const DEFAULT_THINKING_LEVELS = ['off', 'low', 'medium', 'high']
/** Connections that can generate images (src/lib/model-purposes.ts): custom on an OpenAI protocol, or built-in OpenAI. */
const IMAGE_APIS = new Set(['openai-responses', 'openai-completions'])
const OPENAI_BASE_URL = 'https://api.openai.com/v1'

// ---------------------------------------------------------------------------
// Pi's catalog

/**
 * Lookups over Pi's built-in providers, the way the app does them (connections.ts): `find` is
 * findPiCatalogModel, `has` tells whether a built-in connection type's catalog lists a model.
 */
function createPiCatalog(providers) {
    const byId = new Map(providers.map((provider) => [provider.id, provider]))
    return {
        find(modelId, api) {
            const matches = [...byId.values()].flatMap((provider) => provider.getModels().filter((model) => model.id === modelId))
            return matches
                .map((model, order) => ({ model, order }))
                .sort((a, b) => a.model.contextWindow - b.model.contextWindow
                    || a.model.maxTokens - b.model.maxTokens
                    || Number(b.model.api === api) - Number(a.model.api === api)
                    || a.order - b.order)[0]?.model
        },
        has(connectionType, modelId) {
            const provider = byId.get(BUILTIN_PI_PROVIDER_IDS[connectionType])
            return Boolean(provider && provider.getModels().some((model) => model.id === modelId))
        },
    }
}

async function loadPiCatalog() {
    const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all')
    return createPiCatalog(builtinProviders())
}

/** getModelThinkingLevels in connections.ts: Pi's supported levels without aliases. */
function getModelThinkingLevels(model) {
    if (!model.reasoning) return ['off']
    const map = model.thinkingLevelMap ?? {}
    const supported = THINKING_LEVELS.filter((level) => {
        const mapped = map[level]
        if (mapped === null) return false
        if (level === 'xhigh' || level === 'max') return mapped !== undefined
        return true
    })
    return supported.filter((level) => {
        const mapped = map[level]
        return !(typeof mapped === 'string' && mapped !== level && supported.includes(mapped))
    })
}

/** A full model definition (AgentModelDefinition), filled from Pi's catalog entry when there is one. */
function toModelDefinition(id, name, api, known) {
    return {
        id,
        name,
        api,
        contextWindow: known ? known.contextWindow : DEFAULT_CONTEXT_WINDOW,
        maxTokens: known ? known.maxTokens : null,
        thinkingLevels: known ? getModelThinkingLevels(known) : [...DEFAULT_THINKING_LEVELS],
        imageInput: known ? known.input.includes('image') : false,
        compactionReserveTokens: null,
        compactionKeepRecentTokens: null,
    }
}

// ---------------------------------------------------------------------------
// Models

function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseJson(value) {
    try {
        return JSON.parse(value)
    } catch {
        return undefined
    }
}

function textId(value) {
    return typeof value === 'string' ? value.trim() : ''
}

function displayName(entry, id) {
    return typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id
}

/** Whether a connection still has a shape the SQL migration left for this step. */
function needsCatalog(connection) {
    const models = parseJson(connection.modelsJson)
    const shown = parseJson(connection.shownModelIdsJson)
    return (isRecord(models) && Array.isArray(models.models) && models.models.some((model) => isRecord(model) && model.contextWindow === undefined))
        || (Array.isArray(shown) && shown.some(isRecord))
}

/**
 * The connection with its model definitions completed and its shown models reduced to ids;
 * null when there is nothing to do. A connection still in the Codex-era array shape is left alone.
 */
function completeConnectionModels(connection, catalog) {
    const models = parseJson(connection.modelsJson)
    if (!isRecord(models) || !Array.isArray(models.models)) return null
    const type = connection.providerType
    let modelsChanged = false

    // Definitions from model groups: {id, name}. Custom connections use their own protocol.
    const definitions = models.models.map((model) => {
        const id = isRecord(model) && model.contextWindow === undefined ? textId(model.id) : ''
        if (!id) return model
        modelsChanged = true
        const api = type !== 'custom' && CUSTOM_APIS.has(model.api) ? model.api : null
        return toModelDefinition(id, displayName(model, id), api, catalog.find(id, api ?? connection.upstreamFormat ?? 'openai-completions'))
    })

    // Models merged into OpenCode Go: {id, api, name} -> id, with a definition when the catalog lacks the model.
    const shown = parseJson(connection.shownModelIdsJson)
    let shownChanged = false
    let shownIds = Array.isArray(shown) ? shown : []
    if (Array.isArray(shown) && shown.some(isRecord)) {
        shownChanged = true
        const defined = new Set(definitions.map((model) => (isRecord(model) ? textId(model.id) : '')))
        const ids = []
        for (const item of shown) {
            if (typeof item === 'string') {
                ids.push(item)
                continue
            }
            const id = isRecord(item) ? textId(item.id) : ''
            if (!id) continue
            if (type !== 'chatgpt' && !defined.has(id) && !catalog.has(type, id)) {
                const api = MULTI_PROTOCOL_TYPES.has(type) ? (CUSTOM_APIS.has(item.api) ? item.api : 'openai-completions') : null
                definitions.push(toModelDefinition(id, displayName(item, id), api, catalog.find(id, api ?? connection.upstreamFormat ?? 'openai-completions')))
                defined.add(id)
                modelsChanged = true
            }
            ids.push(id)
        }
        shownIds = [...new Set(ids)]
    }

    if (!modelsChanged && !shownChanged) return null
    return {
        modelsJson: modelsChanged ? JSON.stringify({ ...models, models: definitions }) : connection.modelsJson,
        shownModelIdsJson: shownChanged ? JSON.stringify(shownIds) : connection.shownModelIdsJson,
    }
}

// ---------------------------------------------------------------------------
// GPT Image connections

/** The credentials secret the app uses (ai-credentials.ts), without ever creating one. */
function readCredentialsSecret(dataDir) {
    const fromEnv = process.env.AI_CREDENTIALS_SECRET
    if (fromEnv && fromEnv.trim()) return fromEnv.trim()
    try {
        return fs.readFileSync(path.join(dataDir, 'ai_credentials_secret'), 'utf8').trim() || null
    } catch {
        return null
    }
}

/** decryptApiKey in ai-credentials.ts; null when the payload does not decrypt with this secret. */
function decryptApiKey(payload, secret) {
    try {
        const data = Buffer.from(String(payload), 'base64')
        if (data.length < 1 + 12 + 16 || data.readUInt8(0) !== 1) return null
        const key = crypto.createHash('sha256').update(secret, 'utf8').digest()
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(1, 13))
        decipher.setAuthTag(data.subarray(13, 29))
        return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString('utf8')
    } catch {
        return null
    }
}

function normalizeBaseUrl(value) {
    return String(value ?? '').trim().replace(/\/+$/, '')
}

/** Endpoint of a connection that can generate images; null for any other connection. */
function imageEndpoint(connection) {
    if (connection.providerType === 'openai') return OPENAI_BASE_URL
    if (connection.providerType === 'custom' && IMAGE_APIS.has(connection.upstreamFormat)) return normalizeBaseUrl(connection.baseUrl)
    return null
}

/**
 * Old GPT Image connections: merged into another connection of the same user with the same endpoint and API
 * key, else kept with the openai-responses protocol. Returns { merged, kept, undecrypted }.
 */
function settleImageConnections(db, dataDir, now) {
    const rows = db.prepare(`
        SELECT c.id, c.ownerId, c.baseUrl, c.encryptedApiKey FROM AgentConnection c
        WHERE c.providerType = 'custom' AND c.upstreamFormat IS NULL
            AND EXISTS (SELECT 1 FROM ModelPurpose p WHERE p.connectionId = c.id AND p.purpose = 'image')
        ORDER BY c.createdAt, c.id`).all()
    const result = { merged: 0, kept: 0, undecrypted: 0 }
    if (rows.length === 0) return result

    const others = db.prepare(`
        SELECT id, providerType, upstreamFormat, baseUrl, encryptedApiKey FROM AgentConnection
        WHERE ownerId = ? AND id <> ? AND encryptedApiKey IS NOT NULL
        ORDER BY createdAt, id`)
    const movePurpose = db.prepare("UPDATE ModelPurpose SET connectionId = ?, updatedAt = ? WHERE connectionId = ? AND purpose = 'image'")
    const remove = db.prepare('DELETE FROM AgentConnection WHERE id = ?')
    const keep = db.prepare("UPDATE AgentConnection SET upstreamFormat = 'openai-responses', updatedAt = ? WHERE id = ?")
    let secret
    for (const row of rows) {
        const endpoint = normalizeBaseUrl(row.baseUrl)
        const candidates = others.all(row.ownerId, row.id).filter((connection) => imageEndpoint(connection) === endpoint)
        let match = null
        if (candidates.length > 0) {
            if (secret === undefined) secret = readCredentialsSecret(dataDir)
            const apiKey = secret ? decryptApiKey(row.encryptedApiKey, secret) : null
            if (apiKey === null) result.undecrypted += 1
            else match = candidates.find((connection) => decryptApiKey(connection.encryptedApiKey, secret) === apiKey) ?? null
        }
        db.transaction(() => {
            if (match) {
                movePurpose.run(match.id, now, row.id)
                remove.run(row.id)
            } else {
                keep.run(now, row.id)
            }
        })()
        result[match ? 'merged' : 'kept'] += 1
    }
    return result
}

// ---------------------------------------------------------------------------
// Purpose models

/** purposeOfModelId in src/lib/model-purposes.ts: what a model's id says it is for; null for a chat model. */
function purposeOfModelId(modelId) {
    const id = modelId.toLowerCase()
    if (id.includes('rerank')) return 'reranker'
    if (id.includes('embed') || /(^|[/_.:-])(bge|gte|e5)-/.test(id)) return 'embedding'
    if (id.includes('gpt-image')) return 'image'
    return null
}

/**
 * Purpose models their connection does not list become definitions there. They do no chat, so they are
 * not shown and Pi's catalog knows nothing about them. A model whose id does not say it is for its
 * purpose is left as it is: the purpose keeps using it. Returns how many models were listed.
 */
function listPurposeModels(db, now) {
    const rows = db.prepare(`
        SELECT p.purpose, p.modelId, c.id AS connectionId, c.modelsJson
        FROM ModelPurpose p JOIN AgentConnection c ON c.id = p.connectionId
        ORDER BY c.createdAt, c.id, p.purpose`).all()
    const additions = new Map()
    for (const row of rows) {
        if (purposeOfModelId(row.modelId) !== row.purpose) continue
        const entry = additions.get(row.connectionId) ?? { models: parseJson(row.modelsJson), ids: [] }
        if (!isRecord(entry.models) || !Array.isArray(entry.models.models)) continue
        if (entry.ids.includes(row.modelId) || entry.models.models.some((model) => isRecord(model) && model.id === row.modelId)) continue
        entry.ids.push(row.modelId)
        additions.set(row.connectionId, entry)
    }
    const update = db.prepare('UPDATE AgentConnection SET modelsJson = ?, updatedAt = ? WHERE id = ?')
    let listed = 0
    db.transaction(() => {
        for (const [connectionId, { models, ids }] of additions) {
            const definitions = ids.map((id) => toModelDefinition(id, id, null, undefined))
            update.run(JSON.stringify({ ...models, models: [...models.models, ...definitions] }), now, connectionId)
            listed += ids.length
        }
    })()
    return listed
}

// ---------------------------------------------------------------------------

/**
 * Runs every step; returns a summary line when something changed, else null.
 * `catalog` (createPiCatalog) is loaded from Pi when not given and only when needed.
 */
async function finishConnectionMerge(db, { dataDir, catalog } = {}) {
    const now = Date.now()
    const connections = db.prepare('SELECT id, providerType, upstreamFormat, modelsJson, shownModelIdsJson FROM AgentConnection').all()
        .filter(needsCatalog)
    let completed = 0
    if (connections.length > 0) {
        const pi = catalog ?? await loadPiCatalog()
        const update = db.prepare('UPDATE AgentConnection SET modelsJson = ?, shownModelIdsJson = ?, updatedAt = ? WHERE id = ?')
        db.transaction(() => {
            for (const connection of connections) {
                const next = completeConnectionModels(connection, pi)
                if (!next) continue
                update.run(next.modelsJson, next.shownModelIdsJson, now, connection.id)
                completed += 1
            }
        })()
    }
    const images = settleImageConnections(db, dataDir, now)
    // After the image purposes have settled on their connections.
    const listed = listPurposeModels(db, now)
    if (completed === 0 && images.merged === 0 && images.kept === 0 && listed === 0) return null
    const parts = []
    if (completed > 0) parts.push(`completed the models of ${completed} connection(s)`)
    if (images.merged > 0) parts.push(`merged ${images.merged} GPT Image connection(s) into identical connections`)
    if (images.kept > 0) parts.push(`kept ${images.kept} GPT Image connection(s) as their own connection`)
    if (listed > 0) parts.push(`added ${listed} embedding, reranker or image model(s) to their connections`)
    const note = images.undecrypted > 0
        ? ` ${images.undecrypted} GPT Image key(s) could not be decrypted, so they were not compared with other connections.`
        : ''
    return `Connection merge: ${parts.join(', ')}.${note}`
}

module.exports = {
    completeConnectionModels,
    createPiCatalog,
    decryptApiKey,
    finishConnectionMerge,
    getModelThinkingLevels,
    loadPiCatalog,
}
