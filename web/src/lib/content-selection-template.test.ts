import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getContentSelectionTemplateItems, type ContentSelectionTemplateResources } from './content-selection-template'
import { createPromptContentSelectionInput, type ContentSelectionTarget } from './prompt-inputs'

function fixture() {
    const chapters = [
        { id: 'chapter-1', title: 'First chapter', order: 0, actNumber: 1, content: '<p>First chapter prose.</p><hr><p>After the break.</p>', summary: 'First chapter summary.', labelIds: ['chapter-label', 'shared-label'] },
        { id: 'chapter-2', title: 'Second chapter', order: 1, actNumber: 1, content: '<p>Second chapter prose.</p>', summary: 'Second chapter summary.', labelIds: [] },
        { id: 'chapter-3', title: 'Third chapter', order: 0, actNumber: 2, content: '<p>Third chapter prose.</p>', summary: 'Third chapter summary.', labelIds: ['chapter-label'] },
    ]
    const resources: ContentSelectionTemplateResources = {
        acts: [
            { number: 1, title: 'First act', summary: 'First act summary.', labelIds: ['act-label', 'shared-label'] },
            { number: 2, title: 'Second act', summary: 'Second act summary.', labelIds: [] },
        ],
        chapters,
        chaptersById: new Map(chapters.map((chapter) => [chapter.id, chapter])),
        outlineTextByActNumber: new Map([[1, '  - First act plan  ']]),
        outlineTextByChapterId: new Map([['chapter-2', '- [ ] Second chapter plan'], ['chapter-3', '  ']]),
    }
    const input = createPromptContentSelectionInput()
    input.contentSelection.options.label = { enabled: true, actTreatAs: 'full_text', chapterTreatAs: 'full_text' }
    const items = (kind: 'act' | 'chapter' | 'actOutline' | 'chapterOutline', selections: ContentSelectionTarget[], locale = 'en') =>
        getContentSelectionTemplateItems({ kind, input, selections, resources, locale })
    return { input, items }
}

test('a chapter label sends matching prose across acts in manuscript order', () => {
    const { items } = fixture()
    const selected = items('chapter', [{ kind: 'label', labelId: 'chapter-label' }])

    assert.equal(selected.length, 2)
    assert.match(selected[0].value, /First chapter prose\./)
    assert.match(selected[0].text, /First chapter/)
    assert.match(selected[1].value, /Third chapter prose\./)
    assert.doesNotMatch(selected.map((item) => item.value).join('\n'), /Second chapter prose|<p>/)
})

test('a chapter is sent as one block, its section breaks as * * * lines', () => {
    const { items } = fixture()
    const [selected] = items('chapter', [{ kind: 'chapter', chapterId: 'chapter-1' }])

    assert.equal(selected.text, 'Chapter 1: First chapter')
    assert.match(selected.value, /^Chapter 1: First chapter\nFirst chapter prose\.\n\* \* \*\n\s*After the break\.$/)
})

test('a chapter sent as summary is its one summary', () => {
    const { input, items } = fixture()
    input.contentSelection.options.chapter.treatAs = 'summary'
    const [selected] = items('chapter', [{ kind: 'chapter', chapterId: 'chapter-2' }])

    assert.equal(selected.value, 'Chapter 2: Second chapter\nSecond chapter summary.')
})

test('an act label sends the prose of the associated volume only', () => {
    const { items } = fixture()
    const selected = items('act', [{ kind: 'label', labelId: 'act-label' }])

    assert.equal(selected.length, 1)
    assert.match(selected[0].value, /First chapter prose\./)
    assert.match(selected[0].value, /Second chapter prose\./)
    assert.doesNotMatch(selected[0].value, /Third chapter prose|First act summary/)
})

test('label summary settings are independent of direct act and chapter settings', () => {
    const { input, items } = fixture()
    input.contentSelection.options.label.actTreatAs = 'summary'
    input.contentSelection.options.label.chapterTreatAs = 'summary'
    input.contentSelection.options.act.treatAs = 'full_text'
    input.contentSelection.options.chapter.treatAs = 'full_text'

    const selections: ContentSelectionTarget[] = [{ kind: 'label', labelId: 'shared-label' }]
    const text = [...items('act', selections), ...items('chapter', selections)].map((item) => item.value).join('\n')
    assert.match(text, /First act summary\./)
    assert.match(text, /First chapter summary\./)
    assert.doesNotMatch(text, /chapter prose/)
})

test('overlapping labels and direct selections send each matching resource once', () => {
    const { input, items } = fixture()
    input.contentSelection.options.label.chapterTreatAs = 'summary'
    const selections: ContentSelectionTarget[] = [
        { kind: 'label', labelId: 'chapter-label' },
        { kind: 'label', labelId: 'shared-label' },
        { kind: 'label', labelId: 'act-label' },
        { kind: 'chapter', chapterId: 'chapter-1' },
        { kind: 'act', actNumber: 1 },
    ]

    assert.equal(items('act', selections).length, 1)
    const selectedChapters = items('chapter', selections)
    assert.equal(selectedChapters.length, 2)
    assert.match(selectedChapters[0].value, /First chapter prose\./)
    assert.match(selectedChapters[1].value, /Third chapter summary\./)
    assert.deepEqual(items('chapter', [{ kind: 'label', labelId: 'unmatched-label' }]), [])
    assert.deepEqual(items('act', [{ kind: 'label', labelId: 'unmatched-label' }]), [])
})

test('an outline item starts with its heading line; an empty outline is left out', () => {
    const { items } = fixture()
    const outlines: ContentSelectionTarget[] = [
        { kind: 'act_outline', actNumber: 1 },
        { kind: 'act_outline', actNumber: 2 },
        { kind: 'chapter_outline', chapterId: 'chapter-2' },
        { kind: 'chapter_outline', chapterId: 'chapter-3' },
    ]

    assert.deepEqual(items('actOutline', outlines), [{ text: 'Act 1: First act Outline', value: 'Act 1: First act Outline\n- First act plan' }])
    assert.deepEqual(items('chapterOutline', outlines), [
        { text: 'Chapter 2: Second chapter Outline', value: 'Chapter 2: Second chapter Outline\n- [ ] Second chapter plan' },
    ])
    assert.equal(items('chapterOutline', outlines, 'zh-CN')[0].value, '第 2 章: Second chapter 细纲\n- [ ] Second chapter plan')
})
