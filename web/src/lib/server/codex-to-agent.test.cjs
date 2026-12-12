/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const Database = require('better-sqlite3')

const {
    codexAuthToPiCredential,
    convertConnection,
    detectBuiltinType,
    importChatGptLogins,
    moveSessionWorkspaces,
    removeCodexData,
} = require('../../../scripts/codex-to-agent.cjs')

const catalogs = {
    deepseek: new Map([['deepseek-flash', 1_000_000]]),
    'opencode-go': new Map([['glm-5.3', 1_000_000], ['deepseek-v4.1-flash', 1_000_000]]),
}

function legacyModel(id, contextWindow, efforts = ['low', 'high'], input = ['text']) {
    return {
        id,
        displayName: id.toUpperCase(),
        contextWindow,
        supportedReasoningEfforts: efforts,
        defaultReasoningEffort: efforts[0],
        supportsParallelToolCalls: true,
        inputModalities: input,
    }
}

function jwt(payload) {
    return ['e30', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.')
}

test('custom connections keep their models as definitions, with thinking levels renamed', () => {
    const result = convertConnection({
        providerType: 'custom',
        upstreamFormat: 'openai-responses',
        baseUrl: 'https://example.com/v1',
        modelsJson: JSON.stringify([
            legacyModel('m1', 300_000, ['none', 'high', 'ultra'], ['text', 'image']),
            legacyModel('m1', 1),
        ]),
    }, catalogs)

    assert.equal(result.providerType, 'custom')
    assert.equal(result.upstreamFormat, 'openai-responses')
    assert.equal(result.baseUrl, 'https://example.com/v1')
    assert.deepEqual(JSON.parse(result.modelsJson), {
        models: [{
            id: 'm1',
            name: 'M1',
            api: null,
            contextWindow: 300_000,
            maxTokens: null,
            thinkingLevels: ['off', 'high', 'max'],
            imageInput: true,
            compactionReserveTokens: null,
            compactionKeepRecentTokens: null,
        }],
        overrides: [],
    })
})

test('official DeepSeek and OpenCode Go endpoints become built-in connections', () => {
    assert.equal(detectBuiltinType({ providerType: 'custom', baseUrl: 'https://api.deepseek.com/v1' }), 'deepseek')
    assert.equal(detectBuiltinType({ providerType: 'custom', baseUrl: 'https://opencode.ai/inference/go/openai/v1/' }), 'opencode-go')
    assert.equal(detectBuiltinType({ providerType: 'custom', baseUrl: 'https://deepseek.example.com/v1' }), null)
    assert.equal(detectBuiltinType({ providerType: 'chatgpt', baseUrl: null }), null)

    const result = convertConnection({
        providerType: 'custom',
        upstreamFormat: 'openai-completions',
        baseUrl: 'https://opencode.ai/inference/go/openai/v1',
        modelsJson: JSON.stringify([
            legacyModel('deepseek-v4.1-flash', 1_048_576),
            legacyModel('glm-5.3', 300_000),
            legacyModel('not-in-pi', 200_000),
        ]),
    }, catalogs)

    assert.equal(result.providerType, 'opencode-go')
    assert.equal(result.upstreamFormat, null)
    assert.equal(result.baseUrl, null)
    const models = JSON.parse(result.modelsJson)
    // A larger window than Pi's catalog is dropped; a smaller one stays as an override.
    assert.deepEqual(models.overrides, [{ id: 'glm-5.3', contextWindow: 300_000, maxTokens: null, compactionReserveTokens: null, compactionKeepRecentTokens: null }])
    assert.deepEqual(models.models.map((model) => [model.id, model.api]), [['not-in-pi', 'openai-completions']])
})

test('ChatGPT connections start with an empty model list', () => {
    const result = convertConnection({ providerType: 'chatgpt', upstreamFormat: null, baseUrl: null, modelsJson: '[]' }, catalogs)
    assert.deepEqual(result, { providerType: 'chatgpt', upstreamFormat: null, baseUrl: null, modelsJson: '{"models":[],"overrides":[]}' })
})

test('a Codex ChatGPT login becomes a Pi OAuth credential', () => {
    const access = jwt({ exp: 2_000_000_000, 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' } })
    assert.deepEqual(codexAuthToPiCredential({ tokens: { access_token: access, refresh_token: 'r1', account_id: 'other' } }), {
        type: 'oauth',
        access,
        refresh: 'r1',
        expires: 2_000_000_000_000,
        accountId: 'acct-1',
    })
    // Falls back to the stored account id; a token without exp counts as expired.
    assert.equal(codexAuthToPiCredential({ tokens: { access_token: 'opaque', refresh_token: 'r', account_id: 'acct-2' } }).expires, 0)
    assert.equal(codexAuthToPiCredential({ OPENAI_API_KEY: 'sk-test' }), null)
    assert.equal(codexAuthToPiCredential({ tokens: { access_token: 'opaque', refresh_token: 'r' } }), null)
})

test('logins are imported once and never over an existing Pi credential', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-codex-to-agent-'))
    try {
        const db = new Database(':memory:')
        db.exec('CREATE TABLE AgentConnection (id TEXT, ownerId TEXT, providerType TEXT, authStatus TEXT)')
        const insert = db.prepare('INSERT INTO AgentConnection VALUES (?, ?, ?, ?)')
        insert.run('c1', 'u1', 'chatgpt', 'authenticated')
        insert.run('c2', 'u1', 'chatgpt', 'authenticated')
        insert.run('c3', 'u1', 'chatgpt', 'unauthenticated')
        insert.run('c4', 'u1', 'custom', 'authenticated')
        const login = { tokens: { access_token: jwt({ exp: 1, 'https://api.openai.com/auth': { chatgpt_account_id: 'a' } }), refresh_token: 'r' } }
        for (const id of ['c1', 'c2', 'c3', 'c4']) {
            const dir = path.join(dataDir, 'codex', 'connections', 'u1', id)
            fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(path.join(dir, 'auth.json'), JSON.stringify(login))
        }
        const piAuth = path.join(dataDir, 'agent', 'users', 'u1', 'auth.json')
        fs.mkdirSync(path.dirname(piAuth), { recursive: true })
        fs.writeFileSync(piAuth, JSON.stringify({ 'conn-c2': { type: 'oauth', access: 'kept', refresh: 'kept', expires: 5, accountId: 'kept' } }))

        assert.equal(importChatGptLogins(db, dataDir), 1)
        const stored = JSON.parse(fs.readFileSync(piAuth, 'utf8'))
        assert.deepEqual(Object.keys(stored).sort(), ['conn-c1', 'conn-c2'])
        assert.equal(stored['conn-c2'].access, 'kept')
        assert.equal(stored['conn-c1'].refresh, 'r')
        if (process.platform !== 'win32') assert.equal(fs.statSync(piAuth).mode & 0o777, 0o600)

        assert.equal(importChatGptLogins(db, dataDir), 0)
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true })
    }
})

test('kept sessions take their workspace along, then the Codex data is removed', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-codex-to-agent-'))
    try {
        const db = new Database(':memory:')
        db.exec('CREATE TABLE AgentSession (id TEXT, ownerId TEXT)')
        db.prepare('INSERT INTO AgentSession VALUES (?, ?)').run('kept', 'u1')
        db.prepare('INSERT INTO AgentSession VALUES (?, ?)').run('no-files', 'u1')
        for (const id of ['kept', 'removed']) {
            const dir = path.join(dataDir, 'codex', 'sessions', 'u1', id, 'artifacts')
            fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(path.join(dir, 'notes.md'), id)
        }
        fs.mkdirSync(path.join(dataDir, 'codex', 'novels', 'u1', 'n1'), { recursive: true })
        fs.writeFileSync(path.join(dataDir, 'codex_internal_token'), 'secret\n')

        assert.equal(moveSessionWorkspaces(db, dataDir), 1)
        assert.equal(fs.readFileSync(path.join(dataDir, 'agent', 'sessions', 'u1', 'kept', 'artifacts', 'notes.md'), 'utf8'), 'kept')
        assert.equal(fs.existsSync(path.join(dataDir, 'agent', 'sessions', 'u1', 'removed')), false)

        assert.equal(removeCodexData(dataDir), true)
        assert.equal(fs.existsSync(path.join(dataDir, 'codex')), false)
        assert.equal(fs.existsSync(path.join(dataDir, 'codex_internal_token')), false)
        assert.equal(moveSessionWorkspaces(db, dataDir), 0)
        assert.equal(removeCodexData(dataDir), false)
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true })
    }
})
