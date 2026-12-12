// The chapter list and the chapter reorder routes: neither reads nor sends a chapter's prose, and a
// reorder moves only chapters of the novel in the URL.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

const LIST_ROUTE = 'app/api/novels/[id]/chapters/route.ts'
const REORDER_ROUTE = 'app/api/novels/[id]/chapters/reorder/route.ts'

const at = new Date('2026-12-11T00:00:00.000Z')
const row = (id, actNumber, order, novelId = 'novel') => ({
    id, title: `Chapter ${id}`, actNumber, order, novelId, content: `<p>${'prose '.repeat(50)}</p><hr><p>more</p>`,
    summary: 'what happened', wordCount: 102, labelIdsJson: '["label"]', termIdsJson: '["term"]', createdAt: at, updatedAt: at,
})

/** Whether a row matches a Prisma `where` of plain values and `{ in: [...] }`. */
const matches = (chapter, where = {}) => Object.entries(where).every(([key, value]) => (
    value && typeof value === 'object' && Array.isArray(value.in) ? value.in.includes(chapter[key]) : chapter[key] === value
))

/**
 * A chapter table that answers as Prisma does: `findMany` gives the selected fields (every field
 * without a select) of the matching rows, and `update` fails when no row matches its `where`.
 */
function chapterTable(rows, log) {
    return {
        findMany: async (args) => {
            log.queries.push(args)
            return rows.filter((chapter) => matches(chapter, args.where)).map((chapter) => (args.select
                ? Object.fromEntries(Object.keys(args.select).filter((key) => args.select[key]).map((key) => [key, chapter[key]]))
                : { ...chapter }))
        },
        update: async ({ where, data }) => {
            log.updates.push({ where, data })
            const chapter = rows.find((item) => matches(item, where))
            if (!chapter) throw new Error('Record to update not found.')
            return Object.assign(chapter, data)
        },
    }
}

function loadRoute(file, rows) {
    const log = { queries: [], updates: [] }
    const prisma = {
        novel: { findFirst: async ({ where }) => (where.id === 'novel' && where.ownerId === 'owner' ? { id: 'novel', ownerId: 'owner' } : null) },
        chapter: chapterTable(rows, log),
        $transaction: async (operations) => Promise.all(operations),
    }
    const load = createLoader({
        mocks: {
            '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
            '@/lib/db': { prisma, getPrismaClient: () => prisma },
            '@/lib/server/novel-workspace': { syncNovelWorkspaceOutline: async () => undefined, syncNovelWorkspaceChapter: async () => undefined },
        },
        real: ['@/lib/chapters'],
    })
    return { route: load(file), log }
}

const params = { params: Promise.resolve({ id: 'novel' }) }
const places = (rows) => rows.map(({ id, actNumber, order }) => ({ id, actNumber, order }))
const reorder = (route, updates) => route.PATCH(new Request('http://localhost/api/novels/novel/chapters/reorder', {
    method: 'PATCH',
    body: JSON.stringify({ updates }),
}), params)

test('the chapter list gives each chapter its id, title and place, in reading order, and reads no prose', async () => {
    const { route, log } = loadRoute(LIST_ROUTE, [row('a', 1, 1), row('b', 1, 2), row('c', 2, 1)])
    const response = await route.GET(new Request('http://localhost/api/novels/novel/chapters'), params)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), [
        { id: 'a', title: 'Chapter a', actNumber: 1, order: 1 },
        { id: 'b', title: 'Chapter b', actNumber: 1, order: 2 },
        { id: 'c', title: 'Chapter c', actNumber: 2, order: 1 },
    ])
    assert.equal(log.queries.length, 1)
    assert.deepEqual(log.queries[0].orderBy, [{ actNumber: 'asc' }, { order: 'asc' }])
    assert.deepEqual(log.queries[0].select, { id: true, title: true, actNumber: true, order: true })
})

test('a reorder saves the new places and sends back no chapters', async () => {
    const rows = [row('a', 1, 1), row('b', 1, 2), row('c', 1, 3)]
    const { route, log } = loadRoute(REORDER_ROUTE, rows)
    // A part of the novel's chapters, one named twice (the last place stands), into an act no chapter is in yet.
    const response = await reorder(route, [{ id: 'a', order: 2 }, { id: 'b', order: 1, actNumber: 2 }, { id: 'a', order: 3 }])
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    assert.deepEqual(places(rows), [{ id: 'a', actNumber: 1, order: 3 }, { id: 'b', actNumber: 2, order: 1 }, { id: 'c', actNumber: 1, order: 3 }])
    // The one read is whether the chapters are this novel's: ids only, no prose read back.
    assert.deepEqual(log.queries, [{ where: { id: { in: ['a', 'b'] }, novelId: 'novel' }, select: { id: true } }])
    for (const update of log.updates) assert.equal(update.where.novelId, 'novel')
})

test('a reorder naming a chapter of another novel, or none at all, changes nothing and is refused', async () => {
    const rows = [row('a', 1, 1), row('b', 1, 2), row('foreign', 1, 1, 'other-novel')]
    const before = places(rows)
    const { route, log } = loadRoute(REORDER_ROUTE, rows)
    for (const id of ['foreign', 'missing']) {
        const response = await reorder(route, [{ id: 'a', order: 2 }, { id, order: 9, actNumber: 9 }])
        assert.equal(response.status, 404, id)
        assert.deepEqual(await response.json(), { detail: 'Chapter not found' })
    }
    assert.deepEqual(log.updates, [])
    assert.deepEqual(places(rows), before)
})

test('a reorder whose updates are not { id, order, actNumber? } is refused before anything is read', async () => {
    const { route, log } = loadRoute(REORDER_ROUTE, [row('a', 1, 1)])
    for (const updates of [undefined, {}, [null], [{ id: 'a' }], [{ id: 1, order: 1 }], [{ id: 'a', order: '2' }], [{ id: 'a', order: 1.5 }], [{ id: 'a', order: 1, actNumber: null }]]) {
        const response = await reorder(route, updates)
        assert.equal(response.status, 400, JSON.stringify(updates))
    }
    assert.deepEqual(log, { queries: [], updates: [] })
})
