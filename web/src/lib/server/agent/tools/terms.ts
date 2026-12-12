import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

import { prisma } from '@/lib/db'
import { scheduleImageGcSweep } from '@/lib/server/image-gc'
import { syncNovelWorkspaceTerms } from '@/lib/server/novel-workspace'
import { appendAgentArtifactToTermGallery, TermGalleryError } from '@/lib/server/term-gallery'
import {
    artifactPathDescription,
    has,
    normalizeNewlines,
    readArtifactMarkdown,
    requireNonEmptyString,
    requireSessionNovel,
    requireRecord,
    requireString,
    resolveArtifactFile,
    type OnwToolContext,
    type OnwToolSpec,
    type ToolArgs,
} from './context'

type TermEntry = Record<string, unknown> & { id: string }
type TermRelation = { id?: unknown; otherId?: unknown; direction?: unknown; label?: unknown }
type TermState = { entries: TermEntry[] } & Record<string, unknown>
type RelationDirection = 'outgoing' | 'incoming' | 'bidirectional'
type RelationOp =
    | { action: 'delete'; otherTermId: string }
    | { action: 'set'; otherTermId: string; direction: RelationDirection; label?: string }

const cjsRequire = createRequire(import.meta.url)
const termHelpers = cjsRequire('../../novel-workspace-terms.cjs') as {
    DEFAULT_TERM_CATEGORY_IDS: string[]
    normalizeTermTitleKey: (value: unknown) => string
    getTermStateEntries: (state: unknown) => TermEntry[]
    getCustomCategories: (state: unknown) => Array<{ id: string }>
    getEnabledPresetCategoryIds: (state: unknown) => string[]
    assignUniqueTermFileNames: (terms: Array<{ id: string; title: string }>) => Map<string, string>
}

const RELATION_DIRECTIONS: readonly RelationDirection[] = ['outgoing', 'incoming', 'bidirectional']
const RELATION_ACTIONS = ['set', 'delete'] as const
const TERM_COLORS = ['black', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']
const TERM_GALLERY_IMAGE_EXTENSIONS = ['.jpeg', '.jpg', '.png', '.gif', '.webp']
// The characters the app splits an alias field on (splitAliases in term-mentions-utils.ts).
const ALIAS_SEPARATORS = /[,，、;；\n]/
const TERM_ID = { type: 'string', description: 'The term id from the `<!-- term_id: ... -->` comment in novel/terms/<title>.md.' } as const

export function createTermTools(context: OnwToolContext): OnwToolSpec[] {
    const { novelId } = context

    async function saveTerms(previousState: TermState, nextState: TermState) {
        const stateJson = JSON.stringify(nextState)
        await prisma.novelTermState.upsert({ where: { novelId }, update: { stateJson }, create: { novelId, stateJson } })
        await syncNovelWorkspaceTerms(context.ownerId, novelId, { previousState, nextState })
    }

    return [
        {
            name: 'create_term',
            description: 'Create a new OpenNovelWriter term (a glossary entry: character, location, item, lore, etc.). Use it when the author asks you to invent or record a new NPC, place, item, skill, or other setting entry. `title` must not duplicate an existing active term. `categoryId` must be one of the novel\'s available category ids: characters / locations / items / lore always work; preset ids (preset_skills / preset_talents / preset_realms) and custom category ids only if the novel already uses them — read the `category_id` metadata of an existing term file in that category to find the id. `description` is Markdown; for a long description write it to a file under this session\'s artifacts/ first and pass `descriptionMdPath` instead. `experiences` is the term\'s chronological timeline: one short plain-text line per event, in story order.',
            keywords: '词条、新建词条、人物、角色、地点、物品、设定',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'The term title. Must be unique among the novel\'s active terms.' },
                    categoryId: { type: 'string', description: 'Category id. Defaults to "characters".' },
                    subtitle: { type: 'string', description: 'Optional one-line note shown under the title.' },
                    aliases: { type: 'array', items: { type: 'string' }, description: 'Optional aliases/nicknames, one name per item; they are recognized in the manuscript.' },
                    description: { type: 'string', description: 'Term description as literal Markdown. Omit when using descriptionMdPath.' },
                    descriptionMdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the description. Omit when using description.` },
                    experiences: { type: 'array', items: { type: 'string' }, description: 'Chronological experiences, one short line per event (no newlines inside an item).' },
                    tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
                    color: { type: 'string', enum: TERM_COLORS, description: 'Optional accent color. "black" means no accent.' },
                },
                required: ['title'],
                additionalProperties: false,
            },
            async run(args) {
                const title = requireNonEmptyString(args.title, 'title')
                await requireSessionNovel(context)
                const previousState = await loadTermState(novelId)
                const state = structuredClone(previousState)
                assertNoDuplicateTitle(state, title, null)

                const entry: TermEntry = {
                    id: randomUUID(),
                    categoryId: has(args, 'categoryId') ? requireCategoryId(state, args.categoryId) : 'characters',
                    title,
                }
                setOrDelete(entry, 'subtitle', has(args, 'subtitle') ? requireString(args.subtitle, 'subtitle').trim() : undefined)
                setOrDelete(entry, 'aliases', has(args, 'aliases') ? joinAliases(args.aliases) : undefined)
                setOrDelete(entry, 'description', await resolveDescription(context, args))
                const experiences = has(args, 'experiences') ? normalizeStringList(args.experiences, 'experiences') : []
                setOrDelete(entry, 'experiences', experiences.length ? experiences.join('\n') : undefined)
                if (has(args, 'tags')) {
                    const tags = normalizeStringList(args.tags, 'tags')
                    if (tags.length) entry.tags = tags
                }
                const color = has(args, 'color') ? requireNonEmptyString(args.color, 'color') : undefined
                if (color && color !== 'black') entry.color = color

                state.entries = [entry, ...termHelpers.getTermStateEntries(state)]
                await saveTerms(previousState, state)
                return { ok: true, term: termSummary(state, entry) }
            },
        },
        {
            name: 'edit_term',
            description: 'Edit an existing OpenNovelWriter term. Omitted fields stay unchanged; an empty string (or an empty array for list fields) clears a field. Description: `descriptionEdits` changes part of it, each `old_text` copied exactly from the term file; `description` or `descriptionMdPath` replaces all of it. Experiences: `appendExperiences` adds events at the end (the usual case), `experiences` replaces the whole list to rewrite or reorder it (read the current list first); give at most one of the two. Relations: `relationOps` takes the other term\'s `termId`, and the mirrored reverse relation is kept in step automatically. Empty `relationOps` does nothing; delete a relation with action=delete.',
            direct: true,
            parameters: {
                type: 'object',
                properties: {
                    termId: TERM_ID,
                    title: { type: 'string', description: 'New title. Must stay unique among active terms.' },
                    categoryId: { type: 'string', description: 'New category id (same rules as create_term).' },
                    subtitle: { type: 'string', description: 'New subtitle. Empty string clears it.' },
                    aliases: { type: 'array', items: { type: 'string' }, description: 'Replace the aliases, one name per item. Empty array clears them.' },
                    description: { type: 'string', description: 'Replace the whole description with this literal Markdown. Empty string clears it.' },
                    descriptionMdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the new description.` },
                    descriptionEdits: {
                        type: 'array',
                        minItems: 1,
                        description: 'Hunks applied in order; if one fails, nothing is saved.',
                        items: {
                            type: 'object',
                            properties: {
                                old_text: { type: 'string', description: 'Exact text from the description, unique in it. An empty string appends new_text as a new paragraph.' },
                                new_text: { type: 'string', description: 'Replacement text. An empty string deletes the match.' },
                            },
                            required: ['old_text', 'new_text'],
                            additionalProperties: false,
                        },
                    },
                    experiences: { type: 'array', items: { type: 'string' }, description: 'Replace the whole experiences timeline (one line per event, in story order). Empty array clears it.' },
                    appendExperiences: { type: 'array', items: { type: 'string' }, description: 'Append these events to the end of the existing timeline.' },
                    tags: { type: 'array', items: { type: 'string' }, description: 'Replace the tags. Empty array clears them.' },
                    color: { type: 'string', enum: TERM_COLORS, description: 'New accent color. "black" clears the accent.' },
                    relationOps: {
                        type: 'array',
                        description: 'Create/update/delete mirrored term relations. Read the other term projection to get `otherTermId`. `direction` is from this `termId` to `otherTermId`: outgoing = this term points to the other, incoming = the other points to this term, bidirectional = both ways.',
                        items: {
                            type: 'object',
                            properties: {
                                action: { type: 'string', enum: RELATION_ACTIONS, description: '`set` creates or updates the relation; `delete` removes it.' },
                                otherTermId: { type: 'string', description: 'The related term id from the other term projection metadata.' },
                                direction: { type: 'string', enum: RELATION_DIRECTIONS, description: 'Required for action=set. Direction from `termId` to `otherTermId`.' },
                                label: { type: 'string', description: 'Optional relation label. Empty string clears it. Omit to leave an existing label unchanged.' },
                            },
                            required: ['action', 'otherTermId'],
                            additionalProperties: false,
                        },
                    },
                },
                required: ['termId'],
                additionalProperties: false,
            },
            async run(args) {
                const termId = requireNonEmptyString(args.termId, 'termId')
                await requireSessionNovel(context)
                const previousState = await loadTermState(novelId)
                const state = structuredClone(previousState)
                const entry = termHelpers.getTermStateEntries(state).find((item) => item.id === termId)
                if (!entry) throw new Error(`Term ${termId} was not found in this novel. Read the term_id from its novel/terms/*.md projection.`)
                if (entry.archived === true) throw new Error(`Term ${termId} is archived; restore it in the app before editing.`)
                // The file the model copied old_text from: its name before any title change in this call.
                const termFile = termSummary(state, entry).termFile

                const hasExperiences = has(args, 'experiences')
                const hasAppend = has(args, 'appendExperiences')
                if (hasExperiences && hasAppend) throw new Error('Provide either experiences (replace) or appendExperiences (append), not both.')
                const relationOps = has(args, 'relationOps') ? normalizeRelationOps(args.relationOps) : []

                let changed = false
                if (has(args, 'title')) {
                    const title = requireNonEmptyString(args.title, 'title')
                    assertNoDuplicateTitle(state, title, entry.id)
                    entry.title = title
                    changed = true
                }
                if (has(args, 'categoryId')) {
                    entry.categoryId = requireCategoryId(state, args.categoryId)
                    changed = true
                }
                if (has(args, 'subtitle')) {
                    setOrDelete(entry, 'subtitle', requireString(args.subtitle, 'subtitle').trim())
                    changed = true
                }
                if (has(args, 'aliases')) {
                    setOrDelete(entry, 'aliases', joinAliases(args.aliases))
                    changed = true
                }
                const description = has(args, 'descriptionEdits')
                    ? applyDescriptionEdits(args, entry.description, termFile)
                    : await resolveDescription(context, args)
                if (description !== undefined) {
                    setOrDelete(entry, 'description', description)
                    changed = true
                }
                if (hasExperiences) {
                    const lines = normalizeStringList(args.experiences, 'experiences')
                    setOrDelete(entry, 'experiences', lines.length ? lines.join('\n') : undefined)
                    changed = true
                }
                if (hasAppend) {
                    const appended = normalizeStringList(args.appendExperiences, 'appendExperiences')
                    if (appended.length) {
                        const current = typeof entry.experiences === 'string' ? entry.experiences.trim() : ''
                        entry.experiences = current ? `${current}\n${appended.join('\n')}` : appended.join('\n')
                        changed = true
                    }
                }
                if (has(args, 'tags')) {
                    const tags = normalizeStringList(args.tags, 'tags')
                    if (tags.length) entry.tags = tags
                    else delete entry.tags
                    changed = true
                }
                if (has(args, 'color')) {
                    const color = requireNonEmptyString(args.color, 'color')
                    if (color === 'black') delete entry.color
                    else entry.color = color
                    changed = true
                }
                if (relationOps.length) {
                    for (const op of relationOps) {
                        const other = requireActiveRelationTarget(state, entry, op.otherTermId)
                        if (op.action === 'set') applySetRelation(entry, other, op)
                        else applyDeleteRelation(entry, other)
                    }
                    changed = true
                }
                if (!changed) throw new Error('Nothing to update: provide at least one field to change.')

                await saveTerms(previousState, state)
                return { ok: true, term: termSummary(state, entry) }
            },
        },
        {
            name: 'delete_term',
            description: 'Permanently delete an OpenNovelWriter term. Find `termId` in the `<!-- term_id: ... -->` comment of novel/terms/<title>.md. This is destructive and cannot be undone; call it only when the author clearly asked to delete that term.',
            keywords: '删除词条',
            destructive: true,
            parameters: {
                type: 'object',
                properties: { termId: TERM_ID },
                required: ['termId'],
                additionalProperties: false,
            },
            async run(args) {
                const termId = requireNonEmptyString(args.termId, 'termId')
                await requireSessionNovel(context)
                const previousState = await loadTermState(novelId)
                const entry = termHelpers.getTermStateEntries(previousState).find((item) => item.id === termId)
                if (!entry) throw new Error(`Term ${termId} was not found in this novel.`)
                // Drop the entry and strip relations on other terms that point at it, like the app.
                const state: TermState = {
                    ...previousState,
                    entries: termHelpers.getTermStateEntries(previousState)
                        .filter((item) => item.id !== termId)
                        .map((item) => {
                            const relations = getRelations(item)
                            const kept = relations.filter((relation) => relation.otherId !== termId)
                            if (kept.length === relations.length) return item
                            const next = { ...item }
                            setRelations(next, kept)
                            return next
                        }),
                }
                await saveTerms(previousState, state)
                // The term's avatar and gallery images may now be unreferenced.
                scheduleImageGcSweep()
                return { ok: true, deleted: { id: termId, title: typeof entry.title === 'string' ? entry.title : '' } }
            },
        },
        {
            name: 'upload_term_gallery_image',
            description: 'Upload one existing image file from this session\'s artifacts/ directory to an OpenNovelWriter term gallery. This tool only uploads and appends the image; it does not generate, edit, delete, or set the term avatar. Read termId from the term projection metadata. The image must be JPEG, PNG, GIF, or WebP and no larger than 5 MB.',
            keywords: '词条图片、图库、上传图片、立绘',
            parameters: {
                type: 'object',
                properties: {
                    termId: TERM_ID,
                    imagePath: { type: 'string', description: artifactPathDescription('An existing JPEG, PNG, GIF, or WebP file') },
                },
                required: ['termId', 'imagePath'],
                additionalProperties: false,
            },
            async run(args) {
                const termId = requireNonEmptyString(args.termId, 'termId')
                const imagePath = await resolveArtifactFile(context, requireNonEmptyString(args.imagePath, 'imagePath'), 'imagePath', TERM_GALLERY_IMAGE_EXTENSIONS)
                try {
                    const result = await appendAgentArtifactToTermGallery({
                        ownerId: context.ownerId,
                        sessionId: context.sessionId,
                        novelId,
                        termId,
                        imagePath,
                    })
                    return { ok: true, termId, ...result }
                } catch (error) {
                    if (error instanceof TermGalleryError) throw new Error(error.message)
                    throw error
                }
            },
        },
    ]
}

async function loadTermState(novelId: string): Promise<TermState> {
    const record = await prisma.novelTermState.findUnique({ where: { novelId }, select: { stateJson: true } })
    if (!record) return { entries: [] }
    try {
        const parsed = JSON.parse(record.stateJson) as unknown
        if (parsed && typeof parsed === 'object' && Array.isArray((parsed as TermState).entries)) return parsed as TermState
    } catch {
        // Fall through to an empty state.
    }
    return { entries: [] }
}

function termSummary(state: TermState, entry: TermEntry) {
    const active = termHelpers.getTermStateEntries(state)
        .filter((item) => item.archived !== true)
        .map((item) => ({ id: String(item.id ?? '').trim(), title: typeof item.title === 'string' ? item.title.trim() : '' }))
    const fileName = termHelpers.assignUniqueTermFileNames(active).get(entry.id)
    return {
        id: entry.id,
        title: entry.title,
        categoryId: entry.categoryId,
        termFile: fileName ? `novel/terms/${fileName}` : null,
    }
}

async function resolveDescription(context: OnwToolContext, args: ToolArgs) {
    const hasLiteral = has(args, 'description')
    const hasMdPath = has(args, 'descriptionMdPath')
    if (hasLiteral && hasMdPath) throw new Error('Provide either description or descriptionMdPath, not both.')
    if (hasMdPath) return readArtifactMarkdown(context, requireNonEmptyString(args.descriptionMdPath, 'descriptionMdPath'), 'descriptionMdPath')
    if (hasLiteral) return normalizeNewlines(requireString(args.description, 'description')).trim()
    return undefined
}

/** Line breaks as the term file shows them: Windows breaks undone, runs of blank lines cut to one. */
function normalizeDescriptionText(text: string) {
    return normalizeNewlines(text).replace(/\n{3,}/g, '\n\n')
}

/**
 * Apply old_text/new_text hunks to a term's description, in order. The description is matched as the
 * term file shows it, so text copied from there is found. A hunk that does not match fails the whole
 * call, and nothing is saved.
 */
function applyDescriptionEdits(args: ToolArgs, current: unknown, termFile: string | null) {
    if (has(args, 'description') || has(args, 'descriptionMdPath')) {
        throw new Error('Provide only one of description, descriptionMdPath or descriptionEdits.')
    }
    const edits = args.descriptionEdits
    if (!Array.isArray(edits) || edits.length === 0) throw new Error('descriptionEdits must be a non-empty array of { old_text, new_text }.')
    const source = termFile ? `the description in ${termFile}` : 'the description in the term file'
    let text = normalizeDescriptionText(typeof current === 'string' ? current : '').trim()
    edits.forEach((candidate, index) => {
        const edit = requireRecord(candidate, `descriptionEdits[${index}]`)
        const label = `descriptionEdits[${index}].old_text`
        const oldText = normalizeDescriptionText(requireString(edit.old_text, label)).trim()
        const newText = normalizeNewlines(requireString(edit.new_text, `descriptionEdits[${index}].new_text`))
        if (!oldText) {
            const addition = newText.trim()
            if (addition) text = text ? `${text}\n\n${addition}` : addition
            return
        }
        const at = text.indexOf(oldText)
        if (at < 0) {
            const state = index > 0 ? ' as the earlier hunks left it' : ''
            throw new Error(`${label} was not found in the description${state}. Copy it exactly from ${source}. Nothing was saved.`)
        }
        if (text.indexOf(oldText, at + 1) >= 0) {
            throw new Error(`${label} appears more than once in the description. Add surrounding text so it is unique. Nothing was saved.`)
        }
        text = text.slice(0, at) + newText + text.slice(at + oldText.length)
    })
    return normalizeDescriptionText(text).trim()
}

/** The tool takes a list; the term keeps one comma-separated string, as the app's alias field does. */
function joinAliases(raw: unknown) {
    if (!Array.isArray(raw)) throw new Error('aliases must be an array of strings, one name per item.')
    const names = raw
        .flatMap((item, index) => requireString(item, `aliases[${index}]`).split(ALIAS_SEPARATORS))
        .map((name) => name.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    return [...new Set(names)].join(', ')
}

function requireCategoryId(state: TermState, raw: unknown) {
    const categoryId = requireNonEmptyString(raw, 'categoryId')
    const validIds = [
        ...termHelpers.DEFAULT_TERM_CATEGORY_IDS,
        ...termHelpers.getEnabledPresetCategoryIds(state),
        ...termHelpers.getCustomCategories(state).map((category) => category.id),
    ]
    if (!validIds.includes(categoryId)) {
        throw new Error(`Unknown categoryId "${categoryId}" for this novel. Valid ids: ${validIds.join(', ')}.`)
    }
    return categoryId
}

function assertNoDuplicateTitle(state: TermState, title: string, excludeId: string | null) {
    const key = termHelpers.normalizeTermTitleKey(title)
    if (!key) return
    const duplicate = termHelpers.getTermStateEntries(state).some((entry) =>
        entry.archived !== true && entry.id !== excludeId && termHelpers.normalizeTermTitleKey(entry.title) === key
    )
    if (duplicate) throw new Error(`A term titled "${title}" already exists in this novel. Pick another title or edit the existing term.`)
}

function setOrDelete(entry: TermEntry, key: string, value: string | undefined) {
    if (value === undefined || value === '') delete entry[key]
    else entry[key] = value
}

/** Trim each item of a string list to one line and drop empty ones. */
function normalizeStringList(raw: unknown, name: string) {
    if (!Array.isArray(raw)) throw new Error(`${name} must be an array of strings.`)
    return raw.map((item, index) => requireString(item, `${name}[${index}]`).replace(/\s+/g, ' ').trim()).filter(Boolean)
}

// --- Relations --------------------------------------------------------------------------------
// Each relation is stored on both terms with the same id and mirrored directions.

function invertDirection(direction: RelationDirection): RelationDirection {
    if (direction === 'outgoing') return 'incoming'
    if (direction === 'incoming') return 'outgoing'
    return 'bidirectional'
}

function normalizeRelationOps(raw: unknown): RelationOp[] {
    if (!Array.isArray(raw)) throw new Error('relationOps must be an array of relation operation objects.')
    return raw.map((candidate, index) => {
        const op = requireRecord(candidate, `relationOps[${index}]`)
        const action = requireNonEmptyString(op.action, `relationOps[${index}].action`)
        if (!(RELATION_ACTIONS as readonly string[]).includes(action)) {
            throw new Error(`relationOps[${index}].action must be one of: ${RELATION_ACTIONS.join(', ')}.`)
        }
        const otherTermId = requireNonEmptyString(op.otherTermId, `relationOps[${index}].otherTermId`)
        if (action === 'delete') {
            if (op.direction !== undefined && op.direction !== null) throw new Error(`relationOps[${index}].direction is only valid for action=set.`)
            if (op.label !== undefined && op.label !== null) throw new Error(`relationOps[${index}].label is only valid for action=set.`)
            return { action, otherTermId }
        }
        const direction = requireNonEmptyString(op.direction, `relationOps[${index}].direction`) as RelationDirection
        if (!RELATION_DIRECTIONS.includes(direction)) {
            throw new Error(`relationOps[${index}].direction must be one of: ${RELATION_DIRECTIONS.join(', ')}.`)
        }
        const label = op.label !== undefined && op.label !== null ? requireString(op.label, `relationOps[${index}].label`).trim() : undefined
        return { action: 'set', otherTermId, direction, ...(label !== undefined ? { label } : {}) }
    })
}

function getRelations(entry: TermEntry): TermRelation[] {
    return Array.isArray(entry.relations)
        ? (entry.relations as unknown[]).filter((relation): relation is TermRelation => Boolean(relation) && typeof relation === 'object')
        : []
}

function setRelations(entry: TermEntry, relations: TermRelation[]) {
    if (relations.length) entry.relations = relations
    else delete entry.relations
}

function displayName(entry: TermEntry) {
    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    return title ? `${title} (${entry.id})` : entry.id
}

function requireActiveRelationTarget(state: TermState, source: TermEntry, otherTermId: string) {
    if (source.id === otherTermId) throw new Error('A term cannot relate to itself.')
    const target = termHelpers.getTermStateEntries(state).find((item) => item.id === otherTermId)
    if (!target) throw new Error(`Related term ${otherTermId} was not found in this novel.`)
    if (target.archived === true) throw new Error(`Related term ${otherTermId} is archived; restore it in the app before relating to it.`)
    return target
}

function findUniqueRelationTo(entry: TermEntry, otherTermId: string) {
    const matches = getRelations(entry).filter((relation) => relation.otherId === otherTermId)
    if (matches.length > 1) {
        throw new Error(`Term ${displayName(entry)} has multiple relations to ${otherTermId}; fix the duplicate relation in the app before using relationOps.`)
    }
    return matches[0] ?? null
}

function getMirroredPair(from: TermEntry, to: TermEntry) {
    const fromRel = findUniqueRelationTo(from, to.id)
    const toRel = findUniqueRelationTo(to, from.id)
    const pairName = `${displayName(from)} and ${displayName(to)}`
    if (fromRel && !toRel) throw new Error(`Relation from ${displayName(from)} to ${displayName(to)} is missing its mirrored reverse entry; fix it in the app before using relationOps.`)
    if (!fromRel && toRel) throw new Error(`Relation from ${displayName(to)} to ${displayName(from)} is missing its mirrored reverse entry; fix it in the app before using relationOps.`)
    if (!fromRel || !toRel) return null
    if (typeof fromRel.id !== 'string' || !fromRel.id.trim() || typeof toRel.id !== 'string' || !toRel.id.trim()) {
        throw new Error(`Relation between ${pairName} is missing a relation id; fix it in the app before using relationOps.`)
    }
    if (!RELATION_DIRECTIONS.includes(fromRel.direction as RelationDirection) || !RELATION_DIRECTIONS.includes(toRel.direction as RelationDirection)) {
        throw new Error(`Relation between ${pairName} has an invalid direction; fix it in the app before using relationOps.`)
    }
    if (fromRel.id !== toRel.id) throw new Error(`Relation between ${pairName} has mismatched relation ids; fix it in the app before using relationOps.`)
    if (toRel.direction !== invertDirection(fromRel.direction as RelationDirection)) {
        throw new Error(`Relation between ${pairName} has inconsistent directions; fix it in the app before using relationOps.`)
    }
    const fromLabel = typeof fromRel.label === 'string' ? fromRel.label.trim() : ''
    const toLabel = typeof toRel.label === 'string' ? toRel.label.trim() : ''
    if (fromLabel !== toLabel) throw new Error(`Relation between ${pairName} has inconsistent labels; fix it in the app before using relationOps.`)
    return { fromRel, toRel }
}

function applyLabel(relation: TermRelation, label: string | undefined) {
    if (label === undefined) return
    if (label) relation.label = label
    else delete relation.label
}

function applySetRelation(from: TermEntry, to: TermEntry, op: Extract<RelationOp, { action: 'set' }>) {
    const pair = getMirroredPair(from, to)
    const reverse = invertDirection(op.direction)
    if (!pair) {
        const id = randomUUID()
        const fromRel: TermRelation = { id, otherId: to.id, direction: op.direction }
        const toRel: TermRelation = { id, otherId: from.id, direction: reverse }
        applyLabel(fromRel, op.label)
        applyLabel(toRel, op.label)
        from.relations = [...getRelations(from), fromRel]
        to.relations = [...getRelations(to), toRel]
        return
    }
    pair.fromRel.direction = op.direction
    pair.toRel.direction = reverse
    applyLabel(pair.fromRel, op.label)
    applyLabel(pair.toRel, op.label)
}

function applyDeleteRelation(from: TermEntry, to: TermEntry) {
    const pair = getMirroredPair(from, to)
    if (!pair) throw new Error(`No relation exists between ${displayName(from)} and ${displayName(to)}.`)
    const relationId = pair.fromRel.id
    setRelations(from, getRelations(from).filter((relation) => relation.id !== relationId))
    setRelations(to, getRelations(to).filter((relation) => relation.id !== relationId))
}
