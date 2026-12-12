/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./tools/test-harness.cjs')

const entry = (provider, api, contextWindow, maxTokens) => ({ provider, id: 'gpt-x', api, contextWindow, maxTokens, input: ['text'], reasoning: true })

function loadConnections(providers) {
    const load = createLoader({
        mocks: {
            '@earendil-works/pi-ai': {},
            '@earendil-works/pi-ai/providers/all': {
                builtinProviders: () => providers.map(([id, models]) => ({ id, getModels: () => models })),
            },
            '@/lib/db': { getPrismaClient: () => ({}) },
        },
        real: ['@/lib/agent-models'],
    })
    return load('lib/server/agent/connections.ts')
}

test('a model id listed by several Pi providers resolves to the most conservative entry', () => {
    const { findPiCatalogModel } = loadConnections([
        ['azure', [entry('azure', 'azure-openai-responses', 1_050_000, 128_000)]],
        ['openai-codex', [entry('openai-codex', 'openai-codex-responses', 272_000, 128_000)]],
        ['openai', [entry('openai', 'openai-responses', 272_000, 128_000)]],
        ['big-output', [entry('big-output', 'openai-responses', 272_000, 500_000)]],
    ])
    assert.equal(findPiCatalogModel('gpt-x', 'openai-responses').provider, 'openai', 'smallest window and output, then the connection\'s protocol')
    assert.equal(findPiCatalogModel('gpt-x', 'anthropic-messages').provider, 'openai-codex', 'with no protocol match, Pi\'s provider order decides')
    assert.equal(findPiCatalogModel('other', 'openai-responses'), undefined)
})
