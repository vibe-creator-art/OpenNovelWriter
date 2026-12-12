import assert from 'node:assert/strict'
import { test } from 'node:test'

import continuationAsset from '@/presets/assets/preset-50l0ku.json'
import { buildTermMentionMatcher, findMentionedTermIds } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import type { ContentSelectionTemplateResources } from './content-selection-template'
import { createPromptContentResolvers } from './prompt-content-resolvers'
import { parsePromptPresetAsset, type PromptPresetAssetV1 } from './prompt-preset'
import type { ContentSelectionTarget } from './prompt-inputs'
import {
    renderPromptTemplateMessages,
    type PromptTemplateContentInputValue,
    type PromptTemplateRenderContext,
} from './prompt-template-render'
import { validatePromptLibrary } from './prompt-validation'
import { renderTermTemplateValue } from './term-template'

const terms: TermEntry[] = [
    { id: 'local-act', categoryId: 'characters', title: '青灯', description: 'KNOWLEDGE_LOCAL_ACT' },
    { id: 'local-chapter', categoryId: 'characters', title: '陆昭', aliases: '陆公子', description: 'KNOWLEDGE_LOCAL_CHAPTER' },
    { id: 'selected-act', categoryId: 'locations', title: '雁回城', description: 'KNOWLEDGE_SELECTED_ACT' },
    { id: 'selected-chapter', categoryId: 'items', title: '明月剑', description: 'KNOWLEDGE_SELECTED_CHAPTER' },
    { id: 'never', categoryId: 'characters', title: '隐者', description: 'KNOWLEDGE_NEVER', aiContextPolicy: 'never' },
    { id: 'archived', categoryId: 'characters', title: '旧王', description: 'KNOWLEDGE_ARCHIVED', archived: true },
    { id: 'unrelated', categoryId: 'characters', title: '路人', description: 'KNOWLEDGE_UNRELATED' },
]
const termsById = new Map(terms.map((term) => [term.id, term]))
const matcher = buildTermMentionMatcher(terms)
const resolveTermValue = (id: string) =>
    renderTermTemplateValue({ entry: termsById.get(id) ?? null, termsById, includeRelations: false, includeExperiences: false })

function resources(): ContentSelectionTemplateResources {
    const chapters = [
        { id: 'chapter-1', title: '第一章', order: 0, actNumber: 1, content: '<p>SELECTED_PROSE</p><hr><p>MORE_PROSE</p>', summary: 'SELECTED_CHAPTER_SUMMARY', labelIds: ['focus'] },
        { id: 'chapter-2', title: '第二章', order: 1, actNumber: 1, content: '<p>OTHER_PROSE</p>', summary: 'OTHER_CHAPTER_SUMMARY', labelIds: [] },
    ]
    return {
        acts: [{ number: 1, title: '第一卷', summary: 'SELECTED_ACT_SUMMARY', labelIds: ['focus'] }],
        chapters,
        chaptersById: new Map(chapters.map((chapter) => [chapter.id, chapter])),
        novelOutlineFull: 'SELECTED_NOVEL_SUMMARY',
        outlineTextByActNumber: new Map([[1, '众人抵达雁回城，隐者与旧王离开。']]),
        outlineTextByChapterId: new Map([['chapter-1', '众人找到了明月剑。']]),
    }
}

function renderPreset(preset: PromptPresetAssetV1, selections: ContentSelectionTarget[], context: PromptTemplateRenderContext = {}, options: {
    currentChapterId?: string
    currentActNumber?: number
    content?: PromptTemplateContentInputValue
} = {}) {
    const entry = preset.bundle.prompts[0]
    const input = entry.inputs.find((input) => input.name === '额外信息')
    assert.ok(input?.type === 'content_selection')
    const content = createPromptContentResolvers({
        getInput: (name) => (name === input.name ? { input, selections } : null),
        resources: resources(),
        termsById,
        snippets: [],
        resolveTermValue,
        currentChapterId: options.currentChapterId,
        currentActNumber: options.currentActNumber,
        locale: 'zh-CN',
    })

    return renderPromptTemplateMessages({
        texts: entry.messages.map((message) => message.content),
        context: { novelLanguage: 'zh-CN', instruction: '继续写作。', ...context },
        resolvers: {
            resolveInput: (name) => {
                if (name === '目标字数') return { kind: 'text', value: '2000' }
                if (name === '启用planning') return { kind: 'checkbox', checked: true }
                return options.content ?? content.resolveContentInput(name)
            },
            resolveInclude: (name) => preset.bundle.prompts.find((prompt) => prompt.name === name)?.messages[0]?.content,
            resolveTextTermIds: (text) => [...findMentionedTermIds(text, matcher)],
            applyTermPolicy: content.applyTermPolicy,
            resolveTermValue,
        },
    })
}

function termKnowledge(texts: string[]) {
    return texts.at(-1)?.match(/<TermKnowledge>\s*([\s\S]*?)<\/TermKnowledge>/)?.[1] ?? ''
}

const parsed = parsePromptPresetAsset(continuationAsset)
assert.ok(parsed.ok, parsed.ok ? undefined : parsed.detail)
const preset = parsed.preset
const entry = preset.bundle.prompts[0]

test(`${entry.name}: the cloneable bundle includes AdditionalInfo`, () => {
    assert.equal(preset.metadata.revision, 3)
    assert.equal(entry.category, 'chapter_continuation')
    assert.ok(preset.bundle.prompts.some((prompt) => prompt.name === 'AdditionalInfo' && prompt.category === 'component'))
    const input = entry.inputs.find((input) => input.type === 'content_selection')
    assert.ok(input?.type === 'content_selection' && input.contentSelection.options.label.enabled)
    const rendered = renderPreset(preset, [])
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    assert.doesNotMatch(rendered.texts.join('\n'), /<AdditionalInfo>/)
})

test(`${entry.name}: every prompt passes the validator as the editor and apply_prompt_changes check it`, () => {
    const resolveComponent = (key: string) =>
        preset.bundle.prompts.find((prompt) => prompt.category === 'component' && prompt.name.trim().toLowerCase() === key) ?? null
    const issues = validatePromptLibrary({
        prompts: new Map(preset.bundle.prompts.map((prompt) => [prompt.name, prompt])),
        resolveComponent,
    })
    for (const prompt of preset.bundle.prompts) {
        const found = issues.get(prompt.name)
        assert.ok(found, prompt.name)
        assert.deepEqual([found.errors, found.warnings, found.inEntries], [[], [], { errors: [], warnings: [] }], prompt.name)
        // Each component is used by the entry, which defines the inputs the components read.
        if (prompt.category === 'component') assert.deepEqual(found.users, [entry.name], prompt.name)
    }
})

const cases: Array<{ selection: ContentSelectionTarget; expected: string[] }> = [
    { selection: { kind: 'full_novel' }, expected: ['SELECTED_NOVEL_SUMMARY'] },
    { selection: { kind: 'act', actNumber: 1 }, expected: ['SELECTED_ACT_SUMMARY'] },
    { selection: { kind: 'chapter', chapterId: 'chapter-1' }, expected: ['SELECTED_PROSE', '* * *', 'MORE_PROSE'] },
    { selection: { kind: 'label', labelId: 'focus' }, expected: ['SELECTED_ACT_SUMMARY', 'SELECTED_PROSE', 'MORE_PROSE'] },
]
for (const { selection, expected } of cases) {
    test(`${entry.name}: ${selection.kind} reaches the final AdditionalInfo block`, () => {
        const rendered = renderPreset(preset, [selection])
        assert.deepEqual(rendered.errors, [])
        assert.deepEqual(rendered.warnings, [])
        const additional = rendered.texts.join('\n').match(/<AdditionalInfo>([\s\S]*?)<\/AdditionalInfo>/)?.[1]
        assert.ok(additional)
        assert.match(additional, /重点关注/)
        for (const marker of expected) assert.ok(additional.includes(marker), marker)
        assert.doesNotMatch(additional, /KNOWLEDGE_|<p>|<SnippetInfo>/)
    })
}

test(`${entry.name}: explicitly supplied outlines add knowledge using titles and aliases`, () => {
    const rendered = renderPreset(preset, [
        { kind: 'act_outline', actNumber: 1 },
        { kind: 'chapter_outline', chapterId: 'chapter-1' },
    ], {
        actOutline: '青灯将出发。',
        chapterOutline: '陆公子准备远行。',
    })

    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    const knowledge = termKnowledge(rendered.texts)
    assert.ok(knowledge)
    for (const marker of ['KNOWLEDGE_LOCAL_ACT', 'KNOWLEDGE_LOCAL_CHAPTER', 'KNOWLEDGE_SELECTED_ACT', 'KNOWLEDGE_SELECTED_CHAPTER']) {
        assert.equal(knowledge.split(marker).length - 1, 1, marker)
    }
    assert.doesNotMatch(knowledge, /KNOWLEDGE_NEVER|KNOWLEDGE_ARCHIVED|KNOWLEDGE_UNRELATED/)
})

test(`${entry.name}: outline knowledge is deduplicated against the instruction and picked terms`, () => {
    const rendered = renderPreset(preset, [
        { kind: 'act_outline', actNumber: 1 },
        { kind: 'chapter_outline', chapterId: 'chapter-1' },
        { kind: 'term', termId: 'local-chapter' },
        { kind: 'term', termId: 'selected-chapter' },
    ], {
        actOutline: '青灯抵达雁回城。',
        chapterOutline: '陆公子拿起明月剑。',
        instruction: '青灯走进雁回城。',
    })
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    const knowledge = termKnowledge(rendered.texts)
    assert.ok(knowledge)
    for (const marker of ['KNOWLEDGE_LOCAL_ACT', 'KNOWLEDGE_LOCAL_CHAPTER', 'KNOWLEDGE_SELECTED_ACT', 'KNOWLEDGE_SELECTED_CHAPTER']) {
        assert.equal(knowledge.split(marker).length - 1, 1, marker)
    }
})

test(`${entry.name}: the outlines of the writing position are not repeated when also picked`, () => {
    const rendered = renderPreset(preset, [
        { kind: 'act_outline', actNumber: 1 },
        { kind: 'chapter_outline', chapterId: 'chapter-1' },
    ], {
        actOutline: 'CURRENT_ACT_OUTLINE',
        chapterOutline: 'CURRENT_CHAPTER_OUTLINE',
    }, { currentActNumber: 1, currentChapterId: 'chapter-1' })
    assert.deepEqual(rendered.errors, [])
    const user = rendered.texts.at(-1) ?? ''
    assert.ok(user.includes('<ActOutline>\nCURRENT_ACT_OUTLINE\n</ActOutline>'))
    assert.ok(user.includes('<ChapterOutline>\nCURRENT_CHAPTER_OUTLINE\n</ChapterOutline>'))
    assert.doesNotMatch(user, /众人抵达雁回城|众人找到了明月剑/)
})

test(`${entry.name}: unselected outlines and ordinary summaries do not add detected outline terms`, () => {
    const rendered = renderPreset(preset, [], { novelFullSummary: '路人遇到青灯。', novelStorySoFar: '路人遇到陆公子。' })
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    assert.doesNotMatch(termKnowledge(rendered.texts), /KNOWLEDGE_LOCAL_ACT|KNOWLEDGE_LOCAL_CHAPTER|KNOWLEDGE_SELECTED_CHAPTER|KNOWLEDGE_UNRELATED/)
})

test(`${entry.name}: empty optional components render nothing, including whitespace`, () => {
    for (const name of ['TermKnowledge', 'SnippetInfo', 'AdditionalInfo', 'Outline', 'DetailedOutline']) {
        const withComponentOnly = structuredClone(preset)
        withComponentOnly.bundle.prompts[0].messages = [{
            ...entry.messages[0], content: `{% include "${name}" %}`,
        }]
        const rendered = renderPreset(withComponentOnly, [])
        assert.deepEqual(rendered.errors, [])
        assert.deepEqual(rendered.warnings, [])
        assert.equal(rendered.texts[0], '', name)
    }
    const rendered = renderPreset(preset, [])
    assert.deepEqual(rendered.errors, [])
    for (const text of rendered.texts) assert.doesNotMatch(text, /\n[\t ]*\n[\t ]*\n/)
})

test(`${entry.name}: populated components stay separated and keep the supplied paragraphs`, () => {
    const paragraphs = '\n\n第一段。\n\n\n    第二段缩进。\n\n```text\n  示例\n\n\n```\n  '
    // The engine drops the leading blank lines and trailing whitespace of a value and collapses runs of blank lines.
    const shown = '第一段。\n\n    第二段缩进。\n\n```text\n  示例\n\n```'
    const rendered = renderPreset(preset, [], {
        novelStorySoFar: paragraphs,
        novelFullSummary: paragraphs,
        actOutline: paragraphs,
        chapterOutline: paragraphs,
        chapterTextBefore: paragraphs,
        chapterTextAfter: paragraphs,
        instruction: paragraphs,
    }, {
        content: {
            kind: 'content',
            all: paragraphs,
            manuscript: paragraphs,
            snippets: paragraphs,
            actOutlines: paragraphs,
            chapterOutlines: paragraphs,
            termIds: ['local-act'],
        },
    })
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    const user = rendered.texts[1]
    const blocks = ['TermKnowledge', 'SnippetInfo', 'AdditionalInfo', 'Outline', 'DetailedOutline', 'PreviousText', 'FollowingText', 'Instruction']
    for (let i = 1; i < blocks.length; i += 1) {
        assert.ok(user.includes(`</${blocks[i - 1]}>\n\n<${blocks[i]}>`), `${blocks[i - 1]} -> ${blocks[i]}`)
    }
    for (const tag of ['SnippetInfo', 'Outline', 'PreviousText', 'FollowingText', 'Instruction']) {
        assert.ok(user.includes(`<${tag}>\n${shown}\n</${tag}>`), tag)
    }
    for (const tag of ['ActOutline', 'ChapterOutline']) {
        assert.ok(user.includes(`<${tag}>\n${shown}\n${shown}\n</${tag}>`), tag)
    }
    assert.ok(user.includes(`\n\n${shown}\n</AdditionalInfo>`))
    assert.match(rendered.texts[0], /<\/ResponseGuidance>\n\n<WritingStyle>\n<CommonAIMistakes>/)
})

test(`${entry.name}: gaps left by empty components do not accumulate between populated blocks`, () => {
    const rendered = renderPreset(preset, [{ kind: 'term', termId: 'local-act' }], { novelFullSummary: '故事摘要', novelStorySoFar: '故事摘要' })
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    assert.match(rendered.texts[1], /<\/TermKnowledge>\n\n<Outline>\n故事摘要\n<\/Outline>/)
    assert.doesNotMatch(rendered.texts[1], /\n[\t ]*\n[\t ]*\n/)
})
