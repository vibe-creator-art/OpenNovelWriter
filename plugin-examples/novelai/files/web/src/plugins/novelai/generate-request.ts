import { randomBytes, randomInt } from 'node:crypto'

import { NAI_MODELS, type NaiModelId, type NaiNegativePreset, type NaiSampler } from './models'

export type NaiCharacter = {
    prompt: string
    negativePrompt: string
    /** Where the character stands, as fractions of the image; null leaves it to the model. */
    position: { x: number; y: number } | null
}

export const NAI_REFERENCE_TYPES = ['character', 'style', 'character_style', 'outfit'] as const
export type NaiReferenceType = (typeof NAI_REFERENCE_TYPES)[number]

export type NaiReference = {
    /** PNG prepared for the model (images.ts). */
    image: Buffer
    type: NaiReferenceType
    strength: number
    /** V4.5 only. */
    fidelity: number
    /** Whether the character also keeps the outfit of the picture. V5 only; null is novelai.net's default. */
    keepOutfit: boolean | null
}

export type NaiGenerateInput = {
    model: NaiModelId
    prompt: string
    negativePrompt: string
    negativePreset: NaiNegativePreset
    qualityTags: boolean
    characters: NaiCharacter[]
    width: number
    height: number
    steps: number
    guidance: number
    guidanceRescale: number
    sampler: NaiSampler
    seed: number
    transparentBackground: boolean
    /** Draw over an image (img2img), or with a mask repaint a part of it (inpainting). PNGs of the output size. */
    base: { image: Buffer; mask: Buffer | null; strength: number; noise: number } | null
    references: NaiReference[]
    /** Vibe Transfer: pictures already encoded by /ai/encode-vibe. */
    vibes: Array<{ encoded: Buffer; strength: number }>
}

/** A JSON body whose image fields hold the names of multipart parts, and those parts. */
export type NaiRequestBody = { json: Record<string, unknown>; images: Map<string, Buffer> }

const NEGATIVE_PRESET_HINT: Record<NaiNegativePreset, number> = { none: 0, heavy: 2, light: 3, human: 4, furry: 5 }
/** V4 models know 25 places; novelai.net moves a character to the middle of the nearest one. */
const V4_PLACES = [0.1, 0.3, 0.5, 0.7, 0.9]

export function randomNaiSeed() {
    return randomInt(0, 4_294_967_288)
}

/**
 * The body of POST /ai/generate-image, in the shape novelai.net itself sends: every image is a part
 * of its own. Pass values already checked against the model (tools/nai.ts).
 */
export function buildNaiGenerateRequest(input: NaiGenerateInput): NaiRequestBody {
    const inpainting = input.base?.mask != null
    const requested = NAI_MODELS[input.model]
    // Repainting on V5 Curated runs on V4.5 Curated, and so by that model's rules.
    const modelId = inpainting ? requested.inpaint.id : input.model
    const model = inpainting ? NAI_MODELS[requested.inpaint.as] : requested
    const v5 = model.generation === 'v5'

    const prompt = withPromptTags(input, v5, model.qualityTags)
    const negative = negativePrompt(input, model.negativePresets[input.negativePreset] ?? '')
    const placed = input.characters.some((character) => character.position)
    const characters = input.characters.map((character) => ({ ...character, center: center(character.position, v5) }))

    const parameters: Record<string, unknown> = {
        params_version: v5 ? 4 : 3,
        width: input.width,
        height: input.height,
        steps: input.steps,
        scale: input.guidance,
        sampler: input.sampler,
        noise_schedule: 'karras',
        seed: input.seed,
        n_samples: 1,
        ...(model.fixed ? {} : { cfg_rescale: input.guidanceRescale }),
        ...(input.sampler === 'k_euler_ancestral' ? { deliberate_euler_ancestral_bug: false, prefer_brownian: true } : {}),
        legacy: false,
        legacy_uc: false,
        legacy_v3_extend: false,
        dynamic_thresholding: false,
        controlnet_strength: 1,
        image_format: 'png',
        tag_hint_qt: input.qualityTags ? 1 : 0,
        tag_hint_uc_preset: NEGATIVE_PRESET_HINT[input.negativePreset],
        ...(v5 ? { straight_alpha: true } : {}),
        ...(v5 && input.transparentBackground ? { tag_hint_transparent_background: true } : {}),
        negative_prompt: negative,
        use_coords: placed,
        characterPrompts: characters.map((character) => ({
            prompt: character.prompt, uc: character.negativePrompt, center: character.center, enabled: true,
        })),
        v4_prompt: {
            caption: {
                base_caption: prompt,
                char_captions: characters.map((character) => ({ char_caption: character.prompt, centers: [character.center] })),
            },
            use_coords: placed,
            use_order: true,
        },
        v4_negative_prompt: {
            caption: {
                base_caption: negative,
                char_captions: characters.map((character) => ({ char_caption: character.negativePrompt, centers: [character.center] })),
            },
            legacy_uc: false,
        },
    }
    const images = new Map<string, Buffer>()

    if (input.base) {
        const { image, mask, strength, noise } = input.base
        parameters.image = addImage(images, 'image', image)
        parameters.image_cache_secret_key = cacheKey()
        if (mask) {
            parameters.mask = addImage(images, 'mask', mask)
            parameters.mask_cache_secret_key = cacheKey()
            // Lays the original over the result, so nothing outside the mask changes.
            parameters.add_original_image = true
            parameters.inpaintImg2ImgStrength = strength
            if (strength < 1) parameters.img2img = { strength, color_correct: true }
        } else {
            parameters.strength = strength
            parameters.noise = noise
            parameters.extra_noise_seed = input.seed
            parameters.color_correct = true
        }
    }

    if (input.references.length > 0) {
        parameters.director_reference_images_cached = input.references.map((reference, index) => ({
            cache_secret_key: cacheKey(),
            data: addImage(images, `director_ref_${index}`, reference.image),
        }))
        parameters.director_reference_descriptions = input.references.map((reference) => ({
            caption: { base_caption: referenceCaption(reference), char_captions: [] },
            legacy_uc: false,
        }))
        parameters.director_reference_information_extracted = input.references.map(() => 1)
        parameters.director_reference_strength_values = input.references.map((reference) => reference.strength)
        // Sent as the opposite of novelai.net's Fidelity slider, which V5 does not have.
        parameters.director_reference_secondary_strength_values = input.references.map((reference) => v5 ? 0 : round(1 - reference.fidelity))
    } else if (input.vibes.length > 0) {
        parameters.reference_image_multiple_cached = input.vibes.map((vibe, index) => ({
            cache_secret_key: cacheKey(),
            data: addImage(images, `ref_multiple_${index}`, vibe.encoded),
        }))
        parameters.reference_strength_multiple = input.vibes.map((vibe) => vibe.strength)
        parameters.normalize_reference_strength_multiple = true
    }

    return {
        json: { input: prompt, model: modelId, action: inpainting ? 'infill' : input.base ? 'img2img' : 'generate', parameters },
        images,
    }
}

/** The base prompt with the tags novelai.net adds. `Text:` and the words to draw after it stay last. */
function withPromptTags(input: NaiGenerateInput, v5: boolean, qualityTags: string) {
    const prompt = input.prompt.trim()
    const added = [
        v5 && input.transparentBackground && !/transparent background/i.test(prompt) ? ', transparent background' : '',
        input.qualityTags ? qualityTags : '',
    ].join('')
    if (!added) return prompt
    const text = /(^|\s)Text:/.exec(prompt)
    const scene = (text ? prompt.slice(0, text.index) : prompt).replace(/[\s,.，。]+$/, '')
    const tagged = scene ? scene + added : added.slice(2)
    return text ? `${tagged}. ${prompt.slice(text.index).trim()}` : tagged
}

/** The preset with the author's own words. Like novelai.net, it drops `nsfw` when the prompt asks for it. */
function negativePrompt(input: NaiGenerateInput, preset: string) {
    const kept = /\bnsfw\b/i.test(input.prompt) ? preset.replace(/^nsfw, /, '') : preset
    return [kept, input.negativePrompt.trim()].filter(Boolean).join(', ')
}

function center(position: NaiCharacter['position'], v5: boolean) {
    if (!position) return { x: 0.5, y: 0.5 }
    if (v5) return position
    const place = (value: number) => V4_PLACES[Math.min(V4_PLACES.length - 1, Math.floor(value * V4_PLACES.length))]
    return { x: place(position.x), y: place(position.y) }
}

function referenceCaption({ type, keepOutfit }: NaiReference) {
    switch (type) {
        case 'style': return 'style'
        case 'outfit': return 'costume'
        case 'character': return keepOutfit === true ? 'character_mainoutfit' : 'character'
        case 'character_style': return keepOutfit === false ? 'character&style_anyoutfit' : 'character&style'
    }
}

function addImage(images: Map<string, Buffer>, name: string, bytes: Buffer) {
    images.set(name, bytes)
    return name
}

/** The service keeps a picture under this key for later requests. ONW always sends the picture, so the key is never used again. */
function cacheKey() {
    return randomBytes(32).toString('hex')
}

function round(value: number) {
    return Math.round(value * 100) / 100
}
