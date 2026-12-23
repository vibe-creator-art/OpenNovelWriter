import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moveCaret } from './keep-caret'

/** Both texts have a `|` where the caret is. */
function check(before: string, after: string) {
    const place = moveCaret(before.replace('|', ''), after.replace('|', ''), before.indexOf('|'))
    assert.equal(place, after.indexOf('|'))
}

test('the caret stays at its place when the text around it changes', () => {
    check('一二|三', '一二|三四')
    check('一二|三', '零一二|三')
    check('一二|', '一二|\n\n别处写的')
    check('一二|', '别处写的\n\n一二|')
    check('|一二', '|零一二')
})

test('it stays inside the text when what was around it is gone', () => {
    check('一二三|', '一二|')
    check('一二三|四', '一二|')
    check('一|二', '|')
})
