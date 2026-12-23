import { splitAliases } from '@/components/editor/terms/term-mentions-utils'
import type { CustomTermCategory, TermCategoryId, TermEntry, TermEntrySortBy } from '@/components/editor/terms/types'
import { normalizeTagList } from '@/components/editor/terms/utils'
import { docToMarkdown, markdownToDoc } from '@/lib/markdown/doc'
import { mergeLines, mergeProse } from '@/lib/merge-text'
import { coerceRevisionHistoryItems } from '@/lib/revision-history'
import { normalizeTermTitleKey } from '@/lib/term-state'

/** What the server keeps of a novel's terms. It is saved as one piece. */
export type TermState = {
    entries: TermEntry[]
    expandedCategoryIds: Set<TermCategoryId>
    customCategories: CustomTermCategory[]
    sortBy: TermEntrySortBy
}

/**
 * Puts what was changed here since `saved` on top of what the server has now: another window or an
 * Agent may have written terms there meanwhile.
 *
 * A change replaces the objects it touches, so what is still the same object as in `saved` was not
 * changed here. How the list is shown stays as it is here.
 */
export function mergeTermState(saved: TermState, here: TermState, server: TermState): TermState {
    if (here === saved) return server
    const { onlyHere, onServer } = mergeItems(saved.entries, here.entries, server.entries, mergeEntry)
    const entries = numberTakenTitles([...onlyHere, ...onServer], server.entries)
    const categories = mergeValue(saved.customCategories, here.customCategories, server.customCategories, mergeList)
    // One side can have deleted a category while the other one put a term in it, which would not be shown any more.
    const deletedInUse = saved.customCategories.filter(({ id }) => (
        !categories.some((category) => category.id === id) && entries.some((entry) => entry.categoryId === id)
    ))
    return {
        entries,
        customCategories: [...categories, ...deletedInUse],
        expandedCategoryIds: here.expandedCategoryIds,
        sortBy: here.sortBy,
    }
}

type Merge<Value> = (saved: Value, here: Value, server: Value) => Value

/** A value that only one side changed is as that side has it. `merge` makes one of two; without it, the one here stays. */
function mergeValue<Value>(saved: Value, here: Value, server: Value, merge?: Merge<Value>) {
    if (here === saved) return server
    return merge && !isSameContent(saved, server) ? merge(saved, here, server) : here
}

function isSameContent(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
    const [left, right] = [a, b] as Array<Record<string, unknown>>
    return Object.keys({ ...left, ...right }).every((key) => isSameContent(left[key], right[key]))
}

/** Merges two versions of a list by what names its items. An item changed on both sides is as it is here, or as `mergeItem` makes it. */
function mergeItems<Item extends { id: string } | string>(
    saved: Item[] = [],
    here: Item[] = [],
    server: Item[] = [],
    mergeItem: (saved: Item | undefined, here: Item, server: Item) => Item = (_, item) => item
) {
    const nameOf = (item: Item) => (typeof item === 'string' ? item : item.id)
    const savedByName = new Map(saved.map((item) => [nameOf(item), item]))
    const hereByName = new Map(here.map((item) => [nameOf(item), item]))
    const namesOnServer = new Set(server.map(nameOf))
    return {
        onServer: server.flatMap((item) => {
            const was = savedByName.get(nameOf(item))
            const mine = hereByName.get(nameOf(item))
            if (mine === was) return [item]
            // It was saved once and is gone here: removed here.
            return mine ? [mergeItem(was, mine, item)] : []
        }),
        /** Added here, or removed on the server while it was being changed here. */
        onlyHere: here.filter((item) => !namesOnServer.has(nameOf(item)) && item !== savedByName.get(nameOf(item))),
    }
}

function mergeList<Item extends { id: string } | string>(saved?: Item[], here?: Item[], server?: Item[]) {
    const { onServer, onlyHere } = mergeItems(saved, here, server)
    return [...onServer, ...onlyHere]
}

const mergeText = (merge: Merge<string>): Merge<string | undefined> =>
    (saved = '', here = '', server = '') => merge(saved, here, server) || undefined

/**
 * Lines of a description are compared as the note editor writes them, and it writes all of them
 * anew when one word is changed: `* item` is `- item` then. An item added to a numbered list
 * gives those after it other numbers.
 */
const readNoteLine = (line: string) => docToMarkdown(markdownToDoc(line.trim().replace(/^\d+[.)] /, '1. ')))
const mergeNote: Merge<string> = (...versions) => mergeProse(...versions, readNoteLine)

const mergeHistory: Merge<TermEntry['history']> = (...versions) => coerceRevisionHistoryItems(mergeList(...versions))

/** The fields in which both sides can have added something. Of any other field changed on both sides, the version here stays. */
const MERGED_FIELDS: { [Field in keyof TermEntry]?: Merge<TermEntry[Field]> } = {
    description: mergeText(mergeNote),
    researchNotes: mergeText(mergeProse),
    experiences: mergeText(mergeLines),
    aliases: (...versions) => mergeList(...versions.map(splitAliases)).join(', ') || undefined,
    tags: (...versions) => normalizeTagList(mergeList(...versions)),
    relations: mergeList,
    externalReferences: mergeList,
    gallery: mergeList,
    history: mergeHistory,
    researchNotesHistory: mergeHistory,
}

function mergeEntry(saved: TermEntry | undefined, here: TermEntry, server: TermEntry) {
    const merged = { ...server }
    const take = <Field extends keyof TermEntry>(field: Field) => {
        merged[field] = mergeValue(saved?.[field] as TermEntry[Field], here[field], server[field], MERGED_FIELDS[field])
    }
    for (const field of Object.keys(here) as Array<keyof TermEntry>) take(field)
    return merged
}

/**
 * The server refuses two terms of one name, and everything else typed here with them. So a term
 * that got its name here makes way for one that has the name on the server.
 */
function numberTakenTitles(entries: TermEntry[], server: TermEntry[]) {
    const serverById = new Map(server.map((entry) => [entry.id, entry]))
    const namedHere = (entry: TermEntry) => {
        const there = serverById.get(entry.id)
        return !there || there.title !== entry.title || there.archived !== entry.archived
    }
    const taken = new Set(
        entries.filter((entry) => !entry.archived && !namedHere(entry)).map((entry) => normalizeTermTitleKey(entry.title))
    )
    return entries.map((entry) => {
        if (entry.archived || !namedHere(entry)) return entry
        let title = entry.title
        for (let index = 2; taken.has(normalizeTermTitleKey(title)); index += 1) title = `${entry.title} ${index}`
        taken.add(normalizeTermTitleKey(title))
        return title === entry.title ? entry : { ...entry, title }
    })
}
