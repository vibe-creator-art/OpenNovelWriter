// Cleaning up a library (the prompts, the skills or the agents of one user): everything that is
// not a clone of what the official presets ship now is deleted. The client uses these rules to
// list what would go; the server applies them again before it deletes anything.

export const LIBRARY_KINDS = ['prompts', 'skills', 'agents'] as const
export type LibraryKind = (typeof LIBRARY_KINDS)[number]

export function isLibraryKind(value: unknown): value is LibraryKind {
    return typeof value === 'string' && (LIBRARY_KINDS as readonly string[]).includes(value)
}

/**
 * Why the clean-up deletes an item. `legacy` is a clone of something the official presets no
 * longer ship: its preset was retired, or the preset renamed or dropped it. `custom` never came
 * from a preset: the user made it, imported it or copied it to edit.
 */
export type LibraryCleanupReason = 'legacy' | 'custom'

export const LIBRARY_CLEANUP_REASONS: readonly LibraryCleanupReason[] = ['legacy', 'custom']

type CleanupItem = {
    name: string | null
    sourcePresetId: string | null
}

/** Names are compared the way the libraries compare them: trimmed, case ignored. */
export function toLibraryNameKey(name: string | null | undefined) {
    return (name ?? '').trim().toLowerCase()
}

function toNameKeys(names: Iterable<string>) {
    const keys = new Set<string>()
    for (const name of names) {
        const key = toLibraryNameKey(name)
        if (key) keys.add(key)
    }
    return keys
}

/**
 * Why the clean-up would delete this item, or null when it stays. An item stays when it is marked
 * as cloned from a preset and an official preset ships an item of that name now.
 *
 * The name is matched against every current preset, not only the one the item was cloned from:
 * presets share components, and a shared one carries the id of whichever preset wrote it last,
 * which may since have been retired while another preset still ships it.
 */
export function getLibraryCleanupReason(item: CleanupItem, officialNameKeys: ReadonlySet<string>): LibraryCleanupReason | null {
    if (!item.sourcePresetId) return 'custom'
    return officialNameKeys.has(toLibraryNameKey(item.name)) ? null : 'legacy'
}

/**
 * What the clean-up would delete from `items`, in their order, each with the reason.
 * `officialNames` are the names of everything the official presets of this kind ship now.
 */
export function findLibraryCleanupItems<Item extends CleanupItem>(
    items: readonly Item[],
    officialNames: Iterable<string>
): Array<{ item: Item; reason: LibraryCleanupReason }> {
    const officialNameKeys = toNameKeys(officialNames)
    const found: Array<{ item: Item; reason: LibraryCleanupReason }> = []
    for (const item of items) {
        const reason = getLibraryCleanupReason(item, officialNameKeys)
        if (reason) found.push({ item, reason })
    }
    return found
}
