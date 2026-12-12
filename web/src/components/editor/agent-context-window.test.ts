import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AgentContextBreakdown, AgentContextWindow } from '@/lib/api'
import { describeContextWindow, formatContextTokens } from './agent-context-window'

const BREAKDOWN: AgentContextBreakdown = {
    messages: 30_000, tools: 6_000, systemPrompt: 500, skills: 1_500, rules: 2_000, agent: 0,
    compactionReserve: 16_000, deferredTools: 20_000, toolCount: 12, deferredToolCount: 40, skillCount: 9,
}

function contextWindow(usedTokens: number, breakdown?: AgentContextBreakdown): AgentContextWindow {
    const totalTokens = 100_000
    return {
        usedTokens,
        totalTokens,
        usagePercent: (usedTokens / totalTokens) * 100,
        remainingTokens: totalTokens - usedTokens,
        lastTokenUsage: null,
        totalTokenUsage: null,
        ...(breakdown ? { breakdown } : {}),
    }
}

const total = (rows: Array<{ tokens: number }>) => rows.reduce((sum, row) => sum + row.tokens, 0)

test('the rows are the parts in use, then the compaction reserve and the free space, and come to the whole window', () => {
    const view = describeContextWindow(contextWindow(40_000, BREAKDOWN))
    // A part that holds nothing (no Agent is on) is not listed.
    assert.deepEqual(view.used.map((row) => row.key), ['messages', 'tools', 'systemPrompt', 'skills', 'rules'])
    assert.deepEqual(view.rest.map((row) => [row.key, row.tokens]), [['compactionReserve', 16_000], ['free', 44_000]])
    assert.equal(total(view.used) + total(view.rest), 100_000)
    assert.equal(view.autoCompactAt, 84_000)
    assert.equal(view.untilAutoCompact, 44_000)
})

test('a part keeps its colour when the parts before it are empty', () => {
    const all = describeContextWindow(contextWindow(40_000, { ...BREAKDOWN, agent: 100 }))
    const few = describeContextWindow(contextWindow(40_000, { ...BREAKDOWN, tools: 0, systemPrompt: 0 }))
    const color = (view: typeof all, key: string) => view.used.find((row) => row.key === key)?.color
    assert.equal(color(few, 'skills'), color(all, 'skills'))
    assert.equal(new Set(all.used.map((row) => row.color)).size, 6)
})

test('a context that has run into the reserve leaves no free space', () => {
    const view = describeContextWindow(contextWindow(90_000, { ...BREAKDOWN, messages: 80_000 }))
    assert.deepEqual(view.rest.map((row) => [row.key, row.tokens]), [['compactionReserve', 10_000], ['free', 0]])
    assert.equal(view.untilAutoCompact, 0)
})

test('a window recorded without its parts is one block, with nothing said about compaction', () => {
    const view = describeContextWindow(contextWindow(40_000))
    assert.deepEqual(view.used.map((row) => [row.key, row.tokens]), [['used', 40_000]])
    assert.deepEqual(view.rest.map((row) => [row.key, row.tokens]), [['free', 60_000]])
    assert.equal(view.autoCompactAt, null)
    assert.equal(view.untilAutoCompact, null)
})

test('token counts are short', () => {
    assert.deepEqual([145, 999, 1_000, 13_540, 26_000, 212_600, 400_000, 999_949, 999_950, 1_250_000].map(formatContextTokens),
        ['145', '999', '1K', '13.5K', '26K', '212.6K', '400K', '999.9K', '1M', '1.3M'])
})
