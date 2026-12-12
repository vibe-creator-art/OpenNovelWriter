import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { getAgentRateLimitSummary, hasMeaningfulAgentRateLimits } from './agent-rate-limits'

const t = (key: string, values?: Record<string, string | number>) => `${key}:${JSON.stringify(values ?? {})}`

describe('agent rate limits', () => {
    test('summarizes quota windows and a non-zero credit balance', () => {
        const rateLimits = {
            primary: { usedPercent: 42.5, windowDurationMins: 300, resetsAt: 1_700_000_000 },
            secondary: { usedPercent: 10, windowDurationMins: 10_080, resetsAt: null },
            credits: { hasCredits: true, unlimited: false, balance: '12.5' },
        }
        assert.equal(hasMeaningfulAgentRateLimits(rateLimits), true)
        assert.deepEqual(getAgentRateLimitSummary(rateLimits, t), [
            'quotaWindow:{"window":"5h","remaining":57.5}',
            'quotaWindow:{"window":"7d","remaining":90}',
            `creditsBalance:${JSON.stringify({ balance: (12.5).toLocaleString(undefined, { maximumFractionDigits: 2 }) })}`,
        ])
    })

    test('a zero balance without windows is not worth showing', () => {
        const rateLimits = { primary: null, secondary: null, credits: { hasCredits: false, unlimited: false, balance: '0' } }
        assert.equal(hasMeaningfulAgentRateLimits(rateLimits), false)
        assert.deepEqual(getAgentRateLimitSummary(rateLimits, t), [])
        assert.equal(hasMeaningfulAgentRateLimits(null), false)
    })
})
