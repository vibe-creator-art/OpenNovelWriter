// Short ids: how the Agent names a chapter, a fact, a term. A full id is 25 to 36 characters that say nothing,
// repeated on every line of the workspace files, and models miscopy them. The Agent sees its last six instead.
// Everything else (the database, the services, the interface) keeps the full id.

const SHORT_ID_LENGTH = 6
/** What a shorter input ends in is too often a coincidence. */
const SHORTEST_INPUT = 4
const MOST_NEAR_IDS = 3

/**
 * The short id of each id, which must all be of one kind and one novel. Ids that end alike get more characters
 * until they differ; the others are not affected, so files named by a short id keep their names.
 * @param {Iterable<string>} ids
 * @returns {Map<string, string>} full id → short id
 */
function assignShortIds(ids) {
    /** @type {Map<string, string[]>} */
    const groups = new Map()
    for (const id of new Set(ids)) {
        const ending = id.slice(-SHORT_ID_LENGTH)
        groups.set(ending, [...(groups.get(ending) ?? []), id])
    }
    /** @type {Map<string, string>} */
    const shortIds = new Map()
    for (const group of groups.values()) {
        let length = SHORT_ID_LENGTH
        while (new Set(group.map((id) => id.slice(-length))).size < group.length) length += 1
        for (const id of group) shortIds.set(id, id.slice(-length))
    }
    return shortIds
}

/** Whether one character added, left out or changed turns one text into the other. */
function isOneEditApart(left, right) {
    const [short, long] = left.length <= right.length ? [left, right] : [right, left]
    if (long.length - short.length > 1 || short === long) return false
    let start = 0
    while (start < short.length && short[start] === long[start]) start += 1
    return short.slice(short.length === long.length ? start + 1 : start) === long.slice(start + 1)
}

/**
 * The id an input means: the id itself, or its last characters when only one id ends in them. Otherwise `id` is
 * null, with the ids that all end in it (`matches`), or else those whose short id is one character off (`near`).
 * @param {string} input
 * @param {Iterable<string>} ids
 * @returns {{ id: string | null, matches: string[], near: string[] }}
 */
function resolveShortId(input, ids) {
    const all = [...new Set(ids)]
    if (all.includes(input)) return { id: input, matches: [], near: [] }
    const matches = input.length >= SHORTEST_INPUT ? all.filter((id) => id.endsWith(input)) : []
    if (matches.length === 1) return { id: matches[0], matches: [], near: [] }
    const near = matches.length > 0
        ? []
        : [...assignShortIds(all)].filter(([, shortId]) => isOneEditApart(input, shortId)).map(([id]) => id).slice(0, MOST_NEAR_IDS)
    return { id: null, matches, near }
}

module.exports = { assignShortIds, resolveShortId }
