import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
    decodeModelRefToken,
    encodeModelRefToken,
    modelRefKey,
    normalizeModelRefs,
    parseModelRefKey,
    parseModelRefsJson,
} from './model-refs'

describe('model refs', () => {
    test('a key splits at the first colon, so model ids may hold colons and slashes', () => {
        const ref = { connectionId: 'cmabc123', modelId: 'openrouter/gpt-6:free' }
        assert.equal(modelRefKey(ref), 'cmabc123:openrouter/gpt-6:free')
        assert.deepEqual(parseModelRefKey('cmabc123:openrouter/gpt-6:free'), ref)
        assert.equal(parseModelRefKey('no-colon'), null)
        assert.equal(parseModelRefKey('cmabc123:'), null)
        assert.equal(parseModelRefKey(':model'), null)
    })

    test('a list keeps order and drops invalid entries and repeats', () => {
        assert.deepEqual(normalizeModelRefs([
            { connectionId: 'a', modelId: 'm1' },
            'old-group-id',
            { connectionId: 'a', modelId: ' m1 ' },
            { connectionId: 'b', modelId: 'm1' },
            { connectionId: '', modelId: 'm2' },
        ]), [{ connectionId: 'a', modelId: 'm1' }, { connectionId: 'b', modelId: 'm1' }])
        assert.deepEqual(parseModelRefsJson('not json'), [])
        assert.deepEqual(parseModelRefsJson(null), [])
    })

    test('a mention token survives a Markdown link target', () => {
        const ref = { connectionId: 'cmabc123', modelId: 'Pro/model (beta) 100%@v1' }
        const token = encodeModelRefToken(ref)
        assert.doesNotMatch(token, /[\s()]/)
        assert.deepEqual(decodeModelRefToken(token), ref)
        assert.equal(encodeModelRefToken({ connectionId: 'c', modelId: 'google/gemini-3.8-flash' }), 'c:google/gemini-3.8-flash')
    })
})
