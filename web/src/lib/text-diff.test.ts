import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { diffWords, pairParagraphs, tokenize, type DiffRun } from './text-diff'

/** A diff as one string: removed text in [-…-], added text in {+…+}. */
function show(parts: DiffRun[]) {
    return parts.map((part) => {
        if (part.type === 'removed') return `[-${part.text}-]`
        if (part.type === 'added') return `{+${part.text}+}`
        return part.text
    }).join('')
}

describe('words', () => {
    test('a Chinese character is a token of its own; Latin words and numbers stay whole', () => {
        assert.deepEqual(tokenize('林羽 said don’t, 3 次。'), ['林', '羽', ' ', 'said', ' ', 'don’t', ',', ' ', '3', ' ', '次', '。'])
    })

    test('only the words that changed are marked', () => {
        assert.equal(show(diffWords('林羽推开门。', '林羽推开吱呀作响的木门。')), '林羽推开{+吱呀作响的木+}门。')
        assert.equal(show(diffWords('他慢慢走进屋里。', '他快步冲进屋里。')), '他[-慢慢走-]{+快步冲+}进屋里。')
        assert.equal(show(diffWords('She opened the door slowly.', 'She opened the old door.')), 'She opened the {+old +}door[- slowly-].')
    })

    test('a lone character left between two changes joins them', () => {
        // 人 is common to both, but an island of one character reads as confetti.
        assert.equal(show(diffWords('屋里没有人。', '屋里空无一人，只有风声。')), '屋里[-没有人-]{+空无一人，只有风声+}。')
    })

    test('a paragraph that shares little with the old one is replaced outright', () => {
        assert.equal(show(diffWords('天色渐渐暗了下来。', '林羽握紧了剑柄，没有回头。')), '[-天色渐渐暗了下来。-]{+林羽握紧了剑柄，没有回头。+}')
    })

    test('a rewrite too long to compare word by word is marked whole, between what the two versions share at either end', () => {
        // 1,500 characters each side: past the size the word table is built for.
        const opening = '雾从海面上漫过来。'.repeat(120)
        const before = `${opening}${'甲乙丙丁戊'.repeat(300)}她没有回头。`
        const after = `${opening}${'子丑寅卯辰'.repeat(300)}她没有回头。`
        const started = Date.now()
        const parts = diffWords(before, after)
        assert.deepEqual(parts.map((part) => [part.type, part.text.length]), [['same', opening.length], ['removed', 1500], ['added', 1500], ['same', 6]])
        assert.ok(Date.now() - started < 200)
    })

    test('text only removed or only added', () => {
        assert.equal(show(diffWords('他点点头，没有说话。', '他点点头。')), '他点点头[-，没有说话-]。')
        assert.equal(show(diffWords('', '新的一段。')), '{+新的一段。+}')
    })
})

describe('paragraphs', () => {
    const pairs = (before: string[], after: string[]) => pairParagraphs(before, after).map(([i, j]) => `${i ?? '-'}:${j ?? '-'}`).join(' ')

    test('paragraphs are matched across versions in order; the rest were removed or added', () => {
        assert.equal(pairs(
            ['林羽推开门。', '这一段被整段删掉了。', '桌上有一封信。'],
            ['风很大。', '林羽推开吱呀作响的木门。', '桌上有一封没有拆开的信。', '新加的结尾。'],
        ), '-:0 0:1 1:- 2:2 -:3')
    })

    test('a paragraph rewritten beyond recognition is not matched to what replaced it', () => {
        assert.equal(pairs(['天色渐渐暗了下来。'], ['林羽握紧了剑柄。', '他没有回头。']), '0:- -:0 -:1')
    })

    test('with one side empty everything was added or removed', () => {
        assert.equal(pairs([], ['第一段。', '第二段。']), '-:0 -:1')
        assert.equal(pairs(['被删的一段。'], []), '0:-')
    })
})
