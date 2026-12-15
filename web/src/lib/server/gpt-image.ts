import fs from 'fs/promises'
import path from 'path'

import { getPrismaClient } from '@/lib/db'
import { generateChatGptImage, selectChatGptConnection } from '@/lib/server/agent/chatgpt-backend'
import { getAgentSessionWorkspacePath } from '@/lib/server/agent-session-workspace'
import { generatePiImages, imageControls, imageModel, type ImageModel, type ImageToolConfig } from '@/lib/server/image-models'
import { resolveModelPurpose } from '@/lib/server/model-purposes'

const DEFAULT_REQUEST_TIMEOUT_MS = 1_800_000
const MAX_BATCH_IMAGES = 64
const MAX_IMAGES_PER_REQUEST = 10
const MAX_INPUT_IMAGES = 16
const MAX_INPUT_FILE_BYTES = 50 * 1024 * 1024
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpeg', '.jpg', '.png', '.webp'])
const ALLOWED_QUALITIES = new Set(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
const ALLOWED_BACKGROUNDS = new Set(['auto', 'opaque', 'transparent'])
const ALLOWED_INPUT_FIDELITIES = new Set(['high', 'low'])
const ALLOWED_OUTPUT_FORMATS = new Set(['png', 'jpeg', 'webp'])
const ALLOWED_MODERATION = new Set(['auto', 'low'])

type JsonObject = Record<string, unknown>

type ImageSource = { path: string } | { imageUrl: string } | { fileId: string }
type ImageReference = ImageSource & { role: string | null }

type ImageJobOptions = {
    controls?: JsonObject
    size: string
    quality: string
    n: number
    background: string | null
    outputFormat: 'png' | 'jpeg' | 'webp'
    outputCompression: number | null
    moderation: string | null
    inputFidelity: string | null
}

type ImageJob = ImageJobOptions & {
    id: string
    label: string
    prompt: string
    images: ImageReference[]
    mask: ImageSource | null
}

type ImageBatch = {
    title: string
    items: ImageJob[]
}

export type ResolvedImageSource = { realPath: string; artifactPath: string } | { imageUrl: string } | { fileId: string }
type ResolvedImageReference = ResolvedImageSource & { role: string | null }

export type ResolvedImageJob = Omit<ImageJob, 'images' | 'mask'> & {
    images: ResolvedImageReference[]
    mask: ResolvedImageSource | null
}

export type ImageBackendChoice = 'auto' | 'chatgpt' | 'api'

/** The connection and image model picked under Settings > Model usage. */
export type ImageApiProvider = {
    apiKey: string
    baseUrl: string
    modelId: string
}

/** One image service: the user's ChatGPT subscription, or the image model's API (plan §5.5). */
export type ImageBackend = {
    kind: 'chatgpt' | 'api'
    /** Shown in the gallery. */
    model: string
    apiModel?: ImageModel
    request(job: ResolvedImageJob, prompt: string, artifactsRoot: string, signal?: AbortSignal): Promise<BackendImage[]>
}

type BackendImage = {
    bytes: Buffer
    revisedPrompt: string | null
    /** Quality the service reports it used; null when it does not say. */
    quality: string | null
}

export type GeneratedImageArtifact = {
    ok: true
    ref: string
    suggestedLink: string
    backend: ImageBackend['kind']
    imageCount: number
    manifestPath: string
    /** size: the saved image's real dimensions, which may differ from the request. */
    items: Array<{ id: string; label: string; ref: string; size: string | null; quality: string | null }>
    /** Batch items the image service failed on; the other items are saved. */
    failed?: Array<{ id: string; label: string; error: string }>
    notes: string[]
}

export type GeneratedImageOutput = { id: string; bytes: Buffer; mimeType: string }

type GenerateImageArtifactsInput = {
    ownerId: string
    sessionId: string
    directoryPath: string
    batch: ImageBatch
    signal?: AbortSignal
}

export function normalizeImageBatch(value: unknown, model?: ImageModel): ImageBatch {
    const input = requireObject(value, 'image request')
    const title = optionalString(input.title, 'title', 120) ?? 'Generated images'
    const rawItems = Array.isArray(input.items) ? input.items : null
    if (!rawItems || rawItems.length === 0) {
        throw new Error('Image request must contain at least one item.')
    }
    if (rawItems.length > MAX_BATCH_IMAGES) {
        throw new Error(`Image request supports at most ${MAX_BATCH_IMAGES} items.`)
    }

    const common = normalizeJobOptions(input, model)
    const ids = new Set<string>()
    const items = rawItems.map((rawItem, index) => {
        const item = requireObject(rawItem, `items[${index}]`)
        const id = normalizeImageId(item.id, index)
        if (ids.has(id)) throw new Error(`Duplicate image item id: ${id}`)
        ids.add(id)
        return normalizeJob(item, common, id, index, model)
    })
    const totalImages = items.reduce((total, item) => total + item.n, 0)
    if (totalImages > MAX_BATCH_IMAGES) {
        throw new Error(`Image request may produce at most ${MAX_BATCH_IMAGES} images.`)
    }
    return { title, items }
}

export function normalizeImageDirect(value: unknown, model?: ImageModel): ImageBatch {
    const input = requireObject(value, 'image request')
    const id = normalizeImageId(input.id, 0)
    const item = normalizeJob(input, undefined, id, 0, model)
    return {
        title: optionalString(input.title, 'title', 120) ?? item.label,
        items: [item],
    }
}

export function validateGptImageSize(value: unknown): string {
    const size = optionalString(value, 'size', 32)?.toLowerCase() ?? 'auto'
    if (size === 'auto') return size
    const match = /^(\d+)x(\d+)$/.exec(size)
    if (!match) throw new Error('size must be "auto" or a value such as 1024x1024.')
    const width = Number(match[1])
    const height = Number(match[2])
    const shortEdge = Math.min(width, height)
    const longEdge = Math.max(width, height)
    const pixels = width * height
    if (width % 16 !== 0 || height % 16 !== 0) {
        throw new Error('size width and height must both be multiples of 16.')
    }
    if (longEdge > 3840) throw new Error('size cannot exceed 3840px on either edge.')
    if (shortEdge === 0 || longEdge / shortEdge > 3) {
        throw new Error('size aspect ratio cannot exceed 3:1.')
    }
    if (pixels < 655_360 || pixels > 8_294_400) {
        throw new Error('size total pixels must be between 655360 and 8294400.')
    }
    return size
}

export async function loadImageToolConfig(ownerId: string): Promise<ImageToolConfig> {
    const db = getPrismaClient({ ensureModel: 'modelPurpose' })
    const [chatgpt, selected] = await Promise.all([
        selectChatGptConnection(ownerId),
        db.modelPurpose.findUnique({
            where: { ownerId_purpose: { ownerId, purpose: 'image' } },
            select: { modelId: true, connection: { select: { baseUrl: true } } },
        }),
    ])
    return {
        chatgpt: !!chatgpt,
        api: selected ? imageModel(selected.modelId, selected.connection.baseUrl ?? '') : undefined,
    }
}

/**
 * The backend for a generate_images call. auto: the ChatGPT subscription when a ChatGPT connection
 * is signed in (the session's own connection first), else the image model picked under Settings >
 * Model usage. Neither a mask nor a size changes the choice; nothing falls back silently.
 */
export async function resolveImageBackend(input: { ownerId: string; sessionId: string; backend: ImageBackendChoice }): Promise<ImageBackend> {
    if (input.backend !== 'api') {
        const session = await getPrismaClient({ ensureModel: 'agentSession' }).agentSession.findFirst({
            where: { id: input.sessionId, ownerId: input.ownerId },
            select: { connectionId: true },
        })
        const connection = await selectChatGptConnection(input.ownerId, session?.connectionId)
        if (connection) return createChatGptImageBackend(input.ownerId, connection.id)
        if (input.backend === 'chatgpt') {
            throw new Error('No ChatGPT connection is signed in. Sign in under Settings > Connections, or use backend "api".')
        }
    }
    // A picked model whose connection can no longer serve images throws here with its own message.
    const image = await resolveModelPurpose(getPrismaClient({ ensureModel: 'modelPurpose' }), input.ownerId, 'image')
    if (image) return createApiImageBackend({ apiKey: image.apiKey, baseUrl: image.baseUrl, modelId: image.modelId })
    throw new Error(input.backend === 'api'
        ? 'No image model is configured. Choose an image model under Settings > Model usage.'
        : 'No image service is available. Sign in to a ChatGPT connection under Settings > Connections, or choose an image model under Settings > Model usage.')
}

export function createApiImageBackend(provider: ImageApiProvider): ImageBackend {
    const apiModel = imageModel(provider.modelId, provider.baseUrl)
    return {
        kind: 'api',
        model: provider.modelId,
        apiModel,
        request: (job, prompt, artifactsRoot, signal) => apiModel.kind === 'pi'
            ? generatePiImages(provider, apiModel, job, prompt, artifactsRoot, signal)
            : requestImages({ ...provider, model: provider.modelId, apiModel, job, prompt, signal }),
    }
}

/** One request per image; the subscription backend makes one image per call (25–50 s each, V4). */
export function createChatGptImageBackend(ownerId: string, connectionId: string): ImageBackend {
    return {
        kind: 'chatgpt',
        model: 'ChatGPT',
        async request(job, prompt, _artifactsRoot, signal) {
            const toUrl = (source: ResolvedImageSource) => {
                if ('fileId' in source) {
                    throw new Error('File IDs only work with the image API. Pass the image as a path or URL, or use backend "api".')
                }
                return imageSourceUrl(source)
            }
            const images = await Promise.all(job.images.map(toUrl))
            const mask = job.mask ? await toUrl(job.mask) : null
            const results: BackendImage[] = []
            for (let index = 0; index < job.n; index += 1) {
                const result = await generateChatGptImage({ ownerId, connectionId, signal }, {
                    prompt,
                    images,
                    mask,
                    size: job.size,
                    quality: job.quality,
                    background: job.background,
                    outputFormat: job.outputFormat,
                    outputCompression: job.outputCompression,
                    moderation: job.moderation,
                    inputFidelity: job.inputFidelity,
                })
                results.push({ bytes: result.bytes, revisedPrompt: result.revisedPrompt, quality: result.quality })
            }
            return results
        },
    }
}

/**
 * Generate a batch, save it under the session's artifacts/ with a gallery manifest, and return the saved images.
 * Every item's inputs are checked before anything is generated. When the image service fails on some items,
 * the others are still saved and the failures are listed; only a batch where every item failed is an error.
 */
export async function generateImageArtifacts(
    input: GenerateImageArtifactsInput,
    backend: ImageBackend
): Promise<{ result: GeneratedImageArtifact; outputs: GeneratedImageOutput[] }> {
    const paths = await resolveOutputDirectory(input.ownerId, input.sessionId, input.directoryPath)
    const jobs = []
    for (const job of input.batch.items) jobs.push(await resolveJobInputs(job, paths.artifactsRoot))
    const tempDirectory = await fs.mkdtemp(path.join(paths.parent, `.${paths.name}-`))
    const manifestItems: JsonObject[] = []
    const outputs: GeneratedImageOutput[] = []
    const failed: Array<{ id: string; label: string; error: string }> = []
    let usedMask = false

    try {
        for (const resolved of jobs) {
            const prompt = appendImageRoles(resolved.prompt, resolved.images)
            let results
            try {
                results = await backend.request(resolved, prompt, paths.artifactsRoot, input.signal)
            } catch (error) {
                if (input.signal?.aborted || jobs.length === 1) throw error
                failed.push({ id: resolved.id, label: resolved.label, error: error instanceof Error ? error.message : String(error) })
                continue
            }
            usedMask ||= resolved.mask !== null
            for (let index = 0; index < results.length; index += 1) {
                const result = results[index]
                const info = tryInspectImage(result.bytes)
                const format = info?.format ?? resolved.outputFormat
                const variantId = results.length === 1 ? resolved.id : `${resolved.id}-v${index + 1}`
                const fileName = `${variantId}.${format === 'jpeg' ? 'jpeg' : format}`
                await fs.writeFile(path.join(tempDirectory, fileName), result.bytes)
                outputs.push({ id: variantId, bytes: result.bytes, mimeType: `image/${format}` })
                manifestItems.push({
                    id: variantId,
                    label: results.length === 1 ? resolved.label : `${resolved.label} ${index + 1}`,
                    file: fileName,
                    prompt,
                    ...(result.revisedPrompt ? { revisedPrompt: result.revisedPrompt } : {}),
                    mode: resolved.images.length > 0 ? 'edit' : 'generate',
                    requestedSize: resolved.size,
                    size: info ? `${info.width}x${info.height}` : null,
                    requestedQuality: resolved.quality,
                    quality: result.quality,
                    references: resolved.images.map((image) => ({
                        ...imageSourceManifest(image),
                        ...(image.role ? { role: image.role } : {}),
                    })),
                    ...(resolved.mask ? { mask: 'artifactPath' in resolved.mask ? resolved.mask.artifactPath : imageSourceManifest(resolved.mask) } : {}),
                })
            }
        }
        if (manifestItems.length === 0) {
            throw new Error(`Every image in the batch failed. First error (${failed[0].id}): ${failed[0].error}`)
        }

        const manifest = {
            title: input.batch.title,
            backend: backend.kind,
            model: backend.model,
            createdAt: new Date().toISOString(),
            items: manifestItems,
        }
        await fs.writeFile(path.join(tempDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
        await fs.rename(tempDirectory, paths.target)
    } catch (error) {
        await fs.rm(tempDirectory, { recursive: true, force: true })
        throw error
    }

    const manifestPath = toPosixPath(path.relative(paths.artifactsRoot, path.join(paths.target, 'manifest.json')))
    const ref = `image:${manifestPath}`
    const linkLabel = input.batch.title.replace(/[\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Generated images'
    const notes = ['Sizes are what the image service produced and may differ from the request. That is expected: do not regenerate because of size.']
    if (usedMask && backend.kind === 'chatgpt') {
        notes.push('The ChatGPT image service does not follow masks strictly: areas outside the mask may have changed too.')
    }
    if (failed.length > 0) {
        notes.push(`${failed.length} of ${jobs.length} items failed and were not saved; the others are saved here. To retry, request only the failed items with a new directoryPath.`)
    }
    return {
        result: {
            ok: true,
            ref,
            suggestedLink: `[${linkLabel}](${ref})`,
            backend: backend.kind,
            imageCount: manifestItems.length,
            manifestPath,
            items: manifestItems.map((item) => {
                const id = String(item.id)
                return {
                    id,
                    label: String(item.label),
                    ref: `${ref}#${id}`,
                    size: item.size as string | null,
                    quality: (item.quality as string | null) ?? null,
                }
            }),
            ...(failed.length > 0 ? { failed } : {}),
            notes,
        },
        outputs,
    }
}

function normalizeJob(
    input: JsonObject,
    common: ImageJobOptions | undefined,
    id: string,
    index: number,
    model?: ImageModel,
): ImageJob {
    const options = normalizeJobOptions(input, model, common)
    const images = normalizeImageReferences(input.images, `items[${index}].images`)
    if (model && images.length > model.maxReferences) throw new Error(`${model.modelId} supports up to ${model.maxReferences} reference images.`)
    if (model && !model.mask && input.mask != null) throw new Error(`${model.modelId} does not support masks.`)
    const prompt = requireNonEmptyString(input.prompt, `items[${index}].prompt`, 32_000)
    const label = optionalString(input.label, `items[${index}].label`, 120) ?? id
    return {
        id,
        label,
        prompt,
        images,
        mask: input.mask == null ? null : normalizeImageSource(input.mask, `items[${index}].mask`),
        ...options,
    }
}

function normalizeJobOptions(input: JsonObject, model?: ImageModel, fallback?: ImageJobOptions): ImageJobOptions {
    const controls = model && imageControls(model, input, fallback?.controls)
    if (controls && model?.kind !== 'gpt') {
        return {
            controls,
            size: String(controls.size ?? controls.imageSize ?? 'auto'),
            quality: String(controls.quality ?? 'auto'),
            n: optionalInteger(controls.n, 'n', 1, MAX_IMAGES_PER_REQUEST, 1) ?? 1,
            outputFormat: (controls.outputFormat ?? 'png') as ImageJobOptions['outputFormat'],
            background: null, outputCompression: null, moderation: null, inputFidelity: null,
        }
    }
    const quality = enumValue(input.quality, 'quality', ALLOWED_QUALITIES, fallback?.quality ?? 'auto')
    const background = nullableEnumValue(input.background, 'background', ALLOWED_BACKGROUNDS, fallback?.background ?? null)
    const outputFormat = enumValue(
        input.outputFormat,
        'outputFormat',
        ALLOWED_OUTPUT_FORMATS,
        fallback?.outputFormat ?? 'png'
    ) as 'png' | 'jpeg' | 'webp'
    const outputCompression = optionalInteger(
        input.outputCompression,
        'outputCompression',
        0,
        100,
        fallback?.outputCompression ?? null
    )
    if (outputCompression !== null && outputFormat === 'png') {
        throw new Error('outputCompression is only valid with jpeg or webp output.')
    }
    if (background === 'transparent' && outputFormat === 'jpeg') {
        throw new Error('Transparent backgrounds require png or webp output.')
    }
    return {
        ...(controls && { controls }),
        size: input.size === undefined ? fallback?.size ?? 'auto' : validateGptImageSize(input.size),
        quality,
        n: optionalInteger(input.n, 'n', 1, MAX_IMAGES_PER_REQUEST, fallback?.n ?? 1) ?? 1,
        background,
        outputFormat,
        outputCompression,
        moderation: nullableEnumValue(input.moderation, 'moderation', ALLOWED_MODERATION, fallback?.moderation ?? null),
        inputFidelity: nullableEnumValue(input.inputFidelity, 'inputFidelity', ALLOWED_INPUT_FIDELITIES, fallback?.inputFidelity ?? null),
    }
}

function normalizeImageReferences(value: unknown, name: string): ImageReference[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new Error(`${name} must be an array.`)
    if (value.length > MAX_INPUT_IMAGES) throw new Error(`${name} supports at most ${MAX_INPUT_IMAGES} files.`)
    return value.map((entry, index) => {
        return {
            ...normalizeImageSource(entry, `${name}[${index}]`),
            role: typeof entry === 'string' ? null : optionalString(requireObject(entry, `${name}[${index}]`).role, `${name}[${index}].role`, 200),
        }
    })
}

function normalizeImageSource(value: unknown, name: string): ImageSource {
    if (typeof value === 'string') return { path: requireNonEmptyString(value, name, 4096) }
    const record = requireObject(value, name)
    const keys = ['path', 'imageUrl', 'fileId'].filter((key) => record[key] !== undefined)
    if (keys.length !== 1) throw new Error(`${name} must specify exactly one of path, imageUrl, or fileId.`)
    if (keys[0] === 'path') return { path: requireNonEmptyString(record.path, `${name}.path`, 4096) }
    if (keys[0] === 'fileId') return { fileId: requireNonEmptyString(record.fileId, `${name}.fileId`, 4096) }
    const imageUrl = requireNonEmptyString(record.imageUrl, `${name}.imageUrl`, 20_971_520)
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(imageUrl)) {
        let url: URL
        try { url = new URL(imageUrl) } catch { throw new Error(`${name}.imageUrl must be an HTTP(S) URL or a base64 image data URL.`) }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            throw new Error(`${name}.imageUrl must be an HTTP(S) URL or a base64 image data URL.`)
        }
    }
    return { imageUrl }
}

function imageSourceManifest(source: ResolvedImageSource) {
    if ('artifactPath' in source) return { file: source.artifactPath }
    if ('imageUrl' in source) return { imageUrl: source.imageUrl }
    return { fileId: source.fileId }
}

async function resolveImageSource(source: ImageSource, artifactsRoot: string): Promise<ResolvedImageSource> {
    return 'path' in source ? resolveArtifactImagePath(artifactsRoot, source.path) : source
}

async function resolveJobInputs(job: ImageJob, artifactsRoot: string): Promise<ResolvedImageJob> {
    const images = await Promise.all(job.images.map(async (image) => ({
        ...await resolveImageSource(image, artifactsRoot),
        role: image.role,
    })))
    const mask = job.mask ? await resolveImageSource(job.mask, artifactsRoot) : null
    if (mask && images.length === 0) throw new Error('A mask requires at least one input image.')
    if (mask && 'realPath' in mask && 'realPath' in images[0]) {
        await validateMaskCompatibility(images[0].realPath, mask.realPath)
    }
    return { ...job, images, mask }
}

async function resolveArtifactImagePath(artifactsRoot: string, rawPath: string) {
    const target = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(artifactsRoot, rawPath)
    const realPath = await fs.realpath(target).catch(() => null)
    if (!realPath) throw new Error(`Image input was not found: ${rawPath}`)
    const relative = path.relative(artifactsRoot, realPath)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`Image input must be inside this session artifacts directory: ${rawPath}`)
    }
    const extension = path.extname(realPath).toLowerCase()
    if (!ALLOWED_IMAGE_EXTENSIONS.has(extension)) {
        throw new Error(`Unsupported image input format: ${rawPath}`)
    }
    const stat = await fs.stat(realPath)
    if (!stat.isFile()) throw new Error(`Image input is not a file: ${rawPath}`)
    if (stat.size > MAX_INPUT_FILE_BYTES) throw new Error(`Image input exceeds 50 MB: ${rawPath}`)
    return { realPath, artifactPath: toPosixPath(relative) }
}

async function resolveOutputDirectory(ownerId: string, sessionId: string, rawPath: string) {
    if (!path.isAbsolute(rawPath)) throw new Error('directoryPath must be an absolute path.')
    const artifactsRoot = path.join(getAgentSessionWorkspacePath(ownerId, sessionId), 'artifacts')
    await fs.mkdir(artifactsRoot, { recursive: true })
    const realArtifactsRoot = await fs.realpath(artifactsRoot)
    const requestedTarget = path.resolve(rawPath)
    const realRelative = path.relative(realArtifactsRoot, requestedTarget)
    const unresolvedRelative = path.relative(path.resolve(artifactsRoot), requestedTarget)
    const relative = isContainedRelative(realRelative) ? realRelative : unresolvedRelative
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('directoryPath must be inside this Agent session artifacts directory.')
    }
    const target = path.resolve(realArtifactsRoot, relative)
    const parent = path.dirname(target)
    await fs.mkdir(parent, { recursive: true })
    const realParent = await fs.realpath(parent)
    const parentRelative = path.relative(realArtifactsRoot, realParent)
    if (parentRelative.startsWith('..') || path.isAbsolute(parentRelative)) {
        throw new Error('directoryPath must be inside this Agent session artifacts directory.')
    }
    const exists = await fs.lstat(target).then(() => true, () => false)
    if (exists) throw new Error('directoryPath already exists. Choose a new directory name.')
    return {
        artifactsRoot: realArtifactsRoot,
        target,
        parent: realParent,
        name: path.basename(target),
    }
}

function isContainedRelative(value: string) {
    return Boolean(value) && !value.startsWith('..') && !path.isAbsolute(value)
}

async function requestImages(input: {
    apiKey: string
    baseUrl: string
    model: string
    apiModel: ImageModel
    job: ResolvedImageJob
    prompt: string
    signal?: AbortSignal
}) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), DEFAULT_REQUEST_TIMEOUT_MS)
    const abort = () => controller.abort()
    input.signal?.addEventListener('abort', abort, { once: true })
    try {
        let response
        if (input.apiModel.kind === 'other') {
            const images = await Promise.all(input.job.images.map((source) => {
                if ('fileId' in source) throw new Error('This model needs a reference image path or URL.')
                return imageSourceUrl(source)
            }))
            const { path, body } = input.apiModel.request(input.model, input.prompt, input.job.controls ?? {}, images)
            response = await postImageJson(input, path, body, controller.signal)
        } else {
            response = await postGptImage(input, controller.signal)
        }
        const quality = typeof response.quality === 'string' ? response.quality : null
        return (await extractImageResults(response, controller.signal)).map((image) => ({ ...image, quality }))
    } catch (error) {
        if (controller.signal.aborted && !input.signal?.aborted) {
            throw new Error(`Image request timed out after ${DEFAULT_REQUEST_TIMEOUT_MS / 1000} seconds.`)
        }
        throw error
    } finally {
        clearTimeout(timeout)
        input.signal?.removeEventListener('abort', abort)
    }
}

function postImageJson(input: { apiKey: string; baseUrl: string }, path: string, payload: JsonObject, signal: AbortSignal) {
    return fetchProviderJson(input.baseUrl + path, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${input.apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal,
    })
}

async function postGptImage(
    input: { apiKey: string; baseUrl: string; model: string; job: ResolvedImageJob; prompt: string },
    signal: AbortSignal
) {
    const fields = removeNullValues({
        model: input.model,
        prompt: input.prompt,
        size: input.job.size,
        quality: input.job.quality,
        n: input.job.n,
        background: input.job.background,
        output_format: input.job.outputFormat,
        output_compression: input.job.outputCompression,
        moderation: input.job.moderation,
        input_fidelity: input.job.images.length ? input.job.inputFidelity : null,
        complexity: input.job.controls?.complexity,
    })
    if (!input.job.images.length) return postImageJson(input, '/images/generations', fields, signal)
    const localImages = input.job.images.filter((image) => 'realPath' in image)
    const mask = input.job.mask
    if (localImages.length !== input.job.images.length || (mask && !('realPath' in mask))) {
        return postImageJson(input, '/images/edits', {
            ...fields,
            images: await Promise.all(input.job.images.map(imageSourceJson)),
            ...(mask ? { mask: await imageSourceJson(mask) } : {}),
        }, signal)
    }
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
    for (const image of localImages) {
        form.append('image[]', await fileBlob(image.realPath), path.basename(image.realPath))
    }
    if (mask && 'realPath' in mask) {
        form.append('mask', await fileBlob(mask.realPath), path.basename(mask.realPath))
    }
    return fetchProviderJson(`${input.baseUrl}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${input.apiKey}` },
        body: form,
        signal,
    })
}

async function imageSourceJson(source: ResolvedImageSource) {
    if ('fileId' in source) return { file_id: source.fileId }
    return { image_url: await imageSourceUrl(source) }
}

/** An image URL, or a data URL for a local file. */
async function imageSourceUrl(source: Exclude<ResolvedImageSource, { fileId: string }>) {
    if ('imageUrl' in source) return source.imageUrl
    const bytes = await fs.readFile(source.realPath)
    const imageUrl = `data:${mimeTypeForExtension(path.extname(source.realPath))};base64,${bytes.toString('base64')}`
    if (imageUrl.length > 20_971_520) throw new Error('Local images sent as data URLs must fit within the 20 MB data URL limit.')
    return imageUrl
}

async function fileBlob(filePath: string) {
    const bytes = await fs.readFile(filePath)
    return new Blob([bytes], { type: mimeTypeForExtension(path.extname(filePath)) })
}

async function fetchProviderJson(url: string, init: RequestInit): Promise<JsonObject> {
    let response: Response
    try {
        response = await fetch(url, init)
    } catch (error) {
        throw new Error(`Failed to connect to image provider: ${error instanceof Error ? error.message : String(error)}`)
    }
    const text = await response.text()
    const payload = text ? tryParseJson(text) : null
    if (!response.ok) {
        const detail = providerErrorDetail(payload) || text.slice(0, 2000) || response.statusText
        throw new Error(`Image provider returned HTTP ${response.status}: ${detail}`)
    }
    if (!payload) throw new Error('Image provider returned an invalid JSON response.')
    return payload
}

async function extractImageResults(payload: JsonObject, signal: AbortSignal) {
    if (!Array.isArray(payload.data) || payload.data.length === 0) {
        throw new Error('Image provider response did not contain image data.')
    }
    return Promise.all(payload.data.map(async (entry, index) => {
        const item = requireObject(entry, `provider data[${index}]`)
        const revisedPrompt = optionalString(item.revised_prompt, `provider data[${index}].revised_prompt`, 32_000)
        if (typeof item.b64_json === 'string' && item.b64_json) {
            const bytes = Buffer.from(item.b64_json, 'base64')
            if (bytes.length === 0) throw new Error(`Image provider returned empty data for image ${index + 1}.`)
            return { bytes, revisedPrompt }
        }
        if (typeof item.url === 'string' && item.url) {
            const response = await fetch(item.url, { signal })
            if (!response.ok) throw new Error(`Failed to download provider image ${index + 1} (${response.status}).`)
            return { bytes: Buffer.from(await response.arrayBuffer()), revisedPrompt }
        }
        throw new Error(`Image provider result ${index + 1} did not contain b64_json or url.`)
    }))
}

function appendImageRoles(prompt: string, images: ResolvedImageReference[]) {
    const roles = images
        .map((image, index) => image.role ? `Image ${index + 1}: ${image.role}` : null)
        .filter((value): value is string => value !== null)
    return roles.length > 0 ? `${prompt}\n\nInput image roles:\n${roles.join('\n')}` : prompt
}

type ImageInfo = { format: 'png' | 'jpeg' | 'webp'; width: number; height: number; hasAlpha: boolean }

async function validateMaskCompatibility(sourcePath: string, maskPath: string) {
    const source = inspectImage(await fs.readFile(sourcePath), sourcePath)
    const mask = inspectImage(await fs.readFile(maskPath), maskPath)
    if (source.format !== mask.format) throw new Error('mask must use the same format as the first input image.')
    if (source.width !== mask.width || source.height !== mask.height) {
        throw new Error('mask dimensions must match the first input image.')
    }
    if (!mask.hasAlpha) throw new Error('mask must include an alpha channel.')
}

function inspectImage(bytes: Buffer, filePath: string): ImageInfo {
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        if (bytes.length < 33 || bytes.toString('ascii', 12, 16) !== 'IHDR') throw new Error(`Invalid PNG: ${filePath}`)
        const colorType = bytes[25]
        return {
            format: 'png',
            width: bytes.readUInt32BE(16),
            height: bytes.readUInt32BE(20),
            hasAlpha: colorType === 4 || colorType === 6 || pngHasTransparency(bytes),
        }
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return inspectJpeg(bytes, filePath)
    }
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
        return inspectWebp(bytes, filePath)
    }
    throw new Error(`Unsupported image format: ${filePath}`)
}

/** Format and size of a generated image; null when the bytes are not a PNG, JPEG or WebP. */
function tryInspectImage(bytes: Buffer): ImageInfo | null {
    try {
        return inspectImage(bytes, 'generated image')
    } catch {
        return null
    }
}

function pngHasTransparency(bytes: Buffer) {
    let offset = 8
    while (offset + 8 <= bytes.length) {
        const length = bytes.readUInt32BE(offset)
        if (bytes.toString('ascii', offset + 4, offset + 8) === 'tRNS') return true
        offset += 12 + length
    }
    return false
}

function inspectJpeg(bytes: Buffer, filePath: string): ImageInfo {
    const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
    let offset = 2
    while (offset + 4 < bytes.length) {
        if (bytes[offset] !== 0xff) {
            offset += 1
            continue
        }
        while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
        if (offset >= bytes.length) break
        const marker = bytes[offset]
        offset += 1
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
        if (offset + 2 > bytes.length) break
        const segmentLength = bytes.readUInt16BE(offset)
        if (sofMarkers.has(marker) && offset + 7 <= bytes.length) {
            return {
                format: 'jpeg',
                width: bytes.readUInt16BE(offset + 5),
                height: bytes.readUInt16BE(offset + 3),
                hasAlpha: false,
            }
        }
        offset += segmentLength
    }
    throw new Error(`Unable to inspect JPEG dimensions: ${filePath}`)
}

function inspectWebp(bytes: Buffer, filePath: string): ImageInfo {
    let offset = 12
    while (offset + 8 <= bytes.length) {
        const chunkType = bytes.toString('ascii', offset, offset + 4)
        const chunkSize = bytes.readUInt32LE(offset + 4)
        const payload = offset + 8
        if (payload + chunkSize > bytes.length) break
        if (chunkType === 'VP8X' && chunkSize >= 10) {
            return {
                format: 'webp',
                width: bytes.readUIntLE(payload + 4, 3) + 1,
                height: bytes.readUIntLE(payload + 7, 3) + 1,
                hasAlpha: Boolean(bytes[payload] & 0x10),
            }
        }
        if (chunkType === 'VP8 ' && chunkSize >= 10) {
            return {
                format: 'webp',
                width: bytes.readUInt16LE(payload + 6) & 0x3fff,
                height: bytes.readUInt16LE(payload + 8) & 0x3fff,
                hasAlpha: false,
            }
        }
        if (chunkType === 'VP8L' && chunkSize >= 5) {
            const bits = bytes.readUInt32LE(payload + 1)
            return {
                format: 'webp',
                width: (bits & 0x3fff) + 1,
                height: ((bits >>> 14) & 0x3fff) + 1,
                hasAlpha: Boolean((bits >>> 28) & 1),
            }
        }
        offset = payload + chunkSize + (chunkSize % 2)
    }
    throw new Error(`Unable to inspect WebP dimensions: ${filePath}`)
}

function normalizeImageId(value: unknown, index: number) {
    const candidate = typeof value === 'string' ? value.trim().toLowerCase() : ''
    const normalized = candidate
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 80)
    return normalized || `image-${index + 1}`
}

function requireObject(value: unknown, name: string): JsonObject {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`)
    return value as JsonObject
}

function requireNonEmptyString(value: unknown, name: string, maxLength: number) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a non-empty string.`)
    const normalized = value.trim()
    if (normalized.length > maxLength) throw new Error(`${name} is too long.`)
    return normalized
}

function optionalString(value: unknown, name: string, maxLength: number): string | null {
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string') throw new Error(`${name} must be a string.`)
    const normalized = value.trim()
    if (!normalized) return null
    if (normalized.length > maxLength) throw new Error(`${name} is too long.`)
    return normalized
}

function optionalInteger(
    value: unknown,
    name: string,
    minimum: number,
    maximum: number,
    fallback: number | null
) {
    if (value === undefined || value === null) return fallback
    if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
        throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`)
    }
    return Number(value)
}

function enumValue(
    value: unknown,
    name: string,
    allowed: Set<string>,
    fallback: string
) {
    if (value === undefined || value === null) return fallback
    if (typeof value !== 'string' || !allowed.has(value.toLowerCase())) {
        throw new Error(`${name} must be one of: ${[...allowed].join(', ')}.`)
    }
    return value.toLowerCase()
}

function nullableEnumValue(
    value: unknown,
    name: string,
    allowed: Set<string>,
    fallback: string | null
) {
    if (value === undefined || value === null || value === '') return fallback
    return enumValue(value, name, allowed, fallback ?? [...allowed][0])
}

function removeNullValues(input: JsonObject) {
    return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null && value !== undefined))
}

function tryParseJson(value: string): JsonObject | null {
    try {
        return requireObject(JSON.parse(value), 'provider response')
    } catch {
        return null
    }
}

function providerErrorDetail(payload: JsonObject | null) {
    if (!payload) return ''
    const error = payload.error
    if (error && typeof error === 'object' && !Array.isArray(error)) {
        const message = (error as JsonObject).message
        if (typeof message === 'string') return message
    }
    return typeof payload.detail === 'string' ? payload.detail : ''
}

function mimeTypeForExtension(extension: string) {
    if (extension.toLowerCase() === '.png') return 'image/png'
    if (extension.toLowerCase() === '.webp') return 'image/webp'
    return 'image/jpeg'
}

function toPosixPath(value: string) {
    return value.split(path.sep).join('/')
}
