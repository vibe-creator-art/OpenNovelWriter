import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { getLatestContextWindowFromMessages } from './agent-context-window'

describe('getLatestContextWindowFromMessages', () => {
    test('returns the newest non-null context window', () => {
        assert.equal(getLatestContextWindowFromMessages([
            { contextWindow: { usedTokens: 1, totalTokens: 10, usagePercent: 10, remainingTokens: 9, lastTokenUsage: null, totalTokenUsage: null } },
            {},
            { contextWindow: { usedTokens: 4, totalTokens: 10, usagePercent: 40, remainingTokens: 6, lastTokenUsage: null, totalTokenUsage: null } },
        ])?.usedTokens, 4)
    })
})
