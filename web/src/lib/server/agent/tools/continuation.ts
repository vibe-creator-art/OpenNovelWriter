import fs from 'node:fs/promises'
import path from 'node:path'

import { parseContinuationInputs } from '@/lib/continuation-inputs'
import { prisma } from '@/lib/db'
import { composeContinuation } from '@/lib/server/continuation-compose'

import {
    artifactPathDescription,
    getArtifactsRoot,
    LLM_REPLY_SOURCE_SCHEMA,
    type OnwToolContext,
    type OnwToolSpec,
    requireNonEmptyString,
    requireSessionNovel,
    requireString,
    resolveArtifactOutputFile,
    resolveLlmReplySource,
} from './context'

const PANEL_ID_PROPERTY = {
    type: 'string',
    description: 'The continuation panel id: the `panelId=` value given in the request or in the continuation panel attachment.',
} as const

const CONTENT_SELECTION_TARGET = {
    oneOf: [
        { type: 'object', properties: { kind: { const: 'full_novel' } }, required: ['kind'], additionalProperties: false },
        ...['act', 'act_outline'].map((kind) => ({
            type: 'object',
            properties: { kind: { const: kind }, actNumber: { type: 'integer' } },
            required: ['kind', 'actNumber'],
            additionalProperties: false,
        })),
        ...[
            ['chapter', 'chapterId'],
            ['chapter_outline', 'chapterId'],
            ['snippet', 'snippetId'],
            ['term', 'termId'],
            ['label', 'labelId'],
            ['term_tag', 'tag'],
        ].map(([kind, key]) => ({
            type: 'object',
            properties: { kind: { const: kind }, [key]: { type: 'string', minLength: 1 } },
            required: ['kind', key],
            additionalProperties: false,
        })),
    ],
}

export function createContinuationTools(context: OnwToolContext): OnwToolSpec[] {
    return [
        {
            name: 'get_continuation_draft',
            keywords: '续写、草稿、续写面板、导出草稿、读取草稿',
            description:
                'Export the latest continuation panel draft to a Markdown file in this session\'s artifacts/ directory. Call before generating or revising, then read and edit the returned mdPath to preserve author edits. Each call refreshes that file from the panel. The file has one ## assistant section containing <Content> and optional <Planning> tags. Returns mdPath and isEmpty (whether the prose is blank), not the draft text. Submit the edited file with set_continuation_draft. Does not modify the manuscript.',
            parameters: {
                type: 'object',
                properties: { panelId: PANEL_ID_PROPERTY },
                required: ['panelId'],
                additionalProperties: false,
            },
            async run(args) {
                const panelId = requireNonEmptyString(args.panelId, 'panelId')
                const draft = await requireOwnedContinuationDraft(context, panelId)
                const mdPath = path.join(await getArtifactsRoot(context), `continuation-draft-${encodeURIComponent(panelId)}.md`)
                const text = [
                    '## assistant',
                    draft.planning.trim() ? `<Planning>\n${draft.planning}\n</Planning>` : '',
                    `<Content>\n${draft.content}\n</Content>`,
                ].filter(Boolean).join('\n\n') + '\n'
                await fs.writeFile(mdPath, text, 'utf8')
                return {
                    ok: true,
                    panelId: draft.panelId,
                    chapterId: draft.chapterId,
                    mdPath: path.relative(context.cwd, mdPath),
                    isEmpty: !draft.content.trim(),
                    updatedBy: draft.updatedBy,
                }
            },
        },
        {
            name: 'set_continuation_draft',
            keywords: '续写、草稿、续写面板、写入草稿、更新草稿、提交草稿',
            description:
                'Update a continuation panel from an assistant section in a Markdown file. Pass source: { mdPath } using the file returned by get_continuation_draft after editing it; for an initially empty draft, you may use the continuation conversation file directly after run_llm. source.index defaults to the last assistant reply. Both <Content> prose and optional <Planning> notes are read from the file; untagged replies are plain prose. The author decides when to insert the draft into the manuscript.',
            parameters: {
                type: 'object',
                properties: { panelId: PANEL_ID_PROPERTY, source: LLM_REPLY_SOURCE_SCHEMA },
                required: ['panelId', 'source'],
                additionalProperties: false,
            },
            async run(args) {
                const panelId = requireNonEmptyString(args.panelId, 'panelId')
                await requireOwnedContinuationDraft(context, panelId)
                const parsed = parseContinuationDraftText(await resolveLlmReplySource(context, args.source, 'source'))
                const updated = await prisma.continuationDraft.update({
                    where: { panelId },
                    data: { content: parsed.content, planning: parsed.planning, updatedBy: 'agent' },
                    select: { panelId: true, content: true },
                })
                return { ok: true, panelId: updated.panelId, contentLength: updated.content.length }
            },
        },
        {
            name: 'compose_chapter_continuation',
            keywords: '续写、章节续写、组装提示词、续写提示词、生成续写',
            description:
                'Render a chapter-continuation prompt into an editable conversation artifact without creating a panel. Use export_prompt to inspect the definition and inputs. Supports dropdown option IDs, free text, checkbox values and typed contentSelection references; uses the same content expansion as the panel. Returns `models` (the prompt\'s bound models: `name` to show the user, `model` to pass to run_llm), missingInputs and the template\'s warnings. Complete missing inputs and compose again before generating. If the prompt\'s template has errors, nothing is written and the call fails with one line per issue (where, type, detail); fix the prompt with the edit-prompts skill and compose again. Then write yourself, delegate writing into an artifact, or call run_llm as requested. This tool does not run a model or change manuscript text.',
            parameters: {
                type: 'object',
                properties: {
                    promptName: { type: 'string', description: 'Exact name of a chapter-continuation prompt.' },
                    chapterId: { type: 'string', description: 'The chapter id the continuation is for (from a `<!-- chapter_id: ... -->` comment).' },
                    mdPath: {
                        type: 'string',
                        description: `${artifactPathDescription('Output path ending in `.md`')} The assembled conversation is written here (overwriting any existing file).`,
                    },
                    instruction: {
                        type: 'string',
                        description: 'What should happen in this passage: summarize the intended characters, events, turning points, stopping point and relevant writing requirements from the author request or outline. Exclude model selection, file paths and operational requests. The template reads it as `instruction`; terms it mentions reach the prompt only where the template calls `terms(instruction, …)`. Pass an empty string only if the prompt needs no instruction.',
                    },
                    inputs: {
                        type: 'object',
                        description: 'Input values grouped by type and keyed by input name, including inputs inherited from recursively included components. Root definitions take precedence; otherwise the first component in recursive include order wins. Omit an input to use its default.',
                        properties: {
                            custom: {
                                type: 'object',
                                description: 'Custom inputs by name. Use dropdown option IDs from export_prompt, not labels or option content; the server expands them. Omit the input to use its default; a supplied object replaces the entire input, with omitted fields empty. Single-select dropdown and free text are mutually exclusive; multi-select permits both. Only use enabled input modes.',
                                additionalProperties: {
                                    type: 'object',
                                    properties: {
                                        dropdownOptionIds: {
                                            type: 'array',
                                            items: { type: 'string', minLength: 1 },
                                            uniqueItems: true,
                                            description: 'IDs from custom.dropdown.options, in selection order. Defaults to [].',
                                        },
                                        text: { type: 'string', description: 'Free text when custom.text.enabled is true. Defaults to an empty string.' },
                                    },
                                    additionalProperties: false,
                                },
                            },
                            checkbox: {
                                type: 'object',
                                description: 'Checkbox inputs by name → boolean (e.g. {"启用planning": true}). Omit to use defaultChecked; false explicitly unchecks it. A required checkbox must be checked.',
                                additionalProperties: { type: 'boolean' },
                            },
                            contentSelection: {
                                type: 'object',
                                description: 'Content selections by input name. Pass search_content targets; allowed kinds, term categories, single/multiple selection and full-text/summary follow the input definition. Repeated targets within one input are deduplicated by kind and identifier before validation, keeping first occurrence order. An empty array clears the selection.',
                                additionalProperties: { type: 'array', items: CONTENT_SELECTION_TARGET },
                            },
                        },
                        additionalProperties: false,
                    },
                    afterParagraph: {
                        type: 'string',
                        description: 'An exact, unique run of existing chapter prose immediately before the intended insertion point. This splits the prompt context into previous and following text; it does not insert generated prose. To continue at the chapter end, pass a unique passage ending at the chapter end. Omit or pass an empty string to write at the chapter front or into an empty chapter. Match this position when later applying edit_chapter_content.',
                    },
                },
                required: ['promptName', 'chapterId', 'mdPath', 'instruction'],
                additionalProperties: false,
            },
            async run(args) {
                const promptName = requireNonEmptyString(args.promptName, 'promptName')
                const chapterId = requireNonEmptyString(args.chapterId, 'chapterId')
                const instruction = requireString(args.instruction, 'instruction')
                const afterParagraph = args.afterParagraph === undefined || args.afterParagraph === null
                    ? ''
                    : requireString(args.afterParagraph, 'afterParagraph')
                // Check the output path before doing any work, so a bad path fails fast.
                const output = await resolveArtifactOutputFile(context, requireNonEmptyString(args.mdPath, 'mdPath'), 'mdPath', '.md')
                await requireSessionNovel(context)

                const composed = await composeContinuation({
                    ownerId: context.ownerId,
                    promptName,
                    novelId: context.novelId,
                    chapterId,
                    instruction,
                    inputs: parseContinuationInputs(args.inputs),
                    afterParagraph,
                })
                if (!composed.ok) throw new Error(composed.detail)

                await fs.writeFile(output, composed.result.markdown, 'utf8')
                return {
                    ok: true,
                    mdPath: path.relative(context.cwd, output),
                    promptName: composed.result.promptName,
                    models: composed.result.models,
                    missingInputs: composed.result.missingInputs,
                    warnings: composed.result.warnings,
                }
            },
        },
    ]
}

async function requireOwnedContinuationDraft(context: OnwToolContext, panelId: string) {
    const draft = await prisma.continuationDraft.findFirst({ where: { panelId, novelId: context.novelId } })
    if (!draft) {
        throw new Error(
            `No continuation panel with id ${panelId} was found. It is created when the continuation session starts; use the \`panelId=\` value given in the request.`
        )
    }
    await requireSessionNovel(context)
    return draft
}

function extractDraftTaggedSection(rawText: string, tagName: string) {
    const lower = rawText.toLowerCase()
    const open = `<${tagName}>`
    const close = `</${tagName}>`
    const start = lower.indexOf(open)
    if (start === -1) return ''
    const contentStart = start + open.length
    const end = lower.indexOf(close, contentStart)
    return rawText.slice(contentStart, end === -1 ? rawText.length : end).trim()
}

/** Split a reply into <Content> prose and <Planning> notes; an untagged reply is all prose. */
export function parseContinuationDraftText(rawText: string) {
    const normalized = rawText.trim()
    const tagged = /<(?:content|planning)>/i.test(normalized)
    return {
        content: tagged ? extractDraftTaggedSection(normalized, 'content') : normalized,
        planning: extractDraftTaggedSection(normalized, 'planning'),
    }
}
