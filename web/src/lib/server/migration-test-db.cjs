/* eslint-disable @typescript-eslint/no-require-imports */
// Test databases built from the real migration SQL (prisma/migrations), applied in order with
// better-sqlite3 and recorded in _prisma_migrations the way `prisma migrate deploy` records them.

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const Database = require('better-sqlite3')

const MIGRATIONS_DIR = path.resolve(__dirname, '../../../prisma/migrations')
const MIGRATIONS = fs.readdirSync(MIGRATIONS_DIR).filter((name) => /^\d{14}_/.test(name)).sort()

/** The last migration of the Codex era, before the agent migrations. */
const CODEX_ERA = '20261006120000_remove_prompt_call_flags'
/** The last migration before the connection merge. */
const BEFORE_MERGE = '20261206210000_agent_default_models'
const MERGE = '20261206220000_merge_connections'

function openDatabase(file = ':memory:') {
    return new Database(file)
}

/** Applies the migrations not applied yet, up to and including `through` (default: all of them). */
function migrate(db, through = MIGRATIONS.at(-1)) {
    db.exec(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "checksum" TEXT NOT NULL,
        "finished_at" DATETIME,
        "migration_name" TEXT NOT NULL,
        "logs" TEXT,
        "rolled_back_at" DATETIME,
        "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
        "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
    )`)
    const applied = new Set(db.prepare('SELECT migration_name FROM _prisma_migrations').all().map((row) => row.migration_name))
    const record = db.prepare('INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES (?, ?, ?, ?, 1)')
    for (const name of MIGRATIONS) {
        if (name > through) break
        if (applied.has(name)) continue
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8')
        db.exec(sql)
        record.run(crypto.randomUUID(), crypto.createHash('sha256').update(sql).digest('hex'), Date.now(), name)
    }
    return db
}

function insert(db, table, row) {
    const columns = Object.keys(row)
    db.prepare(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
        .run(...columns.map((column) => (typeof row[column] === 'boolean' ? Number(row[column]) : row[column])))
}

function tableNames(db) {
    return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name)
}

function columnNames(db, table) {
    return db.prepare(`PRAGMA table_info("${table}")`).all().map((column) => column.name)
}

/** Every row of every table, for comparing a database before and after a step. */
function dump(db) {
    const result = {}
    for (const table of tableNames(db)) {
        if (table === '_prisma_migrations') continue
        result[table] = db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all()
    }
    return result
}

/** The API key format of src/lib/server/ai-credentials.ts. */
function encryptApiKey(apiKey, secret) {
    const key = crypto.createHash('sha256').update(secret, 'utf8').digest()
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

module.exports = {
    BEFORE_MERGE,
    CODEX_ERA,
    MERGE,
    MIGRATIONS,
    columnNames,
    dump,
    encryptApiKey,
    insert,
    migrate,
    openDatabase,
    tableNames,
}
