import fs from 'node:fs/promises'

import { resizeImage } from '@earendil-works/pi-coding-agent'

import { decodeModelRefToken } from '@/lib/model-refs'
import {
    generateImageArtifacts,
    normalizeGptImageBatch,
    normalizeGptImageDirect,
    resolveImageBackend,
    type GeneratedImageOutput,
    type ImageBackendChoice,
} from '@/lib/server/gpt-image'
import { parseLlmConversation } from '@/lib/server/llm-conversation'
import { loadRunnableModel, runModel } from '@/lib/server/model-runner'
import { installPetFromDirectory } from '@/lib/server/pet-storage'

import {
    artifactLlmRef,
    artifactPathDescription,
    normalizeNewlines,
    type OnwToolContext,
    type OnwToolSpec,
    requireBoolean,
    requireNonEmptyString,
    requireOneOf,
    resolveArtifactDirectory,
    resolveArtifactFile,
    resolveArtifactNewDirectory,
    withToolImages,
    type OnwToolImage,
} from './context'

const IMAGE_SOURCE_SCHEMA = {
    type: 'object',
    properties: {
        path: { type: 'string', description: 'Absolute path, or a path relative to artifacts/ (for example image-inputs/style.png).' },
        imageUrl: { type: 'string', maxLength: 20971520, description: 'HTTP(S) image URL or base64 data URL.' },
        fileId: { type: 'string', description: 'File ID uploaded to the configured image provider.' },
    },
    oneOf: [{ required: ['path'] }, { required: ['imageUrl'] }, { required: ['fileId'] }],
    additionalProperties: false,
} as const

const IMAGE_BACKEND_CHOICES = ['auto', 'chatgpt', 'api'] as const satisfies readonly ImageBackendChoice[]

/** Generated images shown to the model, as small previews; the full images stay in artifacts/. */
const MAX_IMAGE_PREVIEWS = 8
const PREVIEW_OPTIONS = { maxWidth: 768, maxHeight: 768, maxBytes: 400_000 }

async function imagePreviews(outputs: GeneratedImageOutput[]): Promise<OnwToolImage[]> {
    const previews = await Promise.all(outputs.slice(0, MAX_IMAGE_PREVIEWS).map(async (output) => {
        const resized = await resizeImage(output.bytes, output.mimeType, PREVIEW_OPTIONS).catch(() => null)
        return resized ? { data: resized.data, mimeType: resized.mimeType } : null
    }))
    return previews.filter((preview): preview is OnwToolImage => preview !== null)
}

const DIRECT_IMAGE_FIELDS = [
    'prompt', 'title', 'id', 'label', 'images', 'mask', 'size', 'quality', 'inputFidelity',
    'n', 'background', 'outputFormat', 'outputCompression', 'moderation',
] as const

export function createMediaTools(context: OnwToolContext): OnwToolSpec[] {
    return [
        {
            name: 'run_llm',
            keywords: '外部模型、调用模型、运行模型、生成、续写',
            description: [
                'Run an external model once on a conversation Markdown file under this session\'s artifacts/, and append its reply to that file. Use it only to run a model the author chose, never in place of your own answer.',
                '- Write the `.md` file first, in the language of the request: `## system` (optional), `## user` (required), then any earlier `## assistant` / `## user` turns in order. Call this tool with its path and the model TOKEN. The TOKEN comes from a model the author picked in the composer (shown as `[名称](model:TOKEN)`), or from the `model` field of a `models` entry in a continuation attachment or a compose_chapter_continuation result.',
                '- The reply is appended as a new `## assistant` section. Show it by putting the returned `suggestedLink` on a line of its own with blank lines around it; the front end renders that as a model-reply card, while a link inside a sentence stays plain text. Never retype the reply, and never add another `llm:` prefix to ref. To point at an earlier reply append `#index` to the link target (`#-1` latest, `#-2` the one before, `#0` first), e.g. `[上一版](llm:draft.md#-2)`.',
                '- To save a reply into the novel, pass `source: { mdPath, index }` to a tool that accepts `source` (index counts assistant replies, default -1 = latest). Edit the file first if the reply needs changes.',
                '- It can be slow; do not retry just because it has not returned yet.',
            ].join('\n'),
            parameters: {
                type: 'object',
                properties: {
                    mdPath: { type: 'string', description: artifactPathDescription('A .md conversation file') },
                    model: {
                        type: 'string',
                        description: 'The model to run: the TOKEN from a `[名称](model:TOKEN)` mention, or the `model` value of a `models` entry, passed unchanged.',
                    },
                },
                required: ['mdPath', 'model'],
                additionalProperties: false,
            },
            async run(args, { signal }) {
                const token = requireNonEmptyString(args.model, 'model')
                const modelRef = decodeModelRefToken(token)
                if (!modelRef) throw new Error(`"${token}" is not a model TOKEN. Pass the TOKEN from a \`[名称](model:TOKEN)\` mention unchanged.`)
                const mdPath = await resolveArtifactFile(context, requireNonEmptyString(args.mdPath, 'mdPath'), 'mdPath', ['.md'])

                const markdown = normalizeNewlines(await fs.readFile(mdPath, 'utf8'))
                const blocks = parseLlmConversation(markdown)
                if (!blocks.some((block) => block.role === 'user')) {
                    throw new Error('The conversation file has no `## user` section to send. Add a `## user` block first.')
                }

                const target = await loadRunnableModel(context.ownerId, modelRef)
                const result = await runModel(target, { sessionId: context.sessionId, messages: blocks, signal })

                const replyText = result.text.trim()
                if (!replyText) throw new Error('The model returned an empty reply.')
                const base = markdown.replace(/\n+$/, '')
                await fs.writeFile(mdPath, `${base ? `${base}\n\n` : ''}## assistant\n\n${replyText}\n`, 'utf8')

                const ref = await artifactLlmRef(context, mdPath)
                return {
                    ok: true,
                    ref,
                    suggestedLink: `[模型回复](${ref})`,
                    assistantIndex: blocks.filter((block) => block.role === 'assistant').length,
                    modelId: target.model.id,
                    modelName: target.modelName,
                    connectionName: target.connectionName,
                    // The reply stopped at the model's output limit and may end mid-sentence.
                    ...(result.truncated ? { truncated: true } : {}),
                }
            },
        },
        {
            name: 'generate_images',
            keywords: '图片、生成图片、画图、插画、头像、编辑图片、改图',
            description: [
                'Generate or edit images and save them under this session\'s artifacts/. By default it uses the user\'s ChatGPT subscription when a ChatGPT connection is signed in (Settings > Connections, 「设置 → 连接」), otherwise the image model chosen in Settings > Model usage (「设置 → 模型用途」).',
                '- For one requested output, pass `prompt` and the options directly. Only for a multi-image request, first write the batch JSON described by the onw-imagegen skill under artifacts/ and pass `jobPath`. Provide exactly one of `prompt` or `jobPath`.',
                '- Put the aspect ratio and composition into the prompt itself, and still pass `size`. Image services may not follow `size`; do not check the size of the result or regenerate because of it.',
                '- The result includes previews of the generated images, so you can look at them before deciding on changes. To change a generated image, pass it back through `images` (its artifacts/ path) with the requested change instead of starting over.',
                '- The result\'s `suggestedLink` is the front-end reference to the images. Put it on a line of its own, unchanged, so the gallery renders; do not rewrite its `image:` target or show the user file paths.',
            ].join('\n'),
            parameters: {
                type: 'object',
                properties: {
                    directoryPath: {
                        type: 'string',
                        description: `${artifactPathDescription('A new output directory')} The directory must not already exist.`,
                    },
                    prompt: { type: 'string', description: 'Prompt for one image request. Omit when using jobPath.' },
                    jobPath: {
                        type: 'string',
                        description: `${artifactPathDescription('A batch .json file')} Use only when the user requested multiple images.`,
                    },
                    title: { type: 'string', description: 'Gallery title. Defaults to the image label.' },
                    id: { type: 'string', description: 'Stable lowercase id used for the output filename and image reference.' },
                    label: { type: 'string', description: 'Human-readable image label.' },
                    images: {
                        type: 'array',
                        maxItems: 16,
                        description: 'Local artifact images, image URLs, or File IDs (image model from Settings > Model usage only) used as edit targets or references. Any image makes the request an edit. Sources may be mixed. A string is a local path (absolute, or relative to artifacts/).',
                        items: {
                            oneOf: [
                                { type: 'string' },
                                {
                                    ...IMAGE_SOURCE_SCHEMA,
                                    properties: {
                                        ...IMAGE_SOURCE_SCHEMA.properties,
                                        role: { type: 'string', description: 'Role such as edit target, identity reference, style reference, or composition reference.' },
                                    },
                                },
                            ],
                        },
                    },
                    mask: {
                        oneOf: [{ type: 'string' }, IMAGE_SOURCE_SCHEMA],
                        description: 'Mask path or source object with path, imageUrl, or fileId. Requires an input image; must match its format and dimensions and contain an alpha channel. The ChatGPT subscription does not follow masks strictly.',
                    },
                    size: { type: 'string', description: 'auto or a valid WxH size. Defaults to auto.' },
                    quality: {
                        type: 'string',
                        enum: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
                        description: 'Defaults to auto. GPT Image 2.5 supports xhigh and max.',
                    },
                    n: { type: 'integer', minimum: 1, maximum: 10, description: 'Number of variants. Defaults to 1.' },
                    background: {
                        type: 'string',
                        enum: ['auto', 'opaque', 'transparent'],
                        description: 'Defaults to the provider auto setting. Transparent requires png or webp.',
                    },
                    inputFidelity: { type: 'string', enum: ['high', 'low'], description: 'Input detail preservation for edits. Omit to use the provider default.' },
                    outputFormat: { type: 'string', enum: ['png', 'jpeg', 'webp'], description: 'Defaults to png.' },
                    outputCompression: { type: 'integer', minimum: 0, maximum: 100, description: 'Only valid for jpeg or webp.' },
                    moderation: { type: 'string', enum: ['auto', 'low'] },
                    backend: {
                        type: 'string',
                        enum: [...IMAGE_BACKEND_CHOICES],
                        description: 'Which image service to use. auto (default): the ChatGPT subscription when a ChatGPT connection is signed in, else the image model from Settings > Model usage. Pass api (that image model) only when the user asks for the API; pass chatgpt only when the user asks for the subscription.',
                    },
                },
                required: ['directoryPath'],
                additionalProperties: false,
            },
            async run(args, { signal }) {
                const hasPrompt = typeof args.prompt === 'string' && args.prompt.trim().length > 0
                const hasJobPath = typeof args.jobPath === 'string' && args.jobPath.trim().length > 0
                if (hasPrompt === hasJobPath) throw new Error('Provide exactly one of prompt or jobPath.')
                const directoryPath = await resolveArtifactNewDirectory(
                    context,
                    requireNonEmptyString(args.directoryPath, 'directoryPath'),
                    'directoryPath'
                )

                let batch
                if (hasJobPath) {
                    const jobPath = await resolveArtifactFile(context, requireNonEmptyString(args.jobPath, 'jobPath'), 'jobPath', ['.json'])
                    let job: unknown
                    try {
                        job = JSON.parse(await fs.readFile(jobPath, 'utf8'))
                    } catch (error) {
                        throw new Error(`Failed to read batch image job JSON: ${error instanceof Error ? error.message : String(error)}`)
                    }
                    batch = normalizeGptImageBatch(job)
                } else {
                    batch = normalizeGptImageDirect(Object.fromEntries(DIRECT_IMAGE_FIELDS.map((key) => [key, args[key]])))
                }

                const backend = await resolveImageBackend({
                    ownerId: context.ownerId,
                    sessionId: context.sessionId,
                    backend: args.backend === undefined ? 'auto' : requireOneOf(args.backend, 'backend', IMAGE_BACKEND_CHOICES),
                })
                const { result, outputs } = await generateImageArtifacts({
                    ownerId: context.ownerId,
                    sessionId: context.sessionId,
                    directoryPath,
                    batch,
                    signal,
                }, backend)
                return withToolImages(result, await imagePreviews(outputs))
            },
        },
        {
            name: 'install_pet',
            optionalSkill: 'onw-pet-studio',
            keywords: '宠物、安装宠物、桌宠、精灵图',
            description:
                'Install a pet package (the Codex community pet format) into the author\'s pet library. Read the built-in onw-pet-studio skill first. directoryPath must be an existing directory inside this session\'s artifacts/ with pet.json and the PNG or WebP spritesheet it names: 1536x1872 (9 rows, no spriteVersionNumber) or 1536x2288 (11 rows, "spriteVersionNumber": 2), or the same at 2x (3072 wide) as onw-pet-studio makes them. Downloaded package scripts are never needed and must not be executed. The pet appears in the author\'s pet list at once.',
            parameters: {
                type: 'object',
                properties: {
                    directoryPath: { type: 'string', description: artifactPathDescription('The pet package directory') },
                    replace: {
                        type: 'boolean',
                        description: 'Replace an installed pet with the same id, e.g. after fixing a pet you made. Defaults to false, which fails when the id is taken.',
                    },
                },
                required: ['directoryPath'],
                additionalProperties: false,
            },
            async run(args) {
                const directory = await resolveArtifactDirectory(context, requireNonEmptyString(args.directoryPath, 'directoryPath'), 'directoryPath')
                const replace = args.replace === undefined ? false : requireBoolean(args.replace, 'replace')
                return { ok: true, pet: await installPetFromDirectory(context.ownerId, directory, { replace }) }
            },
        },
    ]
}
