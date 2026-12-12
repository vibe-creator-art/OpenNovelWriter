import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AgentSession } from '@earendil-works/pi-coding-agent'

import { fitContextBreakdown, measureAgentContext } from './context-breakdown'

const ESTIMATE = {
    messages: 200, tools: 300, systemPrompt: 100, skills: 150, rules: 400, agent: 50,
    deferredTools: 900, toolCount: 3, deferredToolCount: 9, skillCount: 4,
}
const FIXED = 300 + 100 + 150 + 400 + 50

function usedParts(breakdown: ReturnType<typeof fitContextBreakdown>) {
    return breakdown.messages + breakdown.tools + breakdown.systemPrompt + breakdown.skills + breakdown.rules + breakdown.agent
}

test('what the estimates leave unexplained is counted as conversation', () => {
    const breakdown = fitContextBreakdown(ESTIMATE, 5000, 1000)
    assert.equal(breakdown.tools, 300)
    assert.equal(breakdown.rules, 400)
    assert.equal(breakdown.messages, 5000 - FIXED)
    assert.equal(usedParts(breakdown), 5000)
    assert.equal(breakdown.compactionReserve, 1000)
    // Tools not loaded take no part of the context.
    assert.equal(breakdown.deferredTools, 900)
})

test('estimates that come to more than the real size are scaled down to it', () => {
    const breakdown = fitContextBreakdown(ESTIMATE, 600, 0)
    assert.equal(usedParts(breakdown), 600)
    // Every part is halved (the estimates come to 1200), the conversation included.
    assert.equal(breakdown.tools, 150)
    assert.equal(breakdown.rules, 200)
    assert.equal(breakdown.messages, 100)
})

test('an empty context has no parts', () => {
    const breakdown = fitContextBreakdown({ ...ESTIMATE, messages: 0, tools: 0, systemPrompt: 0, skills: 0, rules: 0, agent: 0 }, 0, 0)
    assert.equal(usedParts(breakdown), 0)
})

function fakeSession(input: { reserveTokens?: number; compaction?: boolean } = {}) {
    const rules = 'r'.repeat(400)
    const agent = '林'.repeat(50)
    const tool = (name: string, exposure: string) => ({ name, description: 'd'.repeat(40), parameters: { type: 'object', properties: {} }, exposure })
    return {
        model: { provider: 'test', id: 'model', contextWindow: 10_000 },
        // The prompt holds the rules and the Agent; 200 more characters are its own.
        systemPrompt: `${'p'.repeat(200)}${rules}${agent}`,
        messages: [{ role: 'user', content: 'm'.repeat(800), timestamp: 0 }],
        resourceLoader: {
            getAgentsFiles: () => ({ agentsFiles: [{ path: 'rules', content: rules }, { path: 'agent', content: agent }] }),
            getSkills: () => ({ skills: [], diagnostics: [] }),
        },
        getActiveToolNames: () => ['read', 'tool_search'],
        getAllTools: () => [tool('read', 'direct'), tool('tool_search', 'model-only'), tool('create_term', 'deferred'), tool('request_user_input', 'direct')],
        settingsManager: {
            getCompactionSettings: () => ({ enabled: input.compaction ?? true, reserveTokens: input.reserveTokens ?? 2000, keepRecentTokens: 0 }),
        },
    } as unknown as AgentSession
}

test('a session is measured from its prompt, its tools and its conversation', () => {
    const { usedTokens, breakdown } = measureAgentContext(fakeSession(), 4000)
    assert.equal(usedTokens, 4000)
    assert.equal(breakdown.rules, 100)
    // Chinese counts one token a character.
    assert.equal(breakdown.agent, 50)
    assert.equal(breakdown.systemPrompt, 50)
    assert.equal(breakdown.skills, 0)
    assert.equal(breakdown.skillCount, 0)
    // Declared tools are in the context; a tool that is off and cannot be loaded is in neither count.
    assert.equal(breakdown.toolCount, 2)
    assert.equal(breakdown.deferredToolCount, 1)
    assert.ok(breakdown.tools > 0 && breakdown.deferredTools > 0)
    assert.equal(usedParts(breakdown), 4000)
    assert.equal(breakdown.compactionReserve, 2000)
})

test('with no reported count the estimate is the size', () => {
    const { usedTokens, breakdown } = measureAgentContext(fakeSession(), null)
    assert.equal(usedParts(breakdown), usedTokens)
    assert.equal(breakdown.rules, 100)
    assert.ok(breakdown.messages >= 200)
})

test('nothing is reserved when automatic compaction is off', () => {
    assert.equal(measureAgentContext(fakeSession({ compaction: false }), 4000).breakdown.compactionReserve, 0)
})
