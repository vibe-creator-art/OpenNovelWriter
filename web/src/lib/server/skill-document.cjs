/**
 * How a skill's SKILL.md frontmatter is read, and how its folder is named after it. Shared by the
 * server (skill-storage.ts) and the launcher's data migration (scripts/skill-folder-names.cjs).
 */

/** @param {string} markdown */
function splitFrontmatter(markdown) {
    const normalized = markdown.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return { frontmatter: '', body: normalized }

    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return { frontmatter: '', body: normalized }

    return {
        frontmatter: normalized.slice(4, closingIndex).trim(),
        body: normalized.slice(closingIndex + 5),
    }
}

/** @param {string} frontmatter */
function parseFrontmatterFields(frontmatter) {
    /** @type {Record<string, string>} */
    const result = {}
    const lines = frontmatter.split('\n')

    /** @type {string | null} */
    let blockKey = null
    let blockFolded = false
    /** @type {string[]} */
    let blockLines = []

    const flushBlock = () => {
        if (!blockKey) return
        result[blockKey] = blockFolded
            ? blockLines.map((line) => line.trim()).join(' ').replace(/\s+/g, ' ').trim()
            : blockLines.join('\n').trim()
        blockKey = null
        blockFolded = false
        blockLines = []
    }

    for (const rawLine of lines) {
        if (blockKey) {
            if (rawLine.trim() === '') {
                blockLines.push('')
                continue
            }
            if (/^\s/.test(rawLine)) {
                blockLines.push(rawLine.replace(/^\s+/, ''))
                continue
            }
            flushBlock()
        }

        const line = rawLine.trim()
        if (!line) continue

        const separatorIndex = line.indexOf(':')
        if (separatorIndex === -1) continue

        const key = line.slice(0, separatorIndex).trim()
        const rawValue = line.slice(separatorIndex + 1).trim()
        if (!key) continue

        if (rawValue === '|' || rawValue === '|-' || rawValue === '>' || rawValue === '>-') {
            blockKey = key
            blockFolded = rawValue.startsWith('>')
            blockLines = []
            continue
        }

        result[key] = stripScalarQuotes(rawValue)
    }

    flushBlock()
    return result
}

/** @param {string} value */
function stripScalarQuotes(value) {
    const trimmed = value.trim()
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
        || (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
        return trimmed.slice(1, -1)
    }
    return trimmed
}

/**
 * A skill's name as a folder name. Dots are taken off both ends: a folder that starts with one is hidden
 * (and `.` and `..` are not folders of their own), and Windows drops the ones at the end.
 *
 * @param {string} name
 */
function sanitizeSkillDirectoryName(name) {
    return name
        .trim()
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 64)
        .replace(/^[-.]+|[-.]+$/g, '')
}

/** Folder names are compared without case: the folders of one user sit on file systems that ignore it. */
const folderKey = (/** @type {string} */ name) => name.toLowerCase()

/** `base-2`, `base-3`, …: what a skill gets when another skill's name makes the same folder name. */
function isNumberedFolderOf(/** @type {string} */ folder, /** @type {string} */ base) {
    const key = folderKey(folder)
    const prefix = `${folderKey(base)}-`
    return key.startsWith(prefix) && /^[1-9]\d*$/.test(key.slice(prefix.length))
}

/**
 * The folder for a skill named `name`: the name as a folder name, or the next free number after it
 * when another skill has that folder. A skill already in one of its numbered folders stays there.
 *
 * @param {string} name
 * @param {string | null} current the folder the skill is in now
 * @param {Iterable<string>} others the folders of the user's other skills
 */
function pickSkillDirectoryName(name, current, others) {
    const base = sanitizeSkillDirectoryName(name) || 'skill'
    const taken = new Set(Array.from(others, folderKey))
    if (!taken.has(folderKey(base))) return base
    if (current && isNumberedFolderOf(current, base) && !taken.has(folderKey(current))) return current
    for (let counter = 2; ; counter += 1) {
        const candidate = `${base}-${counter}`
        if (!taken.has(folderKey(candidate))) return candidate
    }
}

/**
 * Where each of a user's skills should live, worked out for all of them at once so that the answer
 * does not depend on the order folders are moved in. Skills already in the right folder keep it.
 *
 * @param {Array<{ folder: string; name: string }>} skills
 * @param {Iterable<string>} [reserved] folders beside them that are not skills and stay where they are
 * @returns {Map<string, string>} current folder -> folder to have, for every skill
 */
function planSkillDirectoryNames(skills, reserved = []) {
    const baseOf = (/** @type {{ name: string }} */ skill) => sanitizeSkillDirectoryName(skill.name) || 'skill'
    // Whoever is already in the folder their name makes comes first, then numbered folders, then the rest.
    const rank = (/** @type {{ folder: string; name: string }} */ skill) => {
        const base = baseOf(skill)
        if (folderKey(skill.folder) === folderKey(base)) return 0
        return isNumberedFolderOf(skill.folder, base) ? 1 : 2
    }
    const ordered = [...skills].sort((left, right) => rank(left) - rank(right) || (left.folder < right.folder ? -1 : left.folder > right.folder ? 1 : 0))

    /** @type {Map<string, string>} */
    const plan = new Map()
    const assigned = Array.from(reserved)
    for (const skill of ordered) {
        const target = pickSkillDirectoryName(skill.name, skill.folder, assigned)
        plan.set(skill.folder, target)
        assigned.push(target)
    }
    return plan
}

module.exports = {
    parseFrontmatterFields,
    pickSkillDirectoryName,
    planSkillDirectoryNames,
    sanitizeSkillDirectoryName,
    splitFrontmatter,
}
