#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step run by `scripts/data-migration.cjs finish`: every skill's folder is named after the skill.
 *
 * A skill's folder used to keep the name the skill was created with, so a skill made as "新技能" and
 * renamed afterwards still sat in `新技能-2`. The folder name is the skill's id, and it is what Agent
 * reads in the skills directory. The app now moves the folder whenever the name changes; this step moves
 * the folders that were left behind, in DATA/skills/<user>/:
 * - the folder becomes the skill's name as a folder name (a number is added when two names make the same one);
 * - `.disabled-skills.json` and `.preset-origins.json`, keyed by folder, follow it;
 * - a skill reference `[name](skill:<folder>)` in a draft that was not sent yet follows it too. Messages
 *   already sent keep theirs: they are shown by name and never resolved again.
 *
 * It finds what is left from the folders themselves and does nothing once every folder matches. It can be
 * stopped anywhere and run again: before a folder moves, what the two lists say about it is written into
 * the folder (`.onw-moving.json`), so the lists are rebuilt from the folders, whatever they are called by then.
 * A folder that cannot be moved is left as it is, with a warning, and tried again at the next start: the
 * skill works under either name, so this never keeps the launcher from starting.
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const { planSkillDirectoryNames } = require('../src/lib/server/skill-document.cjs')
const { readFrontmatterField } = require('../src/lib/skill-frontmatter.cjs')

const SKILL_FILE_NAME = 'SKILL.md'
const DISABLED_SKILLS_FILE_NAME = '.disabled-skills.json'
const PRESET_ORIGINS_FILE_NAME = '.preset-origins.json'
const MOVING_FILE_NAME = '.onw-moving.json'
/** Where a folder waits when two or more folders have to trade names. */
const ASIDE_RE = /^\..*\.moving-[0-9a-f-]{36}$/
const SKILL_REFERENCE_RE = /\]\(skill:([^)]+)\)/g

function readJson(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
        return fallback
    }
}

function writeJson(file, value) {
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** The skills of one user, and the other folders beside them, which stay where they are. */
function readFolders(ownerRoot) {
    const skills = []
    const others = []
    for (const entry of fs.readdirSync(ownerRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        let name = ''
        // Hidden folders are leftovers of an interrupted replace, except the ones this step set aside.
        if (!entry.name.startsWith('.') || ASIDE_RE.test(entry.name)) {
            try {
                const content = fs.readFileSync(path.join(ownerRoot, entry.name, SKILL_FILE_NAME), 'utf8')
                name = (readFrontmatterField(content, 'name') ?? '').trim()
            } catch {
                // Not a skill.
            }
        }
        if (name) skills.push({ folder: entry.name, name })
        else others.push(entry.name)
    }
    return { skills, others }
}

/** One of the moves that wait for each other's names in a ring, or null when none do. */
function findRing(waiting, key) {
    const byFolder = new Map(waiting.map((move) => [key(move[0]), move]))
    for (const start of waiting) {
        const seen = new Set()
        let move = start
        while (move && !seen.has(move)) {
            seen.add(move)
            move = byFolder.get(key(move[1]))
        }
        // Came back to a move already passed: that one is in a ring. Otherwise the chain ends at a
        // folder that is not moving.
        if (move) return move
    }
    return null
}

/** Moves the folders of one user. Returns how many skills changed folder. */
function renameOwnerSkillFolders(db, ownerRoot, ownerId) {
    const disabledFile = path.join(ownerRoot, DISABLED_SKILLS_FILE_NAME)
    const originsFile = path.join(ownerRoot, PRESET_ORIGINS_FILE_NAME)
    const storedDisabled = readJson(disabledFile, [])
    const disabled = new Set(Array.isArray(storedDisabled) ? storedDisabled : [])
    const storedOrigins = readJson(originsFile, {})
    const origins = storedOrigins && typeof storedOrigins === 'object' && !Array.isArray(storedOrigins) ? storedOrigins : {}

    const { skills, others } = readFolders(ownerRoot)
    const plan = planSkillDirectoryNames(skills, others)
    const moves = [...plan].filter(([from, to]) => from !== to)

    // What the lists say about a folder goes into the folder before it moves. A note that is already
    // there is from a run that was stopped, and holds what was true before the folder first moved.
    for (const [from] of moves) {
        const note = path.join(ownerRoot, from, MOVING_FILE_NAME)
        if (!fs.existsSync(note)) writeJson(note, { from, disabled: disabled.has(from), origin: origins[from] ?? null })
    }

    const key = (name) => name.toLowerCase()
    const present = new Set([...skills.map((skill) => skill.folder), ...others].map(key))
    // A folder that cannot be moved now (Windows refuses while a file in it is open) stays as it is, and
    // so does what was waiting for its name: the next start plans them again.
    const rename = (from, to) => {
        try {
            fs.renameSync(path.join(ownerRoot, from), path.join(ownerRoot, to))
        } catch (error) {
            console.warn(`Skill folders: could not rename "${from}" (${error.code ?? error.message}); it is tried again at the next start.`)
            return false
        }
        present.delete(key(from))
        present.add(key(to))
        return true
    }
    let queue = moves
    while (queue.length > 0) {
        const waiting = []
        let moved = false
        for (const [from, to] of queue) {
            // The name is still another folder's, which moves in this run too.
            if (present.has(key(to)) && key(to) !== key(from)) waiting.push([from, to])
            else if (rename(from, to)) moved = true
        }
        if (!moved && waiting.length > 0) {
            // Folders trading names in a ring: one steps aside so the others can move.
            const ring = findRing(waiting, key)
            if (!ring) break
            const aside = `.${ring[0]}.moving-${crypto.randomUUID()}`
            if (rename(ring[0], aside)) waiting[waiting.indexOf(ring)] = [aside, ring[1]]
            else waiting.splice(waiting.indexOf(ring), 1)
        }
        queue = waiting
    }

    // Rebuild the two lists from the folders: a folder with a note has the state in its note, under the
    // name it has now; a folder without one never moved and keeps its entry. Nothing else stays listed.
    const folders = fs.readdirSync(ownerRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    const notes = new Map()
    for (const folder of folders) {
        const note = readJson(path.join(ownerRoot, folder, MOVING_FILE_NAME), null)
        if (note && typeof note === 'object') notes.set(folder, note)
    }
    const nextDisabled = folders.filter((folder) => notes.has(folder) ? notes.get(folder).disabled === true : disabled.has(folder))
    const nextOrigins = {}
    for (const folder of folders) {
        const origin = notes.has(folder) ? notes.get(folder).origin : origins[folder]
        if (origin) nextOrigins[folder] = origin
    }
    if (nextDisabled.length !== disabled.size || nextDisabled.some((folder) => !disabled.has(folder))) {
        writeJson(disabledFile, nextDisabled)
    }
    const originKeys = Object.keys(nextOrigins)
    if (originKeys.length !== Object.keys(origins).length || originKeys.some((folder) => nextOrigins[folder] !== origins[folder])) {
        writeJson(originsFile, nextOrigins)
    }

    const renamed = new Map([...notes].filter(([folder, note]) => typeof note.from === 'string' && note.from !== folder).map(([folder, note]) => [note.from, folder]))
    if (db && renamed.size > 0) rewriteDraftReferences(db, ownerId, renamed)
    for (const folder of notes.keys()) fs.rmSync(path.join(ownerRoot, folder, MOVING_FILE_NAME), { force: true })
    return renamed.size
}

/** Skill references in the drafts a user has not sent yet, to the folders the skills have now. */
function rewriteDraftReferences(db, ownerId, renamed) {
    const rows = db.prepare(`SELECT id, draftContent FROM "AgentSession" WHERE ownerId = ? AND draftContent LIKE '%](skill:%'`).all(ownerId)
    // updatedAt stays: moving a folder is not an edit of the conversation.
    const update = db.prepare('UPDATE "AgentSession" SET draftContent = ? WHERE id = ?')
    db.transaction(() => {
        for (const row of rows) {
            const next = row.draftContent.replace(SKILL_REFERENCE_RE, (match, id) => renamed.has(id) ? `](skill:${renamed.get(id)})` : match)
            if (next !== row.draftContent) update.run(next, row.id)
        }
    })()
}

/** Returns a summary line when a folder moved, else null. */
function finishSkillFolderNames(db, dataDir) {
    const root = path.join(dataDir, 'skills')
    if (!fs.existsSync(root)) return null
    let renamed = 0
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) renamed += renameOwnerSkillFolders(db, path.join(root, entry.name), entry.name)
    }
    return renamed > 0 ? `Skill folders: renamed ${renamed} skill folder(s) to match the skill's name.` : null
}

module.exports = { finishSkillFolderNames, readFolders, renameOwnerSkillFolders }
