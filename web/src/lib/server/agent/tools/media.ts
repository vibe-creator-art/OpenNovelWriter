import fs from 'node:fs/promises'

import { resizeImage } from '@earendil-works/pi-coding-agent'

import { decodeModelRefToken } from '@/lib/model-refs'
import {
    generateImageArtifacts,
    normalizeImageBatch,
    normalizeImageDirect,
    resolveImageBackend,
    type GeneratedImageOutput,
    type ImageBackendChoice,
} from '@/lib/server/gpt-image'
import { GPT_IMAGE_CONTROLS, type ImageToolConfig } from '@/lib/server/image-models'
import { parseLlmConversation } from '@/lib/server/llm-conversation'
import { loadRunnableModel, runModel } from '@/lib/server/model-runner'
import { installPetFromDirectory } from '@/lib/server/pet-storage'

import {
    artifactLlmRef,
    artifactPathDescription,
    normalizeNewlines,
    type OnwToolScope,
    type OnwToolSpec,
    requireBoolean,
    requireNonEmptyString,
    requireOneOf,
    requireSessionId,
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

function imageProperties({ api, chatgpt }: ImageToolConfig) {
    const fields: Record<string, unknown> = {}
    const gpt = chatgpt || !api || api.kind === 'gpt'
    if (gpt) Object.assign(fields, GPT_IMAGE_CONTROLS)
    if (api) {
        for (const [key, field] of Object.entries(api.properties)) {
            if (fields[key] === field) continue
            if (chatgpt && key in fields) {
                fields[key] = { anyOf: [fields[key], field], description: `ChatGPT by default. For backend api: ${field.description ?? JSON.stringify(field.enum)}` }
            } else {
                fields[key] = chatgpt ? { ...field, description: `Only for backend api. ${field.description ?? ''}` } : field
            }
        }
    }
    const source = api?.kind === 'gpt' ? IMAGE_SOURCE_SCHEMA : {
        type: 'object',
        properties: { path: IMAGE_SOURCE_SCHEMA.properties.path, imageUrl: IMAGE_SOURCE_SCHEMA.properties.imageUrl },
        oneOf: [{ required: ['path'] }, { required: ['imageUrl'] }],
        additionalProperties: false,
    }
    const maxItems = chatgpt ? 16 : api?.maxReferences ?? 16
    if (maxItems) fields.images = {
        type: 'array', maxItems,
        description: 'Input images for editing or reference. Use artifact paths or URLs. A string is an artifact path.',
        items: { oneOf: [{ type: 'string' }, { ...source, properties: { ...source.properties, role: { type: 'string' } } }] },
    }
    if (gpt || api?.mask) fields.mask = {
        oneOf: [{ type: 'string' }, source],
        description: 'Mask for the first input image. Must match its format and dimensions and have alpha.',
    }
    return fields
}

export function createMediaTools(context: OnwToolScope): OnwToolSpec[] {
    const config = context.imageTools ?? { chatgpt: false }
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
                const result = await runModel(target, { sessionId: requireSessionId(context), messages: blocks, signal })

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
                ...(config.api ? [`API model: ${config.api.modelId}. ${config.chatgpt ? 'ChatGPT is the default. When backend is api, use only' : 'Use'} these model controls: ${Object.keys(config.api.properties).join(', ')}. Up to ${config.api.maxReferences} input images. Masks: ${config.api.mask ? 'yes' : 'no'}.`] : []),
                '- Describe the aspect ratio and composition in the prompt. Use only the selected service’s size controls. Do not regenerate because of the output size.',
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
                    ...imageProperties(config),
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

                const backend = await resolveImageBackend({
                    ownerId: context.ownerId,
                    sessionId: requireSessionId(context),
                    backend: args.backend === undefined ? 'auto' : requireOneOf(args.backend, 'backend', IMAGE_BACKEND_CHOICES),
                })
                let batch
                if (hasJobPath) {
                    const jobPath = await resolveArtifactFile(context, requireNonEmptyString(args.jobPath, 'jobPath'), 'jobPath', ['.json'])
                    let job: unknown
                    try {
                        job = JSON.parse(await fs.readFile(jobPath, 'utf8'))
                    } catch (error) {
                        throw new Error(`Failed to read batch image job JSON: ${error instanceof Error ? error.message : String(error)}`)
                    }
                    batch = normalizeImageBatch(job, backend.apiModel)
                } else {
                    batch = normalizeImageDirect(args, backend.apiModel)
                }

                const { result, outputs } = await generateImageArtifacts({
                    ownerId: context.ownerId,
                    sessionId: requireSessionId(context),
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
