/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Installed copies of renamed built-in skill presets, for the finish steps of data-migration.cjs. Updating a
 * preset finds the installed copy by name, so a copy has to take the preset's new name once.
 *
 * A copy, known by the preset id `.preset-origins.json` records for its folder, that still has the old name takes
 * the new one: `name` in SKILL.md, then the folder with the two lists and the skill links of unsent drafts
 * (skill-folder-names.cjs moves it). A copy its owner renamed is theirs and stays. A copy whose new name another
 * skill already has stays too, and is reported as a clash; one without a plain name line is reported as unnamed.
 * Unsent drafts that name a renamed copy (`[old name](skill:<folder>)`, a `/old name` command) name it by its new
 * name. Copies of the presets this version ships that mention an old name in the body of SKILL.md mention the new
 * one: updating them brings that text anyway. Sent messages stay as they are. Running it again changes nothing.
 *
 * One-time, like data-migration.cjs: remove after March 2027.
 */

const fs = require('node:fs')
const path = require('node:path')

const { parseFrontmatterFields, splitFrontmatter } = require('../src/lib/server/skill-document.cjs')
const { readFolders, renameOwnerSkillFolders } = require('./skill-folder-names.cjs')

const PRESET_ASSETS_DIR = path.join(__dirname, '..', 'src', 'skill-presets', 'assets')
/** SKILL.md front matter, as splitFrontmatter in src/lib/server/skill-document.cjs finds it. */
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n/

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Names compare the way the app compares them (skill-storage.ts, skill-preset-helpers.ts). */
const nameKey = (name) => name.trim().toLowerCase()

/** Writes through a file beside it, so a stop halfway leaves the old file or the new one. */
function writeFileAtomic(file, content) {
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.preset-copy-names-${process.pid}`)
    fs.writeFileSync(temporary, content, 'utf8')
    fs.renameSync(temporary, file)
}

function listDirectories(root) {
    try {
        return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    } catch {
        return []
    }
}

function skillName(content) {
    return (parseFrontmatterFields(splitFrontmatter(content).frontmatter).name ?? '').trim()
}

/** SKILL.md with its `name` line set to `name`, or null when it has no line that reads back as that name. */
function setSkillName(content, name) {
    const frontmatter = FRONTMATTER_RE.exec(content)
    if (!frontmatter) return null
    const lines = frontmatter[0].split('\n')
    const index = lines.findIndex((line) => /^name\s*:/.test(line))
    if (index < 0) return null
    lines[index] = `name: "${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"${lines[index].endsWith('\r') ? '\r' : ''}`
    const next = `${lines.join('\n')}${content.slice(frontmatter[0].length)}`
    return skillName(next) === name ? next : null
}

/** Folder -> preset id, from `.preset-origins.json` of one user. */
function readPresetIds(ownerRoot) {
    let origins
    try {
        origins = JSON.parse(fs.readFileSync(path.join(ownerRoot, '.preset-origins.json'), 'utf8'))
    } catch {
        return new Map()
    }
    if (!origins || typeof origins !== 'object' || Array.isArray(origins)) return new Map()
    return new Map(Object.entries(origins)
        .filter(([, origin]) => origin && typeof origin === 'object' && typeof origin.presetId === 'string')
        .map(([folder, origin]) => [folder, origin.presetId.trim()]))
}

/** The ids of the skill presets this version ships. */
function readShippedPresetIds() {
    const ids = new Set()
    for (const folder of listDirectories(PRESET_ASSETS_DIR)) {
        try {
            const presetId = JSON.parse(fs.readFileSync(path.join(PRESET_ASSETS_DIR, folder, 'preset.json'), 'utf8')).metadata?.presetId
            if (typeof presetId === 'string') ids.add(presetId)
        } catch {
            // Not a preset.
        }
    }
    return ids
}

/** The renames as the steps below use them: old name -> new name, and a pattern of the old names. */
function compileRenames(renames) {
    const newName = new Map(Object.values(renames).map(({ from, to }) => [from, to]))
    // Longest first: one old name may begin with another.
    const oldNames = new RegExp([...newName.keys()].sort((left, right) => right.length - left.length).map(escapeRegExp).join('|'), 'g')
    return { renames, newName, oldNames }
}

/** Old preset names in the body of SKILL.md become the new ones. Returns whether the file changed. */
function rewritePresetMentions(skillFile, compiled) {
    const content = fs.readFileSync(skillFile, 'utf8')
    const start = FRONTMATTER_RE.exec(content)?.[0].length ?? 0
    const body = content.slice(start)
    const next = body.replace(compiled.oldNames, (name) => compiled.newName.get(name))
    if (next === body) return false
    writeFileAtomic(skillFile, `${content.slice(0, start)}${next}`)
    return true
}

const readDrafts = (db, ownerId) => new Map(db.prepare(`SELECT id, draftContent FROM "AgentSession" WHERE ownerId = ? AND draftContent != ''`).all(ownerId).map((row) => [row.id, row.draftContent]))

/**
 * Unsent drafts of one user that name a renamed copy by its old name: a link to its folder, and, when no skill
 * has the old name any more, a `/old name` command (matched as right-panel-agent.tsx expandSkillCommands does).
 */
function renameDraftPresetReferences(db, ownerRoot, ownerId, compiled) {
    const presetIds = readPresetIds(ownerRoot)
    const { skills } = readFolders(ownerRoot)
    const replacements = []
    for (const [presetId, { from, to }] of Object.entries(compiled.renames)) {
        const copy = skills.find((skill) => presetIds.get(skill.folder) === presetId && nameKey(skill.name) === nameKey(to))
        if (!copy) continue
        replacements.push([new RegExp(`\\[${escapeRegExp(from)}\\]\\(skill:${escapeRegExp(copy.folder)}\\)`, 'g'), `[${to}](skill:${copy.folder})`])
        if (!skills.some((skill) => nameKey(skill.name) === nameKey(from))) {
            replacements.push([new RegExp(`(^|\\s)/${escapeRegExp(from)}(?=$|\\s|[，。、,.!?;:；])`, 'g'), `$1/${to}`])
        }
    }
    if (replacements.length === 0) return
    // updatedAt stays: renaming a skill is not an edit of the conversation.
    const update = db.prepare('UPDATE "AgentSession" SET draftContent = ? WHERE id = ?')
    db.transaction(() => {
        for (const [id, draft] of readDrafts(db, ownerId)) {
            const next = replacements.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), draft)
            if (next !== draft) update.run(next, id)
        }
    })()
}

/** One user's copies of the renamed presets, and what refers to them. */
function renameOwnerPresetCopies(db, ownerRoot, ownerId, shippedPresetIds, compiled, counts) {
    const presetIds = readPresetIds(ownerRoot)
    const { skills } = readFolders(ownerRoot)
    const left = new Set()
    let renamed = 0
    for (const skill of skills) {
        const rename = compiled.renames[presetIds.get(skill.folder)]
        if (!rename || nameKey(skill.name) === nameKey(rename.to)) continue
        if (nameKey(skill.name) !== nameKey(rename.from)) {
            // Renamed by its owner: theirs.
            left.add(skill.folder)
            continue
        }
        const holder = skills.find((other) => other !== skill && nameKey(other.name) === nameKey(rename.to))
        if (holder) {
            left.add(skill.folder)
            counts.clashes.push(`${ownerId}/${skill.folder} (${ownerId}/${holder.folder} is ${rename.to})`)
            continue
        }
        const skillFile = path.join(ownerRoot, skill.folder, 'SKILL.md')
        const next = setSkillName(fs.readFileSync(skillFile, 'utf8'), rename.to)
        if (!next) {
            left.add(skill.folder)
            counts.unnamed.push(`${ownerId}/${skill.folder}`)
            continue
        }
        writeFileAtomic(skillFile, next)
        skill.name = rename.to
        renamed += 1
    }

    for (const skill of skills) {
        if (left.has(skill.folder) || !shippedPresetIds.has(presetIds.get(skill.folder))) continue
        if (rewritePresetMentions(path.join(ownerRoot, skill.folder, 'SKILL.md'), compiled)) counts.mentions += 1
    }

    const drafts = readDrafts(db, ownerId)
    // The folder follows the name, with the lists and the links in unsent drafts. A copy renamed by a run that
    // stopped before this was moved by skill-folder-names.cjs at this start already.
    if (renamed > 0) renameOwnerSkillFolders(db, ownerRoot, ownerId)
    renameDraftPresetReferences(db, ownerRoot, ownerId, compiled)
    for (const [id, draft] of readDrafts(db, ownerId)) if (drafts.get(id) !== draft) counts.drafts += 1
    counts.renamed += renamed
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} dataDir the OpenNovelWriter data folder (skills are in DATA/skills/<user>/<folder>/)
 * @param {Record<string, { from: string; to: string }>} renames preset id -> the name of its copies, and its name now
 * @returns {{ renamed: number; mentions: number; drafts: number; clashes: string[]; unnamed: string[] }}
 */
function renamePresetCopies(db, dataDir, renames) {
    const root = path.join(dataDir, 'skills')
    const counts = { renamed: 0, mentions: 0, drafts: 0, clashes: [], unnamed: [] }
    const compiled = compileRenames(renames)
    const shippedPresetIds = readShippedPresetIds()
    for (const owner of listDirectories(root)) renameOwnerPresetCopies(db, path.join(root, owner), owner, shippedPresetIds, compiled, counts)
    return counts
}

module.exports = { renamePresetCopies }
