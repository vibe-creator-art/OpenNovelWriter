import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { TermEntry } from '@/components/editor/terms/types'
import type { ContentSelectionTemplateResources } from './content-selection-template'
import { createPromptContentResolvers } from './prompt-content-resolvers'
import { createPromptContentSelectionInput, type ContentSelectionTarget } from './prompt-inputs'

const TABLE = '| 角色 | 立场 |\n| --- | --- |\n| 云依 | 主角 |'

const chapters = [
    { id: 'c1', title: '出城', order: 0, actNumber: 1, content: '<p>第一章正文。</p>', summary: '第一章摘要。', labelIds: [] },
    { id: 'c2', title: '回城', order: 1, actNumber: 1, content: '<p>第二章正文。</p>', summary: '第二章摘要。', labelIds: [] },
    { id: 'c3', title: '远行', order: 0, actNumber: 2, content: '<p>第三章正文。</p>', summary: '第三章摘要。', labelIds: [] },
]
const resources: ContentSelectionTemplateResources = {
    acts: [
        { number: 1, title: '起', summary: '第一卷摘要。', labelIds: [] },
        { number: 2, title: '承', summary: '第二卷摘要。', labelIds: [] },
    ],
    chapters,
    chaptersById: new Map(chapters.map((chapter) => [chapter.id, chapter])),
    novelOutlineFull: '全书摘要。',
    outlineTextByActNumber: new Map([[1, '第一卷细纲'], [2, '第二卷细纲']]),
    outlineTextByChapterId: new Map([['c1', '- [ ] 云依出城'], ['c2', '- [x] 云依回城'], ['c3', '第三章细纲']]),
}

const entries: TermEntry[] = [
    { id: 'always', title: '白帝', categoryId: 'characters', aiContextPolicy: 'always', description: 'ALWAYS' },
    { id: 'detected', title: '云依', categoryId: 'characters', description: 'DETECTED', tags: ['主角'] },
    { id: 'extra', title: '洛海瑶', categoryId: 'characters', description: 'EXTRA', tags: [' 主角 '] },
    { id: 'never', title: '隐者', categoryId: 'characters', aiContextPolicy: 'never', description: 'NEVER', tags: ['主角'] },
    { id: 'archived', title: '旧王', categoryId: 'characters', archived: true, aiContextPolicy: 'always', description: 'ARCHIVED', tags: ['主角'] },
]
const termsById = new Map(entries.map((entry) => [entry.id, entry]))

function create(selections: ContentSelectionTarget[], options: { currentChapterId?: string; currentActNumber?: number } = {}) {
    return createPromptContentResolvers({
        getInput: (name) => (name === '资料' ? { input: createPromptContentSelectionInput(), selections } : null),
        resources,
        termsById,
        snippets: [
            { id: 'table', title: '设定', content: `\n${TABLE}\n` },
            { id: 'note', title: ' ', content: '## **人物** 关系\n\n- 云依' },
        ],
        resolveTermValue: (id) => `<${termsById.get(id)?.description}>`,
        locale: 'zh-CN',
        ...options,
    })
}

function resolve(selections: ContentSelectionTarget[], options: { currentChapterId?: string; currentActNumber?: number } = {}) {
    const value = create(selections, options).resolveContentInput('资料')
    assert.ok(value)
    return value
}

test('an input no definition provides resolves to null', () => {
    assert.equal(create([]).resolveContentInput('别的'), null)
})

test('nothing picked is all empty', () => {
    assert.deepEqual(resolve([]), { kind: 'content', all: '', manuscript: '', snippets: '', actOutlines: '', chapterOutlines: '', termIds: [] })
})

test('the manuscript is the full novel, then acts, then chapters, each once', () => {
    const value = resolve([
        { kind: 'chapter', chapterId: 'c2' },
        { kind: 'act', actNumber: 2 },
        { kind: 'full_novel' },
        { kind: 'chapter', chapterId: 'c2' },
        { kind: 'chapter', chapterId: 'c1' },
    ])
    assert.equal(value.manuscript, [
        '全书摘要。',
        '第 2 卷: 承\n第二卷摘要。',
        '第 2 章: 回城\n第二章正文。',
        '第 1 章: 出城\n第一章正文。',
    ].join('\n\n'))
    assert.equal(value.all, value.manuscript)
})

test('snippets reach the prompt as their trimmed Markdown, without titles, each once', () => {
    const value = resolve([{ kind: 'snippet', snippetId: 'table' }, { kind: 'snippet', snippetId: 'note' }, { kind: 'snippet', snippetId: 'table' }])
    assert.equal(value.snippets, `${TABLE}\n\n## **人物** 关系\n\n- 云依`)
})

test('outlines carry their heading line and their Markdown', () => {
    const value = resolve([{ kind: 'chapter_outline', chapterId: 'c1' }, { kind: 'act_outline', actNumber: 1 }])
    assert.equal(value.chapterOutlines, '第 1 章: 出城 细纲\n- [ ] 云依出城')
    assert.equal(value.actOutlines, '第 1 卷: 起 细纲\n第一卷细纲')
    assert.equal(value.all, '第 1 卷: 起 细纲\n第一卷细纲\n\n第 1 章: 出城 细纲\n- [ ] 云依出城')
})

test('the current act\'s and chapter\'s outlines are left out, even when picked', () => {
    const picked: ContentSelectionTarget[] = [
        { kind: 'act_outline', actNumber: 1 },
        { kind: 'act_outline', actNumber: 2 },
        { kind: 'chapter_outline', chapterId: 'c2' },
        { kind: 'chapter_outline', chapterId: 'c3' },
    ]
    const value = resolve(picked, { currentChapterId: 'c2', currentActNumber: 1 })
    assert.equal(value.actOutlines, '第 2 卷: 承 细纲\n第二卷细纲')
    assert.equal(value.chapterOutlines, '第 3 章: 远行 细纲\n第三章细纲')
    assert.doesNotMatch(value.all, /第一卷细纲|云依回城/)
    assert.match(resolve(picked).all, /第一卷细纲[\s\S]*云依回城/)
})

test('picked terms and tags give term ids; the policy applies only to the term blocks in .all', () => {
    const value = resolve([{ kind: 'term', termId: 'never' }, { kind: 'term_tag', tag: '主角' }, { kind: 'term', termId: 'archived' }, { kind: 'term', termId: 'detected' }])
    // A tag's terms come sorted by title, which depends on the collation the runtime ships with.
    assert.equal(value.termIds[0], 'never')
    assert.deepEqual(new Set(value.termIds), new Set(['never', 'extra', 'detected']))
    const blocks = value.termIds.filter((id) => id !== 'never').map((id) => `<${termsById.get(id)?.description}>`)
    assert.equal(value.all, [...blocks, '<ALWAYS>'].join('\n\n'))
})

test('term blocks join .all only when a term or a tag is picked', () => {
    assert.doesNotMatch(resolve([{ kind: 'snippet', snippetId: 'note' }]).all, /ALWAYS/)
    assert.equal(resolve([{ kind: 'term', termId: 'never' }]).all, '<ALWAYS>')
})

test('applyTermPolicy adds the always-included terms and drops never-included and archived ones', () => {
    assert.deepEqual(create([]).applyTermPolicy(['never', 'extra', 'archived', 'extra']), ['extra', 'always'])
    assert.deepEqual(create([]).applyTermPolicy([]), ['always'])
})
