import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
    cosineSimilarity,
    getRetrievalCandidateLimit,
    rankBm25,
    rankBm25WithWeights,
    reciprocalRankFusion,
    tokenizeForRetrieval,
} from './retrieval-algorithms'

test('tokenizes two-character Chinese names as bigrams', () => {
    assert.ok(tokenizeForRetrieval('玄铁').includes('c2:玄铁'))
})

test('BM25 ranks an exact Chinese name match first', () => {
    const results = rankBm25('玄铁在哪里', [
        { id: 'exact', text: '玄铁被藏在石室中。' },
        { id: 'other', text: '长剑被带回了客栈。' },
    ], 10)
    assert.equal(results[0]?.id, 'exact')
})

test('a token of the query weighs more the fewer documents hold it', () => {
    const documents = [
        { id: 'a', text: '林羽拿起锈剑。' },
        { id: 'b', text: '林羽走进客栈。' },
        { id: 'c', text: '林羽离开客栈。' },
    ]
    const { ranking, tokenWeights } = rankBm25WithWeights('林羽 锈剑 客栈', documents, 10)
    assert.deepEqual(ranking, rankBm25('林羽 锈剑 客栈', documents, 10))
    assert.ok(tokenWeights.get('c2:锈剑')! > tokenWeights.get('c2:客栈')!)
    assert.ok(tokenWeights.get('c2:客栈')! > tokenWeights.get('c2:林羽')!)
    assert.equal(rankBm25WithWeights('，。', documents, 10).tokenWeights.size, 0)
})

test('RRF rewards candidates returned by both retrievers', () => {
    const results = reciprocalRankFusion([
        [{ id: 'shared', score: 1, rank: 2 }, { id: 'lexical', score: 1, rank: 1 }],
        [{ id: 'shared', score: 1, rank: 2 }, { id: 'semantic', score: 1, rank: 1 }],
    ], 10)
    assert.equal(results[0]?.id, 'shared')
})

test('computes cosine similarity and candidate pool limits', () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1)
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0)
    assert.equal(getRetrievalCandidateLimit(5), 40)
    assert.equal(getRetrievalCandidateLimit(30), 100)
})
