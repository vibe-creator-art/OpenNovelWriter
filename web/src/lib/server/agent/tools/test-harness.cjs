/* eslint-disable @typescript-eslint/no-require-imports */
// Loads ONW agent tool modules for node:test without a database or the Next.js bundler.
// TypeScript files are transpiled on the fly; `@/` imports come from `mocks`, from `real`
// (loaded through jiti), or otherwise become stubs that throw when called.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const ts = require('typescript')
const { createJiti } = require('jiti')

const src = path.resolve(__dirname, '../../../..')
const jiti = createJiti(__filename, { alias: { '@': src } })

/** Pure modules the tools may use as they are. */
const DEFAULT_REAL = ['@/lib/agent-tools', '@/lib/server/llm-conversation', '@/lib/server/chapter-excerpt', '@/lib/short-id.cjs', '@/lib/continuation-inputs', '@/lib/prompt-inputs', '@/lib/model-refs', '@/lib/model-purposes', '@/lib/server/chapter-write-lock', '@/lib/story-state-model', '@/lib/server/story-state-coverage', '@/lib/server/novel-workspace-projection.cjs']

const SHORT_ID_SOURCE = '@/lib/server/novel-short-ids'

/** In place of tools/ids.ts: tools are tested with the full ids they work with. ids.test.cjs covers the conversion. */
const FULL_IDS_ONLY = {
    resolveIdArguments: async (_novelId, args) => args,
    resolveIdItems: async (_novelId, items) => items.map((item) => ({ item })),
    loadShortIds: async () => new Map(),
    createIdShortener: () => ({ text: async (text) => text, json: async (payload) => JSON.stringify(payload) }),
    lengthWithShortIds: (payload) => (typeof payload === 'string' ? payload : JSON.stringify(payload)).length,
}

function stubModule(name) {
    return new Proxy({}, {
        get(_target, key) {
            if (key === '__esModule') return true
            if (key === 'then') return undefined
            return function notMocked() {
                throw new Error(`${name}.${String(key)} is not mocked`)
            }
        },
    })
}

function createLoader({ mocks = {}, real = [] } = {}) {
    const realModules = new Set([...DEFAULT_REAL, ...real])
    const convertsIds = realModules.has(SHORT_ID_SOURCE) || Object.hasOwn(mocks, SHORT_ID_SOURCE)
    const idsModule = path.join(__dirname, 'ids.ts')
    const cache = new Map()

    function load(file) {
        if (cache.has(file)) return cache.get(file).exports
        const source = fs.readFileSync(file, 'utf8').replace(/import\.meta\.url/g, JSON.stringify(pathToFileURL(file).href))
        const code = ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
        }).outputText
        const module = { exports: {} }
        cache.set(file, module)
        const nodeRequire = createRequire(file)
        const localRequire = (name) => {
            if (Object.hasOwn(mocks, name)) return mocks[name]
            // Pi's package is ESM-only (no require entry); tools reach it only through mocks.
            if (name === '@earendil-works/pi-coding-agent') return stubModule(name)
            if (!convertsIds && name === '@/lib/server/agent/tools/ids') return FULL_IDS_ONLY
            if (name.startsWith('@/')) return realModules.has(name) ? jiti(name) : stubModule(name)
            if (name.startsWith('.')) {
                const base = path.resolve(path.dirname(file), name)
                if (!convertsIds && `${base}.ts` === idsModule) return FULL_IDS_ONLY
                for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
                    if (fs.existsSync(candidate)) return load(candidate)
                }
            }
            return nodeRequire(name)
        }
        new Function('require', 'module', 'exports', code)(localRequire, module, module.exports)
        return module.exports
    }

    return (relativePath) => load(path.join(src, relativePath))
}

/** A temporary session workspace with an artifacts/ directory, removed after the test. */
function createSessionWorkspace(t) {
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-agent-tools-')))
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
    fs.mkdirSync(path.join(cwd, 'artifacts'))
    return {
        cwd,
        artifacts: path.join(cwd, 'artifacts'),
        context: { ownerId: 'owner', novelId: 'novel', sessionId: 'session', cwd },
    }
}

/**
 * Build Pi tool definitions from tool specs and call them the way Pi does. `call` returns the
 * parsed JSON result; `fail` expects the tool to throw and returns the message.
 */
function createToolRunner(load, context, createSpecs) {
    const contextModule = load('lib/server/agent/tools/context.ts')
    const specs = createSpecs(context)
    const tools = new Map(specs.map((spec) => [spec.name, contextModule.defineOnwTool(context, spec)]))
    const tool = (name) => {
        const found = tools.get(name)
        if (!found) throw new Error(`Unknown tool ${name}`)
        return found
    }
    return {
        specs,
        tool,
        async call(name, args, signal) {
            const result = await tool(name).execute('call', args, signal, undefined, undefined)
            return JSON.parse(result.content[0].text)
        },
        /** Like `call`, plus what the interface is given to draw the call with (null when it gets the result itself). */
        async callWithDisplay(name, args) {
            const result = await tool(name).execute('call', args, undefined, undefined, undefined)
            const displayText = result.details?.displayText
            return { result: JSON.parse(result.content[0].text), display: displayText === undefined ? null : JSON.parse(displayText) }
        },
        async fail(name, args) {
            try {
                await tool(name).execute('call', args, undefined, undefined, undefined)
            } catch (error) {
                return error.message
            }
            throw new Error(`${name} should have failed`)
        },
    }
}

/** A table of plain rows with the handful of Prisma calls the manuscript code makes. Relation filters are not applied. */
function table(rows, prefix) {
    let nextId = rows.length + 1
    const flatten = (where = {}) => Object.assign({}, ...Object.entries(where).map(([key, value]) =>
        value && typeof value === 'object' && key.includes('_') ? value : { [key]: value }
    ))
    const matches = (row, where) => Object.entries(flatten(where)).every(([key, value]) => {
        // Every row of these tables belongs to the one novel and its owner.
        if (key === 'chapter' || key === 'novel') return true
        if (value && typeof value === 'object') {
            if ('gte' in value) return row[key] >= value.gte
            if ('gt' in value) return row[key] > value.gt
            if ('in' in value) return value.in.includes(row[key])
            throw new Error(`Unsupported filter on ${key}`)
        }
        return row[key] === value
    })
    const apply = (row, data) => {
        for (const [key, value] of Object.entries(data)) {
            row[key] = value && typeof value === 'object' && 'increment' in value ? row[key] + value.increment : value
        }
        return row
    }
    const sorted = (list, orderBy) => {
        if (!orderBy) return list
        const keys = [orderBy].flat().map((entry) => Object.entries(entry)[0])
        const compare = (left, right) => typeof left === 'number' || left instanceof Date ? left - right : String(left).localeCompare(String(right))
        return [...list].sort((left, right) => keys.reduce((result, [key, direction]) => result || compare(left[key], right[key]) * (direction === 'desc' ? -1 : 1), 0))
    }
    const find = ({ where, orderBy } = {}) => sorted(rows.filter((row) => matches(row, where)), orderBy)
    return {
        rows,
        // Lists return the selected columns only, as Prisma does; relations are left to the caller.
        findMany: async (query) => find(query).map((row) => query?.select
            ? Object.fromEntries(Object.keys(query.select).filter((key) => query.select[key] === true).map((key) => [key, row[key]]))
            : { ...row }),
        findFirst: async (query) => find(query)[0] ?? null,
        findUnique: async (query) => find(query)[0] ?? null,
        create: async ({ data }) => {
            const row = { id: `${prefix}-${nextId++}`, ...data }
            rows.push(row)
            return { ...row }
        },
        update: async ({ where, data }) => ({ ...apply(find({ where })[0], data) }),
        updateMany: async ({ where, data }) => ({ count: find({ where }).map((row) => apply(row, data)).length }),
        count: async (query) => find(query).length,
        delete: async ({ where }) => rows.splice(rows.indexOf(find({ where })[0]), 1)[0],
    }
}

module.exports = { src, jiti, createLoader, createSessionWorkspace, createToolRunner, table }
