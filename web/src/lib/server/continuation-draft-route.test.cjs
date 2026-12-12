// /api/continuation-drafts/[panelId]: a caller reads, saves and deletes only drafts in their own novels.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

const ROUTE = 'app/api/continuation-drafts/[panelId]/route.ts'
const at = new Date('2026-12-11T00:00:00.000Z')
const draft = (panelId, novelId, chapterId, agentSessionId) => ({
    panelId, novelId, chapterId, agentSessionId, promptSnapshotJson: null, content: `${panelId} text`, planning: '', reasoning: '', updatedBy: 'user', updatedAt: at,
})

/** The route over drafts in two novels, one the caller's and one someone else's, with the Agent session teardown recorded. */
function fixture() {
    const novels = [{ id: 'mine', ownerId: 'owner' }, { id: 'theirs', ownerId: 'other' }]
    const chapters = [{ id: 'my-chapter', novelId: 'mine' }, { id: 'their-chapter', novelId: 'theirs' }]
    const drafts = [draft('my-panel', 'mine', 'my-chapter', 'my-session'), draft('their-panel', 'theirs', 'their-chapter', 'their-session')]
    const sessionsDeleted = []
    const prisma = {
        novel: { findFirst: async ({ where }) => novels.find((novel) => novel.id === where.id && novel.ownerId === where.ownerId) ?? null },
        chapter: { findFirst: async ({ where }) => chapters.find((chapter) => chapter.id === where.id && chapter.novelId === where.novelId) ?? null },
        continuationDraft: {
            findUnique: async ({ where }) => drafts.find((item) => item.panelId === where.panelId) ?? null,
            deleteMany: async ({ where }) => {
                const index = drafts.findIndex((item) => item.panelId === where.panelId)
                if (index !== -1) drafts.splice(index, 1)
                return { count: index === -1 ? 0 : 1 }
            },
            upsert: async () => { throw new Error('No draft should be written') },
        },
    }
    const mocks = {
        '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
        '@/lib/db': { prisma },
        '@/lib/server/agent-session-deletion': {
            deleteAgentSession: async (ownerId, sessionId) => {
                sessionsDeleted.push({ ownerId, sessionId })
                return { undoneEdits: 1, keptEdits: 0, chapters: [{ id: 'my-chapter', content: '<p>before</p>', wordCount: 1 }] }
            },
        },
    }
    const load = createLoader({ mocks })
    mocks['@/lib/server/continuation-draft'] = load('lib/server/continuation-draft.ts')
    return { route: load(ROUTE), drafts, sessionsDeleted }
}

const request = (panelId, init) => [new Request(`http://localhost/api/continuation-drafts/${panelId}`, init), { params: Promise.resolve({ panelId }) }]

test('deleting a draft in someone else\'s novel leaves it and its Agent session alone', async () => {
    const f = fixture()
    const response = await f.route.DELETE(...request('their-panel', { method: 'DELETE' }))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, deletedAgentSessionId: null, chapters: [] })
    assert.deepEqual(f.drafts.map((item) => item.panelId), ['my-panel', 'their-panel'])
    assert.deepEqual(f.sessionsDeleted, [])
})

test('the owner deletes their draft with its Agent session, and deleting it again still succeeds', async () => {
    const f = fixture()
    const first = await f.route.DELETE(...request('my-panel', { method: 'DELETE' }))
    assert.deepEqual(await first.json(), { ok: true, deletedAgentSessionId: 'my-session', chapters: [{ id: 'my-chapter', content: '<p>before</p>', wordCount: 1 }] })
    assert.deepEqual(f.drafts.map((item) => item.panelId), ['their-panel'])
    assert.deepEqual(f.sessionsDeleted, [{ ownerId: 'owner', sessionId: 'my-session' }])
    // Gone already, or never saved: the panel can still close.
    for (const panelId of ['my-panel', 'never-saved']) {
        const again = await f.route.DELETE(...request(panelId, { method: 'DELETE' }))
        assert.equal(again.status, 200)
        assert.deepEqual(await again.json(), { ok: true, deletedAgentSessionId: null, chapters: [] })
    }
    assert.equal(f.sessionsDeleted.length, 1)
})

test('someone else\'s draft cannot be read or overwritten either', async () => {
    const f = fixture()
    const read = await f.route.GET(...request('their-panel', { method: 'GET' }))
    assert.deepEqual(await read.json(), { draft: null })
    const save = (body) => f.route.PUT(...request('their-panel', { method: 'PUT', body: JSON.stringify({ content: 'taken', ...body }) }))
    // Named as a panel of the caller's own chapter, or of the other novel's.
    const intoMine = await save({ novelId: 'mine', chapterId: 'my-chapter' })
    assert.equal(intoMine.status, 400)
    const intoTheirs = await save({ novelId: 'theirs', chapterId: 'their-chapter' })
    assert.equal(intoTheirs.status, 404)
    assert.equal(f.drafts.find((item) => item.panelId === 'their-panel').content, 'their-panel text')
})
