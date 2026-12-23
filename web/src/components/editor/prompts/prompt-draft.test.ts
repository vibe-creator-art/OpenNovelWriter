import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Prompt } from '@/lib/api'
import type { PromptDraft } from './middle-panel-prompts-shared'
import { sameModelBindings, samePromptDraft, toPromptDraft, toPromptUpdate } from './prompt-draft'

const prompt: Prompt = {
    id: 'p1',
    name: '续写',
    category: 'chapter_continuation',
    description: null,
    messages: [{ id: 'm1', role: 'system', content: '接着写。' }],
    inputs: [],
    modelRefs: [{ connectionId: 'c1', modelId: 'a' }, { connectionId: 'c1', modelId: 'b' }],
    modelSetIds: ['s1'],
    agentCallMode: 'generate_then_agent',
    history: [],
    isNsfw: false,
    sortOrder: 0,
    sourcePresetId: null,
    sourcePresetRevision: null,
    ownerId: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}
const stored = toPromptDraft(prompt)

describe('whether a prompt has something to save', () => {
    test('a draft just loaded has nothing', () => {
        assert.equal(samePromptDraft(toPromptDraft(prompt), stored), true)
    })

    const edits: Array<[string, Partial<PromptDraft>]> = [
        ['name', { name: '续写二' }],
        ['description', { description: '' }],
        ['category', { category: 'component' }],
        ['messages', { messages: [{ id: 'm1', role: 'system', content: '接着写下去。' }] }],
        ['inputs', { inputs: [{ id: 'i1', name: '字数', type: 'text' }] as unknown as PromptDraft['inputs'] }],
        ['isNsfw', { isNsfw: true }],
        ['agentCallMode', { agentCallMode: 'agent_direct' as PromptDraft['agentCallMode'] }],
        ['modelRefs', { modelRefs: [...stored.modelRefs].reverse() }],
        ['modelSetIds', { modelSetIds: [] }],
    ]
    for (const [field, edit] of edits) {
        test(`an edit of ${field} counts`, () => {
            assert.equal(samePromptDraft({ ...stored, ...edit }, stored), false)
        })
    }

    test('every field that is sent is one that counts', () => {
        assert.deepEqual(edits.map(([field]) => field).sort(), Object.keys(toPromptUpdate(stored)).sort())
    })

    test('the history does not count: the server adds to it with each save', () => {
        const saved = { ...stored, history: [{ id: 'h1', content: '接着写。', createdAt: prompt.createdAt }] as unknown as PromptDraft['history'] }
        assert.equal(samePromptDraft(saved, stored), true)
    })
})

describe('whether the models of a read-only prompt changed', () => {
    test('text does not count', () => {
        const renamed: PromptDraft = { ...stored, name: '续写二' }
        assert.equal(sameModelBindings(renamed, stored), true)
    })

    test('the order of the models does', () => {
        assert.equal(sameModelBindings({ ...stored, modelRefs: [...stored.modelRefs].reverse() }, stored), false)
    })

    test('the order of the fields in a reply does not', () => {
        const replied = toPromptDraft({ ...prompt, modelRefs: prompt.modelRefs.map(({ connectionId, modelId }) => ({ modelId, connectionId })) })
        assert.equal(sameModelBindings(replied, stored), true)
        assert.equal(samePromptDraft(replied, stored), true)
    })
})
