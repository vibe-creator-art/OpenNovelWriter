/* eslint-disable @typescript-eslint/no-require-imports */
// The one place that writes a novel's terms, and the route the editor saves them through, against a SQLite
// database built from the real migrations and a temporary data folder: nobody takes back what others wrote
// since they read the terms. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, beforeEach, test } = require('node:test')
const { NextRequest } = require('next/server')
const { createLoader, jiti } = require('./agent/tools/test-harness.cjs')
const { migrate, openDatabase } = require('./migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('./prisma-sqlite.cjs')

const OWNER = 'owner'
const NOVEL = 'novel'

let folder
let prisma
let terms
let route

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-novel-terms-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    // The modules read the client and the data folder from here when they are first loaded.
    globalThis.prisma = prisma
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(folder, 'data')

    await prisma.user.create({ data: { id: OWNER, username: OWNER, email: 'owner@example.com', password: 'x' } })
    await prisma.novel.create({ data: { id: NOVEL, title: '剑起星河', ownerId: OWNER } })

    terms = jiti('@/lib/server/novel-terms')
    route = createLoader({
        mocks: {
            '@/lib/auth': { getCurrentUser: async () => ({ userId: OWNER }) },
            '@/lib/db': { prisma },
            '@/lib/server/image-gc': { scheduleImageGcSweep: () => {} },
        },
        real: ['@/lib/server/novel-terms', '@/lib/term-state'],
    })('app/api/novels/[id]/terms/route.ts')
})

beforeEach(() => prisma.novelTermState.deleteMany())

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

const term = (id, fields) => ({ id, title: id, categoryId: 'lore', ...fields })
const titles = (state) => state.entries.map((entry) => entry.title).sort()
/** Adds a term to those there are, as an Agent's tool does. */
const add = (id) => terms.writeNovelTerms(OWNER, NOVEL, (stored) => ({ state: { entries: [term(id), ...(stored?.state.entries ?? [])] } }))

async function request(method, { query = '', body } = {}) {
    const url = `http://localhost/api/novels/${NOVEL}/terms${query}`
    const response = await route[method](
        new NextRequest(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
        { params: Promise.resolve({ id: NOVEL }) }
    )
    return { status: response.status, body: await response.json() }
}
const save = (state, baseUpdatedAt) => request('PUT', { body: { state, baseUpdatedAt } })

test('what several writers add at the same time is all there, in the database and in the term files', async () => {
    const names = ['林月', '沈舟', '青石镇', '锈剑', '白帝楼', '洛海瑶']
    const written = await Promise.all(names.map(add))

    const stored = await terms.readNovelTerms(NOVEL)
    assert.deepEqual(titles(stored.state), [...names].sort())
    const folder = jiti('@/lib/server/novel-workspace').getNovelWorkspaceTermsPath(OWNER, NOVEL)
    assert.deepEqual(fs.readdirSync(folder).filter((file) => file.endsWith('.md')).sort(), names.map((name) => `${name}.md`).sort())

    // Every state has a time of its own, however fast they came.
    const times = written.map((result) => result.updatedAt.getTime())
    assert.equal(new Set(times).size, names.length)
    assert.equal(stored.updatedAt.getTime(), Math.max(...times))
})

test('a change that gives no state, or fails, leaves the terms alone', async () => {
    const { updatedAt } = await add('林月')
    const looked = await terms.writeNovelTerms(OWNER, NOVEL, (stored) => ({ state: null, count: stored.state.entries.length }))
    assert.deepEqual(looked, { state: null, count: 1, updatedAt: null })
    await assert.rejects(terms.writeNovelTerms(OWNER, NOVEL, () => { throw new Error('no such term') }), /no such term/)
    assert.equal((await terms.readNovelTerms(NOVEL)).updatedAt.getTime(), updatedAt.getTime())
})

test('a save made from the terms as they are is stored', async () => {
    assert.deepEqual((await request('GET')).body, { exists: false, state: { entries: [] }, updatedAt: null })

    const first = await save({ entries: [term('林月')] }, null)
    assert.equal(first.status, 200)
    const second = await save({ entries: [term('林月', { description: '剑客' })] }, first.body.updatedAt)
    assert.equal(second.status, 200)
    assert.notEqual(second.body.updatedAt, first.body.updatedAt)
    assert.deepEqual((await request('GET')).body, second.body)
})

test('a save made from older terms is refused, with the terms as they are now', async () => {
    const mine = await save({ entries: [term('林月')] }, null)
    await add('沈舟')
    const now = (await request('GET')).body

    for (const base of [mine.body.updatedAt, null]) {
        const refused = await save({ entries: [term('林月', { description: '剑客' })] }, base)
        assert.equal(refused.status, 409)
        assert.deepEqual(refused.body, { detail: 'The terms have changed since', code: 'TERMS_CHANGED', ...now })
    }
    assert.deepEqual((await request('GET')).body, now)
    assert.equal((await save({ entries: [term('林月', { description: '剑客' }), term('沈舟')] }, now.updatedAt)).status, 200)
})

test('a save must say what it was made from, and may not name two terms alike', async () => {
    assert.equal((await request('PUT', { body: { entries: [term('林月')] } })).status, 400)
    assert.equal((await request('PUT', { body: { state: { entries: [term('林月')] } } })).status, 400)
    assert.equal((await save({ entries: null }, null)).status, 400)
    const twice = await save({ entries: [term('林月'), { ...term('林月'), id: 'other' }] }, null)
    assert.deepEqual([twice.status, twice.body.detail, twice.body.title], [409, 'Duplicate term title', '林月'])
    assert.equal(await terms.readNovelTerms(NOVEL), null)
})

test('a page that has the terms already is not sent them again', async () => {
    const { body } = await save({ entries: [term('林月')] }, null)
    const known = `?knownUpdatedAt=${encodeURIComponent(body.updatedAt)}`
    assert.deepEqual((await request('GET', { query: known })).body, { exists: true, state: null, updatedAt: body.updatedAt })
    await add('沈舟')
    assert.deepEqual(titles((await request('GET', { query: known })).body.state), ['林月', '沈舟'].sort())
})
