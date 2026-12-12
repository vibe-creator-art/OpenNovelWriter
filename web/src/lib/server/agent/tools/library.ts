import fs from 'node:fs/promises'
import path from 'node:path'

import { buildPromptExport, processPromptChangeSet } from '@/lib/server/prompt-authoring'
import { applySkillChanges, exportSkillLibrary, validateSkillChanges } from '@/lib/server/skill-authoring'

import {
    artifactPathDescription,
    type OnwToolContext,
    type OnwToolSpec,
    requireNonEmptyString,
    requireOneOf,
    resolveArtifactFile,
    resolveArtifactNewDirectory,
} from './context'

const PROMPT_CHANGE_SET_MAX_BYTES = 10 * 1024 * 1024
const SKILL_CHANGE_SET_MAX_BYTES = 2 * 1024 * 1024

export function createLibraryTools(context: OnwToolContext): OnwToolSpec[] {
    const relative = (target: string) => path.relative(context.cwd, target)

    async function readChangeSet(rawPath: unknown, maxBytes: number, label: string) {
        const jsonPath = await resolveArtifactFile(context, requireNonEmptyString(rawPath, 'jsonPath'), 'jsonPath', ['.json'])
        const text = await fs.readFile(jsonPath, 'utf8')
        if (Buffer.byteLength(text, 'utf8') > maxBytes) {
            throw new Error(`${label} change-set JSON must not exceed ${maxBytes / 1024 / 1024} MB.`)
        }
        try {
            return { jsonPath, changeSet: JSON.parse(text) as unknown }
        } catch (error) {
            throw new Error(`Invalid ${label.toLowerCase()} change-set JSON: ${error instanceof Error ? error.message : String(error)}`)
        }
    }

    return [
        {
            name: 'export_prompt',
            readOnly: true,
            keywords: '提示词、导出提示词、查看提示词、预设、组件、续写提示词',
            description:
                'Export OpenNovelWriter prompt definitions to a new directory under this session\'s artifacts/. For authoring changes, read the built-in edit-prompts skill first; read-only inspection for continuation does not require it. source defaults to library: omit name to export the author\'s entire library, or provide an exact prompt/component name to export it with all referenced components. Use source=builtin to export built-in preset packages, optionally selecting one by preset name. Names are matched ignoring case and surrounding whitespace; sources never fall back to one another. The manifest includes descriptions, file paths, and library dependency/usage information; library definitions preserve ids and updatedAt for editing. Model bindings and revision history are excluded. Returns paths, not prompt bodies; this tool does not change prompts.',
            parameters: {
                type: 'object',
                properties: {
                    directoryPath: {
                        type: 'string',
                        description: `${artifactPathDescription('A new directory')} Example: artifacts/prompt-export. The directory must not already exist.`,
                    },
                    name: {
                        type: 'string',
                        minLength: 1,
                        description: 'Exact user prompt/component name, or built-in preset name when source=builtin. Omit to export all entries from the selected source.',
                    },
                    source: {
                        type: 'string',
                        enum: ['library', 'builtin'],
                        default: 'library',
                        description: 'library reads the author\'s saved prompts; builtin reads the application\'s current preset assets.',
                    },
                },
                required: ['directoryPath'],
                additionalProperties: false,
            },
            async run(args) {
                const source = args.source === undefined ? 'library' : requireOneOf(args.source, 'source', ['library', 'builtin'] as const)
                const name = args.name === undefined ? undefined : requireNonEmptyString(args.name, 'name')
                const output = await resolveArtifactNewDirectory(context, requireNonEmptyString(args.directoryPath, 'directoryPath'), 'directoryPath')

                const exported = await buildPromptExport({ ownerId: context.ownerId, source, name })
                if (!exported.ok) throw new Error(exported.detail)
                const { manifest, prompts, examples } = exported.data

                await fs.mkdir(output)
                if (prompts.length) await fs.mkdir(path.join(output, 'prompts'))
                if (examples.length) await fs.mkdir(path.join(output, 'examples'))
                await fs.writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
                await Promise.all([
                    ...prompts.map((prompt) =>
                        fs.writeFile(path.join(output, 'prompts', `${prompt.id}.json`), `${JSON.stringify(prompt, null, 2)}\n`, 'utf8')
                    ),
                    ...examples.map((example) =>
                        fs.writeFile(path.join(output, 'examples', example.fileName), `${JSON.stringify(example.preset, null, 2)}\n`, 'utf8')
                    ),
                ])

                return {
                    ok: true,
                    directoryPath: relative(output),
                    manifestPath: relative(path.join(output, 'manifest.json')),
                    source,
                    entryPath: manifest.entry ? relative(path.join(output, manifest.entry.fileName)) : null,
                    promptCount: manifest.promptCount,
                    exampleCount: examples.length,
                }
            },
        },
        {
            name: 'apply_prompt_changes',
            optionalSkill: 'edit-prompts',
            destructive: true,
            keywords: '提示词、修改提示词、创建提示词、删除提示词、应用变更、校验',
            description:
                'Validate or atomically apply an OpenNovelWriter prompt change-set JSON written under this session\'s artifacts/. Use only after reading the built-in edit-prompts skill. Always call mode=validate first and show the resulting plan to the author; call mode=apply only after approval. Creates start without model bindings, updates preserve existing bindings, and deletes are destructive. The service checks ownership, optimistic updatedAt locks, prompt/category/message/input rules, official-preset read-only state and defaults, and checks the template of every created or updated prompt as it will be: an entry with the components it reaches, a component on its own for what is wrong whatever includes it. Whether the inputs a component reads are defined is decided by the entries that use it, so a written component gets no missing_input line itself; one that no prompt includes yet gets one warning naming the inputs the including prompt must define. Template errors block the change-set, one line per issue with the prompt, place, type and detail. Entries the change-set does not touch but whose components it changes are checked before and after: an error the change adds to them blocks too (update that entry in the same change-set, or keep the component compatible), while errors they already had do not. Template warnings, new ones in untouched entries included, come back without blocking.',
            parameters: {
                type: 'object',
                properties: {
                    jsonPath: { type: 'string', description: artifactPathDescription('An open-novel-writer/prompt-change-set .json file') },
                    mode: {
                        type: 'string',
                        enum: ['validate', 'apply'],
                        description: 'validate performs no database writes; apply commits the whole change-set atomically.',
                    },
                },
                required: ['jsonPath', 'mode'],
                additionalProperties: false,
            },
            async run(args) {
                const mode = requireOneOf(args.mode, 'mode', ['validate', 'apply'] as const)
                const { jsonPath, changeSet } = await readChangeSet(args.jsonPath, PROMPT_CHANGE_SET_MAX_BYTES, 'Prompt')
                const result = await processPromptChangeSet({ ownerId: context.ownerId, mode, changeSet })
                if (!result.ok) {
                    throw new Error([
                        mode === 'apply' ? 'Nothing was applied:' : 'The change-set is not valid:',
                        ...result.errors.map((error) => `- ${error}`),
                        ...result.warnings.map((warning) => `- warning: ${warning}`),
                    ].join('\n'))
                }
                return { ...result, jsonPath: relative(jsonPath) }
            },
        },
        {
            name: 'export_skill_library',
            optionalSkill: 'edit-skills',
            readOnly: true,
            keywords: '技能、导出技能、技能库、查看技能',
            description:
                'Export the current author\'s complete OpenNovelWriter user-skill library into a new directory under this session\'s artifacts/. Every skill is copied as a full folder containing SKILL.md, onw.json, and any scripts/references/assets/agents files. Use only after reading the built-in edit-skills skill. This tool only writes artifacts; it does not change the user\'s library.',
            parameters: {
                type: 'object',
                properties: {
                    directoryPath: {
                        type: 'string',
                        description: `${artifactPathDescription('A new directory')} Example: artifacts/skill-library. The directory must not already exist.`,
                    },
                },
                required: ['directoryPath'],
                additionalProperties: false,
            },
            async run(args) {
                const output = await resolveArtifactNewDirectory(context, requireNonEmptyString(args.directoryPath, 'directoryPath'), 'directoryPath')
                const library = await exportSkillLibrary(context.ownerId)
                await fs.mkdir(path.join(output, 'skills'), { recursive: true })
                await fs.writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(library.manifest, null, 2)}\n`, 'utf8')
                for (const skill of library.skills) {
                    if (skill.id.includes('/') || skill.id.includes('\\') || skill.id === '.' || skill.id === '..') {
                        throw new Error(`Invalid exported skill id: ${skill.id}`)
                    }
                    await fs.cp(skill.sourceDirectory, path.join(output, 'skills', skill.id), {
                        recursive: true,
                        errorOnExist: true,
                        force: false,
                    })
                }
                return {
                    ok: true,
                    directoryPath: relative(output),
                    manifestPath: relative(path.join(output, 'manifest.json')),
                    skillCount: library.manifest.skillCount,
                }
            },
        },
        {
            name: 'apply_skill_changes',
            optionalSkill: 'edit-skills',
            destructive: true,
            keywords: '技能、修改技能、创建技能、删除技能、应用变更、校验',
            description:
                'Validate or apply an OpenNovelWriter skill change-set JSON under this session\'s artifacts/. Referenced skill directories are copied in full. Use only after reading the built-in edit-skills skill. Always call mode=validate first and show the plan to the author; apply only after the required approval. The service validates ownership, optimistic updatedAt locks, unique names, official SKILL.md metadata, onw.json, folder size, and symlink/path safety.',
            parameters: {
                type: 'object',
                properties: {
                    jsonPath: {
                        type: 'string',
                        description: `${artifactPathDescription('An open-novel-writer/skill-change-set .json file')} Skill directory paths inside the JSON are relative to this file's directory.`,
                    },
                    mode: {
                        type: 'string',
                        enum: ['validate', 'apply'],
                        description: 'validate performs no writes; apply creates, replaces, or deletes complete user-skill folders.',
                    },
                },
                required: ['jsonPath', 'mode'],
                additionalProperties: false,
            },
            async run(args) {
                const mode = requireOneOf(args.mode, 'mode', ['validate', 'apply'] as const)
                const { jsonPath, changeSet } = await readChangeSet(args.jsonPath, SKILL_CHANGE_SET_MAX_BYTES, 'Skill')
                const request = { ownerId: context.ownerId, changeSet, sourceRoot: path.dirname(jsonPath) }
                // Pi rescans user skills before each prompt, so applied changes reach the next turn.
                const result = mode === 'validate'
                    ? { plan: (await validateSkillChanges(request)).plan }
                    : await applySkillChanges(request)
                return { ok: true, mode, ...result, jsonPath: relative(jsonPath) }
            },
        },
    ]
}
