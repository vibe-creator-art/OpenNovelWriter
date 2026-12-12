import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AgentConnectionModelGroup, AgentModelOption } from './agent-models'
import { agentConnectionApi } from './api'
import { invalidateModelOptionsCache, loadModelOptions, resolveModelRefs, toModelOptions } from './model-catalog'

const model = (id: string, shown = true): AgentModelOption => ({ id, name: id.toUpperCase(), contextWindow: 128000, thinkingLevels: ['off'], imageInput: false, shown })
const groups: AgentConnectionModelGroup[] = [
    { connectionId: 'zen', name: 'Zenmux', providerType: 'custom', ready: true, models: [model('gpt-6'), model('glm-5', false)] },
    { connectionId: 'gpt', name: 'ChatGPT', providerType: 'chatgpt', ready: false, models: [] },
    { connectionId: 'ds', name: 'DeepSeek', providerType: 'deepseek', ready: true, models: [model('deepseek-v4')] },
]

test('options list every model of the ready connections in order, hidden ones flagged', () => {
    const options = toModelOptions(groups)
    assert.deepEqual(options.map((option) => [option.key, option.shown]), [['zen:gpt-6', true], ['zen:glm-5', false], ['ds:deepseek-v4', true]])
    assert.deepEqual(options[0], {
        connectionId: 'zen', modelId: 'gpt-6', key: 'zen:gpt-6', name: 'GPT-6', connectionName: 'Zenmux', providerType: 'custom',
        contextWindow: 128000, thinkingLevels: ['off'], imageInput: false, shown: true,
    })
})

test('bound refs resolve in binding order to models that exist and are shown', () => {
    const options = toModelOptions(groups)
    const refs = [
        { connectionId: 'ds', modelId: 'deepseek-v4' },
        { connectionId: 'zen', modelId: 'glm-5' },
        { connectionId: 'zen', modelId: 'gone' },
        { connectionId: 'zen', modelId: 'gpt-6' },
        { connectionId: 'ds', modelId: 'deepseek-v4' },
    ]
    assert.deepEqual(resolveModelRefs(refs, options).map((option) => option.key), ['ds:deepseek-v4', 'zen:gpt-6'])
    assert.deepEqual(resolveModelRefs(null, options), [])
})

test('options load once until invalidated or forced', async (t) => {
    invalidateModelOptionsCache()
    t.after(invalidateModelOptionsCache)
    let calls = 0
    const listModels = agentConnectionApi.listModels
    t.after(() => { agentConnectionApi.listModels = listModels })
    agentConnectionApi.listModels = async () => {
        calls += 1
        return { groups, defaultModels: { general: null, chapter_operation: null, chapter_continuation: null } }
    }
    const [first, second] = await Promise.all([loadModelOptions(), loadModelOptions()])
    assert.equal(first, second)
    assert.equal(calls, 1)
    await loadModelOptions()
    assert.equal(calls, 1)
    await loadModelOptions({ force: true })
    assert.equal(calls, 2)
    invalidateModelOptionsCache()
    await loadModelOptions()
    assert.equal(calls, 3)
})
