import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getModelBrand, listModelBrands, type ModelBrandId } from './model-brands'

const ICONS_DIR = fileURLToPath(new URL('../../node_modules/@lobehub/icons-static-svg/icons/', import.meta.url))
const ICON_COMPONENT = fileURLToPath(new URL('../components/ai/model-icon.tsx', import.meta.url))

const brandOf = (modelId: string, providerType?: Parameters<typeof getModelBrand>[1]) => getModelBrand(modelId, providerType)?.id ?? null

describe('model brands', () => {
    test('ids from relays, Pi and providers map to their family, vendor prefixes and case included', () => {
        const cases: Record<string, ModelBrandId> = {
            'openai/gpt-6-luna': 'openai',
            'gpt-5.3-codex': 'openai',
            'openai/o4-mini': 'openai',
            o3: 'openai',
            'text-embedding-3-large': 'openai',
            'dall-e-3': 'dalle',
            'sora-2': 'sora',
            'anthropic/claude-opus-5.5': 'claude',
            'global.anthropic.claude-haiku-5-5': 'claude',
            'google/gemini-3.8-flash': 'gemini',
            '假流式-gemini-2.5-pro-search': 'gemini',
            'google/gemini-embedding-2': 'gemini',
            'nano-banana-pro': 'nanobanana',
            'google/gemma-4-31b-it': 'gemma',
            'text-embedding-005': 'google',
            'Pro/deepseek-ai/DeepSeek-V3.2': 'deepseek',
            'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B': 'deepseek',
            'meta/llama-3.3-70b-instruct': 'meta',
            'meta/muse-spark-1.3': 'muse',
            'mistralai/mistral-large-2512': 'mistral',
            'codestral-latest': 'mistral',
            'cohere/command-a': 'cohere',
            'x-ai/grok-4.7': 'grok',
            'Qwen/Qwen3-Embedding-8B': 'qwen',
            'alibaba/wan3.0-video': 'qwen',
            'Tongyi-MAI/Z-Image-Turbo': 'qwen',
            'z-ai/glm-5.1': 'zhipu',
            'accounts/fireworks/models/glm-5p3': 'zhipu',
            'zai-org/GLM-4.5V': 'glmv',
            'moonshotai/kimi-k3': 'kimi',
            'k3.1-pro': 'kimi',
            'minimax/minimax-m3': 'minimax',
            'bytedance/doubao-seed-2.0-pro': 'doubao',
            'ByteDance-Seed/Seed-OSS-36B-Instruct': 'doubao',
            'tencent/Hy4-preview': 'hunyuan',
            hy3: 'hunyuan',
            'baidu/ernie-5.1': 'wenxin',
            'stepfun-ai/Step-3.5-Flash': 'stepfun',
            'xiaomi/mimo-v2.6-pro': 'xiaomimimo',
            'meituan-longcat/LongCat-2.0': 'longcat',
            'inclusionai/ring-2.6-1t': 'ling',
            'BAAI/bge-reranker-v2-m3': 'baai',
            'arcee-ai/trinity-large': 'arcee',
            'amazon.nova-pro-v1:0': 'nova',
            'nvidia/llama-3.1-nemotron-70b-instruct': 'nvidia',
            'nousresearch/hermes-4-405b': 'nousresearch',
            'klingai/kling-3.0': 'kling',
            'sakana/fugu-ultra-v2': 'sakana',
            'rerank-v3.5': 'cohere',
        }
        for (const [id, brand] of Object.entries(cases)) assert.deepEqual([id, brandOf(id)], [id, brand])
    })

    test('names inside other words do not count', () => {
        assert.equal(brandOf('MiniMaxAI/MiniMax-M3'), 'minimax')
        assert.equal(brandOf('thinkingmachines/inkling-2-small'), null)
        assert.equal(brandOf('pandora-1'), null)
        assert.equal(brandOf('k2-think'), null)
    })

    test('the connection type answers only when the id names no family', () => {
        assert.equal(brandOf('chat-latest', 'chatgpt'), 'openai')
        assert.equal(brandOf('deep-research-preview-04-2026', 'google'), 'gemini')
        assert.equal(brandOf('some-model', 'anthropic'), 'claude')
        assert.equal(brandOf('deepseek-flash', 'deepseek'), 'deepseek')
        assert.equal(brandOf('omen-alpha', 'opencode-go'), 'opencode')
        assert.equal(brandOf('glm-5.3', 'opencode-go'), 'zhipu')
        assert.equal(brandOf('claude-sonnet-5', 'openai'), 'claude')
        assert.equal(brandOf('omen-alpha', 'custom'), null)
        assert.equal(brandOf('omen-alpha'), null)
        assert.equal(brandOf('', 'chatgpt'), 'openai')
        assert.equal(brandOf('  '), null)
    })

    test('every brand names an icon file the package has, and the icon component imports it', () => {
        const component = readFileSync(ICON_COMPONENT, 'utf8')
        for (const brand of listModelBrands()) {
            assert.ok(existsSync(`${ICONS_DIR}${brand.icon}.svg`), `${brand.icon}.svg is missing`)
            assert.ok(component.includes(`'@lobehub/icons-static-svg/icons/${brand.icon}.svg'`), `model-icon.tsx does not import ${brand.icon}.svg`)
            assert.equal(brand.color, brand.icon.endsWith('-color'))
        }
    })

    test('mono icons are drawn in currentColor, colour icons never rely on it', () => {
        for (const brand of listModelBrands()) {
            const svg = readFileSync(`${ICONS_DIR}${brand.icon}.svg`, 'utf8')
            assert.equal(svg.includes('currentColor'), !brand.color, brand.icon)
        }
    })
})
