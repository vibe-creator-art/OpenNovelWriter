/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of the Codex -> Pi (agent) migration (WorkingPlan/pi-migration-2026-12-02.md §6.3), run by
 * `scripts/data-migration.cjs finish` after the agent migrations. Does what the SQL migrations cannot:
 * - converts connection model lists to the agent format and turns custom connections on the official
 *   DeepSeek / OpenCode Go endpoints into built-in types (needs Pi's model catalog);
 * - copies ChatGPT logins from Codex (DATA/codex/connections/<owner>/<id>/auth.json) into Pi's
 *   per-user credential file, so nobody has to sign in again;
 * - moves the workspaces of sessions the SQL migration kept to DATA/agent/sessions, then deletes
 *   DATA/codex (old sessions, novel projections, Codex homes) and the old internal token.
 *
 * Every step is safe to run again and does nothing once done.
 */

const fs = require('node:fs')
const path = require('node:path')

const DEEPSEEK_OFFICIAL_HOST = /(^|\.)deepseek\.com$/i
const OPENCODE_GO_BASE_URLS = new Set([
    'https://opencode.ai/inference/go/openai/v1',
    'https://opencode.ai/inference/go/anthropic/v1',
    'https://opencode.ai/inference/go/google/v1beta',
])
const BUILTIN_CATALOG_PROVIDERS = { deepseek: 'deepseek', 'opencode-go': 'opencode-go' }
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const CUSTOM_APIS = new Set(['openai-responses', 'openai-completions', 'anthropic-messages', 'google-generative-ai'])
const DEFAULT_CONTEXT_WINDOW = 128_000
const OPENAI_AUTH_CLAIM = 'https://api.openai.com/auth'

// ---------------------------------------------------------------------------
// finish: connections

function normalizeBaseUrl(value) {
    return String(value ?? '').trim().replace(/\/+$/, '')
}

function isDeepSeekOfficialHost(baseUrl) {
    try {
        return DEEPSEEK_OFFICIAL_HOST.test(new URL(baseUrl).hostname)
    } catch {
        return false
    }
}

/** Built-in type for a custom connection that points at an official endpoint Pi has a provider for. */
function detectBuiltinType(connection) {
    if (connection.providerType !== 'custom') return null
    if (isDeepSeekOfficialHost(connection.baseUrl)) return 'deepseek'
    if (OPENCODE_GO_BASE_URLS.has(normalizeBaseUrl(connection.baseUrl))) return 'opencode-go'
    return null
}

function toThinkingLevels(efforts) {
    const levels = new Set(
        (Array.isArray(efforts) ? efforts : []).map((effort) => (effort === 'none' ? 'off' : effort === 'ultra' ? 'max' : effort)),
    )
    return THINKING_LEVELS.filter((level) => levels.has(level))
}

function positiveInteger(value) {
    const number = Number(value)
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : null
}

/** A Codex-era model entry as an agent model definition. */
function toModelDefinition(model, api) {
    const id = String(model.id).trim()
    return {
        id,
        name: typeof model.displayName === 'string' && model.displayName.trim() ? model.displayName.trim() : id,
        api,
        contextWindow: positiveInteger(model.contextWindow) ?? DEFAULT_CONTEXT_WINDOW,
        maxTokens: null,
        thinkingLevels: toThinkingLevels(model.supportedReasoningEfforts),
        imageInput: Array.isArray(model.inputModalities) && model.inputModalities.includes('image'),
        compactionReserveTokens: null,
        compactionKeepRecentTokens: null,
    }
}

function parseLegacyModels(modelsJson) {
    try {
        const value = JSON.parse(modelsJson || '[]')
        if (!Array.isArray(value)) return []
        const seen = new Set()
        return value.filter((model) => {
            const id = model && typeof model.id === 'string' ? model.id.trim() : ''
            if (!id || seen.has(id)) return false
            seen.add(id)
            return true
        })
    } catch {
        return []
    }
}

/**
 * The agent form of one connection whose modelsJson is still the Codex array.
 * `catalogs` maps a built-in type to Pi's catalog (model id -> context window).
 */
function convertConnection(connection, catalogs) {
    const legacy = parseLegacyModels(connection.modelsJson)
    if (connection.providerType === 'chatgpt') {
        return {
            providerType: 'chatgpt',
            upstreamFormat: null,
            baseUrl: null,
            modelsJson: JSON.stringify({ models: [], overrides: [] }),
        }
    }

    const builtin = detectBuiltinType(connection)
    if (!builtin) {
        return {
            providerType: connection.providerType,
            upstreamFormat: connection.upstreamFormat,
            baseUrl: connection.baseUrl,
            modelsJson: JSON.stringify({ models: legacy.map((model) => toModelDefinition(model, null)), overrides: [] }),
        }
    }

    // Catalog models keep only a smaller context window as an override; models Pi does not list stay as
    // added models. OpenCode Go mixes protocols per model, so an added model keeps the protocol it used.
    const catalog = catalogs[builtin]
    const addedApi = builtin === 'opencode-go'
        ? (CUSTOM_APIS.has(connection.upstreamFormat) ? connection.upstreamFormat : 'openai-completions')
        : null
    const models = []
    const overrides = []
    for (const model of legacy) {
        const id = String(model.id).trim()
        if (!catalog.has(id)) {
            models.push(toModelDefinition(model, addedApi))
            continue
        }
        const contextWindow = positiveInteger(model.contextWindow)
        if (contextWindow !== null && contextWindow < catalog.get(id)) {
            overrides.push({ id, contextWindow, maxTokens: null, compactionReserveTokens: null, compactionKeepRecentTokens: null })
        }
    }
    return {
        providerType: builtin,
        upstreamFormat: null,
        baseUrl: null,
        modelsJson: JSON.stringify({ models, overrides }),
    }
}

async function loadBuiltinCatalogs() {
    const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all')
    const catalogs = {}
    for (const [type, providerId] of Object.entries(BUILTIN_CATALOG_PROVIDERS)) {
        catalogs[type] = new Map(getBuiltinModels(providerId).map((model) => [model.id, model.contextWindow]))
    }
    return catalogs
}

async function convertConnections(db) {
    const rows = db.prepare("SELECT id, providerType, upstreamFormat, baseUrl, modelsJson FROM AgentConnection WHERE ltrim(modelsJson) LIKE '[%'").all()
    if (rows.length === 0) return 0
    const catalogs = await loadBuiltinCatalogs()
    const update = db.prepare('UPDATE AgentConnection SET providerType = ?, upstreamFormat = ?, baseUrl = ?, modelsJson = ?, updatedAt = ? WHERE id = ?')
    const now = Date.now()
    db.transaction(() => {
        for (const row of rows) {
            const next = convertConnection(row, catalogs)
            update.run(next.providerType, next.upstreamFormat, next.baseUrl, next.modelsJson, now, row.id)
        }
    })()
    return rows.length
}

// ---------------------------------------------------------------------------
// finish: ChatGPT logins

function decodeJwtPayload(token) {
    try {
        const payload = String(token).split('.')[1]
        return payload ? JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) : null
    } catch {
        return null
    }
}

/** A Codex auth.json ChatGPT login as Pi's openai-codex OAuth credential; null when it has no usable tokens. */
function codexAuthToPiCredential(auth) {
    const tokens = auth && typeof auth === 'object' ? auth.tokens : null
    if (!tokens || typeof tokens.access_token !== 'string' || typeof tokens.refresh_token !== 'string') return null
    const payload = decodeJwtPayload(tokens.access_token)
    const claimed = payload && payload[OPENAI_AUTH_CLAIM] && payload[OPENAI_AUTH_CLAIM].chatgpt_account_id
    const accountId = typeof claimed === 'string' && claimed ? claimed : typeof tokens.account_id === 'string' ? tokens.account_id : ''
    if (!accountId) return null
    // Without an expiry, treat the token as expired so Pi refreshes it before the first request.
    const expires = payload && Number.isFinite(payload.exp) ? payload.exp * 1000 : 0
    return { type: 'oauth', access: tokens.access_token, refresh: tokens.refresh_token, expires, accountId }
}

function readJsonFile(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
        if (error && error.code === 'ENOENT') return null
        throw new Error(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`)
    }
}

function writeJsonFileAtomic(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(temp, file)
}

/**
 * Signed-in ChatGPT connections that have no Pi credential yet get their Codex login copied over.
 * A connection the user signed out of is unauthenticated, so its old Codex login is never brought back.
 */
function importChatGptLogins(db, dataDir) {
    const rows = db.prepare("SELECT id, ownerId FROM AgentConnection WHERE providerType = 'chatgpt' AND authStatus = 'authenticated'").all()
    let imported = 0
    const byOwner = new Map()
    for (const row of rows) {
        const source = path.join(dataDir, 'codex', 'connections', row.ownerId, row.id, 'auth.json')
        if (!fs.existsSync(source)) continue
        const list = byOwner.get(row.ownerId) ?? []
        list.push({ connectionId: row.id, source })
        byOwner.set(row.ownerId, list)
    }
    for (const [ownerId, connections] of byOwner) {
        const target = path.join(dataDir, 'agent', 'users', ownerId, 'auth.json')
        const credentials = readJsonFile(target) ?? {}
        let changed = false
        for (const { connectionId, source } of connections) {
            const key = `conn-${connectionId}`
            if (credentials[key]) continue
            const credential = codexAuthToPiCredential(readJsonFile(source))
            if (!credential) continue
            credentials[key] = credential
            changed = true
            imported += 1
        }
        if (changed) writeJsonFileAtomic(target, credentials)
    }
    return imported
}

// ---------------------------------------------------------------------------
// finish: Codex files

/**
 * Sessions Pi created before this release keep their workspace (attachments, artifacts); it moves from
 * DATA/codex/sessions to DATA/agent/sessions. Workspaces of the removed Codex sessions are left behind
 * and go with DATA/codex.
 */
function moveSessionWorkspaces(db, dataDir) {
    const sourceRoot = path.join(dataDir, 'codex', 'sessions')
    if (!fs.existsSync(sourceRoot)) return 0
    const targetRoot = path.join(dataDir, 'agent', 'sessions')
    let moved = 0
    for (const row of db.prepare('SELECT id, ownerId FROM AgentSession').all()) {
        const source = path.join(sourceRoot, row.ownerId, row.id)
        const target = path.join(targetRoot, row.ownerId, row.id)
        if (!fs.existsSync(source) || fs.existsSync(target)) continue
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.renameSync(source, target)
        moved += 1
    }
    return moved
}

/** The last step: nothing under DATA/codex is used any more. The internal token was the MCP server's. */
function removeCodexData(dataDir) {
    const codexDir = path.join(dataDir, 'codex')
    const token = path.join(dataDir, 'codex_internal_token')
    const found = fs.existsSync(codexDir) || fs.existsSync(token)
    fs.rmSync(codexDir, { recursive: true, force: true })
    fs.rmSync(token, { force: true })
    return found
}

/** Runs every step; returns a summary line when something changed, else null. */
async function finishCodexToAgent(db, dataDir) {
    const converted = await convertConnections(db)
    const imported = importChatGptLogins(db, dataDir)
    const moved = moveSessionWorkspaces(db, dataDir)
    const removed = removeCodexData(dataDir)
    if (converted === 0 && imported === 0 && moved === 0 && !removed) return null
    return `Agent migration: converted ${converted} connection(s), imported ${imported} ChatGPT login(s), kept ${moved} session workspace(s)${removed ? ', removed the Codex data' : ''}.`
}

module.exports = {
    codexAuthToPiCredential,
    convertConnection,
    detectBuiltinType,
    finishCodexToAgent,
    importChatGptLogins,
    moveSessionWorkspaces,
    removeCodexData,
}
