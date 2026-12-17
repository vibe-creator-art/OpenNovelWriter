/**
 * NovelAI's image models and what each of them takes. The service has no list of its image models,
 * so a new one is added here.
 */
export const NAI_MODEL_IDS = [
    'nai-diffusion-5-full',
    'nai-diffusion-5-full-medium',
    'nai-diffusion-5-curated',
    'nai-diffusion-4-5-full',
    'nai-diffusion-4-5-curated',
] as const

export type NaiModelId = (typeof NAI_MODEL_IDS)[number]

export const NAI_DEFAULT_MODEL: NaiModelId = 'nai-diffusion-5-full'

export const NAI_NEGATIVE_PRESETS = ['heavy', 'light', 'human', 'furry', 'none'] as const
export type NaiNegativePreset = (typeof NAI_NEGATIVE_PRESETS)[number]

export const NAI_SAMPLERS = ['k_euler_ancestral', 'k_euler', 'k_dpmpp_2s_ancestral', 'k_dpmpp_2m', 'k_dpmpp_2m_sde', 'k_dpmpp_sde'] as const
export type NaiSampler = (typeof NAI_SAMPLERS)[number]

export type NaiModel = {
    /** V5 takes its settings in another shape than V4.5. */
    generation: 'v5' | 'v4.5'
    guidance: number
    maxCharacters: number
    /** Added to the end of the base prompt, the way novelai.net's quality tags switch does. */
    qualityTags: string
    negativePresets: Partial<Record<NaiNegativePreset, string>>
    /** The model that repaints a part of an image. V5 Curated has none of its own. */
    inpaint: { id: string; as: NaiModelId }
    /** Precise Reference: the character, style or outfit taken from a picture. */
    preciseReference: boolean
    /** Vibe Transfer: the mood taken from a picture. */
    vibeTransfer: boolean
    /** Settings the service fixes for this model. */
    fixed?: { steps: number; sampler: NaiSampler; negativePreset: NaiNegativePreset }
}

const V5_HEAVY = 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page'
const FURRY = '{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic'
const HUMAN_EXTRA = ', @_@, mismatched pupils, glowing eyes, bad anatomy'

const V5: Omit<NaiModel, 'inpaint'> = {
    generation: 'v5',
    guidance: 7,
    maxCharacters: 22,
    qualityTags: ', very aesthetic, masterpiece, no text',
    negativePresets: {
        heavy: `nsfw, ${V5_HEAVY}`,
        light: 'nsfw, lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
        human: `nsfw, ${V5_HEAVY}${HUMAN_EXTRA}`,
        furry: `nsfw, ${FURRY}`,
    },
    preciseReference: true,
    vibeTransfer: false,
}

export const NAI_MODELS: Record<NaiModelId, NaiModel> = {
    'nai-diffusion-5-full': {
        ...V5,
        inpaint: { id: 'nai-diffusion-5-full-inpainting', as: 'nai-diffusion-5-full' },
    },
    'nai-diffusion-5-full-medium': {
        ...V5,
        inpaint: { id: 'nai-diffusion-5-full-medium-inpainting', as: 'nai-diffusion-5-full-medium' },
        preciseReference: false,
        fixed: { steps: 14, sampler: 'k_euler_ancestral', negativePreset: 'heavy' },
    },
    'nai-diffusion-5-curated': {
        ...V5,
        inpaint: { id: 'nai-diffusion-4-5-curated-inpainting', as: 'nai-diffusion-4-5-curated' },
    },
    'nai-diffusion-4-5-full': {
        generation: 'v4.5',
        guidance: 5,
        maxCharacters: 6,
        qualityTags: ', location, very aesthetic, masterpiece, no text',
        negativePresets: {
            heavy: `nsfw, ${V5_HEAVY}`,
            light: 'nsfw, lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page',
            human: `nsfw, ${V5_HEAVY}${HUMAN_EXTRA}`,
            furry: `nsfw, ${FURRY}`,
        },
        inpaint: { id: 'nai-diffusion-4-5-full-inpainting', as: 'nai-diffusion-4-5-full' },
        preciseReference: true,
        vibeTransfer: true,
    },
    'nai-diffusion-4-5-curated': {
        generation: 'v4.5',
        guidance: 5,
        maxCharacters: 6,
        qualityTags: ', location, masterpiece, no text, -0.8::feet::, rating:general',
        negativePresets: {
            heavy: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page',
            light: 'blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page',
            human: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page',
        },
        inpaint: { id: 'nai-diffusion-4-5-curated-inpainting', as: 'nai-diffusion-4-5-curated' },
        preciseReference: true,
        vibeTransfer: true,
    },
}

/** The sizes an Opus subscription draws without Anlas end here; larger images cost Anlas on every plan. */
export const NAI_FREE_PIXELS = 1024 * 1024
export const NAI_FREE_STEPS = 28
export const NAI_MAX_PIXELS = 3_047_424
export const NAI_DEFAULT_SIZE = { width: 832, height: 1216 }
