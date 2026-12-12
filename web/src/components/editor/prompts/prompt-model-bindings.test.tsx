import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { PromptModelBindings, type PromptModelBindingsProps } from '@/components/editor/prompts/prompt-model-bindings'
import type { ModelOption, ModelRef } from '@/lib/model-refs'

const messages = { common: { modelLabel: '{model} · {connection}' } }

const option = (connectionId: string, modelId: string, name: string, shown: boolean): ModelOption => ({
    connectionId,
    modelId,
    key: `${connectionId}:${modelId}`,
    name,
    connectionName: connectionId.toUpperCase(),
    providerType: 'custom',
    contextWindow: 128_000,
    thinkingLevels: [],
    imageInput: false,
    shown,
})

const hidden: ModelRef = { connectionId: 'zenmux', modelId: 'glm-5' }
const ready: ModelRef = { connectionId: 'zenmux', modelId: 'gpt-6' }
const second: ModelRef = { connectionId: 'ds', modelId: 'deepseek-v4' }
const gone: ModelRef = { connectionId: 'ds', modelId: 'removed-model' }

const render = (props: Partial<PromptModelBindingsProps>) => renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromptModelBindings
            t={(key) => `[${key}]`}
            modelRefs={[hidden, ready, gone, second]}
            modelSetIds={[]}
            modelOptions={[option('zenmux', 'glm-5', 'GLM 5', false), option('zenmux', 'gpt-6', 'GPT-6', true), option('ds', 'deepseek-v4', 'DeepSeek V4', true)]}
            modelSets={[]}
            modelOptionsLoading={false}
            modelSetsLoading={false}
            modelOptionsError={null}
            modelSetsError={null}
            onAttachModelRefs={() => {}}
            onDetachModelRefs={() => {}}
            onSetPrimaryModelRef={() => {}}
            onAttachModelSet={() => {}}
            onDetachModelSet={() => {}}
            {...props}
        />
    </NextIntlClientProvider>
)

const count = (html: string, text: string) => html.split(text).length - 1

describe('prompt model bindings', () => {
    test('lists bound models in order; the first shown one is current, hidden and missing ones say why', () => {
        const html = render({})
        const order = ['GLM 5 · ZENMUX', 'GPT-6 · ZENMUX', 'removed-model', 'DeepSeek V4 · DS'].map((label) => html.indexOf(label))
        assert.ok(order.every((index) => index >= 0), 'every bound model is listed')
        assert.deepEqual([...order].sort((a, b) => a - b), order)

        assert.equal(count(html, '[general.models.hidden]'), 1)
        assert.equal(count(html, '[general.models.unavailable]'), 1)
        assert.equal(count(html, '[general.models.primary]'), 1)
        assert.ok(html.indexOf('[general.models.primary]') > html.indexOf('GPT-6 · ZENMUX'))
        assert.ok(html.indexOf('[general.models.primary]') < html.indexOf('removed-model'))
        // Only the other ready model can be made current.
        assert.equal(count(html, '[general.models.setPrimary]'), 1)
        // Every bound model can be detached, whatever its state.
        assert.equal(count(html, 'aria-label="[general.models.detach]"'), 4)
    })

    test('before the models load, bound models show their ids without a verdict', () => {
        const html = render({ modelOptions: null, modelOptionsLoading: true })
        assert.ok(html.includes('glm-5') && html.includes('removed-model'))
        assert.equal(count(html, '[general.models.hidden]'), 0)
        assert.equal(count(html, '[general.models.unavailable]'), 0)
        assert.ok(html.includes('[general.models.loading]'))
    })
})
