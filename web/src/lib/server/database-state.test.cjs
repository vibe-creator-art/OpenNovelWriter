/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { getDatabaseState } = require('../../../scripts/database-state.cjs')

function makeWebDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-database-state-'))
    fs.mkdirSync(path.join(dir, 'prisma', 'migrations', '20260101000000_init'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'prisma', 'schema.prisma'), 'model A { id String @id }\n')
    fs.writeFileSync(path.join(dir, 'prisma', 'migrations', 'migration_lock.toml'), 'provider = "sqlite"\n')
    fs.writeFileSync(path.join(dir, 'prisma', 'migrations', '20260101000000_init', 'migration.sql'), 'CREATE TABLE "A" ("id" TEXT);\n')
    return dir
}

test('the database state changes with the schema and migrations, not with unrelated files', (t) => {
    const dir = makeWebDir()
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const initial = getDatabaseState(dir)
    assert.match(initial, /^[0-9a-f]{64}$/)

    fs.writeFileSync(path.join(dir, 'prisma', 'migrations', '.DS_Store'), 'finder')
    fs.writeFileSync(path.join(dir, 'package.json'), '{}')
    assert.equal(getDatabaseState(dir), initial)

    const added = path.join(dir, 'prisma', 'migrations', '20260102000000_drop_column')
    fs.mkdirSync(added)
    fs.writeFileSync(path.join(added, 'migration.sql'), 'ALTER TABLE "A" DROP COLUMN "x";\n')
    const withMigration = getDatabaseState(dir)
    assert.notEqual(withMigration, initial)

    fs.writeFileSync(path.join(dir, 'prisma', 'schema.prisma'), 'model A { id String @id\n name String }\n')
    assert.notEqual(getDatabaseState(dir), withMigration)
})
