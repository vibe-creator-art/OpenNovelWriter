import assert from 'node:assert/strict'
import { createRequire } from 'module'
import { test } from 'node:test'
import { htmlToText } from './html-to-text'
import { countManuscriptWords } from './word-count'

const require = createRequire(import.meta.url)
const { calculateManuscriptWordCount } = require('./server/manuscript-word-count.cjs') as { calculateManuscriptWordCount: (html: string) => number }
// The plain text of a review record (`beforeText`, `afterText`), which the editor counts.
const { htmlToText: recordText } = require('./server/manuscript-edit.cjs') as { htmlToText: (html: string) => string }

// The same sum the server keeps as a chapter's word count, so a count shown beside the manuscript agrees with it.
test('prose is counted as its CJK characters plus the runs of anything else between them', () => {
    assert.equal(countManuscriptWords('林羽推开门'), 5)
    // Punctuation between CJK characters is a run of its own.
    assert.equal(countManuscriptWords('林羽推开门。'), 6)
    assert.equal(countManuscriptWords('He said hello, 3 times.'), 5)
    assert.equal(countManuscriptWords('林羽 said「好」。\n\n第二段'), 8)
    assert.equal(countManuscriptWords(''), 0)
    assert.equal(countManuscriptWords('  \n '), 0)
})

test('a section break counts nothing, as it adds nothing to the stored count', () => {
    const text = htmlToText('<p>林羽推开门。</p><hr><p>He said hello.</p>')
    assert.match(text, /\n\n\* \* \*\n\n/)
    assert.equal(countManuscriptWords(text), 9)
    assert.equal(countManuscriptWords(htmlToText('<p>一</p><hr><p>二</p>', { paragraphSeparator: '\n' })), 2)
    assert.equal(countManuscriptWords('* * *'), 0)
    assert.equal(countManuscriptWords('一\n*  * *\n二'), 2)
    // Asterisks inside a line are text.
    assert.equal(countManuscriptWords('他说 * * * 然后'), 7)
})

test('the count from plain text agrees with the stored count, for a paragraph typed * * * too', () => {
    const chapters = [
        '<p>林羽推开门。</p><p>* * *</p><p>He said hello.</p>',
        '<p>* * *</p>',
        '<p>*  *  *</p>',
        '<p><em>* * *</em></p>',
        '<p>一</p><hr><p>二</p>',
        '<p>他说<br>* * *<br>然后</p>',
        '<p>他说 * * * 然后</p>',
        '<p>***</p>',
        '<p>half a wo<em>rd</em>, <span style="color: rgb(204, 0, 0);">林</span>羽 said.</p>',
        '<blockquote>one<hr>two</blockquote>',
    ]
    for (const html of chapters) {
        const stored = calculateManuscriptWordCount(html)
        assert.equal(countManuscriptWords(htmlToText(html)), stored, html)
        assert.equal(countManuscriptWords(recordText(html)), stored, html)
    }
})
