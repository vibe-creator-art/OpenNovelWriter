// scripts/agent-session-stats.mjs: numbers from a small made-up session log, and the write-tool rule
// checked against the tool list in the source.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { defaultStateDir, isWriteTool } from './agent-session-stats.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(here, 'agent-session-stats.mjs')
const SRC = path.join(here, '..', 'src')
const AUTHOR_TEXT = 'Please write the opening of chapter three, a rainy night in the old town.'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-session-stats-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

const usage = (input, cacheRead, cacheWrite, output, cost) => ({
    input, cacheRead, cacheWrite, output, totalTokens: input + cacheRead + cacheWrite + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
})
const call = (id, name, args = {}) => ({ type: 'toolCall', id, name, arguments: args })

/** Writes one Pi session file and returns nothing; each entry gets an id chained to the one before. */
function writeSession(stateDir, sessionId, start, items) {
    const dir = path.join(stateDir, 'owner1', sessionId)
    fs.mkdirSync(dir, { recursive: true })
    let parentId = null
    let n = 0
    const lines = [{ type: 'session', version: 3, id: `pi-${sessionId}`, timestamp: start, cwd: '/w' }]
    for (const item of items) {
        const id = `e${n++}`
        const entry = item.type ? { ...item, id, parentId, timestamp: start } : { type: 'message', id, parentId, timestamp: start, message: { timestamp: 0, ...item } }
        lines.push(entry)
        parentId = id
    }
    fs.writeFileSync(path.join(dir, `${start.replace(/[:.]/g, '-')}_pi-${sessionId}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
}

const assistant = (content, u, stopReason = 'toolUse') => ({ role: 'assistant', content, api: 'x', provider: 'conn-1', model: 'model-a', usage: u, stopReason })
const result = (toolCallId, toolName, chars) => ({ role: 'toolResult', toolCallId, toolName, content: [{ type: 'text', text: 'x'.repeat(chars) }], isError: false })

function buildState(t) {
    const stateDir = tempDir(t)
    writeSession(stateDir, 'cmaaaa1111writes', '2026-12-01T10:00:00.000Z', [
        { type: 'model_change', provider: 'conn-1', modelId: 'model-a' },
        { role: 'system', content: '', sections: { preamble: 'p' }, toolsAdded: [] },
        { role: 'user', content: [{ type: 'text', text: `<workspace_index>\n[OpenNovelWriter] The workspace index.\n\n# 工作区索引\n</workspace_index>\n\n${AUTHOR_TEXT}` }] },
        assistant([{ type: 'thinking', thinking: 't' }, call('c1', 'bash', { command: 'ls -la novel' }), call('c2', 'read', { path: 'a.md' })], usage(1000, 0, 5000, 100, 0.01)),
        result('c1', 'bash', 500),
        result('c2', 'read', 2000),
        assistant([call('c3', 'bash', { command: 'cd novel && wc -l chapters/*.md' }), call('c4', 'grep', { pattern: 'p' }), call('c5', 'tool_search', { query: 'q' })], usage(200, 6000, 300, 50, 0.002)),
        result('c3', 'bash', 100),
        result('c4', 'grep', 300),
        result('c5', 'tool_search', 50),
        { role: 'system', content: '', toolsAdded: [{ name: 'create_chapter', description: 'd', parameters: {} }] },
        assistant([call('c6', 'find', { pattern: '*.md' }), call('c7', 'bash', { command: 'node scripts/count.js' }), call('c8', 'create_chapter', { title: 't' }), call('c9', 'read', {})], usage(4000, 2000, 4000, 80, 0.004)),
        result('c6', 'find', 10),
        result('c7', 'bash', 20),
        result('c8', 'create_chapter', 30),
        result('c9', 'read', 40),
        // A failed reply is stored with zero usage and is not a request.
        assistant([], usage(0, 0, 0, 0, 0), 'error'),
        { type: 'compaction', summary: 's', firstKeptEntryId: 'e0', tokensBefore: 1, usage: usage(3000, 0, 0, 500, 0.003) },
        assistant([{ type: 'text', text: 'Done.' }], usage(10, 12000, 0, 300, 0.001), 'stop'),
    ])
    writeSession(stateDir, 'cmbbbb2222nowrite', '2026-12-02T10:00:00.000Z', [
        { role: 'user', content: 'What happens in chapter one?' },
        assistant([call('d1', 'ls', {}), call('d2', 'update_plan', {}), call('d3', 'read', {})], usage(100, 0, 0, 10, 0.001)),
        result('d1', 'ls', 5),
        result('d2', 'update_plan', 5),
        result('d3', 'read', 5),
        assistant([{ type: 'text', text: 'It opens with a storm.' }], usage(50, 100, 0, 20, 0.001), 'stop'),
    ])
    return stateDir
}

const run = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
const runJson = (...args) => JSON.parse(run('--json', ...args))

test('counts requests, calls before the first write, tokens, peak context and tool_search cache use', (t) => {
    const stateDir = buildState(t)
    const { sessions, totals } = runJson('--state-dir', stateDir)
    assert.deepEqual(sessions.map((session) => session.id), ['cmaaaa1111writes', 'cmbbbb2222nowrite'])
    const [writes, noWrite] = sessions

    assert.equal(writes.requests, 4)
    assert.deepEqual(writes.models, ['model-a'])
    assert.deepEqual(writes.toolCalls, { bash: 3, read: 2, grep: 1, tool_search: 1, find: 1, create_chapter: 1 })
    assert.deepEqual(writes.beforeFirstWrite, {
        calls: ['ls', 'read', 'cd+wc', 'grep', 'tool_search', 'find', 'node'],
        exploring: 3,
        firstWrite: { tool: 'create_chapter', turn: 1 },
    })
    assert.equal(writes.toolResults.chars, 500 + 2000 + 100 + 300 + 50 + 10 + 20 + 30 + 40)
    assert.deepEqual(writes.toolResults.largest, [{ tool: 'read', chars: 2000 }, { tool: 'bash', chars: 500 }, { tool: 'grep', chars: 300 }])

    // The compaction's own model call is in the sums but is neither a request nor the peak.
    const { cost, ...tokens } = writes.tokens
    assert.deepEqual(tokens, { input: 1000 + 200 + 4000 + 10 + 3000, cacheRead: 6000 + 2000 + 12000, cacheWrite: 5000 + 300 + 4000, output: 100 + 50 + 80 + 300 + 500, peakContext: 12010, otherUsageRecords: 1 })
    assert.ok(Math.abs(cost - 0.02) < 1e-9)
    assert.deepEqual(writes.toolSearch, [{ before: { input: 200, cacheRead: 6000 }, after: { input: 4000, cacheRead: 2000 } }])

    // No write: every call up to the final answer, and update_plan is not a write.
    assert.deepEqual(noWrite.beforeFirstWrite, { calls: ['ls', 'update_plan', 'read'], exploring: 1, firstWrite: null })
    assert.equal(noWrite.requests, 2)

    assert.equal(totals.sessions, 2)
    assert.equal(totals.requests, 6)
    assert.equal(totals.toolCalls, 12)
    assert.equal(totals.beforeFirstWrite, 10)
    assert.equal(totals.exploring, 4)
    assert.equal(totals.peakContext, 12010)
})

test('filters by session prefix, date and count', (t) => {
    const stateDir = buildState(t)
    assert.deepEqual(runJson('--state-dir', stateDir, '--session', 'cmbb').sessions.map((session) => session.id), ['cmbbbb2222nowrite'])
    assert.deepEqual(runJson('--state-dir', stateDir, '--last', '1').sessions.map((session) => session.id), ['cmbbbb2222nowrite'])
    assert.deepEqual(runJson('--state-dir', stateDir, '--since', '2026-12-03').sessions, [])
})

test('--no-excerpt leaves the author text out of the table and the JSON', (t) => {
    const stateDir = buildState(t)
    const excerpt = AUTHOR_TEXT.slice(0, 30)
    const table = run('--state-dir', stateDir)
    assert.ok(table.includes(JSON.stringify(excerpt)))
    assert.ok(!table.includes(AUTHOR_TEXT.slice(0, 31)))
    assert.match(table, /^Total: 2 sessions, 6 requests, 12 tool calls, 10 before first write \(4 exploring\)/m)
    assert.equal(runJson('--state-dir', stateDir).sessions[0].excerpt, excerpt)

    const bare = run('--state-dir', stateDir, '--no-excerpt')
    assert.ok(!bare.includes(excerpt.slice(0, 10)))
    assert.ok(!bare.includes('chapter one'))
    assert.ok(runJson('--state-dir', stateDir, '--no-excerpt').sessions.every((session) => !('excerpt' in session)))
})

/** Tool names written as `name: 'x'` or `X_TOOL = 'x'` in the server Agent sources. */
function declaredToolNames(dir) {
    const names = new Set()
    for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
        const text = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8')
        for (const match of text.matchAll(/(?:\bname: |_TOOL = )'([a-z][a-z0-9_]*)'/g)) names.add(match[1])
    }
    return names
}

test('the write-tool rule agrees with ONW_WRITE_TOOL_NAMES in the source', () => {
    const source = fs.readFileSync(path.join(SRC, 'lib', 'agent-tools.ts'), 'utf8')
    const literal = /ONW_WRITE_TOOL_NAMES\b[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/.exec(source)
    assert.ok(literal, 'ONW_WRITE_TOOL_NAMES was not found as a Set literal in src/lib/agent-tools.ts')
    const listed = new Set([...literal[1].matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]))
    assert.ok(listed.size > 10)

    for (const name of listed) assert.ok(isWriteTool(name), `${name} is a write tool in the source but not to the script`)
    const declared = declaredToolNames(path.join(SRC, 'lib', 'server', 'agent'))
    assert.ok(declared.has('update_plan') && declared.has('query_story_state'), 'the scan of tool names found too little')
    for (const name of declared) {
        if (isWriteTool(name)) assert.ok(listed.has(name), `the script counts ${name} as a write tool, but it is not in ONW_WRITE_TOOL_NAMES`)
    }
    for (const name of ['write', 'edit']) assert.ok(isWriteTool(name))
    for (const name of ['read', 'bash', 'grep', 'ls', 'find', 'tool_search', 'update_plan']) assert.ok(!isWriteTool(name), name)
})

test('the default state folder is the one ONW uses', (t) => {
    const require = createRequire(import.meta.url)
    const { getOpenNovelWriterDataDir } = require('../src/lib/server/data-dir.cjs')
    const saved = process.env.OPENNOVELWRITER_DATA_DIR
    t.after(() => {
        if (saved === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = saved
    })
    delete process.env.OPENNOVELWRITER_DATA_DIR
    assert.equal(defaultStateDir(), path.join(getOpenNovelWriterDataDir(), 'agent', 'state'))
    process.env.OPENNOVELWRITER_DATA_DIR = '  /some/data  '
    assert.equal(defaultStateDir(), path.join('/some/data', 'agent', 'state'))
    assert.equal(defaultStateDir(), path.join(getOpenNovelWriterDataDir(), 'agent', 'state'))
})
