import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'

import { resizeImage } from '@earendil-works/pi-coding-agent'

import {
    artifactPathDescription,
    has,
    requireBoolean,
    requireFiniteNumber,
    requireInteger,
    requireNonEmptyString,
    requireOneOf,
    requireRecord,
    requireString,
    resolveArtifactFile,
    resolveArtifactNewDirectory,
    withToolImages,
    type OnwToolContext,
    type OnwToolSpec,
    type ToolArgs,
} from '@/lib/server/agent/tools/context'
import { generateImageArtifacts, type ImageBackend } from '@/lib/server/gpt-image'
import { encodeNaiVibe, fetchNaiAccount, NaiError, requestNaiImages, suggestNaiTags, type NaiImage } from '@/plugins/novelai/client'
import {
    buildNaiGenerateRequest,
    NAI_REFERENCE_TYPES,
    randomNaiSeed,
    type NaiCharacter,
    type NaiGenerateInput,
    type NaiRequestBody,
} from '@/plugins/novelai/generate-request'
import {
    closestNaiSize,
    fitBaseImage,
    imageSize,
    maskFromAreas,
    maskFromFile,
    prepareReference,
    readNaiParameters,
    toPng,
    type NaiArea,
} from '@/plugins/novelai/images'
import { loadNaiKey } from '@/plugins/novelai/key'
import {
    NAI_DEFAULT_MODEL,
    NAI_DEFAULT_SIZE,
    NAI_FREE_STEPS,
    NAI_MAX_PIXELS,
    NAI_MODEL_IDS,
    NAI_MODELS,
    NAI_NEGATIVE_PRESETS,
    NAI_SAMPLERS,
} from '@/plugins/novelai/models'

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp']
const MAX_REFERENCES = 16
/** The previews the model sees; the full images stay in artifacts/. */
const PREVIEW_OPTIONS = { maxWidth: 768, maxHeight: 768, maxBytes: 400_000 }
const MAX_SEED = 4_294_967_287

const EDITS = {
    upscale: 'Make the image 4 times as large. Redraws nothing.',
    remove_background: 'Cut the subject out on a transparent background.',
    lineart: 'Turn the image into line art.',
    sketch: 'Turn the image into a sketch.',
    declutter: 'Remove text, speech bubbles and other clutter.',
    colorize: 'Color line art, or recolor an image. `prompt` says how.',
    emotion: 'Change the expression of one character seen clearly from the front. Needs `emotion`.',
} as const
type NaiEdit = keyof typeof EDITS
const EDIT_NAMES = Object.keys(EDITS) as NaiEdit[]

const EMOTIONS = [
    'neutral', 'happy', 'sad', 'angry', 'scared', 'surprised', 'tired', 'excited', 'nervous', 'thinking', 'confused', 'shy',
    'disgusted', 'smug', 'bored', 'laughing', 'irritated', 'aroused', 'embarrassed', 'worried', 'love', 'determined', 'hurt', 'playful',
] as const

const LOOKUPS = ['tags', 'image_parameters', 'account'] as const

const directoryPath = {
    type: 'string',
    description: `${artifactPathDescription('A new output directory')} The directory must not already exist.`,
}
const title = { type: 'string', description: 'Short name of the image, in the author\'s language. Shown in the gallery.' }
const imagePath = { type: 'string', description: artifactPathDescription('A PNG, JPEG or WebP image') }
const fraction = { type: 'number', minimum: 0, maximum: 1 }

type NaiToolRun = {
    signal?: AbortSignal
    /** Id of the latest message the author sent. */
    authorMessageId: string | undefined
}

export type NaiToolSpec = Omit<OnwToolSpec, 'run'> & { run: (args: ToolArgs, run: NaiToolRun) => Promise<unknown> }

/** NovelAI image tools. The novelai skill explains how to prompt each model. */
export function createNaiTools(context: OnwToolContext): NaiToolSpec[] {
    return [
        {
            name: 'nai_generate_image',
            keywords: 'NovelAI、NAI、生成图片、画图、插画、改图、图生图、局部重绘、参考图、角色一致',
            description: [
                'Draw one image with the author\'s NovelAI account and save it under this session\'s artifacts/. Read the novelai skill first. Use it only when the author asks for NovelAI (NAI).',
                '- One image per author message. NovelAI\'s terms want a person behind every image; batches and loops can get the account banned.',
                '- Text to image: `prompt`, plus one entry in `characters` per character. Start from an image: `base`. Repaint a part of an image: `base` with `areas` or `maskPath`. Take a character, style or outfit from pictures: `references`.',
                `- The defaults (832x1216, ${NAI_FREE_STEPS} steps, no input image) cost an Opus subscriber no Anlas. Larger sizes, more steps, references and vibes do.`,
                '- The result has a preview. Put its `suggestedLink` on a line of its own, unchanged, so the gallery renders.',
            ].join('\n'),
            parameters: {
                type: 'object',
                properties: {
                    directoryPath,
                    title,
                    prompt: { type: 'string', description: 'Base prompt: scene, composition, style, number of characters. Quality tags are added by default.' },
                    characters: {
                        type: 'array',
                        maxItems: NAI_MODELS[NAI_DEFAULT_MODEL].maxCharacters,
                        description: 'One entry per character. Up to 22 on V5, 6 on V4.5.',
                        items: {
                            type: 'object',
                            properties: {
                                prompt: { type: 'string', description: 'Only this character: girl / boy / other, looks, clothes, pose.' },
                                negativePrompt: { type: 'string' },
                                position: {
                                    type: 'object',
                                    description: 'Center of the character, as fractions from the top left. Omit to leave it to the model.',
                                    properties: { x: fraction, y: fraction },
                                    required: ['x', 'y'],
                                    additionalProperties: false,
                                },
                            },
                            required: ['prompt'],
                            additionalProperties: false,
                        },
                    },
                    negativePrompt: { type: 'string', description: 'What to keep out, added to negativePreset. Not on nai-diffusion-5-full-medium.' },
                    negativePreset: { type: 'string', enum: [...NAI_NEGATIVE_PRESETS], description: 'Default heavy. human adds bad anatomy and eyes. furry is not on 4.5 Curated.' },
                    qualityTags: { type: 'boolean', description: 'Default true. They contain "no text": turn them off when short text in the image does not show.' },
                    model: { type: 'string', enum: [...NAI_MODEL_IDS], description: `Default ${NAI_DEFAULT_MODEL}. medium is cheaper and has fixed settings.` },
                    size: { type: 'string', description: 'WIDTHxHEIGHT, multiples of 64. Default 832x1216, or the shape of base. Common: 1216x832, 1024x1024. More than 1024x1024 pixels costs Anlas.' },
                    base: {
                        type: 'object',
                        description: 'Start from this image.',
                        properties: {
                            path: imagePath,
                            strength: { ...fraction, description: 'How far the result may move away from the image. Default 0.7; with a mask 1.' },
                            noise: { ...fraction, description: 'Adds new detail. Default 0. Not used with a mask.' },
                            areas: {
                                type: 'array',
                                maxItems: 16,
                                description: 'Repaint only these rectangles, given as fractions of the image from its top left. Leave some room around the part to change.',
                                items: {
                                    type: 'object',
                                    properties: { x: fraction, y: fraction, width: fraction, height: fraction },
                                    required: ['x', 'y', 'width', 'height'],
                                    additionalProperties: false,
                                },
                            },
                            maskPath: { type: 'string', description: 'A mask image instead of areas: white is repainted, black stays.' },
                        },
                        required: ['path'],
                        additionalProperties: false,
                    },
                    references: {
                        type: 'array',
                        maxItems: MAX_REFERENCES,
                        description: 'Precise Reference. 5 Anlas each per image, on every plan. Not on medium, not when repainting on V5 Full.',
                        items: {
                            type: 'object',
                            properties: {
                                path: imagePath,
                                type: { type: 'string', enum: [...NAI_REFERENCE_TYPES], description: 'What to take from the picture. Default character_style. outfit: V5 only.' },
                                strength: { type: 'number', description: 'Default 1. Up to 5 on V5, 1 on V4.5.' },
                                fidelity: { ...fraction, description: 'V4.5 only. Default 1.' },
                                keepOutfit: { type: 'boolean', description: 'V5 only: whether a character also keeps the outfit of the picture.' },
                            },
                            required: ['path'],
                            additionalProperties: false,
                        },
                    },
                    vibes: {
                        type: 'array',
                        maxItems: MAX_REFERENCES,
                        description: 'Vibe Transfer: take the mood of pictures. V4.5 only, not together with references. 2 Anlas per new picture.',
                        items: {
                            type: 'object',
                            properties: {
                                path: imagePath,
                                strength: { ...fraction, description: 'Default 0.6.' },
                                informationExtracted: { ...fraction, description: 'Default 1. Lower keeps more composition and less style.' },
                            },
                            required: ['path'],
                            additionalProperties: false,
                        },
                    },
                    transparentBackground: { type: 'boolean', description: 'V5 only.' },
                    steps: { type: 'integer', minimum: 1, maximum: 50, description: `Default ${NAI_FREE_STEPS}. More costs Anlas.` },
                    guidance: { type: 'number', minimum: 0, maximum: 10, description: 'How closely to follow the prompt. Default 7 on V5, 5 on V4.5.' },
                    guidanceRescale: { ...fraction, description: 'Default 0.' },
                    sampler: { type: 'string', enum: [...NAI_SAMPLERS], description: 'Default k_euler_ancestral.' },
                    seed: { type: 'integer', minimum: 0, maximum: MAX_SEED, description: 'Random by default. The result tells the one used.' },
                },
                required: ['directoryPath', 'prompt'],
                additionalProperties: false,
            },
            async run(args, run) {
                const output = await resolveArtifactNewDirectory(context, requireNonEmptyString(args.directoryPath, 'directoryPath'), 'directoryPath')
                const { input, vibes, sources } = await readGeneration(context, args)
                const call = { apiKey: await requireNaiKey(context.ownerId), signal: run.signal }
                const saved = await saveNaiImages(context, run, {
                    job: 'generate',
                    directoryPath: output,
                    title: args.title,
                    prompt: [input.prompt, ...input.characters.map((character) => character.prompt)].join('\n| '),
                    sources,
                    size: `${input.width}x${input.height}`,
                    model: input.model,
                    async make() {
                        for (const vibe of vibes) input.vibes.push({ encoded: await encodeVibe(call, input.model, vibe), strength: vibe.strength })
                        return requestNaiImages(call, '/ai/generate-image', buildNaiGenerateRequest(input))
                    },
                })
                return Object.assign(saved, { model: input.model, seed: input.seed })
            },
        },
        {
            name: 'nai_edit_image',
            keywords: 'NovelAI、NAI、放大图片、抠图、去背景、线稿、草图、上色、改表情、清理文字',
            description: [
                'Process one finished image with the author\'s NovelAI account: enlarge it, cut out the subject, or run a Director Tool. Use it only when the author asks for NovelAI (NAI). To change what an image shows, use nai_generate_image with `base`.',
                ...EDIT_NAMES.map((edit) => `- ${edit}: ${EDITS[edit]}`),
                '- Each operation works once per author message: one image at a time, never a series. Most of them cost Anlas.',
                '- The result has a preview. Put its `suggestedLink` on a line of its own, unchanged.',
            ].join('\n'),
            parameters: {
                type: 'object',
                properties: {
                    directoryPath,
                    title,
                    path: imagePath,
                    operation: { type: 'string', enum: EDIT_NAMES },
                    prompt: { type: 'string', description: 'colorize and emotion only: tags for the result, such as "red hair, blue eyes".' },
                    emotion: { type: 'string', enum: [...EMOTIONS] },
                    weaken: { type: 'integer', minimum: 0, maximum: 5, description: 'colorize and emotion only: 0 (default) is the full effect, 5 the weakest.' },
                },
                required: ['directoryPath', 'path', 'operation'],
                additionalProperties: false,
            },
            async run(args, run) {
                const output = await resolveArtifactNewDirectory(context, requireNonEmptyString(args.directoryPath, 'directoryPath'), 'directoryPath')
                const operation = requireOneOf(args.operation, 'operation', EDIT_NAMES)
                const source = await readImage(context, args.path, 'path')
                const request = await editRequest(operation, args, source.bytes)
                const call = { apiKey: await requireNaiKey(context.ownerId), signal: run.signal }
                return saveNaiImages(context, run, {
                    job: operation,
                    directoryPath: output,
                    title: args.title,
                    prompt: [operation, request.emotion, request.prompt].filter(Boolean).join(': '),
                    sources: [source.path],
                    size: 'auto',
                    model: `NovelAI ${operation}`,
                    async make() {
                        const images = await requestNaiImages(call, request.path, request.body)
                        // The cut-out comes with a draft that the model redrew as a whole. The cut-out goes first.
                        return images.sort((a, b) => Number(a.name.startsWith('draft')) - Number(b.name.startsWith('draft')))
                    },
                })
            },
        },
        {
            name: 'nai_lookup',
            readOnly: true,
            keywords: 'NovelAI、NAI、标签、tag、查标签、图片参数、生成参数、Anlas、余额、订阅',
            description: [
                'Look something up for drawing with NovelAI. Draws nothing and costs nothing.',
                '- tags: the NovelAI tags closest to `query`, with how often each was seen in training. Use it to check the spelling of a character, artist or rare tag.',
                '- image_parameters: the prompt, seed and settings stored in an image NovelAI made. Needs `path`.',
                '- account: the plan and the Anlas left.',
            ].join('\n'),
            parameters: {
                type: 'object',
                properties: {
                    what: { type: 'string', enum: [...LOOKUPS] },
                    query: { type: 'string', description: 'tags only: the beginning of a tag, or a word in it.' },
                    language: { type: 'string', enum: ['en', 'jp'], description: 'tags only: the language of query. Default en.' },
                    model: { type: 'string', enum: [...NAI_MODEL_IDS], description: `tags only. Default ${NAI_DEFAULT_MODEL}.` },
                    path: imagePath,
                },
                required: ['what'],
                additionalProperties: false,
            },
            async run(args, { signal }) {
                const what = requireOneOf(args.what, 'what', LOOKUPS)
                if (what === 'image_parameters') {
                    const { bytes } = await readImage(context, args.path, 'path')
                    const parameters = await readNaiParameters(bytes)
                    return parameters ?? { found: false, note: 'This image holds no NovelAI parameters. It was made elsewhere, or a site removed them.' }
                }
                const call = { apiKey: await requireNaiKey(context.ownerId), signal }
                if (what === 'account') return fetchNaiAccount(call)
                return {
                    tags: await suggestNaiTags(call, {
                        prompt: requireNonEmptyString(args.query, 'query'),
                        language: args.language === undefined ? 'en' : requireOneOf(args.language, 'language', ['en', 'jp']),
                        model: args.model === undefined ? NAI_DEFAULT_MODEL : requireOneOf(args.model, 'model', NAI_MODEL_IDS),
                    }),
                }
            },
        },
    ]
}

async function requireNaiKey(ownerId: string) {
    const key = await loadNaiKey(ownerId)
    if (!key) throw new Error('No NovelAI key is saved. Ask the author to add it under 「设置 → 模型用途 → NovelAI」. Never ask for the key in the conversation.')
    return key
}

// --- One image per author message -----------------------------------------------------------------

/** What each session has made with NovelAI for its latest author message. */
const madeForMessage = new Map<string, { messageId: string | undefined; jobs: Set<string> }>()

/**
 * NovelAI allows tools that write the prompt but wants a person to start each generation, so a job
 * runs once for each message the author sends. A job NovelAI answered with an error made nothing
 * and may run again; one that broke off may have, so it counts.
 */
async function oncePerAuthorMessage<T>(context: OnwToolContext, run: NaiToolRun, job: string, make: () => Promise<T>): Promise<T> {
    const messageId = run.authorMessageId
    let made = madeForMessage.get(context.sessionId)
    if (!made || made.messageId !== messageId) {
        made = { messageId, jobs: new Set() }
        madeForMessage.set(context.sessionId, made)
    }
    if (made.jobs.has(job)) {
        throw new Error('OpenNovelWriter has already done this with NovelAI for the author\'s latest message, and does it once per message. Do not try again or another way. Show what is there and let the author ask for the next image in a new message. If they asked for several, tell them that batches break NovelAI\'s terms and can get the account banned.')
    }
    made.jobs.add(job)
    try {
        return await make()
    } catch (error) {
        if (error instanceof NaiError) made.jobs.delete(job)
        throw error
    }
}

// --- Reading the arguments ------------------------------------------------------------------------

async function readImage(context: OnwToolContext, raw: unknown, name: string) {
    const path = await resolveArtifactFile(context, requireNonEmptyString(raw, name), name, IMAGE_EXTENSIONS)
    return { path, bytes: await fs.readFile(path) }
}

type VibeSource = { bytes: Buffer; strength: number; informationExtracted: number }

/** Check the arguments against the model before anything is sent, so that a mistake costs the author nothing. */
async function readGeneration(context: OnwToolContext, args: ToolArgs) {
    const id = args.model === undefined ? NAI_DEFAULT_MODEL : requireOneOf(args.model, 'model', NAI_MODEL_IDS)
    const base = has(args, 'base') ? requireRecord(args.base, 'base') : null
    const areas = base && has(base, 'areas') ? list(base.areas, 'base.areas', 16).map(readArea) : []
    const hasMaskFile = base !== null && has(base, 'maskPath')
    if (areas.length > 0 && hasMaskFile) throw new Error('Give base.areas or base.maskPath, not both.')
    const inpainting = areas.length > 0 || hasMaskFile
    // Repainting on V5 Curated runs on V4.5 Curated, and so by that model's rules.
    const rulesId = inpainting ? NAI_MODELS[id].inpaint.as : id
    const rules = NAI_MODELS[rulesId]
    const v5 = rules.generation === 'v5'

    if (rules.fixed) {
        for (const key of ['steps', 'sampler', 'guidanceRescale', 'negativePreset', 'negativePrompt']) {
            if (has(args, key)) throw new Error(`${rulesId} takes no ${key}. Leave it out, or use nai-diffusion-5-full. To keep something out of the image, write a negative weight into the prompt, such as -2::hat ::.`)
        }
    }
    const negativePreset = rules.fixed?.negativePreset
        ?? (args.negativePreset === undefined ? 'heavy' : requireOneOf(args.negativePreset, 'negativePreset', NAI_NEGATIVE_PRESETS))
    if (negativePreset !== 'none' && !rules.negativePresets[negativePreset]) throw new Error(`${rulesId} has no negativePreset "${negativePreset}".`)
    const transparentBackground = args.transparentBackground === undefined ? false : requireBoolean(args.transparentBackground, 'transparentBackground')
    if (transparentBackground && !v5) throw new Error('transparentBackground needs a V5 model. For other images use nai_edit_image with remove_background.')

    const characters = list(args.characters, 'characters', rules.maxCharacters).map(readCharacter)
    const source = base ? await readImage(context, base.path, 'base.path') : null
    const sourceSize = source ? await imageSize(source.bytes) : null
    const size = has(args, 'size') ? readSize(args.size) : sourceSize ? closestNaiSize(sourceSize) : NAI_DEFAULT_SIZE
    if (inpainting && sourceSize) {
        const stretch = (size.width / size.height) / (sourceSize.width / sourceSize.height)
        if (stretch < 0.9 || stretch > 1.1) throw new Error(`When repainting, size must keep the shape of the image (${sourceSize.width}x${sourceSize.height}). Leave size out.`)
    }
    const maskFile = hasMaskFile ? await readImage(context, base.maskPath, 'base.maskPath') : null
    const mask = maskFile ? await maskFromFile(maskFile.bytes, size) : areas.length > 0 ? await maskFromAreas(areas, size) : null

    const references = []
    const sources = [source, maskFile].flatMap((file) => file?.path ?? [])
    for (const [index, entry] of list(args.references, 'references', MAX_REFERENCES).entries()) {
        const name = `references[${index}]`
        const record = requireRecord(entry, name)
        const type = record.type === undefined ? 'character_style' : requireOneOf(record.type, `${name}.type`, NAI_REFERENCE_TYPES)
        if (!v5 && (type === 'outfit' || has(record, 'keepOutfit'))) throw new Error(`${name}: outfit and keepOutfit need a V5 model.`)
        if (v5 && has(record, 'fidelity')) throw new Error(`${name}: V5 has no fidelity. Use strength.`)
        const picture = await readImage(context, record.path, `${name}.path`)
        sources.push(picture.path)
        references.push({
            image: await prepareReference(picture.bytes, await imageSize(picture.bytes), rules.generation),
            type,
            strength: within(record, 'strength', name, 1, 0, v5 ? 5 : 1),
            fidelity: within(record, 'fidelity', name, 1, 0, 1),
            keepOutfit: has(record, 'keepOutfit') ? requireBoolean(record.keepOutfit, `${name}.keepOutfit`) : null,
        })
    }
    if (references.length > 0 && (!rules.preciseReference || (inpainting && v5))) {
        throw new Error(inpainting
            ? `${id} cannot repaint with references. Use nai-diffusion-4-5-full, or leave references out.`
            : `${id} takes no references. Use nai-diffusion-5-full.`)
    }

    const vibes: VibeSource[] = []
    for (const [index, entry] of list(args.vibes, 'vibes', MAX_REFERENCES).entries()) {
        const name = `vibes[${index}]`
        const record = requireRecord(entry, name)
        const picture = await readImage(context, record.path, `${name}.path`)
        sources.push(picture.path)
        vibes.push({
            bytes: picture.bytes,
            strength: within(record, 'strength', name, 0.6, 0, 1),
            informationExtracted: within(record, 'informationExtracted', name, 1, 0.01, 1),
        })
    }
    if (vibes.length > 0 && references.length > 0) throw new Error('NovelAI takes references or vibes, not both.')
    if (vibes.length > 0 && !rules.vibeTransfer) throw new Error(`${rulesId} has no Vibe Transfer. Use references with type style, or a V4.5 model.`)

    const input: NaiGenerateInput = {
        model: id,
        prompt: requireNonEmptyString(args.prompt, 'prompt'),
        negativePrompt: has(args, 'negativePrompt') ? requireString(args.negativePrompt, 'negativePrompt') : '',
        negativePreset,
        qualityTags: args.qualityTags === undefined ? true : requireBoolean(args.qualityTags, 'qualityTags'),
        characters,
        ...size,
        steps: rules.fixed?.steps ?? (has(args, 'steps') ? requireInteger(within(args, 'steps', '', NAI_FREE_STEPS, 1, 50), 'steps') : NAI_FREE_STEPS),
        guidance: within(args, 'guidance', '', rules.guidance, 0, 10),
        guidanceRescale: within(args, 'guidanceRescale', '', 0, 0, 1),
        sampler: args.sampler === undefined ? 'k_euler_ancestral' : requireOneOf(args.sampler, 'sampler', NAI_SAMPLERS),
        seed: has(args, 'seed') ? requireInteger(within(args, 'seed', '', 0, 0, MAX_SEED), 'seed') : randomNaiSeed(),
        transparentBackground,
        base: base && source ? {
            image: await fitBaseImage(source.bytes, size, inpainting ? 'fill' : 'cover'),
            mask,
            strength: within(base, 'strength', 'base', inpainting ? 1 : 0.7, 0.01, 1),
            noise: within(base, 'noise', 'base', 0, 0, 0.99),
        } : null,
        references,
        vibes: [],
    }
    return { input, vibes, sources }
}

function list(value: unknown, name: string, max: number): unknown[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new Error(`${name} must be an array.`)
    if (value.length > max) throw new Error(`${name} takes at most ${max} entries on this model.`)
    return value
}

function within(record: Record<string, unknown>, key: string, parent: string, fallback: number, min: number, max: number) {
    if (!has(record, key)) return fallback
    const name = parent ? `${parent}.${key}` : key
    const value = requireFiniteNumber(record[key], name)
    if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}.`)
    return value
}

function readCharacter(value: unknown, index: number): NaiCharacter {
    const name = `characters[${index}]`
    const record = requireRecord(value, name)
    const position = has(record, 'position') ? requireRecord(record.position, `${name}.position`) : null
    return {
        prompt: requireNonEmptyString(record.prompt, `${name}.prompt`),
        negativePrompt: has(record, 'negativePrompt') ? requireString(record.negativePrompt, `${name}.negativePrompt`).trim() : '',
        position: position ? { x: within(position, 'x', `${name}.position`, 0.5, 0, 1), y: within(position, 'y', `${name}.position`, 0.5, 0, 1) } : null,
    }
}

function readArea(value: unknown, index: number): NaiArea {
    const name = `base.areas[${index}]`
    const record = requireRecord(value, name)
    const read = (key: string) => requireFiniteNumber(record[key], `${name}.${key}`)
    const area = { x: read('x'), y: read('y'), width: read('width'), height: read('height') }
    if (area.x < 0 || area.y < 0 || area.width <= 0 || area.height <= 0 || area.x >= 1 || area.y >= 1 || area.width > 1 || area.height > 1) {
        throw new Error(`${name} must be a rectangle inside the image, in fractions from 0 to 1.`)
    }
    return area
}

function readSize(value: unknown) {
    const match = /^(\d+)x(\d+)$/.exec(requireNonEmptyString(value, 'size').toLowerCase())
    const size = { width: Number(match?.[1]), height: Number(match?.[2]) }
    if (!match || size.width % 64 !== 0 || size.height % 64 !== 0 || size.width < 64 || size.height < 64) {
        throw new Error('size must be WIDTHxHEIGHT with multiples of 64, such as 832x1216.')
    }
    if (size.width * size.height > NAI_MAX_PIXELS) throw new Error(`size has more than the ${NAI_MAX_PIXELS} pixels NovelAI draws at most.`)
    return size
}

async function editRequest(operation: NaiEdit, args: ToolArgs, bytes: Buffer) {
    const takesPrompt = operation === 'colorize' || operation === 'emotion'
    if (!takesPrompt && (has(args, 'prompt') || has(args, 'weaken'))) throw new Error(`${operation} takes no prompt or weaken.`)
    if ((operation === 'emotion') !== has(args, 'emotion')) throw new Error('emotion goes with operation "emotion", and only with it.')
    const prompt = has(args, 'prompt') ? requireString(args.prompt, 'prompt').trim() : ''
    const emotion = operation === 'emotion' ? requireOneOf(args.emotion, 'emotion', EMOTIONS) : ''
    const image = await toPng(bytes)
    const body = (json: Record<string, unknown>): NaiRequestBody => ({ json: { ...json, image: 'image' }, images: new Map([['image', image]]) })

    if (operation === 'upscale') return { path: '/ai/upscale', body: body({ model: NAI_DEFAULT_MODEL, declared_blur_sigma: 0 }), prompt, emotion }
    if (operation === 'remove_background') {
        return { path: '/ai/remove-background', body: body({ model: NAI_DEFAULT_MODEL, effort: 'medium' }), prompt, emotion }
    }
    const extra = takesPrompt ? { prompt: emotion ? `${emotion};;${prompt}` : prompt, defry: within(args, 'weaken', '', 0, 0, 5) } : {}
    return { path: '/ai/augment-image', body: body({ req_type: operation, ...await imageSize(image), ...extra }), prompt, emotion }
}

// --- Vibes and saving -----------------------------------------------------------------------------

/** Encoded pictures, so that using one again costs no Anlas while the server runs. */
const encodedVibes = new Map<string, Buffer>()
const MAX_ENCODED_VIBES = 50

async function encodeVibe(call: { apiKey: string; signal?: AbortSignal }, model: string, vibe: VibeSource) {
    const key = `${model}:${vibe.informationExtracted}:${createHash('sha256').update(vibe.bytes).digest('hex')}`
    const known = encodedVibes.get(key)
    if (known) return known
    const encoded = await encodeNaiVibe(call, { image: await toPng(vibe.bytes), model, informationExtracted: vibe.informationExtracted })
    if (encodedVibes.size >= MAX_ENCODED_VIBES) encodedVibes.delete(encodedVibes.keys().next().value!)
    encodedVibes.set(key, encoded)
    return encoded
}

/** Save what NovelAI made as a gallery, like generate_images does, with previews for the model. */
async function saveNaiImages(context: OnwToolContext, run: NaiToolRun, input: {
    /** What may be made once per author message. */
    job: string
    directoryPath: string
    title: unknown
    prompt: string
    sources: string[]
    size: string
    model: string
    make: () => Promise<NaiImage[]>
}) {
    const label = input.title === undefined ? 'NovelAI' : requireNonEmptyString(input.title, 'title')
    const backend: ImageBackend = {
        kind: 'api',
        model: input.model,
        async request() {
            const images = await oncePerAuthorMessage(context, run, input.job, input.make)
            return images.map(({ bytes }) => ({ bytes, revisedPrompt: null, quality: null }))
        },
    }
    const { result, outputs } = await generateImageArtifacts({
        ownerId: context.ownerId,
        sessionId: context.sessionId,
        directoryPath: input.directoryPath,
        signal: run.signal,
        batch: {
            title: label,
            items: [{
                id: 'image',
                label,
                prompt: input.prompt,
                images: input.sources.map((path) => ({ path, role: null })),
                mask: null,
                size: input.size,
                quality: 'auto',
                n: 1,
                background: null,
                outputFormat: 'png',
                outputCompression: null,
                moderation: null,
                inputFidelity: null,
            }],
        },
    }, backend)
    const previews = await Promise.all(outputs.map(({ bytes, mimeType }) => resizeImage(bytes, mimeType, PREVIEW_OPTIONS).catch(() => null)))
    return withToolImages(result, previews.flatMap((preview) => preview ? [{ data: preview.data, mimeType: preview.mimeType }] : []))
}
