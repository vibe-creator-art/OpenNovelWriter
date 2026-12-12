// The material routes: an import refused for any reason creates nothing, the list and the document
// never carry the text, the list reads a text only to measure it the first time, a page or a search
// window carries only its part of it, and every route answers only for the materials of the user's
// own novels. An import, a new name or note, and a delete bring the Agent's copy of the materials up
// to date; a new reading place does not, and a failed update of that copy fails nothing.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, jiti } = require('./agent/tools/test-harness.cjs')

const { MATERIAL_MAX_BYTES, MATERIAL_NOTE_MAX_LENGTH, MATERIAL_SEARCH_HITS_PER_MATERIAL } = jiti('@/lib/materials')
const { countManuscriptWords } = jiti('@/lib/word-count')

const LIST_ROUTE = 'app/api/novels/[id]/materials/route.ts'
const NOVEL_SEARCH_ROUTE = 'app/api/novels/[id]/materials/search/route.ts'
const MATERIAL_ROUTE = 'app/api/materials/[id]/route.ts'
const PAGE_ROUTE = 'app/api/materials/[id]/pages/[index]/route.ts'
const SEARCH_ROUTE = 'app/api/materials/[id]/search/route.ts'

const at = new Date('2026-12-13T00:00:00.000Z')
const chapter = (title, sentence, lines) => `${title}\n${`　　${sentence.repeat(6)}\n`.repeat(lines)}`
/** Three chapters of about 2,000 characters each: three pages. */
const BOOK = ['第一章 少年', '第二章 离乡', '第三章 渡江'].map((title) => chapter(title, '他走过山路，看见了远处的村庄。', 22)).join('')

function material(id, fields = {}) {
    return { id, name: `资料 ${id}`, content: BOOK, format: 'text', note: '', readOffset: 0, order: 0, novelId: 'novel', createdAt: at, updatedAt: at, ...fields }
}

const pick = (row, select) => (select ? Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key]])) : { ...row })

/** The Prisma calls the routes make, over plain rows; `log.reads` records every read that included the text. */
function fakePrisma(rows) {
    const novels = [{ id: 'novel', ownerId: 'owner' }, { id: 'foreign-novel', ownerId: 'someone-else' }]
    const ownerOf = (row) => novels.find((novel) => novel.id === row.novelId)?.ownerId
    const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => (
        key === 'novel' ? ownerOf(row) === value.ownerId : row[key] === value
    ))
    const log = { reads: [], created: [], updated: [], deleted: [] }
    const read = (query, found) => {
        if (query.select?.content) log.reads.push(query.where)
        return found.map((row) => pick(row, query.select))
    }
    const prisma = {
        novel: { findFirst: async ({ where }) => novels.find((novel) => novel.id === where.id && novel.ownerId === where.ownerId) ?? null },
        material: {
            findMany: async (query) => read(query, rows.filter((row) => matches(row, query.where))
                .sort((left, right) => left.order - right.order || left.createdAt - right.createdAt)),
            findFirst: async (query) => {
                const found = rows.filter((row) => matches(row, query.where))
                if (query.orderBy?.order === 'desc') found.sort((left, right) => right.order - left.order)
                return read(query, found.slice(0, 1))[0] ?? null
            },
            findUnique: async (query) => read(query, rows.filter((row) => row.id === query.where.id))[0] ?? null,
            create: async ({ data, select }) => {
                const row = { id: `new-${rows.length}`, note: '', readOffset: 0, createdAt: at, updatedAt: at, ...data }
                rows.push(row)
                log.created.push(row)
                return pick(row, select)
            },
            update: async ({ where, data, select }) => {
                const row = rows.find((item) => item.id === where.id)
                if (!row) throw new Error('Record to update not found.')
                log.updated.push({ where, data })
                return pick(Object.assign(row, data), select)
            },
            delete: async ({ where }) => {
                log.deleted.push(where)
                return rows.splice(rows.findIndex((item) => item.id === where.id), 1)[0]
            },
        },
    }
    return { prisma, log }
}

/** `syncMaterials` stands in for the workspace sync; `log.synced` records each call as [ownerId, novelId]. */
function loadRoute(file, rows, { syncMaterials = async () => {} } = {}) {
    const { prisma, log } = fakePrisma(rows)
    log.synced = []
    const mocks = {
        '@/lib/auth': { getCurrentUser: async (request) => (request.headers.get('authorization') === 'Bearer nobody' ? null : { userId: 'owner' }) },
        '@/lib/db': { prisma, getPrismaClient: () => prisma },
        '@/lib/server/novel-workspace': {
            syncNovelWorkspaceMaterials: async (ownerId, novelId) => {
                log.synced.push([ownerId, novelId])
                await syncMaterials(ownerId, novelId)
            },
        },
    }
    const load = createLoader({ mocks, real: ['@/lib/materials', '@/lib/server/material-text'] })
    // Through the loader rather than jiti, so that it gets the database mock too.
    mocks['@/lib/server/material-access'] = load('lib/server/material-access.ts')
    // Loaded afresh for each test: it keeps what it has measured.
    mocks['@/lib/server/material-stats'] = load('lib/server/material-stats.ts')
    return { route: load(file), log }
}

const params = (values) => ({ params: Promise.resolve(values) })
const get = (url, headers) => new Request(`http://localhost/api${url}`, { headers })

/** A multipart import body; a field given as null is left out. */
function importForm({ name = '笔记', format = 'text', file = '第一章 少年\n正文。' } = {}) {
    const form = new FormData()
    if (name !== null) form.append('name', name)
    if (format !== null) form.append('format', format)
    if (file !== null) form.append('file', file instanceof Blob ? file : new Blob([file], { type: 'text/plain;charset=utf-8' }), 'material.txt')
    return form
}

/** A POST with a multipart body; `cut` drops that many bytes from the end, as the proxy does to a body past its limit. */
async function importRequest(form, { cut = 0, headers = {} } = {}) {
    const encoded = new Request('http://localhost/', { method: 'POST', body: form })
    const body = Buffer.from(await encoded.arrayBuffer())
    return new Request('http://localhost/api/novels/novel/materials', {
        method: 'POST',
        body: body.subarray(0, body.length - cut),
        headers: { 'content-type': encoded.headers.get('content-type'), ...headers },
    })
}

test('the list gives each material in list order with the size of its text and without the text, which it reads once', async () => {
    const rows = [material('b', { order: 1 }), material('a', { order: 0, format: 'markdown', note: '查年代', readOffset: 42 }), material('x', { novelId: 'foreign-novel' })]
    const { route, log } = loadRoute(LIST_ROUTE, rows)
    const response = await route.GET(get('/novels/novel/materials'), params({ id: 'novel' }))
    assert.equal(response.status, 200)
    const size = { charCount: BOOK.length, wordCount: countManuscriptWords(BOOK) }
    const listed = [
        // Read as Markdown the book has no headings: one page, no chapters.
        { id: 'a', name: '资料 a', format: 'markdown', note: '查年代', readOffset: 42, order: 0, novelId: 'novel', createdAt: at.toISOString(), updatedAt: at.toISOString(), ...size, chapterCount: 0, pageCount: 1 },
        { id: 'b', name: '资料 b', format: 'text', note: '', readOffset: 0, order: 1, novelId: 'novel', createdAt: at.toISOString(), updatedAt: at.toISOString(), ...size, chapterCount: 3, pageCount: 3 },
    ]
    assert.deepEqual(await response.json(), listed)
    assert.deepEqual(log.reads, [{ id: 'a' }, { id: 'b' }])

    // Listed again, with a new reading place: the sizes are known, no text is read.
    rows[0].readOffset = 7
    listed[1].readOffset = 7
    assert.deepEqual(await (await route.GET(get('/novels/novel/materials'), params({ id: 'novel' }))).json(), listed)
    assert.equal(log.reads.length, 2)

    const foreign = await route.GET(get('/novels/foreign-novel/materials'), params({ id: 'foreign-novel' }))
    assert.equal(foreign.status, 404)
    const anonymous = await route.GET(get('/novels/novel/materials', { authorization: 'Bearer nobody' }), params({ id: 'novel' }))
    assert.equal(anonymous.status, 401)
})

test('an import stores the normalised text after the last material and answers with its list entry, which the list then needs no read for', async () => {
    const rows = [material('a', { order: 3 })]
    const { route, log } = loadRoute(LIST_ROUTE, rows)
    const response = await route.POST(await importRequest(importForm({
        name: '  历史\n课本  ',
        format: 'markdown',
        file: '\ufeff# 第一章\r\n正文\r\n',
    })), params({ id: 'novel' }))
    assert.equal(response.status, 201)
    const body = await response.json()
    assert.deepEqual(body, {
        id: 'new-1', name: '历史 课本', format: 'markdown', note: '', readOffset: 0, order: 4, novelId: 'novel', createdAt: at.toISOString(), updatedAt: at.toISOString(),
        charCount: 9, wordCount: 6, chapterCount: 1, pageCount: 1,
    })
    assert.equal(log.created.length, 1)
    assert.equal(log.created[0].content, '# 第一章\n正文\n')
    assert.deepEqual(log.synced, [['owner', 'novel']])
    const listed = await (await route.GET(get('/novels/novel/materials'), params({ id: 'novel' }))).json()
    assert.deepEqual(listed[1], body)
    assert.deepEqual(log.reads, [{ id: 'a' }])

    const long = await route.POST(await importRequest(importForm({ name: '长'.repeat(500) })), params({ id: 'novel' }))
    assert.equal((await long.json()).name, '长'.repeat(200))
    assert.equal(log.synced.length, 2)
})

test('an import that cannot be read, or is too large, empty or not UTF-8, is refused with its code and creates nothing', async () => {
    const { route, log } = loadRoute(LIST_ROUTE, [])
    const post = async (request) => {
        const response = await route.POST(request, params({ id: 'novel' }))
        return { status: response.status, body: await response.json() }
    }
    const refusals = [
        ['declared larger than the limit', await importRequest(importForm(), { headers: { 'content-length': String(MATERIAL_MAX_BYTES + 2 * 1024 * 1024) } }), 413, 'too_large'],
        ['a file over the limit', await importRequest(importForm({ file: new Blob([new Uint8Array(MATERIAL_MAX_BYTES + 1).fill(0x61)]) })), 413, 'too_large'],
        ['a body cut short', await importRequest(importForm(), { cut: 10 }), 400, 'invalid'],
        ['a JSON body', new Request('http://localhost/api/novels/novel/materials', {
            method: 'POST', body: JSON.stringify({ name: 'x', content: 'text' }), headers: { 'content-type': 'application/json' },
        }), 400, 'invalid'],
        ['no file', await importRequest(importForm({ file: null })), 400, 'invalid'],
        ['a file sent as a plain field', await importRequest((() => {
            const form = importForm({ file: null })
            form.append('file', '第一章')
            return form
        })()), 400, 'invalid'],
        ['no format', await importRequest(importForm({ format: null })), 400, 'invalid'],
        ['an unknown format', await importRequest(importForm({ format: 'html' })), 400, 'invalid'],
        // "中文" in GBK.
        ['bytes that are not UTF-8', await importRequest(importForm({ file: new Blob([new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])]) })), 400, 'invalid'],
        ['only whitespace', await importRequest(importForm({ file: '\ufeff \r\n\t\u3000\r\n\0' })), 400, 'empty'],
        ['an empty file', await importRequest(importForm({ file: '' })), 400, 'empty'],
    ]
    for (const [label, request, status, code] of refusals) {
        const answer = await post(request)
        assert.equal(answer.status, status, label)
        assert.equal(answer.body.code, code, label)
        assert.equal(typeof answer.body.detail, 'string', label)
    }
    assert.deepEqual(log.created, [])

    const foreign = await route.POST(await importRequest(importForm()), params({ id: 'foreign-novel' }))
    assert.equal(foreign.status, 404)
    assert.deepEqual(log.created, [])
    assert.deepEqual(log.synced, [])
})

test('the document gives the headings and pages without the text; a page gives its own text only', async () => {
    const rows = [material('a', { readOffset: 2500 }), material('x', { novelId: 'foreign-novel' })]
    const document = await loadRoute(MATERIAL_ROUTE, rows).route.GET(get('/materials/a'), params({ id: 'a' }))
    assert.equal(document.status, 200)
    const body = await document.json()
    assert.equal(body.content, undefined)
    assert.equal(body.text, undefined)
    assert.equal(body.readOffset, 2500)
    assert.equal(body.charCount, BOOK.length)
    assert.deepEqual(body.headings.map(({ title, level, pageIndex }) => [title, level, pageIndex]), [
        ['第一章 少年', 2, 0], ['第二章 离乡', 2, 1], ['第三章 渡江', 2, 2],
    ])
    assert.deepEqual(body.pages.map(({ start, end }) => [start, end]), [
        [0, BOOK.indexOf('第二章')], [BOOK.indexOf('第二章'), BOOK.indexOf('第三章')], [BOOK.indexOf('第三章'), BOOK.length],
    ])

    const { route } = loadRoute(PAGE_ROUTE, rows)
    const page = await route.GET(get('/materials/a/pages/1'), params({ id: 'a', index: '1' }))
    assert.equal(page.status, 200)
    assert.deepEqual(await page.json(), { ...body.pages[1], text: BOOK.slice(body.pages[1].start, body.pages[1].end) })

    for (const index of ['3', '-1', '1.5', 'x', '']) {
        const missing = await route.GET(get(`/materials/a/pages/${index}`), params({ id: 'a', index }))
        assert.equal(missing.status, 404, index)
    }
    for (const id of ['x', 'missing']) {
        assert.equal((await route.GET(get(`/materials/${id}/pages/0`), params({ id, index: '0' }))).status, 404, id)
    }
})

test('a search answers a window of the matches, at most 200, and refuses a bad query', async () => {
    const rows = [material('a'), material('x', { novelId: 'foreign-novel' })]
    const { route, log } = loadRoute(SEARCH_ROUTE, rows)
    const search = async (query, id = 'a') => {
        const response = await route.GET(get(`/materials/${id}/search?${query}`), params({ id }))
        return { status: response.status, body: await response.json() }
    }
    const total = BOOK.split('山路').length - 1
    const first = await search('q=%20%E5%B1%B1%E8%B7%AF%20')
    assert.equal(first.status, 200)
    assert.equal(first.body.query, '山路')
    assert.equal(first.body.total, total)
    assert.equal(first.body.hits.length, 50)
    assert.equal(first.body.fromIndex, null)
    assert.deepEqual(first.body.hits.slice(0, 2).map(({ pageIndex, ordinalInPage, match }) => [pageIndex, ordinalInPage, match]), [[0, 0, '山路'], [0, 1, '山路']])

    const window = await search(`q=山路&offset=130&limit=1000&from=${BOOK.indexOf('第三章')}`)
    assert.equal(window.body.offset, 130)
    assert.equal(window.body.hits.length, Math.min(200, total - 130))
    assert.equal(window.body.fromIndex, 264)
    assert.equal(window.body.hits[0].pageIndex, 0)
    assert.equal(window.body.hits.at(-1).pageIndex, 2)

    log.reads.length = 0
    for (const query of ['', 'q=', 'q=%20%20', `q=${'长'.repeat(101)}`, 'q=山路&offset=-1', 'q=山路&limit=x', 'q=山路&from=1.5']) {
        assert.equal((await search(query)).status, 400, query)
    }
    assert.deepEqual(log.reads, [], 'a bad query reads no text')
    assert.equal((await search('q=山路', 'x')).status, 404)
})

test('a search over the novel reads one text at a time and gives the materials with a match, in list order, with their first hits', async () => {
    const rows = [
        material('later', { order: 2 }),
        material('none', { order: 1, content: '没有要找的字。' }),
        material('first', { order: 0, format: 'markdown', content: '# 开篇\n山路很长。\n' }),
        material('foreign', { novelId: 'foreign-novel' }),
    ]
    const { route, log } = loadRoute(NOVEL_SEARCH_ROUTE, rows)
    const response = await route.GET(get('/novels/novel/materials/search?q=山路'), params({ id: 'novel' }))
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.query, '山路')
    assert.deepEqual(body.materials.map(({ id, name, format, total, hits }) => [id, name, format, total, hits.length]), [
        ['first', '资料 first', 'markdown', 1, 1],
        ['later', '资料 later', 'text', BOOK.split('山路').length - 1, MATERIAL_SEARCH_HITS_PER_MATERIAL],
    ])
    assert.deepEqual(body.materials[0].hits[0], {
        pageIndex: 0, pageTitle: '开篇', start: 5, offsetInPage: 5, ordinalInPage: 0, before: '# 开篇 ', match: '山路', after: '很长。 ',
    })
    assert.deepEqual(log.reads, [{ id: 'first' }, { id: 'none' }, { id: 'later' }])

    assert.equal((await route.GET(get('/novels/novel/materials/search?q='), params({ id: 'novel' }))).status, 400)
    assert.equal((await route.GET(get('/novels/foreign-novel/materials/search?q=山路'), params({ id: 'foreign-novel' }))).status, 404)
})

test('an update renames a material, changes its note or keeps a reading place, and refuses anything else', async () => {
    const rows = [material('a'), material('x', { novelId: 'foreign-novel' })]
    const { route, log } = loadRoute(MATERIAL_ROUTE, rows)
    const patch = async (body, id = 'a') => {
        const response = await route.PATCH(new Request(`http://localhost/api/materials/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), params({ id }))
        return { status: response.status, body: await response.json() }
    }
    const moved = await patch({ readOffset: 1234 })
    assert.equal(moved.status, 200)
    assert.equal(moved.body.readOffset, 1234)
    assert.equal(moved.body.content, undefined)
    assert.deepEqual(log.synced, [], 'a reading place alone is not synced')
    const renamed = await patch({ name: '  新\n名字 ' })
    assert.equal(renamed.body.name, '新 名字')
    assert.deepEqual(log.synced, [['owner', 'novel']])
    const noted = await patch({ note: `  写议会改革\n那条线时参考 ${'长'.repeat(MATERIAL_NOTE_MAX_LENGTH)}` })
    assert.equal(noted.body.note, `写议会改革 那条线时参考 ${'长'.repeat(MATERIAL_NOTE_MAX_LENGTH)}`.slice(0, MATERIAL_NOTE_MAX_LENGTH))
    assert.equal(log.synced.length, 2)
    assert.equal((await patch({ note: '  ' })).body.note, '')
    assert.equal(log.synced.length, 3)
    assert.equal((await patch({ name: '新 名字', readOffset: 9 })).status, 200)
    assert.equal(log.synced.length, 3, 'a name that did not change is not synced')
    assert.deepEqual(log.updated.map(({ data }) => data), [{ readOffset: 1234 }, { name: '新 名字' }, { note: noted.body.note }, { note: '' }, { name: '新 名字', readOffset: 9 }])

    for (const body of [{}, null, [], { readOffset: -1 }, { readOffset: 1.5 }, { readOffset: '10' }, { readPosition: 0.5 }, { name: 3 }, { note: 3 }]) {
        assert.equal((await patch(body)).status, 400, JSON.stringify(body))
    }
    assert.equal((await patch({ name: '别人的' }, 'x')).status, 404)
    assert.equal(log.updated.length, 5)
    assert.equal(log.synced.length, 3)

    const removed = await route.DELETE(new Request('http://localhost/api/materials/x', { method: 'DELETE' }), params({ id: 'x' }))
    assert.equal(removed.status, 404)
    assert.equal(log.synced.length, 3)
    const deleted = await route.DELETE(new Request('http://localhost/api/materials/a', { method: 'DELETE' }), params({ id: 'a' }))
    assert.equal(deleted.status, 200)
    assert.deepEqual(rows.map(({ id }) => id), ['x'])
    assert.deepEqual(log.synced.at(-1), ['owner', 'novel'])
    assert.equal(log.synced.length, 4)
})

test('a failed update of the Agent\'s copy of the materials fails no import, update or delete', async (t) => {
    const errors = t.mock.method(console, 'error', () => {})
    const syncMaterials = async () => {
        throw new Error('disk full')
    }
    const rows = [material('a')]
    const list = loadRoute(LIST_ROUTE, rows, { syncMaterials })
    const imported = await list.route.POST(await importRequest(importForm()), params({ id: 'novel' }))
    assert.equal(imported.status, 201)
    assert.equal(list.log.created.length, 1)

    const single = loadRoute(MATERIAL_ROUTE, rows, { syncMaterials })
    const renamed = await single.route.PATCH(new Request('http://localhost/api/materials/a', { method: 'PATCH', body: JSON.stringify({ name: '新名字' }) }), params({ id: 'a' }))
    assert.equal(renamed.status, 200)
    assert.equal((await renamed.json()).name, '新名字')
    const deleted = await single.route.DELETE(new Request('http://localhost/api/materials/a', { method: 'DELETE' }), params({ id: 'a' }))
    assert.equal(deleted.status, 200)
    assert.deepEqual(rows.map(({ id }) => id), ['new-1'])
    assert.equal(list.log.synced.length + single.log.synced.length, 3)
    assert.equal(errors.mock.callCount(), 3)
})
