import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { chapterTitleToSave } from './chapter-title'

describe('chapterTitleToSave', () => {
    test('leaving a title field that was not changed saves nothing', () => {
        assert.equal(chapterTitleToSave('雨夜', '雨夜', '第 3 章'), null)
        assert.equal(chapterTitleToSave('雨夜', '  雨夜 ', '第 3 章'), null)
    })

    test('a default title shows as an empty field, and leaving it empty saves nothing', () => {
        assert.equal(chapterTitleToSave('第 3 章', '', '第 3 章'), null)
    })

    test('a changed title is saved trimmed', () => {
        assert.equal(chapterTitleToSave('雨夜', ' 雨停之后 ', '第 3 章'), '雨停之后')
    })

    test('a title cleared to nothing goes back to the default title', () => {
        assert.equal(chapterTitleToSave('雨夜', '   ', '第 3 章'), '第 3 章')
    })

    test('a default title out of step with the chapter\'s place is renumbered', () => {
        assert.equal(chapterTitleToSave('第 2 章', '', '第 3 章'), '第 3 章')
    })
})
