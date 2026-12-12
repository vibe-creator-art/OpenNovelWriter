import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { buildPromptPreview, LONG_SECTION_CHARS, sectionAtLine } from './prompt-preview-document'

describe('preview document', () => {
    test('a message of nothing or only spaces is empty and counts nothing', () => {
        const [blank, spaces, text] = buildPromptPreview(
            [
                { role: 'system', content: '' },
                { role: 'user', content: ' \n\t' },
                { role: 'user', content: '写陆昭进城。' },
            ],
            'zh-CN'
        )
        assert.equal(blank.empty, true)
        assert.equal(spaces.empty, true)
        assert.equal(spaces.count, 0)
        assert.deepEqual(spaces.sections, [])
        assert.equal(text.empty, false)
        assert.equal(text.count, 6)
    })

    test('sections are counted by what they hold, in the novel’s language', () => {
        const content = ['<Instruction>', 'Lu Zhao enters the city.', '</Instruction>', '<Outline>', '陆昭进城。', '</Outline>'].join('\n')
        const [english] = buildPromptPreview([{ role: 'user', content }], 'en')
        assert.deepEqual(english.sections.map((section) => [section.key, section.name, section.count]), [
            ['m0s0', 'Instruction', 5],
            ['m0s1', 'Outline', 1],
        ])
        const [chinese] = buildPromptPreview([{ role: 'user', content }], 'zh')
        assert.deepEqual(chinese.sections.map((section) => section.count), [20, 5])
    })

    test('a long section opens folded; a short one cannot fold', () => {
        const long = '前文。'.repeat(Math.ceil(LONG_SECTION_CHARS / 3))
        const middle = '前文。'.repeat(200)
        const content = ['<Short>', '一行。', '</Short>', '<Middle>', middle, '</Middle>', '<Long>', long, '</Long>'].join('\n')
        const [message] = buildPromptPreview([{ role: 'user', content }], 'zh')
        assert.deepEqual(message.sections.map((section) => [section.name, section.foldable, section.startsFolded]), [
            ['Short', false, false],
            ['Middle', true, false],
            ['Long', true, true],
        ])
    })

    test('many short lines can fold too', () => {
        const content = ['<List>', ...Array.from({ length: 12 }, (_, index) => `${index}`), '</List>'].join('\n')
        const [message] = buildPromptPreview([{ role: 'user', content }], 'en')
        assert.equal(message.sections[0].foldable, true)
        assert.equal(message.sections[0].startsFolded, false)
    })

    test('the section at a line includes its tag lines', () => {
        const [message] = buildPromptPreview([{ role: 'user', content: 'a\n<A>\nb\n</A>\nc' }], 'en')
        assert.equal(sectionAtLine(message, 0), null)
        assert.equal(sectionAtLine(message, 1)?.key, 'm0s0')
        assert.equal(sectionAtLine(message, 3)?.key, 'm0s0')
        assert.equal(sectionAtLine(message, 4), null)
    })
})
