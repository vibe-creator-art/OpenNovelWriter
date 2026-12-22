import type { PromptInputDefinition } from '@/lib/prompt-inputs'

export const STARLIGHT_VERSION = '1.8.0'
export const STARLIGHT_REPO_URL = 'https://github.com/NoahFoya/ST-PresetAssistant'
export const STARLIGHT_AUTHOR = 'NoahFoya'
export const STARLIGHT_LICENSE_LABEL = 'CC BY-NC-ND 4.0'

export const STARLIGHT_PROMPT_PRESET_ID = 'preset-starlight'
export const STARLIGHT_PROMPT_NAME = '预设-星光续写'

export const STARLIGHT_SKILL_PRESETS = [
    { presetId: 'skill-starlight-direct', name: '星光-Agent直写' },
    { presetId: 'skill-starlight-model', name: '星光-模型写作' },
] as const

export type StarlightSectionKey = 'core' | 'narrative' | 'additional'

export type StarlightInputId =
    | 'sl_persona'
    | 'sl_pov'
    | 'sl_style'
    | 'sl_pace'
    | 'sl_length'
    | 'sl_writing_spec'
    | 'sl_focus'
    | 'sl_desc_addon'
    | 'sl_nsfw_bias'
    | 'sl_nsfw_addon'
    | 'sl_plot_tendency'
    | 'sl_personality_tendency'
    | 'sl_nsfw_settings'
    | 'sl_input_mode'
    | 'sl_cot_pre'
    | 'sl_cot_main'
    | 'sl_output_planning'

export type StarlightProfileInputId = Exclude<StarlightInputId, 'sl_input_mode' | 'sl_output_planning'>

export type StarlightInputValue =
    | { kind: 'custom'; dropdownOptionIds: string[]; text: string }
    | { kind: 'checkbox'; checked: boolean }

export type StarlightValuesMap = Partial<Record<StarlightInputId, StarlightInputValue>>

export type StarlightProfileSnapshot = Record<StarlightProfileInputId, string[]>

export interface StarlightFeatureProfile {
    id: string
    label: string
    labelEn?: string
    builtin: boolean
    snapshot: StarlightProfileSnapshot
}

export const STARLIGHT_SIGNATURE_INPUT_IDS: readonly StarlightInputId[] = [
    'sl_pov',
    'sl_style',
    'sl_cot_main',
]

export const STARLIGHT_PROFILE_INPUT_IDS: readonly StarlightProfileInputId[] = [
    'sl_persona',
    'sl_pov',
    'sl_style',
    'sl_pace',
    'sl_length',
    'sl_writing_spec',
    'sl_focus',
    'sl_desc_addon',
    'sl_nsfw_bias',
    'sl_nsfw_addon',
    'sl_plot_tendency',
    'sl_personality_tendency',
    'sl_nsfw_settings',
    'sl_cot_pre',
    'sl_cot_main',
]

export const STARLIGHT_MANAGED_INPUT_IDS: readonly StarlightInputId[] = [
    ...STARLIGHT_PROFILE_INPUT_IDS,
    'sl_input_mode',
    'sl_output_planning',
]

export const STARLIGHT_SECTIONS: ReadonlyArray<{
    key: StarlightSectionKey
    inputIds: readonly StarlightInputId[]
}> = [
    {
        key: 'core',
        inputIds: ['sl_persona', 'sl_input_mode', 'sl_cot_pre', 'sl_cot_main', 'sl_output_planning'],
    },
    {
        key: 'narrative',
        inputIds: [
            'sl_pov',
            'sl_style',
            'sl_pace',
            'sl_length',
            'sl_writing_spec',
            'sl_focus',
            'sl_desc_addon',
            'sl_nsfw_bias',
            'sl_nsfw_addon',
        ],
    },
    {
        key: 'additional',
        inputIds: ['sl_plot_tendency', 'sl_personality_tendency', 'sl_nsfw_settings'],
    },
]

export const STARLIGHT_FACTORY_DEFAULTS: Record<StarlightInputId, StarlightInputValue> = {
    sl_persona: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_pov: { kind: 'custom', dropdownOptionIds: ['yd_pov_3rd_limited'], text: '' },
    sl_style: { kind: 'custom', dropdownOptionIds: ['yd_style_natural'], text: '' },
    sl_pace: { kind: 'custom', dropdownOptionIds: ['yd_pace_auto'], text: '' },
    sl_length: { kind: 'custom', dropdownOptionIds: ['yd_length_medium'], text: '' },
    sl_writing_spec: { kind: 'custom', dropdownOptionIds: ['yd_writing_spec_general'], text: '' },
    sl_focus: { kind: 'custom', dropdownOptionIds: ['yd_focus_balance'], text: '' },
    sl_desc_addon: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_nsfw_bias: { kind: 'custom', dropdownOptionIds: ['yd_nsfw_bias_neutral'], text: '' },
    sl_nsfw_addon: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_plot_tendency: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_personality_tendency: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_nsfw_settings: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_input_mode: { kind: 'custom', dropdownOptionIds: ['yd_input_expand'], text: '' },
    sl_cot_pre: { kind: 'custom', dropdownOptionIds: [], text: '' },
    sl_cot_main: { kind: 'custom', dropdownOptionIds: ['yd_cot_heavy_story'], text: '' },
    sl_output_planning: { kind: 'checkbox', checked: true },
}

/**
 * The 9 built-in feature profiles from ST-PresetAssistant v1.8.0, mapped to the
 * story-mode thinking option IDs (`yd_cot_*_story`). Like the original preset,
 * switching a feature profile leaves `sl_input_mode` and `sl_output_planning` untouched.
 */
export const STARLIGHT_BUILTIN_PROFILES: readonly StarlightFeatureProfile[] = [
    {
        id: 'default',
        label: '默认',
        labelEn: 'Default',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_natural'],
            sl_pace: ['yd_pace_auto'],
            sl_length: ['yd_length_medium'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: [],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: [],
            sl_cot_main: ['yd_cot_heavy_story'],
        },
    },
    {
        id: 'light_novel',
        label: '日轻',
        labelEn: 'Light Novel',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_light_novel'],
            sl_pace: ['yd_pace_auto'],
            sl_length: ['yd_length_medium'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_dialogue'],
            sl_desc_addon: [],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: [],
            sl_cot_main: ['yd_cot_light_story'],
        },
    },
    {
        id: 'romance',
        label: '暧昧拉扯',
        labelEn: 'Slow Burn',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_sensual'],
            sl_pace: ['yd_pace_slow'],
            sl_length: ['yd_length_medium'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: ['yd_desc_subtext'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: ['yd_cot_knowledge'],
            sl_cot_main: ['yd_cot_heavy_story'],
        },
    },
    {
        id: 'smut',
        label: '肉文',
        labelEn: 'Explicit',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_pulp_smut'],
            sl_pace: ['yd_pace_slow'],
            sl_length: ['yd_length_long'],
            sl_writing_spec: ['yd_writing_spec_relaxed'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: ['yd_desc_sensory'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: [],
            sl_cot_main: ['yd_cot_light_story'],
        },
    },
    {
        id: 'doujin',
        label: '本子风',
        labelEn: 'Doujin',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_fervor'],
            sl_pace: ['yd_pace_slow'],
            sl_length: ['yd_length_long'],
            sl_writing_spec: ['yd_writing_spec_relaxed'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: ['yd_desc_sensory'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: ['yd_nsfw_detail_manga_sfx', 'yd_nsfw_detail_exaggerated', 'yd_nsfw_detail_nonrealistic'],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: [],
            sl_cot_main: ['yd_cot_light_story'],
        },
    },
    {
        id: 'fanfic',
        label: '同人',
        labelEn: 'Fanfic',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_natural'],
            sl_pace: ['yd_pace_auto'],
            sl_length: ['yd_length_medium'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: [],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: ['yd_cot_fanfic_check', 'yd_cot_knowledge'],
            sl_cot_main: ['yd_cot_role_immersion_story'],
        },
    },
    {
        id: 'web_novel',
        label: '爽文',
        labelEn: 'Web Novel',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_web_brisk'],
            sl_pace: ['yd_pace_fast'],
            sl_length: ['yd_length_medium'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_action'],
            sl_desc_addon: ['yd_desc_climax'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: [],
            sl_cot_main: ['yd_cot_light_story'],
        },
    },
    {
        id: 'ensemble',
        label: '群像',
        labelEn: 'Ensemble',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_natural'],
            sl_pace: ['yd_pace_auto'],
            sl_length: ['yd_length_long'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: ['yd_desc_subtext'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: ['yd_cot_knowledge', 'yd_cot_multi_char'],
            sl_cot_main: ['yd_cot_review_story'],
        },
    },
    {
        id: 'classical',
        label: '古风',
        labelEn: 'Classical',
        builtin: true,
        snapshot: {
            sl_persona: [],
            sl_pov: ['yd_pov_3rd_limited'],
            sl_style: ['yd_style_classical'],
            sl_pace: ['yd_pace_auto'],
            sl_length: ['yd_length_long'],
            sl_writing_spec: ['yd_writing_spec_general'],
            sl_focus: ['yd_focus_balance'],
            sl_desc_addon: ['yd_desc_attire', 'yd_desc_subtext'],
            sl_nsfw_bias: ['yd_nsfw_bias_neutral'],
            sl_nsfw_addon: [],
            sl_plot_tendency: [],
            sl_personality_tendency: [],
            sl_nsfw_settings: [],
            sl_cot_pre: ['yd_cot_knowledge'],
            sl_cot_main: ['yd_cot_role_immersion_story'],
        },
    },
]

const MANAGED_ID_SET = new Set<string>(STARLIGHT_MANAGED_INPUT_IDS)

export function isStarlightInputId(id: string): id is StarlightInputId {
    return MANAGED_ID_SET.has(id)
}

/**
 * Identifies prompts belonging to Starlight: either cloned directly from the official
 * `preset-starlight` preset, or user-cloned editable copies that retain Starlight's
 * signature input IDs.
 */
export function isStarlightPrompt(prompt: {
    category: string
    sourcePresetId?: string | null
    inputs: readonly PromptInputDefinition[]
}): boolean {
    if (prompt.category !== 'chapter_continuation') return false
    if (prompt.sourcePresetId === STARLIGHT_PROMPT_PRESET_ID) return true
    const inputIds = new Set(prompt.inputs.map((input) => input.id))
    return STARLIGHT_SIGNATURE_INPUT_IDS.every((id) => inputIds.has(id))
}

/** Read current default values for all Starlight-managed inputs on a prompt. */
export function extractStarlightValues(inputs: readonly PromptInputDefinition[]): StarlightValuesMap {
    const values: StarlightValuesMap = {}
    for (const input of inputs) {
        if (!isStarlightInputId(input.id)) continue
        if (input.type === 'checkbox') {
            values[input.id] = { kind: 'checkbox', checked: input.checkbox.defaultChecked }
        } else if (input.type === 'custom') {
            values[input.id] = {
                kind: 'custom',
                dropdownOptionIds: [...input.custom.defaultContent.dropdownOptionIds],
                text: input.custom.defaultContent.text,
            }
        }
    }
    return values
}

/**
 * Returns a new `PromptInputDefinition[]` where ONLY the default values (`defaultContent`
 * or `defaultChecked`) of existing Starlight-managed inputs are updated. Option content,
 * labels, order, and non-Starlight inputs are left strictly untouched.
 */
export function applyStarlightDefaultsToInputs(
    inputs: readonly PromptInputDefinition[],
    patch: StarlightValuesMap
): PromptInputDefinition[] {
    return inputs.map((input) => {
        if (!isStarlightInputId(input.id)) return input
        const next = patch[input.id]
        if (!next) return input

        if (input.type === 'checkbox' && next.kind === 'checkbox') {
            return {
                ...input,
                checkbox: {
                    ...input.checkbox,
                    defaultChecked: Boolean(next.checked),
                },
            }
        }

        if (input.type === 'custom' && next.kind === 'custom') {
            const validOptionIds = new Set(input.custom.dropdown.options.map((option) => option.id))
            const seen = new Set<string>()
            let dropdownOptionIds = (Array.isArray(next.dropdownOptionIds) ? next.dropdownOptionIds : [])
                .filter((id): id is string => typeof id === 'string' && validOptionIds.has(id))
                .filter((id) => {
                    if (seen.has(id)) return false
                    seen.add(id)
                    return true
                })
            if (!input.custom.dropdown.allowMultiple) {
                dropdownOptionIds = dropdownOptionIds.slice(0, 1)
            }
            const rawText = input.custom.text.enabled && typeof next.text === 'string' ? next.text.trim() : ''
            // For single-select + text (like 篇幅), custom text and dropdown selection are mutually exclusive.
            const finalIds = !input.custom.dropdown.allowMultiple && rawText ? [] : dropdownOptionIds
            return {
                ...input,
                custom: {
                    ...input.custom,
                    defaultContent: {
                        dropdownOptionIds: finalIds,
                        text: finalIds.length > 0 && !input.custom.dropdown.allowMultiple ? '' : rawText,
                    },
                },
            }
        }

        return input
    })
}

/** Convert a feature profile snapshot into a StarlightValuesMap patch. */
export function profileSnapshotToValues(snapshot: StarlightProfileSnapshot): StarlightValuesMap {
    const patch: StarlightValuesMap = {}
    for (const id of STARLIGHT_PROFILE_INPUT_IDS) {
        patch[id] = {
            kind: 'custom',
            dropdownOptionIds: [...(snapshot[id] ?? [])],
            text: '',
        }
    }
    return patch
}

/** Capture the 15 profile-managed groups from current defaults. */
export function valuesToProfileSnapshot(values: StarlightValuesMap): StarlightProfileSnapshot {
    const snapshot = {} as StarlightProfileSnapshot
    for (const id of STARLIGHT_PROFILE_INPUT_IDS) {
        const current = values[id]
        snapshot[id] = current?.kind === 'custom' ? [...current.dropdownOptionIds] : []
    }
    return snapshot
}

/** Compare current defaults against a feature profile snapshot (order-insensitive for multi-select). */
export function matchesFeatureProfile(values: StarlightValuesMap, profile: StarlightFeatureProfile): boolean {
    for (const id of STARLIGHT_PROFILE_INPUT_IDS) {
        const current = values[id]
        const curIds = current?.kind === 'custom' ? current.dropdownOptionIds : []
        const curText = current?.kind === 'custom' ? current.text.trim() : ''
        if (curText) return false
        const target = profile.snapshot[id] ?? []
        if (curIds.length !== target.length) return false
        const curSorted = [...curIds].sort()
        const targetSorted = [...target].sort()
        if (curSorted.some((item, idx) => item !== targetSorted[idx])) return false
    }
    return true
}

/** Compact option summary sent to the floating panel (without bulky prompt content strings). */
export interface StarlightControlOption {
    id: string
    label: string
    description: string | null
}

export interface StarlightControlInput {
    id: StarlightInputId
    name: string
    description: string | null
    type: 'custom' | 'checkbox'
    allowMultiple?: boolean
    textEnabled?: boolean
    textPlaceholder?: string
    options?: StarlightControlOption[]
    checkboxDisplayName?: string
}

export interface StarlightPromptSummary {
    id: string
    name: string
    sourcePresetId: string | null
    sourcePresetRevision: number | null
    isDefaultContinuation: boolean
    boundModelCount: number
    controls: StarlightControlInput[]
    values: StarlightValuesMap
}

export interface StarlightSkillStatus {
    presetId: string
    name: string
    installed: boolean
    enabled: boolean
    skillId: string | null
    needsUpdate: boolean
}

export interface StarlightPluginStateResponse {
    presetRevision: number | null
    prompts: StarlightPromptSummary[]
    skills: StarlightSkillStatus[]
    customProfiles: StarlightFeatureProfile[]
}

export function buildStarlightControls(inputs: readonly PromptInputDefinition[]): StarlightControlInput[] {
    const byId = new Map(inputs.map((input) => [input.id, input]))
    const controls: StarlightControlInput[] = []
    for (const id of STARLIGHT_MANAGED_INPUT_IDS) {
        const input = byId.get(id)
        if (!input) continue
        if (input.type === 'checkbox') {
            controls.push({
                id,
                name: input.name,
                description: input.description,
                type: 'checkbox',
                checkboxDisplayName: input.checkbox.displayName,
            })
        } else if (input.type === 'custom') {
            controls.push({
                id,
                name: input.name,
                description: input.description,
                type: 'custom',
                allowMultiple: input.custom.dropdown.allowMultiple,
                textEnabled: input.custom.text.enabled,
                textPlaceholder: input.custom.text.placeholder,
                options: input.custom.dropdown.options.map((opt) => ({
                    id: opt.id,
                    label: opt.label,
                    description: opt.description,
                })),
            })
        }
    }
    return controls
}
