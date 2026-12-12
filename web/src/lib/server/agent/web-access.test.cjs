/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader } = require('./tools/test-harness.cjs')

test('web-search.json turns off server-side pages, browsers and clones, and routes search ChatGPT -> DeepSeek -> Exa', async (t) => {
    const config = createLoader()('lib/server/agent/web-search-config.ts')
    const plain = config.buildWebSearchConfig({})
    assert.equal(plain.toolExposure, 'deferred')
    assert.equal(plain.toolActivation, 'none')
    assert.equal(plain.workflow, 'none')
    assert.deepEqual(Object.values(plain.commands), [{ enabled: false }, { enabled: false }, { enabled: false }, { enabled: false }])
    assert.equal(plain.autoOpenBrowser, false)
    assert.equal(plain.allowBrowserCookies, false)
    assert.deepEqual(plain.githubClone, { enabled: false })
    assert.deepEqual(plain.fetch.allowedModes, ['readable', 'raw'])
    assert.deepEqual(plain.openaiSearchProviders, ['openai-codex'])
    assert.deepEqual(plain.searchRouting.providers, ['openai', 'deepseek', 'exa'])
    assert.equal('deepseekApiKey' in plain, false, 'an unset key is left out, so DeepSeek is skipped instead of failing')

    const withKey = config.buildWebSearchConfig({ ONW_DEEPSEEK_SEARCH_KEY: 'set' })
    assert.equal(withKey.deepseekApiKey, '$ONW_DEEPSEEK_SEARCH_KEY', 'the file names the variable, never the key')

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-web-search-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    await config.writeWebSearchConfig(dir)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'web-search.json'), 'utf8')).workflow, 'none')
})

test('a background fetch joins a running turn but never starts one while the session is idle', async () => {
    let api = null
    const load = createLoader({
        mocks: {
            '@/lib/server/agent/environment': { ensureAgentEnvironment: async () => {} },
            'pi-web-access/dist/index.js': { __esModule: true, default: (pi) => { api = pi } },
        },
    })
    const { createWebAccessExtension } = load('lib/server/agent/web-access.ts')
    let streaming = false
    const sent = []
    const pi = {
        tools: [],
        sendMessage(message, options) { sent.push(options) },
        registerTool(tool) { this.tools.push(tool) },
    }
    ;(await createWebAccessExtension(() => streaming))(pi)

    const message = { customType: 'web-search-content-ready', content: 'ready', display: true }
    api.sendMessage(message, { triggerTurn: true })
    streaming = true
    api.sendMessage(message, { triggerTurn: true })
    api.sendMessage(message, { triggerTurn: false })
    assert.deepEqual(sent, [
        { triggerTurn: false, deliverAs: 'nextTurn' },
        { triggerTurn: true },
        { triggerTurn: false },
    ])
    api.registerTool({ name: 'web_search', description: 'Search the web.' })
    api.registerTool({ name: 'other_tool', description: 'Something else.' })
    assert.deepEqual(pi.tools, [
        { name: 'web_search', description: 'Search the web.\n\n关键词：联网搜索、网络搜索、上网查资料、搜索网页' },
        { name: 'other_tool', description: 'Something else.' },
    ], 'web tools gain Chinese keywords; anything else reaches Pi unchanged')
})

/** A stand-in for Pi's extension API: records tools and commands, accepts every other call. */
function recordingPi() {
    const tools = []
    const commands = []
    const anything = new Proxy(function anything() {}, {
        get: (_target, key) => (key === 'then' ? undefined : anything),
        apply: () => anything,
    })
    const pi = new Proxy({}, {
        get(_target, key) {
            if (key === 'registerTool') return (tool) => { tools.push(tool) }
            if (key === 'registerCommand') return (name) => { commands.push(name) }
            if (key === 'on') return () => () => {}
            if (key === 'getAllTools' || key === 'getActiveTools') return () => []
            if (key === 'then') return undefined
            return anything
        },
    })
    return { pi, tools, commands }
}

test('pi-web-access reads ONW\'s settings even when its module was loaded with the routes, before the environment', async (t) => {
    // The server loads every route at startup, before the first session sets PI_CODING_AGENT_DIR. pi-web-access
    // fixes the path of its settings file when its module is evaluated, so it must not be evaluated before that.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-web-access-'))
    const saved = Object.fromEntries(['HOME', 'OPENNOVELWRITER_DATA_DIR', 'PI_CODING_AGENT_DIR', 'PI_OFFLINE', 'XDG_CONFIG_HOME'].map((key) => [key, process.env[key]]))
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
        fs.rmSync(root, { recursive: true, force: true })
    })
    process.env.HOME = path.join(root, 'home')
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(root, 'data')
    delete process.env.PI_CODING_AGENT_DIR
    delete process.env.XDG_CONFIG_HOME
    fs.mkdirSync(process.env.HOME)

    // Loaded first, the way a route that imports it is.
    const { createWebAccessExtension } = createLoader({ real: ['@/lib/server/agent/environment'] })('lib/server/agent/web-access.ts')
    const { pi, tools, commands } = recordingPi()
    ;(await createWebAccessExtension(() => false))(pi)

    assert.deepEqual(tools.map((tool) => [tool.name, tool.exposure]), [
        ['web_search', 'deferred'],
        ['source_check', 'deferred'],
        ['fetch_content', 'deferred'],
        ['get_search_content', 'deferred'],
    ], 'deferred tools, loaded through tool_search, and no web_enable tool')
    for (const tool of tools) assert.match(tool.description, /\n\n关键词：\S+$/, tool.name)
    assert.deepEqual(commands, [], 'no slash commands')
    assert.equal(fs.existsSync(path.join(root, 'data', 'agent', 'pi', 'web-search.json')), true)
    assert.equal(fs.existsSync(path.join(root, 'home', '.pi')), false, 'nothing under ~/.pi')
})
