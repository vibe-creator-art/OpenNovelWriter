import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTermMentionMatcher, findMentionedTermIds } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import { createPromptContentResolvers } from './prompt-content-resolvers'
import { createPromptContentSelectionInput, type ContentSelectionTarget } from './prompt-inputs'
import { renderPromptTemplateMessages } from './prompt-template-render'
import type { PromptTemplateRenderContext } from './prompt-template-types'
import { findRenderedTermIds, renderTermTemplateValue } from './term-template'

const entries: TermEntry[] = [
    { id: 'always', title: '白帝', categoryId: 'characters', aiContextPolicy: 'always', description: 'ALWAYS_KNOWLEDGE' },
    { id: 'detected', title: '云依', categoryId: 'characters', description: 'DETECTED_KNOWLEDGE', tags: ['主角'] },
    { id: 'extra', title: '洛海瑶', categoryId: 'characters', description: 'EXTRA_KNOWLEDGE' },
    { id: 'never', title: '隐者', categoryId: 'characters', aiContextPolicy: 'never', description: 'NEVER_KNOWLEDGE', tags: ['主角'] },
    { id: 'archived', title: '旧王', categoryId: 'characters', archived: true, aiContextPolicy: 'always', description: 'ARCHIVED_KNOWLEDGE' },
]
const termsById = new Map(entries.map((entry) => [entry.id, entry]))
const matcher = buildTermMentionMatcher(entries)

function render(source: string, options: { context?: PromptTemplateRenderContext; selections?: ContentSelectionTarget[]; components?: Record<string, string> } = {}) {
    const termValues = new Map<string, string>()
    const resolveTermValue = (id: string) => {
        const text = renderTermTemplateValue({ entry: termsById.get(id) ?? null, termsById, includeRelations: false, includeExperiences: false })
        if (text) termValues.set(id, text)
        return text
    }
    const content = createPromptContentResolvers({
        getInput: (name) => (name === '资料' ? { input: createPromptContentSelectionInput(), selections: options.selections ?? [] } : null),
        resources: { acts: [], chapters: [], chaptersById: new Map() },
        snippets: [],
        termsById,
        resolveTermValue,
    })
    const result = renderPromptTemplateMessages({
        texts: [source],
        context: options.context ?? {},
        resolvers: {
            resolveInput: content.resolveContentInput,
            resolveInclude: (name) => options.components?.[name],
            resolveTextTermIds: (text) => [...findMentionedTermIds(text, matcher)],
            applyTermPolicy: content.applyTermPolicy,
            resolveTermValue,
        },
    })
    assert.deepEqual(result.errors, [])
    assert.deepEqual(result.warnings, [])
    return { ...result, activeIds: findRenderedTermIds(result.texts, termValues) }
}

const PICKED: ContentSelectionTarget[] = [{ kind: 'term', termId: 'detected' }, { kind: 'term', termId: 'never' }, { kind: 'term_tag', tag: '主角' }]

for (const expression of ['instruction', 'chapter.outline', 'inputs["资料"]', 'inputs.资料, instruction, chapter.outline']) {
    test(`terms(${expression}) obeys the inclusion policy`, () => {
        const result = render(`{{ terms(${expression}) }}`, {
            context: { instruction: '云依与隐者、旧王', chapterOutline: '云依与隐者、旧王' },
            selections: PICKED,
        })
        assert.deepEqual(new Set(result.activeIds), new Set(['always', 'detected']))
        assert.equal(result.texts[0].split('DETECTED_KNOWLEDGE').length - 1, 1)
        assert.doesNotMatch(result.texts[0], /NEVER_KNOWLEDGE|ARCHIVED_KNOWLEDGE/)
    })
}

test('with nothing to detect, terms() still gives the always-included terms and passes an if', () => {
    for (const source of ['{{ terms() }}', '{{ terms("") }}', '{{ terms(inputs.资料) }}', '{% set k = terms(instruction) %}{% if k %}{{ k }}{% endif %}']) {
        assert.deepEqual(render(source).activeIds, ['always'], source)
    }
})

test('a term whose result is not printed is not active', () => {
    for (const source of [
        '{{ instruction }}',
        '{% set k = terms(instruction) %}没有输出资料',
        '{% if false %}{{ terms(instruction) }}{% endif %}',
        '{% set captured %}{{ terms(instruction) }}{% endset %}没有输出 captured',
        '{{ terms(instruction) | length }}',
    ]) {
        const result = render(source, { context: { instruction: '白帝遇见云依与隐者' } })
        assert.deepEqual(result.activeIds, [], source)
        assert.doesNotMatch(result.texts[0], /ALWAYS_KNOWLEDGE|DETECTED_KNOWLEDGE|NEVER_KNOWLEDGE/)
    }
})

test('nested includes report only the knowledge in the final output, once', () => {
    const result = render('{% include "Outer" %}', {
        context: { instruction: '洛海瑶', chapterOutline: '云依与隐者' },
        selections: [{ kind: 'term', termId: 'never' }],
        components: {
            Outer: '{% include "Inner" %}',
            Inner: '{{ terms(instruction, chapter.outline, inputs["资料"]) }}',
        },
    })
    assert.deepEqual(new Set(result.activeIds), new Set(['always', 'detected', 'extra']))
    assert.equal(result.texts[0].split('ALWAYS_KNOWLEDGE').length - 1, 1)
    assert.equal(result.texts[0].split('DETECTED_KNOWLEDGE').length - 1, 1)
})

test('.all of a content input also obeys the policy and carries full term knowledge', () => {
    const result = render('{{ inputs["资料"].all }}', { selections: [{ kind: 'term', termId: 'never' }, { kind: 'term_tag', tag: '主角' }] })
    assert.deepEqual(new Set(result.activeIds), new Set(['always', 'detected']))
    assert.doesNotMatch(result.texts[0], /NEVER_KNOWLEDGE/)
    assert.deepEqual(render('{{ inputs["资料"].all }}').activeIds, [])
})

test('ordinary prose is kept and not taken for term knowledge', () => {
    const result = render('{{ chapter.outline }}', { context: { chapterOutline: '白帝与隐者在等云依。' } })
    assert.equal(result.texts[0], '白帝与隐者在等云依。')
    assert.deepEqual(result.activeIds, [])
})
