/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace } = require('../agent/tools/test-harness.cjs')

function setup(t) {
    const { context } = createSessionWorkspace(t)
    const load = createLoader({ mocks: { '@/lib/server/agent-session-workspace': {}, '@/lib/server/hybrid-retrieval': {} } })
    const index = load('lib/server/agent/tools/index.ts')
    const loadExternal = createLoader({ mocks: { '@/lib/server/agent/tools': index } })
    const external = { ...loadExternal('lib/server/external-workspace/tools.ts'), ...loadExternal('lib/server/external-workspace/tool-names.ts') }
    return { index, external, context: { ...context, sessionId: null } }
}

test('every ONW tool is either open to an external workspace or closed on purpose', (t) => {
    const { index, external, context } = setup(t)
    const all = index.createOnwToolSpecs(context).map((spec) => spec.name)
    assert.equal(external.EXTERNAL_TOOL_NAMES.size, 35)
    assert.deepEqual([...external.EXTERNAL_TOOL_NAMES, ...external.CLOSED_TOOL_NAMES].sort(), [...all].sort())
    assert.deepEqual(external.createExternalToolSpecs(context).map((spec) => spec.name).sort(), [...external.EXTERNAL_TOOL_NAMES].sort())
})

test('no open tool belongs to an optional skill, which the author would have to turn on first', (t) => {
    const { external, context } = setup(t)
    assert.deepEqual(external.createExternalToolSpecs(context).filter((spec) => spec.optionalSkill).map((spec) => spec.name), [])
})

test('descriptions stay within what Claude Code shows its model', (t) => {
    const { external, context } = setup(t)
    for (const spec of external.createExternalToolSpecs(context)) assert.ok(spec.description.length <= 4096, `${spec.name}: ${spec.description.length}`)
})

test('the rules for agents outside ONW name no tool they do not have, and fit into what Antigravity reads', (t) => {
    const { external } = setup(t)
    const rules = fs.readFileSync(path.join(__dirname, '../agent-core/AGENTS.external.md'))
    // The first two are named to say what to do where a skill asks for them, the others are Antigravity's tool for
    // calling an MCP server and what it calls ours.
    const known = new Set([...external.EXTERNAL_TOOL_NAMES, 'run_llm', 'tool_search', 'call_mcp_tool', 'opennovelwriter_opennovelwriter'])
    const named = [...rules.toString().matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1])
    assert.ok(named.includes('get_writing_context'))
    assert.deepEqual(named.filter((name) => !known.has(name)), [])
    assert.ok(rules.length < 12_000, `${rules.length} bytes`)
})
