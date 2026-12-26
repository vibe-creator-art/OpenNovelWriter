/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const { createLoader, createSessionWorkspace } = require('../agent/tools/test-harness.cjs')

const URL_LOCAL = 'http://127.0.0.1:3000/api/mcp'
const TOKEN = 'token-of-the-book'

const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

/** The handler with a few made-up tools in place of ONW's, and a client that calls it without a network. */
async function setup(t, tools = []) {
    const { cwd } = createSessionWorkspace(t)
    const seen = { contexts: [], counted: [], where: null, refreshed: [] }
    // validateToolArguments is Pi's own; the package has no entry for require().
    const pi = await import('@earendil-works/pi-ai')
    const contextModule = createLoader({ mocks: { '@/lib/server/agent-session-workspace': {} } })('lib/server/agent/tools/context.ts')
    const { handleExternalMcpRequest } = createLoader({
        real: ['@/lib/server/external-workspace/local-request'],
        mocks: {
            '@earendil-works/pi-ai': pi,
            '@/lib/server/agent/tools/context': contextModule,
            '@/lib/server/agent/tools': { createOnwToolSpecs: (context) => { seen.contexts.push(context); return tools } },
            './workspace': {
                refreshWorkspace: async (novelId) => { seen.refreshed.push(['folder', novelId]) },
                refreshWorkspaceIndex: async (novelId) => { seen.refreshed.push(['index', novelId]) },
                countExternalWrite: async (novelId) => { seen.refreshed.push(['pages', novelId]) },
            },
            '@/lib/server/agent/usage-days': { recordToolCall: async (...call) => { seen.counted.push(call) } },
            '@/lib/db': { getPrismaClient: () => ({ externalWorkspace: { findFirst: async ({ where }) => {
                seen.where = where
                return where.token === TOKEN ? { path: cwd, novel: { id: 'novel', ownerId: 'owner' } } : null
            } } }) },
        },
    })('lib/server/external-workspace/mcp.ts')
    const send = (init = {}, headers = {}) => handleExternalMcpRequest(new Request(URL_LOCAL, {
        method: 'POST',
        body: '{}',
        ...init,
        headers: { host: '127.0.0.1:3000', authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    }))
    async function connect() {
        const client = new Client({ name: 'test', version: '1' })
        await client.connect(new StreamableHTTPClientTransport(new URL(URL_LOCAL), {
            requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
            fetch: (url, init) => {
                if (init.method === 'GET') return Promise.resolve(new Response(null, { status: 405 }))
                const headers = new Headers(init.headers)
                headers.set('host', '127.0.0.1:3000')
                return handleExternalMcpRequest(new Request(url, { ...init, headers }))
            },
        }))
        t.after(() => client.close())
        return client
    }
    return { cwd, seen, send, connect }
}

const tool = (name, over = {}) => ({ name, description: `About ${name}.`, parameters: schema({}), run: async () => ({ ok: true }), ...over })

test('a client sees the open tools of the token\'s novel, and nothing else', async (t) => {
    const f = await setup(t, [
        tool('get_writing_context', { direct: true, readOnly: true }),
        tool('delete_term', { keywords: '删除词条', destructive: true }),
        tool('run_llm'),
    ])
    const client = await f.connect()
    const { tools } = await client.listTools()
    assert.deepEqual(tools, [
        { name: 'get_writing_context', description: 'About get_writing_context.', inputSchema: schema({}), annotations: { readOnlyHint: true, openWorldHint: false }, _meta: { 'anthropic/alwaysLoad': true } },
        { name: 'delete_term', description: 'About delete_term.\n\n关键词：删除词条', inputSchema: schema({}), annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
    ])
    assert.ok(client.getInstructions().length <= 4096)
    assert.match(client.getInstructions().slice(0, 512), /novel\/.*read-only.*through these tools/)
    assert.deepEqual(f.seen.contexts.at(-1), { ownerId: 'owner', novelId: 'novel', sessionId: null, cwd: f.cwd })
    assert.deepEqual(f.seen.where.novel, { owner: { isActive: true } })

    const closed = await client.callTool({ name: 'run_llm', arguments: {} })
    assert.equal(closed.isError, true)
    assert.match(closed.content[0].text, /no tool named run_llm/)
    assert.deepEqual(f.seen.counted, [])
})

test('arguments are checked before a tool runs, and a failure is something the model can read', async (t) => {
    const got = []
    const f = await setup(t, [
        tool('update_act_title', { parameters: schema({ actNumber: { type: 'integer' }, title: { type: 'string' } }, ['actNumber', 'title']), run: async (args) => { got.push(args); return { ok: true, act: args.actNumber } } }),
        tool('delete_act', { run: async () => { throw new Error('Act 9 was not found.') } }),
    ])
    const client = await f.connect()
    const good = await client.callTool({ name: 'update_act_title', arguments: { actNumber: '2', title: '风起' } })
    assert.deepEqual(good, { content: [{ type: 'text', text: '{"ok":true,"act":2}' }] })
    const bad = await client.callTool({ name: 'update_act_title', arguments: { title: '风起' } })
    assert.equal(bad.isError, true)
    assert.match(bad.content[0].text, /actNumber/)
    assert.deepEqual(got, [{ actNumber: 2, title: '风起' }])
    const failed = await client.callTool({ name: 'delete_act', arguments: {} })
    assert.deepEqual(failed, { content: [{ type: 'text', text: 'Act 9 was not found.' }], isError: true })
    // Counted here, once each, for the novel's review page.
    assert.deepEqual(f.seen.counted, [['novel', 'update_act_title', false], ['novel', 'update_act_title', true], ['novel', 'delete_act', true]])
})

test('tools that change the novel run one at a time, also after one fails; reading does not wait', async (t) => {
    const log = []
    const gates = []
    const write = (name, fails) => tool(name, { run: async () => {
        log.push(`${name} starts`)
        await new Promise((resolve) => gates.push(resolve))
        log.push(`${name} ends`)
        if (fails) throw new Error('No.')
        return { ok: true }
    } })
    const f = await setup(t, [write('create_act', true), write('create_chapter', false), tool('search_content', { readOnly: true, run: async () => { log.push('read'); return {} } })])
    const client = await f.connect()
    const until = async (done) => { while (!done()) await new Promise((resolve) => setImmediate(resolve)) }
    const first = client.callTool({ name: 'create_act', arguments: {} })
    await until(() => gates.length === 1)
    const second = client.callTool({ name: 'create_chapter', arguments: {} })
    await client.callTool({ name: 'search_content', arguments: {} })
    assert.deepEqual(log, ['create_act starts', 'read'])
    gates[0]()
    assert.equal((await first).isError, true)
    await until(() => gates.length === 2)
    gates[1]()
    assert.equal((await second).isError, undefined)
    assert.deepEqual(log, ['create_act starts', 'read', 'create_act ends', 'create_chapter starts', 'create_chapter ends'])
})

test('without the token of a workspace, or from elsewhere, nothing is answered', async (t) => {
    const f = await setup(t, [tool('create_act')])
    for (const authorization of ['', 'Bearer ', 'Bearer other', `Basic ${TOKEN}`, TOKEN]) assert.equal((await f.send({}, { authorization })).status, 401, authorization)
    assert.equal((await f.send({}, { origin: 'https://example.com' })).status, 403)
    assert.equal((await f.send({}, { host: 'onw.example.com' })).status, 403)
    assert.equal((await f.send({}, { 'x-forwarded-for': '203.0.113.7' })).status, 403)
    assert.deepEqual(f.seen.contexts, [])
})

test('the folder is brought up to date when a client connects; index.md and open pages before the answer to a change', async (t) => {
    const f = await setup(t, [
        tool('search_content', { readOnly: true }),
        tool('create_act', { run: async () => { f.seen.refreshed.push('created'); return { ok: true } } }),
        tool('delete_act', { run: async () => { throw new Error('No.') } }),
    ])
    const client = await f.connect()
    assert.deepEqual(f.seen.refreshed, [['folder', 'novel']])
    for (const name of ['search_content', 'create_act', 'delete_act']) await client.callTool({ name, arguments: {} })
    // A tool that fails may have changed a part.
    assert.deepEqual(f.seen.refreshed.slice(1), ['created', ['index', 'novel'], ['pages', 'novel'], ['pages', 'novel']])
})
