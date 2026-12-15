#!/usr/bin/env node
/**
 * Numbers for each Agent session, read from its Pi session logs, so a change to the Agent's prompts or
 * tools can be measured before and after: how many tool calls the model spends before its first write,
 * how many of those only look around, and what the session cost in requests and tokens.
 *
 * Logs are DATA/agent/state/<ownerId>/<sessionId>/*.jsonl (Pi's session format, see
 * node_modules/@earendil-works/pi-coding-agent/docs/session-format.md). Only reads them. Prints numbers
 * and tool names: never tool arguments past the first command word, never tool results, and of the
 * author's text only the first 30 characters of the session's first message.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = 'Usage: node scripts/agent-session-stats.mjs [--state-dir <path>] [--since YYYY-MM-DD] [--session <id or prefix>] [--last N] [--json] [--no-excerpt]'

const EXCERPT_LENGTH = 30
const SHORT_ID_LENGTH = 10
const TOOL_SEARCH = 'tool_search'
/** The workspace index ONW puts at the head of an author message (workspace-index-attachment.ts): not the author's words. */
const WORKSPACE_INDEX = /^<workspace_index>\n[\s\S]*?\n<\/workspace_index>\s*/

/**
 * The prefixes NOVEL_WRITE_NAME in src/lib/server/agent/tools/tools.test.cjs ties to ONW_WRITE_TOOL_NAMES
 * (src/lib/agent-tools.ts): every ONW tool named this way must be in the set and every member named this
 * way, so a new write tool is counted without touching this file. A prefix also counts tools renamed since
 * an old log was written, such as edit_scene_content. agent-session-stats.test.mjs checks the set against it.
 */
const WRITE_PREFIX = /^(create|update|edit|delete|upsert|add|merge|sync|assert|retract|set|upload)_/
/** Tools outside ONW's novel tools that only look like writes by name. */
const NOT_WRITES = new Set(['update_plan'])
/** Pi's own tools that change files in the workspace. */
const PI_WRITES = new Set(['write', 'edit'])

const EXPLORING_TOOLS = new Set(['ls', 'find'])
const EXPLORING_COMMANDS = new Set(['ls', 'wc', 'head', 'tail', 'cat', 'find', 'tree', 'du', 'stat'])

export function isWriteTool(name) {
    return PI_WRITES.has(name) || (WRITE_PREFIX.test(name) && !NOT_WRITES.has(name))
}

/** DATA/agent/state, found the way src/lib/server/data-dir.cjs finds DATA (it cannot be imported from here). */
export function defaultStateDir() {
    const override = process.env.OPENNOVELWRITER_DATA_DIR
    let dataDir
    if (override && override.trim()) dataDir = override.trim()
    else if (process.platform === 'win32') dataDir = path.join(process.env.APPDATA || os.homedir(), 'OpenNovelWriter')
    else if (process.platform === 'darwin') dataDir = path.join(os.homedir(), 'Library', 'Application Support', 'OpenNovelWriter')
    else dataDir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opennovelwriter')
    return path.join(dataDir, 'agent', 'state')
}

/** First word of a shell command, without leading variable assignments or a path. */
function commandWord(segment) {
    const words = segment.trim().replace(/^[({\s]+/, '').split(/\s+/)
    while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift()
    return path.basename(words[0] || '')
}

/** A short label for a tool call, and whether it only looks around. The command itself is not kept. */
function describeCall(name, args) {
    if (name !== 'bash') return { label: name, exploring: EXPLORING_TOOLS.has(name) }
    const segments = String(args?.command ?? '').split(/&&|\|\||[;|\n]/)
    const first = commandWord(segments[0])
    if (first === 'cd' && segments.length > 1) {
        const next = commandWord(segments[1])
        return { label: `cd+${next}`, exploring: EXPLORING_COMMANDS.has(next) }
    }
    return { label: first || 'bash', exploring: EXPLORING_COMMANDS.has(first) }
}

function textOf(content) {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return ''
    return content.filter((block) => block?.type === 'text').map((block) => block.text ?? '').join('\n')
}

/** Error and aborted replies are stored with all-zero usage: no tokens were spent, so they are not requests. */
function spent(usage) {
    return Boolean(usage) && (usage.input || 0) + (usage.output || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0) > 0
}

/** Entries of one ONW session, from all its Pi files, oldest first (file names start with a timestamp). */
function readEntries(dir) {
    const entries = []
    for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.jsonl')).sort()) {
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
            if (!line.trim()) continue
            try {
                entries.push(JSON.parse(line))
            } catch {
                // A line cut short while Pi was writing it.
            }
        }
    }
    return entries
}

export function analyseSession(id, entries, { excerpt = true } = {}) {
    const session = {
        id,
        start: null,
        models: [],
        requests: 0,
        toolCalls: {},
        beforeFirstWrite: { calls: [], exploring: 0, firstWrite: null },
        toolResults: { chars: 0, images: 0, largest: [] },
        tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, peakContext: 0, cost: null, otherUsageRecords: 0 },
        toolSearch: [],
    }
    let firstText = null
    let turn = 0
    let pending = []
    const results = []

    const addUsage = (usage) => {
        const tokens = session.tokens
        tokens.input += usage.input || 0
        tokens.cacheRead += usage.cacheRead || 0
        tokens.cacheWrite += usage.cacheWrite || 0
        tokens.output += usage.output || 0
        if (typeof usage.cost?.total === 'number') tokens.cost = (tokens.cost ?? 0) + usage.cost.total
    }
    // Compaction summaries, cache warming and nested model work inside a tool are paid for too, but are
    // not requests of the session's own model loop, so they count in the sums and not in requests or peak.
    const addOtherUsage = (usage) => {
        if (!spent(usage)) return
        addUsage(usage)
        session.tokens.otherUsageRecords++
    }

    for (const entry of entries) {
        if (entry.type === 'session') {
            session.start ??= entry.timestamp ?? null
            continue
        }
        if (entry.type !== 'message') {
            if (entry.usage) addOtherUsage(entry.usage)
            continue
        }
        const message = entry.message ?? {}
        if (message.role === 'user') {
            turn++
            firstText ??= textOf(message.content).replace(WORKSPACE_INDEX, '')
        } else if (message.role === 'toolResult') {
            let chars = 0
            for (const block of Array.isArray(message.content) ? message.content : []) {
                if (block?.type === 'text') chars += (block.text ?? '').length
                else if (block?.type === 'image') session.toolResults.images++
            }
            session.toolResults.chars += chars
            results.push({ tool: message.toolName ?? '?', chars })
            if (message.usage) addOtherUsage(message.usage)
        } else if (message.role === 'assistant') {
            const usage = message.usage
            if (spent(usage)) {
                session.requests++
                addUsage(usage)
                const context = (usage.input || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0)
                session.tokens.peakContext = Math.max(session.tokens.peakContext, context)
                if (message.model && !session.models.includes(message.model)) session.models.push(message.model)
                for (const search of pending) search.after = { input: usage.input || 0, cacheRead: usage.cacheRead || 0 }
                pending = []
            }
            for (const block of Array.isArray(message.content) ? message.content : []) {
                if (block?.type !== 'toolCall') continue
                const name = block.name ?? '?'
                session.toolCalls[name] = (session.toolCalls[name] ?? 0) + 1
                const before = session.beforeFirstWrite
                if (!before.firstWrite) {
                    if (isWriteTool(name)) {
                        before.firstWrite = { tool: name, turn }
                    } else {
                        const call = describeCall(name, block.arguments)
                        before.calls.push(call.label)
                        if (call.exploring) before.exploring++
                    }
                }
                if (name === TOOL_SEARCH) {
                    // The request that asked for the tools, and the first one sent with them loaded.
                    const search = { before: { input: usage?.input || 0, cacheRead: usage?.cacheRead || 0 }, after: null }
                    session.toolSearch.push(search)
                    pending.push(search)
                }
            }
        }
    }

    session.toolResults.largest = results.sort((a, b) => b.chars - a.chars).slice(0, 3)
    if (excerpt) session.excerpt = Array.from((firstText ?? '').replace(/\s+/g, ' ').trim()).slice(0, EXCERPT_LENGTH).join('')
    return session
}

/** Every ONW session under the state folder: <ownerId>/<sessionId>/ with at least one Pi file. */
function listSessionDirs(stateDir) {
    const dirs = []
    const subdirs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    for (const owner of subdirs(stateDir)) {
        for (const id of subdirs(path.join(stateDir, owner))) {
            const dir = path.join(stateDir, owner, id)
            if (fs.readdirSync(dir).some((file) => file.endsWith('.jsonl'))) dirs.push({ id, dir })
        }
    }
    return dirs
}

export function summarise(stateDir, { since, session: prefix, last, excerpt = true } = {}) {
    const sinceTime = since ? new Date(`${since}T00:00:00`).getTime() : null
    let sessions = listSessionDirs(stateDir)
        .filter(({ id }) => !prefix || id.startsWith(prefix))
        .map(({ id, dir }) => analyseSession(id, readEntries(dir), { excerpt }))
        .filter((session) => sinceTime === null || Date.parse(session.start ?? '') >= sinceTime)
        .sort((a, b) => String(a.start).localeCompare(String(b.start)))
    if (last) sessions = sessions.slice(-last)

    const totals = { sessions: sessions.length, requests: 0, toolCalls: 0, beforeFirstWrite: 0, exploring: 0, toolResultChars: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, peakContext: 0, cost: null }
    for (const session of sessions) {
        totals.requests += session.requests
        totals.toolCalls += Object.values(session.toolCalls).reduce((sum, count) => sum + count, 0)
        totals.beforeFirstWrite += session.beforeFirstWrite.calls.length
        totals.exploring += session.beforeFirstWrite.exploring
        totals.toolResultChars += session.toolResults.chars
        for (const key of ['input', 'cacheRead', 'cacheWrite', 'output']) totals[key] += session.tokens[key]
        totals.peakContext = Math.max(totals.peakContext, session.tokens.peakContext)
        if (session.tokens.cost !== null) totals.cost = (totals.cost ?? 0) + session.tokens.cost
    }
    return { stateDir, sessions, totals }
}

const num = (value) => value.toLocaleString('en-US')
const money = (value) => (value === null ? '-' : `$${value.toFixed(4)}`)

function localTime(iso) {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return '?'
    const pad = (value) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `grep grep grep read` reads as `grep×3 read`. */
function runs(labels) {
    const out = []
    for (const label of labels) {
        const lastRun = out[out.length - 1]
        if (lastRun?.label === label) lastRun.count++
        else out.push({ label, count: 1 })
    }
    return out.map(({ label, count }) => (count > 1 ? `${label}×${count}` : label)).join(', ')
}

export function formatTable({ sessions, totals }) {
    const lines = []
    for (const session of sessions) {
        const head = [session.id.slice(0, SHORT_ID_LENGTH), localTime(session.start), session.models.join(', ') || '-']
        if (session.excerpt !== undefined) head.push(JSON.stringify(session.excerpt))
        lines.push(head.join('  '))
        const calls = Object.entries(session.toolCalls).sort((a, b) => b[1] - a[1])
        const callCount = calls.reduce((sum, [, count]) => sum + count, 0)
        const before = session.beforeFirstWrite
        const until = before.firstWrite ? `until ${before.firstWrite.tool} (turn ${before.firstWrite.turn})` : 'no write'
        const tokens = session.tokens
        const other = tokens.otherUsageRecords ? `  (+${tokens.otherUsageRecords} other usage records)` : ''
        const rows = [
            ['requests', num(session.requests)],
            ['tool calls', [num(callCount), ...calls.map(([name, count]) => `${name} ${count}`)].join(', ').replace(', ', '  ')],
            ['before write', `${before.calls.length} (${before.exploring} exploring) ${until}: ${runs(before.calls) || '-'}`],
            ['tool results', `${num(session.toolResults.chars)} chars${session.toolResults.images ? `, ${session.toolResults.images} images` : ''}; largest ${session.toolResults.largest.map((result) => `${result.tool} ${num(result.chars)}`).join(', ') || '-'}`],
            ['tokens', `input ${num(tokens.input)}  cache read ${num(tokens.cacheRead)}  cache write ${num(tokens.cacheWrite)}  output ${num(tokens.output)}  peak ${num(tokens.peakContext)}  cost ${money(tokens.cost)}${other}`],
        ]
        session.toolSearch.forEach((search, index) => {
            const after = search.after ? `input ${num(search.after.input)} / cache read ${num(search.after.cacheRead)}` : 'none'
            rows.push([`tool_search #${index + 1}`, `before input ${num(search.before.input)} / cache read ${num(search.before.cacheRead)} -> after ${after}`])
        })
        for (const [key, value] of rows) lines.push(`  ${key.padEnd(16)}${value}`)
        lines.push('')
    }
    lines.push(`Total: ${totals.sessions} sessions, ${num(totals.requests)} requests, ${num(totals.toolCalls)} tool calls, ${num(totals.beforeFirstWrite)} before first write (${num(totals.exploring)} exploring), tool results ${num(totals.toolResultChars)} chars, input ${num(totals.input)}, cache read ${num(totals.cacheRead)}, cache write ${num(totals.cacheWrite)}, output ${num(totals.output)}, peak ${num(totals.peakContext)}, cost ${money(totals.cost)}`)
    return lines.join('\n')
}

function main() {
    let values
    try {
        ({ values } = parseArgs({
            options: {
                'state-dir': { type: 'string' },
                since: { type: 'string' },
                session: { type: 'string' },
                last: { type: 'string' },
                json: { type: 'boolean' },
                'no-excerpt': { type: 'boolean' },
            },
        }))
        if (values.since && !/^\d{4}-\d{2}-\d{2}$/.test(values.since)) throw new Error('--since takes a date as YYYY-MM-DD.')
        if (values.last !== undefined && !/^[1-9]\d*$/.test(values.last)) throw new Error('--last takes a positive whole number.')
    } catch (error) {
        console.error(`${error.message}\n${USAGE}`)
        process.exit(1)
    }
    const stateDir = values['state-dir'] ?? defaultStateDir()
    if (!fs.existsSync(stateDir)) {
        console.error(`No Agent state folder at ${stateDir}\n${USAGE}`)
        process.exit(1)
    }
    const report = summarise(stateDir, {
        since: values.since,
        session: values.session,
        last: values.last ? Number(values.last) : undefined,
        excerpt: !values['no-excerpt'],
    })
    console.log(values.json ? JSON.stringify(report, null, 2) : formatTable(report))
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main()
