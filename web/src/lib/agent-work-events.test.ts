import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import en from '@/messages/en.json'
import zh from '@/messages/zh.json'
import { AGENT_TOOL_KINDS, describeWorkEvent, formatWorkEventOutput, getWorkEventBody, getWorkEventTitle } from './agent-work-events'
import { parseAgentSessionMessages } from './server/agent-session'

test('saved activity retains status and arguments without changing the raw result', () => {
    const event = { id: 'tool-1', role: 'event', kind: 'tool', content: 'opennovelwriter.query_story_state\n\n{"content":[]}', workStatus: 'failed', toolInput: '{"name":"Mira"}', createdAt: '2026-09-09T00:00:00Z' }
    const [saved] = parseAgentSessionMessages(JSON.stringify([event]))
    assert.equal(saved.workStatus, event.workStatus)
    assert.equal(saved.toolInput, event.toolInput)
    assert.equal(saved.content, event.content)
})

test('tool text results display as decoded data while retaining access to raw content', () => {
    const raw = JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ ok: true, name: '奥瑞利亚' }) }] })
    const content = `opennovelwriter.query_story_state\n\n${raw}`
    assert.equal(getWorkEventTitle(content), 'opennovelwriter.query_story_state')
    assert.equal(getWorkEventBody(content), raw)
    assert.equal(formatWorkEventOutput(raw), '{\n  "ok": true,\n  "name": "奥瑞利亚"\n}')
    assert.equal(formatWorkEventOutput('line one\n\nline two'), 'line one\n\nline two')
    assert.equal(getWorkEventBody('No output yet'), '')
})

test('very large results skip eager JSON decoding', () => {
    const raw = JSON.stringify({ content: [{ type: 'text', text: 'x'.repeat(256_000) }] })
    assert.equal(formatWorkEventOutput(raw), raw)
})

test('a tool call is described by its tool and its argument', () => {
    assert.deepEqual(describeWorkEvent('read: novel/terms/林月.md\n\ncontents'), { tool: 'read', detail: 'novel/terms/林月.md' })
    assert.deepEqual(describeWorkEvent('edit_chapter_content'), { tool: 'edit_chapter_content', detail: '' })
    assert.deepEqual(describeWorkEvent('bash: grep -rn "a: b" novel …'), { tool: 'bash', detail: 'grep -rn "a: b" novel …' })
    // A title that does not start with a known tool is shown as it is.
    assert.deepEqual(describeWorkEvent('sed -n 1,5p  notes.md'), { tool: null, detail: 'sed -n 1,5p notes.md' })
    assert.deepEqual(describeWorkEvent('toString: x'), { tool: null, detail: 'toString: x' })
})

test('every tool Agent can call has a kind and a name in both languages', () => {
    const dir = path.join(process.cwd(), 'src/lib/server/agent/tools')
    // context.ts and index.ts hold what the tools share; each other file declares a family of tools.
    const sources = readdirSync(dir)
        .filter((file) => file.endsWith('.ts') && file !== 'context.ts' && file !== 'index.ts')
        .map((file) => readFileSync(path.join(dir, file), 'utf8'))
        .join('\n')
    const declared = [...sources.matchAll(/^\s+name: '([a-z_]+)',$/gm)].map((match) => match[1])
    assert.ok(declared.length > 40, 'the tool sources should still declare their names as `name: \'…\',`')
    // update_plan never appears as a step: its result becomes the plan card.
    const missing = declared.filter((name) => name !== 'update_plan' && !Object.hasOwn(AGENT_TOOL_KINDS, name))
    assert.deepEqual(missing, [])
    for (const messages of [en, zh]) {
        assert.deepEqual(Object.keys(messages.editor.agent.tools).sort(), Object.keys(AGENT_TOOL_KINDS).sort())
    }
})
