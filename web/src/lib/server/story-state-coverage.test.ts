import assert from 'node:assert/strict'
import { test } from 'node:test'

import { describeStoryStateCoverage, storyStateCoverage } from './story-state-coverage'

const chapters = (list: string) => list.split(' ').map((marks, index) => ({
    number: index + 1, wordCount: marks.includes('w') ? 100 : 0, hasSummary: marks.includes('s'), recorded: marks.includes('r'),
}))

test('a chapter is recorded when it has a summary and a source that counts; the prose may go on after it', () => {
    assert.deepEqual(storyStateCoverage(chapters('wsr ws wsr wr w -')), { withSummary: 3, recorded: 2, latestRecorded: 3, latestWritten: 5 })
    assert.deepEqual(storyStateCoverage([]), { withSummary: 0, recorded: 0, latestRecorded: null, latestWritten: null })
})

test('it is said in both languages', () => {
    const said = (list: string) => (['zh', 'en'] as const).map((language) => describeStoryStateCoverage(storyStateCoverage(chapters(list)), language))
    assert.deepEqual(said('w w'), ['还没有哪一章有摘要。', 'No chapter has a summary yet.'])
    assert.deepEqual(said('ws'), ['1 章有摘要，都还没有记入。', '1 chapter has a summary; none is recorded yet.'])
    assert.deepEqual(said('wsr -'), ['1 章有摘要，都已记入，最靠后的是第 1 章。', '1 chapter has a summary; it is recorded, the latest being chapter 1.'])
    assert.deepEqual(said('wsr ws w'), [
        '2 章有摘要，其中 1 章已记入，最靠后的是第 1 章；正文已到第 3 章，第 1 章之后的变化不在里面。',
        '2 chapters have a summary; 1 of them is recorded, the latest being chapter 1. The prose has reached chapter 3; what changed after chapter 1 is not in the ledger.',
    ])
    assert.deepEqual(said('wsr wsr'), ['2 章有摘要，都已记入，最靠后的是第 2 章。', '2 chapters have a summary; all are recorded, the latest being chapter 2.'])
})
