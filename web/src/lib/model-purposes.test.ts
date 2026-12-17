import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
    MODEL_PURPOSES,
    canConnectionServePurpose,
    isModelPurposeName,
    purposeOfModelId,
    purposeHasMaxInputTokens,
    truncateToTokenEstimate,
} from './model-purposes'

describe('model purposes', () => {
    test('names', () => {
        assert.deepEqual(MODEL_PURPOSES, ['embedding', 'reranker', 'image'])
        assert.equal(isModelPurposeName('reranker'), true)
        assert.equal(isModelPurposeName('chat'), false)
        assert.equal(isModelPurposeName(null), false)
        assert.equal(purposeHasMaxInputTokens('embedding'), true)
        assert.equal(purposeHasMaxInputTokens('image'), false)
    })

    test('a model id says whether the model is an embedding, reranker or image model', () => {
        assert.equal(purposeOfModelId('Qwen/Qwen3-Embedding-8B'), 'embedding')
        assert.equal(purposeOfModelId('text-embedding-3-large'), 'embedding')
        assert.equal(purposeOfModelId('BAAI/bge-m3'), 'embedding')
        assert.equal(purposeOfModelId('gte-large-zh'), 'embedding')
        assert.equal(purposeOfModelId('intfloat/e5-mistral-7b'), 'embedding')
        assert.equal(purposeOfModelId('Qwen/Qwen3-Reranker-8B'), 'reranker')
        assert.equal(purposeOfModelId('BAAI/bge-reranker-v2-m3'), 'reranker', 'a reranker of an embedding family is a reranker')
        assert.equal(purposeOfModelId('gpt-image-2.5-sunburst'), 'image')
        assert.equal(purposeOfModelId('openai/gpt-image-2.5-sunburst'), 'image')
        for (const id of ['agnes-image-2.5-flash', 'agnes-image-2.1-flash', 'qwen-image-3.0', 'google/gemini-3-pro-image', 'gemini-nano-banana-2.1', 'doubao-seedream-5-5-261028', 'flux-2-pro']) {
            assert.equal(purposeOfModelId(id), 'image', id)
        }
        assert.equal(purposeOfModelId('agnes-3.0-flash'), null)
        assert.equal(purposeOfModelId('deepseek-v4.1-flash'), null)
        assert.equal(purposeOfModelId('gpt-6.2-sol'), null)
        assert.equal(purposeOfModelId('forge-5-mini'), null, 'a family name inside another word does not count')
    })

    test('which connections can serve which purpose (plan §7.6)', () => {
        const serves = (providerType: string, api: string | null = null) =>
            MODEL_PURPOSES.filter((purpose) => canConnectionServePurpose(purpose, { providerType, api }))
        assert.deepEqual(serves('custom', 'openai-completions'), ['embedding', 'reranker', 'image'])
        assert.deepEqual(serves('custom', 'openai-responses'), ['embedding', 'reranker', 'image'])
        assert.deepEqual(serves('custom', 'google-generative-ai'), ['embedding', 'image'])
        assert.deepEqual(serves('custom', 'anthropic-messages'), [])
        assert.deepEqual(serves('custom', null), [])
        assert.deepEqual(serves('openai'), ['embedding', 'image'])
        assert.deepEqual(serves('google'), ['embedding', 'image'])
        for (const type of ['chatgpt', 'deepseek', 'opencode-go', 'opencode-zen', 'anthropic']) {
            assert.deepEqual(serves(type), [], type)
        }
    })

    /** The smallest limit that leaves the text whole: the tokens it is counted as. */
    function countedTokens(text: string) {
        let limit = 0
        while (truncateToTokenEstimate(text, limit) !== text) limit += 1
        return limit
    }

    test('a CJK character is one token, other text four characters per token', () => {
        assert.equal(countedTokens(''), 0)
        assert.equal(countedTokens('天地玄黄'), 4)
        assert.equal(countedTokens('かなカナ한글'), 6)
        assert.equal(countedTokens('「你好」，世界。'), 8)
        assert.equal(countedTokens('abcd'), 1)
        assert.equal(countedTokens('abcde'), 2)
        // Two CJK characters, then six other characters (1.5 tokens), rounded up.
        assert.equal(countedTokens('他说 hello'), 4)
        // A character outside the BMP is one character, not two.
        assert.equal(countedTokens('😀😀😀😀'), 1)
    })

    test('truncation keeps the longest start that fits and never splits a character', () => {
        assert.equal(truncateToTokenEstimate('short', 32_000), 'short')
        assert.equal(truncateToTokenEstimate('天地玄黄宇宙洪荒', 3), '天地玄')
        assert.equal(truncateToTokenEstimate('abcdefghij', 2), 'abcdefgh')
        assert.equal(truncateToTokenEstimate('ab天cd', 1), 'ab')
        assert.equal(truncateToTokenEstimate('ab天cd', 2), 'ab天cd')
        assert.equal(truncateToTokenEstimate('😀😀😀😀😀', 1), '😀😀😀😀')
        assert.equal(truncateToTokenEstimate('abc', 0), '')

        const cut = truncateToTokenEstimate('风'.repeat(40_000), 32_000)
        assert.equal(cut.length, 32_000)
        assert.equal(truncateToTokenEstimate('x'.repeat(200_000), 32_000).length, 128_000)
    })
})
