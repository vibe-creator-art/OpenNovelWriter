import fs from 'node:fs/promises'
import path from 'node:path'
import {
    buildImageToolParameters,
    generateImage,
    resolveImageToolCapabilities,
    type ImageToolCapabilities,
} from '@abhishek944/pi-image-gen/extension'
import { Value } from 'typebox/value'
import { otherImageModel } from '@/lib/other-image-models'
import type { ImageApiProvider, ResolvedImageJob, ResolvedImageSource } from './gpt-image'

type Properties = Record<string, Record<string, unknown>>
type ImageApi = Exclude<ImageToolCapabilities['api'], 'codex' | null>

export type ImageModel = {
    modelId: string
    properties: Properties
    maxReferences: number
    mask: boolean
} & (
    | { kind: 'gpt' }
    | { kind: 'other'; request: NonNullable<ReturnType<typeof otherImageModel>>['request'] }
    | { kind: 'pi'; api: ImageApi; capabilities: ImageToolCapabilities['model'] }
)

export type ImageToolConfig = { chatgpt: boolean; api?: ImageModel }

/** ONW owns input paths, image references, gallery filenames and previews. */
const HOST_FIELDS = new Set([
    'prompt', 'image', 'mask', 'markup', 'resize', 'filename', 'outputDir',
    'frameCount', 'frameDurationMs', 'svgModel', 'svgReasoningEffort',
])

/** What the ChatGPT subscription and the GPT Image API take. */
export const GPT_IMAGE_CONTROLS: Properties = {
    size: { type: 'string', description: 'auto or a valid WxH size. Defaults to auto.' },
    quality: { type: 'string', enum: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] },
    n: { type: 'integer', minimum: 1, maximum: 10 },
    background: { type: 'string', enum: ['auto', 'opaque', 'transparent'] },
    outputFormat: { type: 'string', enum: ['png', 'jpeg', 'webp'] },
    outputCompression: { type: 'integer', minimum: 0, maximum: 100, description: 'JPEG and WebP only.' },
    inputFidelity: { type: 'string', enum: ['high', 'low'], description: 'Edits only.' },
    moderation: { type: 'string', enum: ['auto', 'low'] },
}

export function imageModel(modelId: string, baseUrl: string): ImageModel {
    const other = otherImageModel(modelId)
    if (other) return { kind: 'other', modelId, properties: other.properties, request: other.request, maxReferences: 16, mask: false }

    const openRouter = /^https?:\/\/openrouter\.ai\//i.test(baseUrl)
    const name = openRouter ? 'openrouter/' + modelId : modelId.split('/').at(-1)!
    const caps = resolveImageToolCapabilities({ defaultModel: name })
    const fields = buildImageToolParameters(caps).properties
    const properties: Properties = {}
    for (const [key, field] of Object.entries(fields)) {
        if (HOST_FIELDS.has(key)) continue
        const schema: Record<string, unknown> = { ...field }
        delete schema['~optional']
        if (key === 'outputFormat' && Array.isArray(schema.enum)) {
            schema.enum = schema.enum.filter((format) => ['png', 'jpeg', 'webp'].includes(format))
        }
        properties[key] = schema
    }
    const model = { modelId, properties, maxReferences: fields.image ? Math.min(caps.model?.maxReferenceImages ?? 16, 16) : 0, mask: !!fields.mask }
    if (!openRouter && /gpt-image/i.test(modelId)) {
        // The catalog knows only some GPT Image ids. Its fallback for the others lacks xhigh, max and transparency.
        return { ...model, kind: 'gpt', mask: true, properties: caps.model ? properties : GPT_IMAGE_CONTROLS }
    }
    return { ...model, kind: 'pi', api: caps.api && caps.api !== 'codex' ? caps.api : 'openai', capabilities: caps.model }
}

export function imageControls(model: ImageModel, input: Record<string, unknown>, defaults: Record<string, unknown> = {}) {
    const controls = { ...defaults }
    if (model.kind !== 'gpt') {
        // Dropping one of these in silence would pay for an image nobody asked for, such as one without transparency.
        const unsupported = Object.keys(GPT_IMAGE_CONTROLS).filter((key) => !(key in model.properties)
            && input[key] != null && input[key] !== 'auto' && !(key === 'n' && input[key] === 1))
        if (unsupported.length) {
            throw new Error(`${model.modelId} does not support ${unsupported.join(', ')}. It takes: ${Object.keys(model.properties).join(', ')}.`)
        }
    }
    for (const [key, schema] of Object.entries(model.properties)) {
        const value = input[key]
        if (value === undefined) continue
        if (!Value.Check(schema, value)) throw new Error(`Invalid ${key} for ${model.modelId}. ${schema.description ?? ''}`)
        controls[key] = value
    }
    return controls
}

export async function generatePiImages(
    provider: ImageApiProvider,
    model: Extract<ImageModel, { kind: 'pi' }>,
    job: ResolvedImageJob,
    prompt: string,
    artifactsRoot: string,
    signal?: AbortSignal,
) {
    const { apiKey, baseUrl, modelId } = provider
    const scratch = await fs.mkdtemp(path.join(artifactsRoot, '.pi-image-'))
    async function reference(source: ResolvedImageSource, name: string) {
        if ('realPath' in source) return source.realPath
        if ('fileId' in source) throw new Error('This model needs a reference image path or URL.')
        if (!source.imageUrl.startsWith('data:')) return source.imageUrl
        const [header, data] = source.imageUrl.split(',')
        const file = path.join(scratch, name + '.' + header.slice(11, -7))
        await fs.writeFile(file, Buffer.from(data, 'base64'))
        return file
    }

    // The package replaces the service's own error with a general hint; keep the last one to report it.
    let refusal = ''
    const fetchImpl: typeof fetch = async (url, init) => {
        const response = await fetch(url, init)
        refusal = response.ok ? '' : `HTTP ${response.status}: ${(await response.clone().text()).slice(0, 2000) || response.statusText}`
        return response
    }

    try {
        const result = await generateImage({
            ...job.controls,
            prompt,
            ...(job.images.length ? { image: await Promise.all(job.images.map((source, i) => reference(source, String(i)))) } : {}),
            ...(job.mask ? { mask: await reference(job.mask, 'mask') } : {}),
        }, {
            cwd: artifactsRoot,
            signal,
            fetchImpl,
            modelCapabilities: model.capabilities ?? undefined,
            settings: {
                default: { provider: 'onw', model: modelId },
                customProviders: { onw: { api: model.api, baseUrl, apiKey, models: [modelId] } },
                outputDir: scratch,
                requestTimeoutMs: 900_000,
            },
        })
        return await Promise.all(result.images.map(async (image) => ({
            bytes: await fs.readFile(image.path),
            revisedPrompt: image.revisedPrompt ?? null,
            quality: null,
        })))
    } catch (error) {
        if (refusal && !signal?.aborted) throw new Error(`Image provider returned ${refusal}`)
        throw error
    } finally {
        await fs.rm(scratch, { recursive: true, force: true })
    }
}
