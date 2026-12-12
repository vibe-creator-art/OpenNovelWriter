/* eslint-disable @typescript-eslint/no-require-imports */
// Agent usage per novel and day, written through the real Prisma client to a SQLite database built from
// the real migrations, so the counts are checked against the same upserts and constraints the server uses.
// Needs the generated client (`npm run prisma:generate`).

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, test } = require('node:test')

const { PrismaClient } = require('../../../../generated/prisma/client.js')
const { insert, migrate, openDatabase } = require('../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../prisma-sqlite.cjs')
const { createLoader } = require('./tools/test-harness.cjs')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-usage-days-'))
const file = path.join(dir, 'usage.db')
const setup = migrate(openDatabase(file))
insert(setup, 'User', { id: 'owner', username: 'owner', email: 'owner@example.com', password: 'x' })
for (const id of ['novel-a', 'novel-b']) insert(setup, 'Novel', { id, title: id, ownerId: 'owner', createdAt: 1, updatedAt: 1 })
setup.close()

const prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, dir) })

after(async () => {
    await prisma.$disconnect()
    fs.rmSync(dir, { recursive: true, force: true })
})

let today = '2026-12-10'
const load = createLoader({
    mocks: {
        '@/lib/db': { getPrismaClient: () => prisma },
        '@/lib/server/manuscript-word-count': { getLocalDateKey: () => today },
    },
})
const { createUsageDaysExtension, recordModelRequest, recordToolCall, requestTokens } = load('lib/server/agent/usage-days.ts')

function usage({ input = 0, output = 0, cacheRead = 0, cacheWrite = 0, totalTokens = input + output + cacheRead + cacheWrite } = {}) {
    return { input, output, cacheRead, cacheWrite, totalTokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
}

function assistant(model, messageUsage, stopReason = 'stop') {
    return { role: 'assistant', content: [], api: 'openai-responses', provider: 'connection-1', model, usage: messageUsage, stopReason, timestamp: 0 }
}

const toolRows = (novelId) => prisma.agentToolUsageDay.findMany({
    where: { novelId },
    orderBy: [{ dateKey: 'asc' }, { toolName: 'asc' }],
    select: { dateKey: true, toolName: true, calls: true, errors: true },
})

const modelRows = (novelId) => prisma.agentModelUsageDay.findMany({
    where: { novelId },
    orderBy: [{ dateKey: 'asc' }, { modelId: 'asc' }],
    select: { dateKey: true, modelId: true, requests: true, inputTokens: true, cacheReadTokens: true, cacheWriteTokens: true, outputTokens: true },
})

/** The extension does not wait for its writes, so its tests wait for the rows instead. */
async function eventually(check) {
    const deadline = Date.now() + 2000
    for (;;) {
        try {
            return await check()
        } catch (error) {
            if (Date.now() > deadline) throw error
            await new Promise((resolve) => setTimeout(resolve, 10))
        }
    }
}

test('a request counts the tokens the provider reported; one that reported none is no request', () => {
    assert.deepEqual(requestTokens(usage({ input: 1200, cacheRead: 30_000, cacheWrite: 500, output: 800 })), {
        inputTokens: 1200,
        cacheReadTokens: 30_000,
        cacheWriteTokens: 500,
        outputTokens: 800,
    })
    // What a request that failed before the model answered reports.
    assert.equal(requestTokens(usage()), null)
    assert.equal(requestTokens(undefined), null)
    // A provider that reports only a total still answered.
    assert.deepEqual(requestTokens(usage({ totalTokens: 900 })), { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })
    // Integer columns: a fraction or a missing number must not fail the write.
    assert.deepEqual(requestTokens({ ...usage({ input: 10.6 }), output: undefined }), { inputTokens: 11, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })
})

test('tool calls that finish at the same moment are all counted, and novels and days stay apart', async () => {
    today = '2026-12-09'
    await recordToolCall('novel-a', 'read', false)
    today = '2026-12-10'
    await Promise.all([
        ...Array.from({ length: 20 }, () => recordToolCall('novel-a', 'edit_chapter_content', false)),
        ...Array.from({ length: 5 }, () => recordToolCall('novel-a', 'read', true)),
        recordToolCall('novel-b', 'edit_chapter_content', false),
    ])
    assert.deepEqual(await toolRows('novel-a'), [
        { dateKey: '2026-12-09', toolName: 'read', calls: 1, errors: 0 },
        { dateKey: '2026-12-10', toolName: 'edit_chapter_content', calls: 20, errors: 0 },
        { dateKey: '2026-12-10', toolName: 'read', calls: 5, errors: 5 },
    ])
    assert.deepEqual(await toolRows('novel-b'), [{ dateKey: '2026-12-10', toolName: 'edit_chapter_content', calls: 1, errors: 0 }])
})

test('model requests add up by model and day; a request that reported no usage is not counted', async () => {
    today = '2026-12-09'
    await recordModelRequest('novel-a', 'gpt-x', usage({ input: 1, output: 1 }))
    today = '2026-12-10'
    await Promise.all([
        ...Array.from({ length: 10 }, () => recordModelRequest('novel-a', 'gpt-x', usage({ input: 100, cacheRead: 2000, cacheWrite: 10, output: 50 }))),
        recordModelRequest('novel-a', 'gpt-x', usage()),
        recordModelRequest('novel-a', 'glm-5.3', usage({ input: 7, output: 3 })),
    ])
    assert.deepEqual(await modelRows('novel-a'), [
        { dateKey: '2026-12-09', modelId: 'gpt-x', requests: 1, inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1 },
        { dateKey: '2026-12-10', modelId: 'glm-5.3', requests: 1, inputTokens: 7, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 3 },
        { dateKey: '2026-12-10', modelId: 'gpt-x', requests: 10, inputTokens: 1000, cacheReadTokens: 20_000, cacheWriteTokens: 100, outputTokens: 500 },
    ])
})

test('the extension counts its session\'s tool calls, replies and compaction summaries for the session\'s novel, without making Pi wait', async () => {
    today = '2026-12-11'
    const handlers = {}
    createUsageDaysExtension('novel-b')({ on: (name, handler) => { handlers[name] = handler } })
    const ctx = { model: { id: 'gpt-x' } }
    const returned = [
        handlers.tool_execution_end({ type: 'tool_execution_end', toolCallId: 'call-1', toolName: 'read', result: {}, isError: false }, ctx),
        handlers.tool_execution_end({ type: 'tool_execution_end', toolCallId: 'call-2', toolName: 'read', result: {}, isError: true }, ctx),
        handlers.message_end({ type: 'message_end', message: { role: 'user', content: 'Go on.', timestamp: 0 } }, ctx),
        handlers.message_end({ type: 'message_end', message: assistant('gpt-x', usage({ input: 10, cacheRead: 90, output: 5 })) }, ctx),
        // Stopped by the author after some output: the tokens were still spent.
        handlers.message_end({ type: 'message_end', message: assistant('gpt-x', usage({ input: 3, output: 2 }), 'aborted') }, ctx),
        // Failed before the model answered.
        handlers.message_end({ type: 'message_end', message: assistant('gpt-x', usage(), 'error') }, ctx),
        handlers.session_compact({ type: 'session_compact', compactionEntry: { usage: usage({ input: 40_000, output: 900 }) }, fromExtension: true, reason: 'threshold', willRetry: false }, ctx),
    ]
    // Pi awaits what a handler returns; nothing is returned, so no tool call or turn waits for a write.
    assert.deepEqual(returned, returned.map(() => undefined))
    await eventually(async () => {
        assert.deepEqual(await toolRows('novel-b'), [
            { dateKey: '2026-12-10', toolName: 'edit_chapter_content', calls: 1, errors: 0 },
            { dateKey: '2026-12-11', toolName: 'read', calls: 2, errors: 1 },
        ])
        assert.deepEqual(await modelRows('novel-b'), [
            { dateKey: '2026-12-11', modelId: 'gpt-x', requests: 3, inputTokens: 40_013, cacheReadTokens: 90, cacheWriteTokens: 0, outputTokens: 907 },
        ])
    })
})

test('a count that cannot be written is logged instead of thrown, and a deleted novel takes its counts along', async (t) => {
    const logged = t.mock.method(console, 'error', () => {})
    await recordToolCall('missing-novel', 'read', false)
    await recordModelRequest('missing-novel', 'gpt-x', usage({ input: 1 }))
    assert.equal(logged.mock.callCount(), 2)
    assert.equal(await prisma.agentToolUsageDay.count({ where: { novelId: 'missing-novel' } }), 0)

    await prisma.novel.delete({ where: { id: 'novel-b' } })
    assert.deepEqual(await toolRows('novel-b'), [])
    assert.deepEqual(await modelRows('novel-b'), [])
    assert.equal((await toolRows('novel-a')).length, 3)
})
