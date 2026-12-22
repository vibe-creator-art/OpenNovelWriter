// The Agent's ids are short ones (short-id.cjs). Tools work with full ids like the rest of the app; defineOnwTool
// turns the ids of a call into full ones before the tool runs, and those of its result or error into short ones.
// The routes that pass the author's messages on do the same to those.

import { loadNovelIds, loadShortIds, nameNovelIds, type NovelIdKind } from '@/lib/server/novel-short-ids'
import { assignShortIds, resolveShortId } from '@/lib/short-id.cjs'

/**
 * What an argument's name says its id is of, at any depth: `chapters[].chapterId`, `edits[].factId`. The value is
 * an id or a list of ids. A tool parameter that takes an id of the novel must have one of these names.
 */
const KIND_OF_ARGUMENT: Record<string, NovelIdKind> = {
    chapterId: 'chapter',
    afterChapterId: 'chapter',
    sourceChapterId: 'chapter',
    snippetId: 'snippet',
    termId: 'term',
    otherTermId: 'term',
    entityId: 'entity',
    subjectEntityId: 'entity',
    objectEntityId: 'entity',
    fromEntityId: 'entity',
    intoEntityId: 'entity',
    factId: 'fact',
    factIds: 'fact',
    dropFactIds: 'fact',
    momentId: 'moment',
    afterMomentId: 'moment',
    atMomentId: 'moment',
    referenceMomentId: 'moment',
    validFromMomentId: 'moment',
    validToMomentId: 'moment',
    episodeId: 'episode',
}

const KIND_NAMES: Record<NovelIdKind, [one: string, many: string]> = {
    chapter: ['chapter', 'chapters'],
    snippet: ['snippet', 'snippets'],
    term: ['term', 'terms'],
    entity: ['story entity', 'story entities'],
    fact: ['story fact', 'story facts'],
    moment: ['story moment', 'story moments'],
    episode: ['story source', 'story sources'],
}

/** An error names this many ids that cannot be used, then only counts the rest; this many get the ids that come closest. */
const LISTED_PROBLEMS = 10
const LISTED_NAME_LENGTH = 40

type Reference = { kind: NovelIdKind; field: string; value: string; replace: (id: string) => void }

/** The ids in a call's arguments. A value that is not an id at all is left for the tool to refuse. */
function collectReferences(value: unknown, at: string, references: Reference[]) {
    if (!value || typeof value !== 'object') return
    for (const [key, item] of Object.entries(value)) {
        const field = Array.isArray(value) ? `${at}[${key}]` : at ? `${at}.${key}` : key
        const kind = Array.isArray(value) || !Object.hasOwn(KIND_OF_ARGUMENT, key) ? null : KIND_OF_ARGUMENT[key]
        if (kind) {
            const add = (id: unknown, place: string, replace: Reference['replace']) => {
                if (typeof id === 'string' && id.trim()) references.push({ kind, field: place, value: id.trim(), replace })
            }
            if (Array.isArray(item)) item.forEach((id, index) => add(id, `${field}[${index}]`, (full) => { item[index] = full }))
            else add(item, field, (full) => { (value as Record<string, unknown>)[key] = full })
        }
        collectReferences(item, field, references)
    }
}

/**
 * Puts the full id in place of each reference. One that fits nothing, or more than one thing, is never guessed at:
 * it stays, and comes back with a message that says so and names the ids that come closest.
 */
async function resolveReferences(novelId: string, references: Reference[]) {
    const idsByKind = new Map(await Promise.all([...new Set(references.map((reference) => reference.kind))]
        .map(async (kind) => [kind, await loadNovelIds(novelId, kind)] as const)))
    const problems: Array<{ reference: Reference; message: string }> = []
    for (const reference of references) {
        const { kind, field, value, replace } = reference
        const ids = idsByKind.get(kind) ?? []
        const { id, matches, near } = resolveShortId(value, ids)
        if (id) {
            replace(id)
            continue
        }
        const [one, many] = KIND_NAMES[kind]
        const listed = [...matches, ...near].slice(0, LISTED_PROBLEMS)
        let choices = ''
        if (listed.length > 0 && problems.length < LISTED_PROBLEMS) {
            const shortIds = assignShortIds(ids)
            const names = await nameNovelIds(novelId, kind, listed)
            choices = listed.map((item) => {
                const name = names.get(item) ?? ''
                const cut = name.length > LISTED_NAME_LENGTH ? `${name.slice(0, LISTED_NAME_LENGTH)}…` : name
                return cut ? `${shortIds.get(item)} (${cut})` : shortIds.get(item)
            }).join(', ')
        }
        problems.push({
            reference,
            message: matches.length > 0
                ? `${field}: ${matches.length} ${many} have an id ending in "${value}"${choices ? `: ${choices}` : ''}. Pass a longer id.`
                : `${field}: no ${one} of this novel has the id "${value}".${choices ? ` Close to it: ${choices}.` : ''}`,
        })
    }
    return problems
}

/** The arguments with every id of the novel in full. Ids that cannot be used fail the call; the error names all of them. */
export async function resolveIdArguments<T extends Record<string, unknown>>(novelId: string, args: T): Promise<T> {
    const resolved = structuredClone(args)
    const references: Reference[] = []
    collectReferences(resolved, '', references)
    if (references.length === 0) return args

    const problems = await resolveReferences(novelId, references)
    if (problems.length > 0) {
        const rest = problems.length - LISTED_PROBLEMS
        throw new Error(`${problems.slice(0, LISTED_PROBLEMS).map(({ message }) => message).join(' ')}${rest > 0 ? ` And ${rest} more.` : ''} Nothing was done.`)
    }
    return resolved
}

/**
 * The same for a list whose items stand alone (a tool with `resolvesIds`): each item with its ids in full, or what
 * is wrong with its ids. Fields are named within the item.
 */
export async function resolveIdItems(novelId: string, items: unknown[]): Promise<Array<{ item: unknown; error?: string }>> {
    const resolved: Array<{ item: unknown; error?: string }> = structuredClone(items).map((item) => ({ item }))
    const owners = new Map<Reference, number>()
    resolved.forEach(({ item }, index) => {
        const references: Reference[] = []
        collectReferences(item, '', references)
        for (const reference of references) owners.set(reference, index)
    })
    for (const { reference, message } of await resolveReferences(novelId, [...owners.keys()])) {
        const owner = resolved[owners.get(reference)!]
        owner.error = owner.error ? `${owner.error} ${message}` : message
    }
    return resolved
}

/**
 * A run of characters that may be a full id (a cuid, a UUID, or the `term_…_…` of a browser without randomUUID);
 * also one inside a path or a link.
 */
const LONG_ID = /[A-Za-z0-9_-]{20,}/g

/** Whether a text may hold a full id, so it is worth loading the novel's ids. */
function mayHoldFullId(text: string) {
    return text.search(LONG_ID) >= 0
}

/**
 * Writes what the model gets to read (a tool's result or error, the author's message) with short ids, those
 * inside paths such as novel/chapters/<id>.md included. `before` has the short ids from before a tool call, for
 * the things it deleted.
 */
export function createIdShortener(novelId: string, before: ReadonlyMap<string, string> = new Map()) {
    async function shortener() {
        const now = await loadShortIds(novelId)
        return (text: string) => text.replace(LONG_ID, (token) => now.get(token) ?? before.get(token) ?? token)
    }
    return {
        async text(text: string) {
            return mayHoldFullId(text) ? (await shortener())(text) : text
        },
        async json(payload: unknown) {
            const text = JSON.stringify(payload)
            if (!text || !mayHoldFullId(text)) return text
            const shorten = await shortener()
            return JSON.stringify(payload, (_key, value) => (typeof value === 'string' ? shorten(value) : value))
        },
    }
}

/**
 * How long a result is once its ids are short: a string as it is, anything else as JSON. A run without a digit is
 * no id but a word, such as the name of a tool.
 */
export function lengthWithShortIds(payload: unknown) {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
    return text.replace(LONG_ID, (token) => (/\d/.test(token) ? '······' : token)).length
}

// For context.ts, which takes everything about ids from here.
export { loadShortIds }
