import fs from 'node:fs/promises'
import path from 'node:path'

import type { ToolDefinition, ToolNamespace } from '@earendil-works/pi-coding-agent'

import { ONW_WRITE_TOOL_NAMES } from '@/lib/agent-tools'
import type { ImageToolConfig } from '@/lib/server/image-models'
import type { OptionalBuiltinSkill } from '@/lib/skills'
import { prisma } from '@/lib/db'
import { refreshAgentSessionNovelContext } from '@/lib/server/agent-session-workspace'
import { getAssistantBlock, parseLlmConversation } from '@/lib/server/llm-conversation'

import { createIdShortener, loadShortIds, resolveIdArguments } from './ids'

/** The session a tool set belongs to. Tools get it when the session is built (plan §5.6). */
export type OnwToolContext = {
    ownerId: string
    novelId: string
    sessionId: string
    /** The session workspace and Pi's cwd. Relative paths resolve against it. */
    cwd: string
    imageTools?: ImageToolConfig
}

export type ToolArgs = Record<string, unknown>

export type JsonSchemaObject = {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
    additionalProperties?: boolean
    [key: string]: unknown
}

export type OnwToolSpec = {
    name: string
    description: string
    /** Chinese words a `tool_search` in Chinese can match; the descriptions are English. */
    keywords?: string
    parameters: JsonSchemaObject
    /** Declared to the model from the start; every other ONW tool is loaded through tool_search. */
    direct?: boolean
    /** Read-only tools run in parallel; every other tool runs one at a time. */
    readOnly?: boolean
    destructive?: boolean
    /** The tool serves one optional built-in skill and is registered only while the author has that skill on. */
    optionalSkill?: OptionalBuiltinSkill
    /** What to tell the model when the result is cut off: the arguments of this tool that return less. */
    narrowHint?: string
    /**
     * The tool gets the ids as the model wrote them and makes them full itself (resolveIdItems), so that one wrong id
     * in a list fails that item and not the call. Every other tool gets full ids, or is not run.
     */
    resolvesIds?: boolean
    /** A string is what the model reads, as it is; anything else reaches it as JSON. */
    run: (args: ToolArgs, run: { signal?: AbortSignal }) => Promise<unknown>
}

const ONW_NAMESPACE: ToolNamespace = {
    name: 'opennovelwriter',
    aliases: ['onw'],
    description: 'OpenNovelWriter tools for the current novel: manuscript, outlines, terms, snippets, Story State, continuation drafts, prompts, skills, images and external models.',
}

/** An image a tool shows the model next to its JSON result (Pi tool results can carry images). */
export type OnwToolImage = { data: string; mimeType: string }

const TOOL_IMAGES = Symbol('onwToolImages')

/** Attach images to a tool's result. They go to the model as image content, not into the JSON text. */
export function withToolImages<T extends object>(payload: T, images: OnwToolImage[]): T {
    return Object.assign(payload, { [TOOL_IMAGES]: images })
}

function toolImages(payload: unknown): OnwToolImage[] {
    if (!payload || typeof payload !== 'object') return []
    const images = (payload as { [TOOL_IMAGES]?: OnwToolImage[] })[TOOL_IMAGES]
    return Array.isArray(images) ? images : []
}

const TOOL_DISPLAY = Symbol('onwToolDisplay')

/**
 * Give the conversation panel a fuller result than the model gets. Pi keeps a result's `details`
 * out of the model's context, and the panel shows `details.displayText` in place of the content. Its ids stay full.
 */
export function withToolDisplay<T extends object>(payload: T, display: unknown): T {
    return Object.assign(payload, { [TOOL_DISPLAY]: display })
}

function toolDisplay(payload: unknown): unknown {
    return payload && typeof payload === 'object' ? (payload as { [TOOL_DISPLAY]?: unknown })[TOOL_DISPLAY] : undefined
}

/**
 * The most a result may add to the context. Chinese runs about one token a character, so this is
 * some 20K tokens at worst; Pi's own tools stop at 50 KB.
 */
export const MAX_RESULT_CHARS = 20_000

export function defineOnwTool(context: OnwToolContext, spec: OnwToolSpec): ToolDefinition {
    const refreshesNovel = ONW_WRITE_TOOL_NAMES.has(spec.name)
    return {
        name: spec.name,
        label: spec.name,
        description: spec.keywords && !spec.direct ? `${spec.description}\n\n关键词：${spec.keywords}` : spec.description,
        parameters: spec.parameters as unknown as ToolDefinition['parameters'],
        exposure: spec.direct ? 'direct' : 'deferred',
        namespace: ONW_NAMESPACE,
        annotations: spec.readOnly
            ? { readOnlyHint: true, openWorldHint: false }
            : { readOnlyHint: false, destructiveHint: spec.destructive === true, openWorldHint: false },
        executionMode: spec.readOnly ? 'parallel' : 'sequential',
        async execute(_toolCallId, params, signal) {
            const { novelId } = context
            // Tools see full ids, the model short ones (ids.ts).
            const given = (params ?? {}) as ToolArgs
            const args = spec.resolvesIds ? given : await resolveIdArguments(novelId, given)
            const shorten = createIdShortener(novelId, refreshesNovel ? await loadShortIds(novelId) : undefined)
            let payload: unknown
            try {
                payload = await spec.run(args, { signal })
            } catch (error) {
                if (!(error instanceof Error)) throw error
                const message = await shorten.text(error.message)
                throw message === error.message ? error : new Error(message, { cause: error })
            }
            // New or removed projection files (a created chapter, a deleted term) show up in novel/.
            if (refreshesNovel) await refreshAgentSessionNovelContext(context)
            const images = toolImages(payload).map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType }))
            const display = toolDisplay(payload)
            const text = typeof payload === 'string'
                ? capResultText(await shorten.text(payload), 'text', spec.narrowHint)
                : capResultText(await shorten.json(payload), 'JSON', spec.narrowHint)
            return {
                content: [{ type: 'text', text }, ...images],
                details: display === undefined ? undefined : { displayText: JSON.stringify(display) },
            }
        },
    }
}

function capResultText(text: string, form: 'text' | 'JSON', narrowHint?: string) {
    if (text.length <= MAX_RESULT_CHARS) return text
    const hint = narrowHint ?? 'Ask for less in one call.'
    return `${text.slice(0, MAX_RESULT_CHARS)}\n\n[Cut off: the result is ${text.length} characters and only the first ${MAX_RESULT_CHARS} are shown, so the ${form} above is incomplete. ${hint}]`
}

// --- Arguments --------------------------------------------------------------------------------

export function has(args: ToolArgs, key: string) {
    return args[key] !== undefined && args[key] !== null
}

export function requireString(value: unknown, name: string): string {
    if (typeof value !== 'string') throw new Error(`${name} must be a string.`)
    return value
}

export function requireNonEmptyString(value: unknown, name: string): string {
    const normalized = requireString(value, name).trim()
    if (!normalized) throw new Error(`${name} cannot be empty.`)
    return normalized
}

export function requireOneOf<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
    const normalized = requireNonEmptyString(value, name)
    if (!allowed.includes(normalized as T)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`)
    return normalized as T
}

export function requirePositiveInteger(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`)
    return value
}

export function requireInteger(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${name} must be an integer.`)
    return value
}

export function requireBoolean(value: unknown, name: string): boolean {
    if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean.`)
    return value
}

export function requireFiniteNumber(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${name} must be a number.`)
    return value
}

export function requireRecord(value: unknown, name: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`)
    return value as Record<string, unknown>
}

export function normalizeNewlines(text: string) {
    return text.replace(/\r\n?/g, '\n')
}

// --- The session's novel ----------------------------------------------------------------------

/** The session's novel. Every tool acts on it alone; it can be deleted while the session is open. */
export async function requireSessionNovel(context: OnwToolContext) {
    const novel = await prisma.novel.findFirst({
        where: { id: context.novelId, ownerId: context.ownerId },
        select: { id: true, language: true },
    })
    if (!novel) throw new Error('This novel no longer exists.')
    return novel
}

// --- Session artifacts ------------------------------------------------------------------------
// Paths may be absolute or relative to the session workspace, like Pi's own file tools. Every
// path a tool reads or writes must stay inside this session's artifacts/ directory.

function artifactsPath(context: OnwToolContext) {
    return path.join(context.cwd, 'artifacts')
}

export async function getArtifactsRoot(context: OnwToolContext) {
    await fs.mkdir(artifactsPath(context), { recursive: true })
    return fs.realpath(artifactsPath(context))
}

function isStrictlyInside(root: string, target: string) {
    const relative = path.relative(root, target)
    return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function outsideArtifactsError(field: string) {
    return new Error(`${field} must be inside this session's artifacts/ directory.`)
}

/** An existing file under artifacts/ with one of the given extensions. Returns its real path. */
export async function resolveArtifactFile(context: OnwToolContext, raw: string, field: string, extensions: readonly string[]) {
    const resolved = path.resolve(context.cwd, raw)
    if (!extensions.includes(path.extname(resolved).toLowerCase())) {
        throw new Error(`${field} must point to a ${extensions.join(' / ')} file.`)
    }
    const realPath = await fs.realpath(resolved).catch(() => null)
    if (!realPath) throw new Error(`${field} does not exist: ${raw}`)
    if (!isStrictlyInside(await getArtifactsRoot(context), realPath)) throw outsideArtifactsError(field)
    const stat = await fs.stat(realPath)
    if (!stat.isFile()) throw new Error(`${field} must point to a file.`)
    return realPath
}

/** A path under artifacts/ that does not need to exist yet. Creates its parent directory. */
async function resolveArtifactOutputPath(context: OnwToolContext, raw: string, field: string) {
    const resolved = path.resolve(context.cwd, raw)
    const root = await getArtifactsRoot(context)
    // Check the path as written before creating anything, then again after resolving links.
    if (!isStrictlyInside(path.resolve(artifactsPath(context)), resolved) && !isStrictlyInside(root, resolved)) {
        throw outsideArtifactsError(field)
    }
    const parent = path.dirname(resolved)
    await fs.mkdir(parent, { recursive: true })
    const target = path.join(await fs.realpath(parent), path.basename(resolved))
    if (!isStrictlyInside(root, target)) throw outsideArtifactsError(field)
    return target
}

/** An output file under artifacts/ with the given extension; an existing file is overwritten. */
export async function resolveArtifactOutputFile(context: OnwToolContext, raw: string, field: string, extension: string) {
    if (path.extname(raw).toLowerCase() !== extension) throw new Error(`${field} must point to a ${extension} file.`)
    const target = await resolveArtifactOutputPath(context, raw, field)
    const existing = await fs.lstat(target).catch(() => null)
    if (existing && !existing.isFile()) throw new Error(`${field} must point to a file.`)
    return target
}

/** A new directory under artifacts/; it must not exist yet. */
export async function resolveArtifactNewDirectory(context: OnwToolContext, raw: string, field: string) {
    const target = await resolveArtifactOutputPath(context, raw, field)
    if (await fs.lstat(target).then(() => true, () => false)) {
        throw new Error(`${field} already exists. Choose a new directory name.`)
    }
    return target
}

/** An existing directory under artifacts/. Returns its real path. */
export async function resolveArtifactDirectory(context: OnwToolContext, raw: string, field: string) {
    const realPath = await fs.realpath(path.resolve(context.cwd, raw)).catch(() => null)
    if (!realPath) throw new Error(`${field} does not exist: ${raw}`)
    if (!isStrictlyInside(await getArtifactsRoot(context), realPath)) throw outsideArtifactsError(field)
    if (!(await fs.stat(realPath)).isDirectory()) throw new Error(`${field} must point to a directory.`)
    return realPath
}

/** Markdown body of an artifacts/*.md file, newlines normalized and trimmed. */
export async function readArtifactMarkdown(context: OnwToolContext, raw: string, field: string) {
    const realPath = await resolveArtifactFile(context, raw, field, ['.md'])
    return normalizeNewlines(await fs.readFile(realPath, 'utf8')).trim()
}

/** `llm:` reference the front end renders as a model reply card. */
export async function artifactLlmRef(context: OnwToolContext, realPath: string) {
    return `llm:${path.relative(await getArtifactsRoot(context), realPath).split(path.sep).join('/')}`
}

/**
 * Read an assistant reply out of a run_llm conversation artifact, so model output reaches the
 * novel without being retyped. `source` is { mdPath, index? }; index counts only `## assistant`
 * turns and defaults to -1 (the latest).
 */
export async function resolveLlmReplySource(context: OnwToolContext, source: unknown, field: string) {
    const record = requireRecord(source, field)
    const mdPath = requireNonEmptyString(record.mdPath, `${field}.mdPath`)
    const index = record.index === undefined || record.index === null ? -1 : requireInteger(record.index, `${field}.index`)
    const realPath = await resolveArtifactFile(context, mdPath, `${field}.mdPath`, ['.md'])
    const blocks = parseLlmConversation(await fs.readFile(realPath, 'utf8'))
    const picked = getAssistantBlock(blocks, index)
    if (!picked) {
        const total = blocks.filter((block) => block.role === 'assistant').length
        throw new Error(`No assistant reply at index ${index} in ${mdPath} (it has ${total} assistant block${total === 1 ? '' : 's'}). Run run_llm first, or pick a valid index.`)
    }
    const content = picked.content.trim()
    if (!content) throw new Error(`The assistant reply at index ${index} in ${mdPath} is empty.`)
    return content
}

/**
 * A text given literally (args[field]) or taken from a run_llm reply (args.source); exactly one.
 * `at` names the entry in errors when args is one item of a list.
 */
export async function resolveTextOrSource(context: OnwToolContext, args: ToolArgs, field: string, at = '') {
    const name = (key: string) => (at ? `${at}.${key}` : key)
    const hasLiteral = has(args, field)
    const hasSource = has(args, 'source')
    if (hasLiteral && hasSource) throw new Error(`Provide either ${name(field)} or ${name('source')}, not both.`)
    if (hasSource) return resolveLlmReplySource(context, args.source, name('source'))
    if (hasLiteral) return requireString(args[field], name(field))
    throw new Error(`Either ${name(field)} or ${name('source')} is required.`)
}

// --- Shared schemas ---------------------------------------------------------------------------

/** A reference to an assistant reply inside a run_llm conversation artifact. */
export const LLM_REPLY_SOURCE_SCHEMA = {
    type: 'object',
    description: 'Read an assistant reply from a conversation Markdown artifact. Edit the file first if the reply needs changes, then reference it here without retyping it.',
    properties: {
        mdPath: { type: 'string', description: 'Path to a .md file with an assistant section under this session\'s artifacts/ directory (absolute, or relative to the session root such as artifacts/reply.md).' },
        index: { type: 'integer', description: 'Which `## assistant` reply to take, counting only assistant turns. Negative counts from the end. Defaults to -1 (the latest reply).' },
    },
    required: ['mdPath'],
    additionalProperties: false,
} as const

/** Description of a path parameter that points into artifacts/. */
export function artifactPathDescription(what: string) {
    return `${what} under this session's artifacts/ directory (absolute, or relative to the session root such as artifacts/notes.md).`
}
