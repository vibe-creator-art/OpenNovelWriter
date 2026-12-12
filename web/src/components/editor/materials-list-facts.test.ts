import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTranslator } from 'next-intl'

import en from '@/messages/en.json'
import zh from '@/messages/zh.json'
import { materialReadPercent, materialWordsValues } from './materials-list-facts'

function words(locale: 'zh' | 'en', wordCount: number) {
    const t = createTranslator({ locale, messages: locale === 'zh' ? zh : en, namespace: 'editor.infoPanel.materials.facts' })
    return t('words', materialWordsValues(wordCount, locale))
}

test('a size below ten thousand is written in full', () => {
    assert.equal(words('zh', 0), '0 字')
    assert.equal(words('zh', 1234), '1,234 字')
    assert.equal(words('zh', 9999), '9,999 字')
    assert.equal(words('en', 1), '1 word')
    assert.equal(words('en', 1234), '1,234 words')
})

test('Chinese counts in 万 from ten thousand up', () => {
    assert.equal(words('zh', 10_000), '1 万字')
    assert.equal(words('zh', 42_000), '4.2 万字')
    assert.equal(words('zh', 420_000), '42 万字')
    assert.equal(words('zh', 425_400), '42.5 万字')
    // From a hundred 万 up, no decimals.
    assert.equal(words('zh', 1_000_000), '100 万字')
    assert.equal(words('zh', 3_024_000), '302 万字')
    assert.equal(words('zh', 12_345_678), '1235 万字')
})

test('English uses a compact number from ten thousand up', () => {
    assert.equal(words('en', 10_000), '10K words')
    assert.equal(words('en', 42_000), '42K words')
    assert.equal(words('en', 3_024_000), '3M words')
})

test('how far the author has read', () => {
    assert.equal(materialReadPercent(0, 1000), null)
    assert.equal(materialReadPercent(0, 0), null)
    assert.equal(materialReadPercent(380, 1000), 38)
    // A start barely past the beginning still counts as begun.
    assert.equal(materialReadPercent(1, 100_000), 1)
    assert.equal(materialReadPercent(999, 1000), 100)
    assert.equal(materialReadPercent(1200, 1000), 100)
})
