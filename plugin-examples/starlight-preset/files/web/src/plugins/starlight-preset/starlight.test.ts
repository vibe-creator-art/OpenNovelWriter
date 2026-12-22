import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import starlightAsset from '@/presets/assets/preset-starlight.json'
import continuationAsset from '@/presets/assets/preset-50l0ku.json'
import { buildTermMentionMatcher, findMentionedTermIds } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import { createPromptContentResolvers } from '@/lib/prompt-content-resolvers'
import {
    indexPromptInputs,
    normalizePromptInputValue,
    renderPromptCustomInputValue,
    type PromptInputDefinition,
} from '@/lib/prompt-inputs'
import { parsePromptPresetAsset } from '@/lib/prompt-preset'
import { renderPromptTemplateMessages, type PromptTemplateInputValue } from '@/lib/prompt-template-render'
import { validatePromptLibrary } from '@/lib/prompt-validation'
import { parseSkillPresetAsset } from '@/lib/skill-preset'
import { parseSkillContent, parseSkillOnwMetadataText } from '@/lib/server/skill-storage'
import { renderTermTemplateValue } from '@/lib/term-template'
import {
    applyStarlightDefaultsToInputs,
    extractStarlightValues,
    isStarlightPrompt,
    matchesFeatureProfile,
    profileSnapshotToValues,
    STARLIGHT_BUILTIN_PROFILES,
    STARLIGHT_FACTORY_DEFAULTS,
    STARLIGHT_PROMPT_PRESET_ID,
    STARLIGHT_SKILL_PRESETS,
    valuesToProfileSnapshot,
    type StarlightValuesMap,
} from '@/plugins/starlight-preset/constants'

const parsed = parsePromptPresetAsset(starlightAsset)
assert.ok(parsed.ok, parsed.ok ? undefined : parsed.detail)
const preset = parsed.preset
const entry = preset.bundle.prompts[0]

const sampleTerms: TermEntry[] = [
    { id: 'hero', categoryId: 'characters', title: '萧景', description: '年轻剑客' },
    { id: 'heroine', categoryId: 'characters', title: '白冰儿', description: '神秘医女' },
]
const termsById = new Map(sampleTerms.map((term) => [term.id, term]))
const matcher = buildTermMentionMatcher(sampleTerms)
const resolveTermValue = (id: string) =>
    renderTermTemplateValue({ entry: termsById.get(id) ?? null, termsById, includeRelations: false, includeExperiences: false })

function renderWithInputs(inputs: PromptInputDefinition[], contextOverrides: Record<string, string> = {}) {
    const byName = indexPromptInputs(inputs)
    const extraInput = inputs.find((item) => item.type === 'content_selection')
    assert.ok(extraInput?.type === 'content_selection')
    const content = createPromptContentResolvers({
        getInput: (name) => (name === extraInput.name ? { input: extraInput, selections: [] } : null),
        resources: {
            acts: [],
            chapters: [],
            chaptersById: new Map(),
            novelOutlineFull: '',
            outlineTextByActNumber: new Map(),
            outlineTextByChapterId: new Map(),
        },
        termsById,
        snippets: [],
        resolveTermValue,
        locale: 'zh-CN',
    })

    return renderPromptTemplateMessages({
        texts: entry.messages.map((message) => message.content),
        context: {
            novelLanguage: 'zh-CN',
            novelStorySoFar: '前情摘要。',
            actOutline: '本卷细纲。',
            chapterOutline: '本章细纲：萧景在雨夜遇到白冰儿。',
            chapterTextBefore: '雨势渐大，石阶湿滑。',
            chapterTextAfter: '',
            instruction: '萧景在檐下避雨时遇见负伤的白冰儿，两人试探交谈。',
            ...contextOverrides,
        },
        resolvers: {
            resolveInput: (name): PromptTemplateInputValue | null => {
                const input = byName.get(name.trim().toLowerCase())
                if (!input) return null
                if (input.type === 'content_selection') return content.resolveContentInput(name)
                if (input.type === 'checkbox') return { kind: 'checkbox', checked: input.checkbox.defaultChecked }
                const value = normalizePromptInputValue(input, undefined)
                return { kind: 'text', value: value.kind === 'custom' ? renderPromptCustomInputValue(input, value) : '' }
            },
            resolveInclude: () => null,
            resolveTextTermIds: (text) => [...findMentionedTermIds(text, matcher)],
            applyTermPolicy: content.applyTermPolicy,
            resolveTermValue,
        },
    })
}

test('Starlight prompt preset parses, validates with zero issues, and is self-contained', () => {
    assert.equal(preset.metadata.presetId, STARLIGHT_PROMPT_PRESET_ID)
    assert.equal(preset.bundle.prompts.length, 1)
    assert.equal(entry.category, 'chapter_continuation')
    assert.equal(entry.messages.length, 2)
    assert.equal(entry.messages[0].role, 'system')
    assert.equal(entry.messages[1].role, 'user')

    const issues = validatePromptLibrary({
        prompts: new Map([[entry.name, entry]]),
        resolveComponent: () => null,
    })
    const found = issues.get(entry.name)
    assert.ok(found)
    assert.deepEqual([found.errors, found.warnings, found.inEntries], [[], [], { errors: [], warnings: [] }])
})

test('Starlight prompt renders cleanly with default options and contains no ST-only artifacts', () => {
    const rendered = renderWithInputs(entry.inputs)
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    const [system, user] = rendered.texts
    assert.match(system, /<core_rules>/)
    assert.match(system, /<narrative_rules>/)
    assert.match(system, /自然叙事|现代白话|平实/)
    assert.match(system, /800~1200 字/)
    assert.match(system, /<execution_rules>/)
    assert.match(system, /<Planning>/)
    assert.match(system, /<Content>/)
    assert.doesNotMatch(system, /<additional_settings>/)
    assert.doesNotMatch(system, /\{\{user\}\}|<chat_history>|<draft>|<\/ToBeContinue>/)
    assert.doesNotMatch(system, /\n[\t ]*\n[\t ]*\n/)

    assert.match(user, /<story_setting>/)
    assert.match(user, /<TermKnowledge>/)
    assert.match(user, /萧景/)
    assert.match(user, /<PreviousText>/)
    assert.match(user, /<Instruction>/)
    assert.match(user, /<core_task>/)
    assert.doesNotMatch(user, /\n[\t ]*\n[\t ]*\n/)
})

test('all 9 built-in Starlight feature profiles apply cleanly and render without errors', () => {
    for (const profile of STARLIGHT_BUILTIN_PROFILES) {
        const patchedInputs = applyStarlightDefaultsToInputs(entry.inputs, profileSnapshotToValues(profile.snapshot))
        const values = extractStarlightValues(patchedInputs)
        assert.equal(matchesFeatureProfile(values, profile), true, `profile ${profile.id} should match after apply`)
        assert.deepEqual(valuesToProfileSnapshot(values), profile.snapshot, `snapshot round-trip for ${profile.id}`)

        const rendered = renderWithInputs(patchedInputs)
        assert.deepEqual(rendered.errors, [], `errors in profile ${profile.id}`)
        assert.deepEqual(rendered.warnings, [], `warnings in profile ${profile.id}`)
        assert.doesNotMatch(rendered.texts.join('\n'), /\{\{user\}\}|<chat_history>|<draft>/)
    }
})

test('length supports 1800-2500 tier and custom free-text length mutually exclusively', () => {
    const xlongInputs = applyStarlightDefaultsToInputs(entry.inputs, {
        sl_length: { kind: 'custom', dropdownOptionIds: ['yd_length_xlong'], text: '' },
    })
    const xlongRendered = renderWithInputs(xlongInputs)
    assert.deepEqual(xlongRendered.errors, [])
    assert.match(xlongRendered.texts[0], /1800~2500 字/)

    const customInputs = applyStarlightDefaultsToInputs(entry.inputs, {
        sl_length: { kind: 'custom', dropdownOptionIds: ['yd_length_medium'], text: '2400字' },
    })
    const extracted = extractStarlightValues(customInputs)
    assert.deepEqual(extracted.sl_length, { kind: 'custom', dropdownOptionIds: [], text: '2400字' })
    const customRendered = renderWithInputs(customInputs)
    assert.deepEqual(customRendered.errors, [])
    assert.match(customRendered.texts[0], /## 参考篇幅\n- 本轮故事正文参考篇幅约 2400字/)
})

test('disabling all optional rules cleanly omits empty XML containers and Planning instructions', () => {
    const emptyPatch: StarlightValuesMap = {
        sl_persona: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_pov: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_style: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_pace: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_length: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_writing_spec: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_focus: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_desc_addon: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_nsfw_bias: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_nsfw_addon: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_plot_tendency: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_personality_tendency: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_nsfw_settings: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_input_mode: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_cot_pre: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_cot_main: { kind: 'custom', dropdownOptionIds: [], text: '' },
        sl_output_planning: { kind: 'checkbox', checked: false },
    }
    const cleared = applyStarlightDefaultsToInputs(entry.inputs, emptyPatch)
    const rendered = renderWithInputs(cleared)
    assert.deepEqual(rendered.errors, [])
    assert.deepEqual(rendered.warnings, [])
    assert.doesNotMatch(rendered.texts[0], /<narrative_rules>|<additional_settings>|## 叙事推理|<Planning>/)
    assert.match(rendered.texts[0], /<Content>/)
})

test('applyStarlightDefaultsToInputs rejects unknown IDs and never alters option content', () => {
    const beforeStyle = entry.inputs.find((item) => item.id === 'sl_style')
    assert.ok(beforeStyle?.type === 'custom')
    const updated = applyStarlightDefaultsToInputs(entry.inputs, {
        sl_style: { kind: 'custom', dropdownOptionIds: ['nonexistent_id', 'yd_style_classical'], text: 'ignored' },
    })
    const afterStyle = updated.find((item) => item.id === 'sl_style')
    assert.ok(afterStyle?.type === 'custom')
    assert.deepEqual(afterStyle.custom.defaultContent, { dropdownOptionIds: ['yd_style_classical'], text: '' })
    assert.deepEqual(afterStyle.custom.dropdown.options, beforeStyle.custom.dropdown.options)

    const reset = applyStarlightDefaultsToInputs(updated, STARLIGHT_FACTORY_DEFAULTS)
    assert.deepEqual(extractStarlightValues(reset), STARLIGHT_FACTORY_DEFAULTS)
})

test('isStarlightPrompt matches official and cloned Starlight prompts and excludes generic continuation prompt', () => {
    assert.equal(isStarlightPrompt({ category: entry.category, sourcePresetId: STARLIGHT_PROMPT_PRESET_ID, inputs: entry.inputs }), true)
    assert.equal(isStarlightPrompt({ category: entry.category, sourcePresetId: null, inputs: entry.inputs }), true)

    const genericParsed = parsePromptPresetAsset(continuationAsset)
    assert.ok(genericParsed.ok)
    const generic = genericParsed.preset.bundle.prompts[0]
    assert.equal(isStarlightPrompt({ category: generic.category, sourcePresetId: 'preset-50l0ku', inputs: generic.inputs }), false)
})

test('both Starlight skill presets parse cleanly with expected names and ai_chat category', () => {
    const skillAssetsRoot = path.join(process.cwd(), 'src', 'skill-presets', 'assets')
    for (const { presetId, name } of STARLIGHT_SKILL_PRESETS) {
        const dir = path.join(skillAssetsRoot, presetId)
        const manifest = parseSkillPresetAsset(JSON.parse(fs.readFileSync(path.join(dir, 'preset.json'), 'utf8')))
        assert.ok(manifest.ok, manifest.ok ? undefined : manifest.detail)
        assert.equal(manifest.preset.metadata.presetId, presetId)
        assert.equal(manifest.preset.metadata.name, name)

        const skill = parseSkillContent(fs.readFileSync(path.join(dir, 'skill', 'SKILL.md'), 'utf8'))
        const meta = parseSkillOnwMetadataText(fs.readFileSync(path.join(dir, 'skill', 'onw.json'), 'utf8'))
        assert.equal(skill.name, name)
        assert.equal(meta.category, 'ai_chat')
    }
})
