import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { canDeleteActDirectly, canDeleteChapterDirectly, hasBodyText } from './manuscript-delete-rules'

describe('hasBodyText', () => {
    test('a chapter holding only section breaks and empty paragraphs has no text', () => {
        assert.equal(hasBodyText('<hr>'), false)
        assert.equal(hasBodyText('<p></p><hr><p> </p><hr>'), false)
        // A paragraph typed as a break is one too, however it is spaced: the word count reads it the same way.
        assert.equal(hasBodyText('<p>*  * *</p>'), false)
        assert.equal(hasBodyText(''), false)
        assert.equal(hasBodyText(null), false)
    })

    test('any written line is text, section breaks or not', () => {
        assert.equal(hasBodyText('<p>一句。</p>'), true)
        assert.equal(hasBodyText('<hr><p>一句。</p>'), true)
    })
})

describe('deleting directly', () => {
    test('a chapter or act with no text can be deleted directly', () => {
        assert.equal(canDeleteChapterDirectly({ content: '<hr>' }), true)
        assert.equal(canDeleteChapterDirectly({ content: '<p>一句。</p>' }), false)
        assert.equal(canDeleteActDirectly([{ content: '<hr>' }, { content: '' }]), true)
        assert.equal(canDeleteActDirectly([{ content: '<hr>' }, { content: '<p>一句。</p>' }]), false)
    })
})
