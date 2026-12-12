#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Prints a hash of the database schema: prisma/schema.prisma, prisma.config.ts and every file under
 * prisma/migrations. launcher.sh / launcher.bat compare it with the hash recorded at the last
 * `prisma migrate deploy` + `prisma generate`, so an update that only adds a migration still gets
 * applied (dependency changes alone used to decide this).
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

function listFiles(dir, base = dir) {
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        // Hidden files (.DS_Store and the like) are not part of the schema.
        if (entry.name.startsWith('.')) return []
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) return listFiles(file, base)
        return entry.isFile() ? [path.relative(base, file).split(path.sep).join('/')] : []
    })
}

function getDatabaseState(webDir) {
    const files = [
        'prisma/schema.prisma',
        'prisma.config.ts',
        ...listFiles(path.join(webDir, 'prisma', 'migrations')).map((file) => `prisma/migrations/${file}`),
    ]
        .filter((file) => fs.existsSync(path.join(webDir, file)))
        .sort()
    const hash = crypto.createHash('sha256')
    for (const file of files) {
        hash.update(file).update('\0').update(fs.readFileSync(path.join(webDir, file))).update('\0')
    }
    return hash.digest('hex')
}

if (require.main === module) {
    process.stdout.write(`${getDatabaseState(path.resolve(__dirname, '..'))}\n`)
}

module.exports = { getDatabaseState }
