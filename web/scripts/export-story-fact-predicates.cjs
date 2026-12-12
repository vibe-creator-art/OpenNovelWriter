/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Backup step run by `scripts/data-migration.cjs backup` before migration 20261213150000_story_fact_categories
 * replaces each Story State fact's free-form predicate with one of a fixed set of categories. Every fact is
 * written out as Markdown into the pre-migration backup, one file per novel in story-facts/<user>/<novel>.md,
 * grouped by subject: its sentence, the predicate it had and what the migration makes of it (the same category
 * when the predicate is one, UNCATEGORIZED otherwise, or deleted when a source that still counts invalidates it),
 * its object, the moments it holds between, and its sources with their role and whether they still count. The
 * rest of the ledger is in the database copy of the same backup.
 *
 * It reads the database before the migration, from any version that has the Story State: sources and moments
 * point at chapters, or at scenes before the scene removal.
 *
 * One-time, like data-migration.cjs: remove after March 2027.
 */

const fs = require('node:fs')
const path = require('node:path')

const { sanitizeSkillDirectoryName } = require('../src/lib/server/skill-document.cjs')

/** The categories of the migration (and of src/lib/story-state-model.ts). */
const CATEGORIES = new Set(['LOCATION', 'POSSESSION', 'CONDITION', 'IDENTITY', 'RELATION', 'ABILITY', 'KNOWLEDGE', 'BELIEF', 'INTENT', 'TRAIT', 'EVENT', 'OTHER'])
const INACTIVE_REASONS = {
    SUPERSEDED: 'replaced by a later version of the summary',
    SOURCE_DELETED: 'its chapter was deleted',
    MANUAL_RETRACTED: 'retracted',
}

/** Local date and time on the machine that runs the launcher. */
function formatTime(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return String(value)
    const pad = (number) => String(number).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `name` as a file or folder name that `taken` does not have yet (compared without case), added to `taken`. */
function pickName(name, taken, fallback) {
    const base = sanitizeSkillDirectoryName(name) || fallback
    let candidate = base
    for (let counter = 2; taken.has(candidate.toLowerCase()); counter += 1) candidate = `${base}-${counter}`
    taken.add(candidate.toLowerCase())
    return candidate
}

function columnNames(db, table) {
    return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name))
}

/** Text on one line of a Markdown list. */
const inline = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** What the migration makes of a fact: its category, or null when it deletes the fact. */
function categoryAfterMigration(fact) {
    if (fact.invalidated) return null
    if (fact.predicateKey === 'EVENT' && fact.validToMomentId) return 'UNCATEGORIZED'
    return CATEGORIES.has(fact.predicateKey) ? fact.predicateKey : 'UNCATEGORIZED'
}

function describeInterval(from, to) {
    if (from && to) return `from ${inline(from)} until ${inline(to)}`
    if (from) return `from ${inline(from)}`
    if (to) return `until ${inline(to)}`
    return 'no moments given'
}

function describeSource(source) {
    const origin = source.sourceKind === 'MANUAL'
        ? 'the author\'s note'
        : source.chapterTitle
            ? `the summary of 「${inline(source.chapterTitle)}」${source.sceneOrder === null ? '' : `, scene ${source.sceneOrder + 1}`}`
            : 'the summary of a chapter that no longer exists'
    const state = source.inactiveAt ? `no longer counts: ${INACTIVE_REASONS[source.inactiveReason] ?? source.inactiveReason}` : 'counts'
    return `${source.role === 'INVALIDATES' ? 'invalidates' : 'supports'}, ${origin} (${state}, ${formatTime(source.createdAt)})`
}

/**
 * @param {import('better-sqlite3').Database} db the database before the migration
 * @param {{ targetDir: string }} options the backup folder
 * @returns {string | null} a summary line, or null when there was no fact to export
 */
function exportStoryFactPredicates(db, { targetDir }) {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
    if (!tables.has('StoryFact') || !columnNames(db, 'StoryFact').has('predicateKey')) return null

    const facts = db.prepare(`
        SELECT f.id, f.novelId, n.title AS novelTitle, n.ownerId, u.username, f.predicateKey, f.factText, f.objectValue,
               f.validToMomentId, f.createdAt, s.id AS subjectId, s.name AS subjectName, s.kind AS subjectKind,
               o.name AS objectName, o.kind AS objectKind, mf.label AS fromLabel, mf.storyOrder AS fromOrder, mt.label AS toLabel
        FROM "StoryFact" f
        JOIN "Novel" n ON n.id = f.novelId
        JOIN "User" u ON u.id = n.ownerId
        JOIN "StoryEntity" s ON s.id = f.subjectEntityId
        LEFT JOIN "StoryEntity" o ON o.id = f.objectEntityId
        LEFT JOIN "StoryMoment" mf ON mf.id = f.validFromMomentId
        LEFT JOIN "StoryMoment" mt ON mt.id = f.validToMomentId
        ORDER BY u.username, n.ownerId, n.title, f.novelId, s.name, s.id, mf.storyOrder IS NULL, mf.storyOrder, f.createdAt, f.id
    `).all()
    if (facts.length === 0) return null

    // Before the scene removal a summary source points at a scene, and through it at a chapter.
    const episodeColumns = columnNames(db, 'StoryEpisode')
    const chapterOfSource = episodeColumns.has('sourceChapterId')
        ? { join: 'LEFT JOIN "Chapter" c ON c.id = e."sourceChapterId"', sceneOrder: 'NULL' }
        : { join: 'LEFT JOIN "Scene" sc ON sc.id = e."sourceSceneId" LEFT JOIN "Chapter" c ON c.id = sc."chapterId"', sceneOrder: 'sc."order"' }
    const readSources = db.prepare(`
        SELECT v.role, e.sourceKind, e.inactiveAt, e.inactiveReason, e.createdAt, c.title AS chapterTitle, ${chapterOfSource.sceneOrder} AS sceneOrder
        FROM "StoryFactEvidence" v
        JOIN "StoryEpisode" e ON e.id = v.episodeId
        ${chapterOfSource.join}
        WHERE v.factId = ?
        ORDER BY e.createdAt, e.id
    `)

    const root = path.join(targetDir, 'story-facts')
    const userFolders = new Set()
    /** @type {Map<string, { dir: string; files: Set<string> }>} */
    const users = new Map()
    /** @type {Map<string, { title: string; ownerId: string; username: string; facts: Array<object> }>} */
    const novels = new Map()
    for (const fact of facts) {
        const sources = readSources.all(fact.id)
        const invalidated = sources.some((source) => source.role === 'INVALIDATES' && !source.inactiveAt)
        const novel = novels.get(fact.novelId) ?? { title: fact.novelTitle, ownerId: fact.ownerId, username: fact.username, facts: [] }
        novel.facts.push({ ...fact, sources, invalidated })
        novels.set(fact.novelId, novel)
    }

    let deleted = 0
    for (const novel of novels.values()) {
        let user = users.get(novel.ownerId)
        if (!user) {
            user = { dir: path.join(root, pickName(novel.username, userFolders, 'user')), files: new Set() }
            users.set(novel.ownerId, user)
            fs.mkdirSync(user.dir, { recursive: true })
        }
        const kept = novel.facts.filter((fact) => !fact.invalidated).length
        const lines = [
            `# ${inline(novel.title) || 'Untitled novel'}: Story State facts before the category migration`,
            '',
            `- Facts: ${novel.facts.length}, of which ${novel.facts.length - kept} were deleted by the migration because a source that still counted invalidated them.`,
            '- After the migration a fact\'s category is its old predicate when that is one of LOCATION, POSSESSION, CONDITION, IDENTITY, RELATION, ABILITY, KNOWLEDGE, BELIEF, INTENT, TRAIT, EVENT, OTHER (an EVENT with an end excepted), and UNCATEGORIZED otherwise.',
            '- Sources no longer have a role: a fact counts while one of its sources counts.',
        ]
        let subjectId = null
        for (const fact of novel.facts) {
            if (fact.subjectId !== subjectId) {
                subjectId = fact.subjectId
                lines.push('', `## ${inline(fact.subjectName)} (${fact.subjectKind})`, '')
            }
            const category = categoryAfterMigration(fact)
            if (!category) deleted += 1
            lines.push(`- ${inline(fact.factText)}`)
            lines.push(`  - Predicate: ${inline(fact.predicateKey)} → ${category ?? 'deleted by the migration (a source that still counted invalidated it)'}`)
            if (fact.objectName !== null) lines.push(`  - Object: ${inline(fact.objectName)} (${fact.objectKind})`)
            if (fact.objectValue !== null) lines.push(`  - Value: ${inline(fact.objectValue)}`)
            lines.push(`  - Holds: ${describeInterval(fact.fromLabel, fact.toLabel)}`)
            if (fact.sources.length === 0) lines.push('  - Sources: none')
            else lines.push('  - Sources:', ...fact.sources.map((source) => `    - ${describeSource(source)}`))
            lines.push(`  - Id: ${fact.id}`)
        }
        const name = pickName(novel.title, user.files, 'novel')
        fs.writeFileSync(path.join(user.dir, `${name}.md`), `${lines.join('\n')}\n`)
    }

    return `Story facts: exported ${facts.length} fact(s) of ${novels.size} novel(s) with their predicates as Markdown to ${root}; the migration deletes ${deleted} of them, which a source that still counted invalidated.`
}

module.exports = { exportStoryFactPredicates }
