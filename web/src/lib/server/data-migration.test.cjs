/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/data-migration.cjs: the backup before `prisma migrate deploy` and the finish steps after it,
// on database files built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { createJiti } = require('jiti')

const { BACKUP_DIR, DATA_MIGRATIONS, PROMPT_TEMPLATE_SYNTAX, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, STORY_FACT_CATEGORIES, backup, finish, getPendingMigrations, moveOldBackups } = require('../../../scripts/data-migration.cjs')
const { getModelThinkingLevels, loadPiCatalog } = require('../../../scripts/merge-connections.cjs')
const { BEFORE_MERGE, CODEX_ERA, MERGE, MIGRATIONS, dump, encryptApiKey, insert, migrate, openDatabase, tableNames } = require('./migration-test-db.cjs')

const { normalizeAgentConnectionModels, parseShownModelIds } = createJiti(__filename)('../agent-models.ts')

delete process.env.AI_CREDENTIALS_SECRET

const GO_OPENAI = 'https://opencode.ai/inference/go/openai/v1'
const NOTES_MIGRATION = '20261207120000_notes_markdown'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-data-migration-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** A database file migrated up to `through`, with `fill(db)` run on it; closed again. */
function databaseFile(dir, through, fill = () => {}) {
    const file = path.join(dir, 'dev.db')
    const db = openDatabase(file)
    try {
        migrate(db, through)
        fill(db)
    } finally {
        db.close()
    }
    return file
}

function read(file, fn) {
    const db = openDatabase(file)
    try {
        return fn(db)
    } finally {
        db.close()
    }
}

function addUser(db, id) {
    insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
}

function legacyModel(id, displayName, contextWindow) {
    return { id, displayName, contextWindow, supportedReasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high', supportsParallelToolCalls: true, inputModalities: ['text'] }
}

// ---------------------------------------------------------------------------

test('pending data migrations are read from _prisma_migrations', () => {
    const db = openDatabase()
    assert.deepEqual(getPendingMigrations(db), [])
    migrate(db, CODEX_ERA)
    assert.deepEqual(getPendingMigrations(db), DATA_MIGRATIONS)
    migrate(db, BEFORE_MERGE)
    assert.deepEqual(getPendingMigrations(db), [MERGE, NOTES_MIGRATION, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, MERGE)
    assert.deepEqual(getPendingMigrations(db), [NOTES_MIGRATION, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, NOTES_MIGRATION)
    assert.deepEqual(getPendingMigrations(db), [REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, REMOVE_AI_CHAT)
    assert.deepEqual(getPendingMigrations(db), [REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, REMOVE_AI_CHAT_COMPONENTS)
    assert.deepEqual(getPendingMigrations(db), [REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, REMOVE_SCENES)
    assert.deepEqual(getPendingMigrations(db), [PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    migrate(db, PROMPT_TEMPLATE_SYNTAX)
    assert.deepEqual(getPendingMigrations(db), [STORY_FACT_CATEGORIES])
    migrate(db)
    assert.deepEqual(getPendingMigrations(db), [])
})

test('backups go to backup/ in the repository root, outside the web/ that Turbopack walks on every build', () => {
    const webDir = path.resolve(__dirname, '../../..')
    assert.equal(BACKUP_DIR, path.join(path.dirname(webDir), 'backup'))
})

test('finish moves the backups an older version left in web/backup/ to backup/', (t) => {
    const dir = tempDir(t)
    const oldDir = path.join(dir, 'web', 'backup')
    const backupDir = path.join(dir, 'backup')
    for (const name of ['codex-to-agent-20261206-151225', 'pre-migration-20261207-021134']) {
        fs.mkdirSync(path.join(oldDir, name, 'data'), { recursive: true })
        fs.writeFileSync(path.join(oldDir, name, 'dev.db'), name)
    }
    // A copy of the folder's own file that the update did not take away; backup/ has its own.
    fs.writeFileSync(path.join(oldDir, '.gitignore'), 'old')
    fs.mkdirSync(backupDir)
    for (const name of ['.gitignore', 'README.md']) fs.writeFileSync(path.join(backupDir, name), 'new')

    assert.equal(moveOldBackups(oldDir, backupDir), 'Moved 2 backups from web/backup/ to backup/.')
    assert.ok(!fs.existsSync(oldDir))
    assert.deepEqual(fs.readdirSync(backupDir).sort(), ['.gitignore', 'README.md', 'codex-to-agent-20261206-151225', 'pre-migration-20261207-021134'])
    assert.equal(fs.readFileSync(path.join(backupDir, 'pre-migration-20261207-021134', 'dev.db'), 'utf8'), 'pre-migration-20261207-021134')
    assert.equal(fs.readFileSync(path.join(backupDir, '.gitignore'), 'utf8'), 'new')
    // The next start, like an install that never had web/backup/, has nothing to move.
    assert.equal(moveOldBackups(oldDir, backupDir), null)
})

test('a backup whose name backup/ already has stays in web/backup/', (t) => {
    const dir = tempDir(t)
    const oldDir = path.join(dir, 'web', 'backup')
    const backupDir = path.join(dir, 'backup')
    fs.mkdirSync(path.join(oldDir, 'pre-migration-20261207-021134'), { recursive: true })
    fs.mkdirSync(path.join(oldDir, 'pre-migration-20261207-191831'), { recursive: true })
    fs.writeFileSync(path.join(oldDir, '.gitignore'), '*\n')
    fs.mkdirSync(path.join(backupDir, 'pre-migration-20261207-191831'), { recursive: true })

    assert.equal(
        moveOldBackups(oldDir, backupDir),
        'Moved 1 backup from web/backup/ to backup/. Left in web/backup/ because backup/ already has the name or the move failed: pre-migration-20261207-191831.',
    )
    assert.deepEqual(fs.readdirSync(oldDir), ['pre-migration-20261207-191831'])
    // backup/ had no .gitignore of its own, so the old one moved along and keeps the backups out of Git.
    assert.equal(fs.readFileSync(path.join(backupDir, '.gitignore'), 'utf8'), '*\n')
})

test('the backup runs once when a data migration is pending, and only for a database with data', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    fs.mkdirSync(path.join(dataDir, 'codex', 'sessions'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'codex', 'sessions', 'a.json'), '{}')
    fs.mkdirSync(path.join(dataDir, 'agent', 'users', 'u1'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'agent', 'users', 'u1', 'auth.json'), '{}')
    fs.mkdirSync(path.join(dataDir, 'skills', 'u1', 'a-skill'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'skills', 'u1', 'a-skill', 'SKILL.md'), '---\nname: a-skill\n---\n')
    fs.mkdirSync(path.join(dataDir, 'uploads'))
    fs.writeFileSync(path.join(dataDir, 'uploads', 'big.png'), 'png')

    const run = async (name, through, fill) => {
        const caseDir = path.join(dir, name)
        fs.mkdirSync(caseDir)
        const databasePath = through === undefined ? path.join(caseDir, 'dev.db') : databaseFile(caseDir, through, fill)
        const backupDir = path.join(caseDir, 'backup')
        const result = await backup({ databasePath, dataDir, backupDir, uploadsDir: path.join(caseDir, 'uploads') })
        return { ...result, databasePath, backups: fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [] }
    }

    // No database file, an empty one (a fresh install before its first `migrate deploy`), nothing pending.
    const missing = await run('missing')
    assert.deepEqual([missing.target, missing.backups], [undefined, []])
    fs.mkdirSync(path.join(dir, 'empty'))
    fs.writeFileSync(path.join(dir, 'empty', 'dev.db'), '')
    assert.equal(await backup({ databasePath: path.join(dir, 'empty', 'dev.db'), dataDir, backupDir: path.join(dir, 'empty', 'backup') }), null)
    assert.ok(!fs.existsSync(path.join(dir, 'empty', 'backup')))
    const current = await run('current', MIGRATIONS.at(-1), (db) => addUser(db, 'u1'))
    assert.deepEqual([current.target, current.backups], [undefined, []])

    for (const [name, through] of [['merge-pending', BEFORE_MERGE], ['codex-era', CODEX_ERA]]) {
        const pending = await run(name, through, (db) => addUser(db, 'u1'))
        assert.equal(pending.backups.length, 1, name)
        assert.match(pending.backups[0], /^pre-migration-\d{8}-\d{6}$/)
        assert.equal(pending.target, path.join(path.dirname(pending.databasePath), 'backup', pending.backups[0]))
        assert.deepEqual(read(path.join(pending.target, 'dev.db'), (db) => db.prepare('SELECT id FROM User').all()), [{ id: 'u1' }])
        assert.ok(fs.existsSync(path.join(pending.target, 'data', 'codex', 'sessions', 'a.json')))
        assert.ok(fs.existsSync(path.join(pending.target, 'data', 'agent', 'users', 'u1', 'auth.json')))
        assert.ok(fs.existsSync(path.join(pending.target, 'data', 'skills', 'u1', 'a-skill', 'SKILL.md')))
        assert.ok(!fs.existsSync(path.join(pending.target, 'data', 'uploads')))
        // No AI chat to export.
        assert.deepEqual(pending.summaries, [])
        assert.ok(!fs.existsSync(path.join(pending.target, 'ai-chats')))
    }
})

test('the AI chat components leave every library, unless another prompt of that library still mentions them', () => {
    const db = openDatabase()
    migrate(db, REMOVE_AI_CHAT)
    addUser(db, 'u1')
    addUser(db, 'u2')
    const prompt = (id, ownerId, name, category, content = '') =>
        insert(db, 'Prompt', { id, name, category, ownerId, messagesJson: JSON.stringify([{ role: 'system', content }]), updatedAt: 1 })
    prompt('u1-term', 'u1', 'TermKnowledgeChat', 'component')
    prompt('u1-detailed', 'u1', 'DetailedOutlineChat', 'component')
    prompt('u1-full', 'u1', 'OutlineFull', 'component')
    prompt('u1-outline', 'u1', 'Outline', 'component')
    // u2's own continuation prompt still includes TermKnowledgeChat; it says nothing about u1's copy.
    prompt('u2-term', 'u2', 'TermKnowledgeChat', 'component')
    prompt('u2-full', 'u2', 'OutlineFull', 'component')
    prompt('u2-continue', 'u2', '我的续写', 'scene_continuation', '{% include "TermKnowledgeChat" %}')
    migrate(db)
    assert.deepEqual(db.prepare('SELECT id FROM "Prompt" ORDER BY id').all().map((row) => row.id), ['u1-outline', 'u2-continue', 'u2-term'])
    db.close()
})

test('finish does nothing without a database and refuses to run before the migrations', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    assert.deepEqual(await finish({ databasePath: path.join(dir, 'missing.db'), dataDir }), [])
    fs.writeFileSync(path.join(dir, 'empty.db'), '')
    assert.deepEqual(await finish({ databasePath: path.join(dir, 'empty.db'), dataDir }), [])

    const pendingDir = path.join(dir, 'pending')
    fs.mkdirSync(pendingDir)
    const pending = databaseFile(pendingDir, BEFORE_MERGE, (db) => addUser(db, 'u1'))
    await assert.rejects(finish({ databasePath: pending, dataDir }), /not applied yet \(20261206220000_merge_connections, 20261207120000_notes_markdown, 20261211120000_remove_ai_chat_and_scene_action_prompts, 20261211130000_remove_ai_chat_components, 20261212120000_remove_scenes, 20261213120000_prompt_template_syntax, 20261213150000_story_fact_categories\)\. Run prisma migrate deploy first/)
})

test('a fresh database gets the merged schema and nothing to finish', async (t) => {
    const dir = tempDir(t)
    const databasePath = databaseFile(dir)
    const tables = read(databasePath, (db) => {
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
        return tableNames(db)
    })
    assert.ok(tables.includes('ModelPurpose'))
    for (const table of ['AiConnection', 'AiModelGroup', 'AiModelAssignment', 'GptImageConnection']) assert.ok(!tables.includes(table), table)
    assert.deepEqual(tables.filter((table) => table.startsWith('_merge')), [])
    assert.deepEqual(await finish({ databasePath, dataDir: path.join(dir, 'data') }), [])
})

test('an update from the Codex era: one deploy, then the Codex finish and the merge finish in one run', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    fs.mkdirSync(path.join(dataDir, 'codex'), { recursive: true })
    const secret = 'test-secret'
    fs.writeFileSync(path.join(dataDir, 'ai_credentials_secret'), secret)

    const databasePath = databaseFile(dir, CODEX_ERA, (db) => {
        addUser(db, 'u1')
        insert(db, 'Novel', { id: 'n1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
        // A custom Codex connection on OpenCode Go (the Codex finish makes it the built-in type) and an own endpoint.
        insert(db, 'CodexConnection', {
            id: 'cx-go', name: 'OpenCode Go', providerType: 'custom', upstreamFormat: 'chat-completions', baseUrl: GO_OPENAI,
            encryptedApiKey: encryptApiKey('sk-go', secret), defaultModelId: 'glm-5.3', isActive: true, authStatus: 'authenticated',
            modelsJson: JSON.stringify([legacyModel('glm-5.3', 'GLM 5.3', 200_000), legacyModel('house-model', 'House', 64_000)]),
            ownerId: 'u1', createdAt: 1, updatedAt: 1,
        })
        insert(db, 'CodexConnection', {
            id: 'cx-own', name: 'Own', providerType: 'custom', upstreamFormat: 'responses', baseUrl: 'https://own.example.com/v1',
            encryptedApiKey: encryptApiKey('sk-own', secret), authStatus: 'authenticated',
            modelsJson: JSON.stringify([legacyModel('own-1', 'Own 1', 100_000)]), ownerId: 'u1', createdAt: 2, updatedAt: 2,
        })
        insert(db, 'CodexSession', { id: 's1', category: 'general', modelId: 'glm-5.3', codexConnectionId: 'cx-go', novelId: 'n1', ownerId: 'u1', createdAt: 3, updatedAt: 3 })
        // AI connections: one on OpenCode Go, one elsewhere; and the GPT Image connection on the own endpoint.
        insert(db, 'AiConnection', { id: 'ai-go', name: 'Go via AI', providerType: 'openai-chat', baseUrl: GO_OPENAI, encryptedApiKey: encryptApiKey('sk-go', secret), ownerId: 'u1', createdAt: 4, updatedAt: 4 })
        insert(db, 'AiConnection', { id: 'ai-zen', name: 'Zen', providerType: 'openai-chat', baseUrl: 'https://zen.example.com/api/v1', encryptedApiKey: encryptApiKey('sk-zen', secret), ownerId: 'u1', createdAt: 5, updatedAt: 5 })
        const group = (id, name, sortOrder, connectionId, modelId) => {
            insert(db, 'AiModelGroup', { id, name, sortOrder, ownerId: 'u1', createdAt: 1, updatedAt: 1 })
            insert(db, 'AiModelAssignment', { id: `${id}-a`, groupId: id, connectionId, modelId, ownerId: 'u1', createdAt: 1, updatedAt: 1 })
        }
        group('gKimi', 'Kimi', 0, 'ai-go', 'kimi-k3')
        group('gNew', 'Newcomer', 1, 'ai-go', 'brand-new-model')
        group('gGlm', 'GLM again', 2, 'ai-go', 'glm-5.3')
        group('gZen', 'Zen chat', 3, 'ai-zen', 'gpt-4o-mini')
        insert(db, 'Prompt', { id: 'p1', name: 'P', category: 'chat', ownerId: 'u1', modelGroupIdsJson: '["gKimi","gZen","gGlm"]', updatedAt: 1 })
        insert(db, 'GptImageConnection', { id: 'img', baseUrl: 'https://own.example.com/v1/', encryptedApiKey: encryptApiKey('sk-own', secret), modelId: 'gpt-image-2', ownerId: 'u1', updatedAt: 1 })
    })
    read(databasePath, (db) => {
        assert.deepEqual(getPendingMigrations(db), DATA_MIGRATIONS)
        migrate(db)
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    })

    const summaries = await finish({ databasePath, dataDir })
    assert.equal(summaries.length, 2)
    assert.match(summaries[0], /^Agent migration: converted 2 connection\(s\).*removed the Codex data/)
    assert.match(summaries[1], /^Connection merge: completed the models of 2 connection\(s\), merged 1 GPT Image connection\(s\)/)
    assert.ok(!fs.existsSync(path.join(dataDir, 'codex')))

    const catalog = await loadPiCatalog()
    read(databasePath, (db) => {
        const connections = Object.fromEntries(db.prepare('SELECT * FROM AgentConnection').all().map((row) => [row.id, row]))
        assert.deepEqual(Object.keys(connections).sort(), ['ai-zen', 'cx-go', 'cx-own'])
        for (const row of Object.values(connections)) {
            assert.equal(JSON.stringify(normalizeAgentConnectionModels(JSON.parse(row.modelsJson))), row.modelsJson, row.id)
            assert.deepEqual(parseShownModelIds(row.shownModelIdsJson), JSON.parse(row.shownModelIdsJson), row.id)
        }

        const go = connections['cx-go']
        assert.deepEqual([go.providerType, go.upstreamFormat, go.baseUrl], ['opencode-go', null, null])
        assert.deepEqual(JSON.parse(go.shownModelIdsJson), ['glm-5.3', 'house-model', 'kimi-k3', 'brand-new-model'])
        const goModels = JSON.parse(go.modelsJson)
        assert.deepEqual(goModels.models.map((model) => [model.id, model.name, model.api]), [
            ['house-model', 'House', 'openai-completions'],
            ['brand-new-model', 'Newcomer', 'openai-completions'],
        ])
        assert.deepEqual(goModels.models[1], {
            id: 'brand-new-model', name: 'Newcomer', api: 'openai-completions', contextWindow: 128_000, maxTokens: null,
            thinkingLevels: ['off', 'low', 'medium', 'high'], imageInput: false, compactionReserveTokens: null, compactionKeepRecentTokens: null,
        })
        assert.deepEqual(goModels.overrides.map((override) => [override.id, override.contextWindow]), [['glm-5.3', 200_000]])

        const zen = connections['ai-zen']
        assert.deepEqual([zen.providerType, zen.upstreamFormat, zen.baseUrl, zen.name], ['custom', 'openai-completions', 'https://zen.example.com/api/v1', 'Zen'])
        const known = catalog.find('gpt-4o-mini', 'openai-completions')
        assert.ok(known)
        assert.deepEqual(JSON.parse(zen.modelsJson).models, [{
            id: 'gpt-4o-mini', name: 'Zen chat', api: null, contextWindow: known.contextWindow, maxTokens: known.maxTokens,
            thinkingLevels: getModelThinkingLevels(known), imageInput: known.input.includes('image'),
            compactionReserveTokens: null, compactionKeepRecentTokens: null,
        }])

        assert.deepEqual([connections['cx-own'].providerType, connections['cx-own'].upstreamFormat], ['custom', 'openai-responses'])
        assert.deepEqual(db.prepare('SELECT ownerId, purpose, connectionId, modelId FROM ModelPurpose').all(), [
            { ownerId: 'u1', purpose: 'image', connectionId: 'cx-own', modelId: 'gpt-image-2' },
        ])
        assert.deepEqual(JSON.parse(db.prepare("SELECT modelRefsJson FROM Prompt WHERE id = 'p1'").get().modelRefsJson), [
            { connectionId: 'cx-go', modelId: 'kimi-k3' },
            { connectionId: 'ai-zen', modelId: 'gpt-4o-mini' },
            { connectionId: 'cx-go', modelId: 'glm-5.3' },
        ])
        assert.deepEqual(db.prepare('SELECT connectionId, modelId FROM AgentSession').all(), [{ connectionId: 'cx-go', modelId: 'glm-5.3' }])
        assert.deepEqual(db.prepare('SELECT category, connectionId, modelId FROM AgentDefaultModel').all(), [{ category: 'general', connectionId: 'cx-go', modelId: 'glm-5.3' }])
    })

    // Every later start runs finish again: nothing left to do.
    const after = read(databasePath, dump)
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
    assert.deepEqual(read(databasePath, dump), after)
})
