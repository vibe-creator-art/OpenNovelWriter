#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Data migrations around `prisma migrate deploy`, run by launcher.sh / launcher.bat.
 *
 *   node scripts/data-migration.cjs backup
 *     Before `prisma migrate deploy`. When a migration that moves or removes user data is still pending, copies
 *     the database, DATA/codex, DATA/agent/users and DATA/skills to backup/pre-migration-<time>/ in the
 *     repository root (one backup per run). When the migration that removes AI chat is among them,
 *     export-ai-chats.cjs also writes every chat out as Markdown into that backup, with the images attached to it.
 *     When the migration that gives Story State facts categories is among them, export-story-fact-predicates.cjs
 *     writes every fact out as Markdown with the predicate it had, and marks the ones the migration deletes.
 *
 *   node scripts/data-migration.cjs finish
 *     After `prisma generate`, on every start. First moves the backups an older version left in web/backup/ to
 *     backup/. Then does what the SQL migrations cannot, in order:
 *     - codex-to-agent.cjs: Codex -> Pi agent (connection models, ChatGPT logins, session folders);
 *     - merge-connections.cjs: AI connections -> agent connections (model limits from Pi's catalog,
 *       models merged into OpenCode Go, GPT Image connections, purpose models listed on their connections);
 *     - notes-to-markdown.cjs: the snippets and chapter outlines the notes migration marked with a word
 *       count of -1 (and their revision history) from Tiptap HTML to Markdown, recounted, which clears the mark.
 *     - skill-folder-names.cjs: skill folders that kept the name their skill was created with move to the
 *       skill's current name, with the lists and unsent drafts that refer to them;
 *     - remove-scenes.cjs: after the scene removal, the merged story sources' hashes, scene links in notes,
 *       prompt templates (remove-scenes-prompts.cjs), installed copies of the presets the release renamed,
 *       skill categories and tool names, and the Agent's workspace files, which are written again in the
 *       chapter format.
 *     - default-title-form.cjs: after "章 N" became "第 N 章" in the chapter titles already stored, the chapter
 *       files of those novels in the Agent's workspace, whose headings still show the old titles.
 *     - prompt-template-syntax.cjs: the prompt templates (messages and history versions) from the old template
 *       syntax to the new one; what it cannot convert safely stays as it was and is named for its owner.
 *     - rename-story-repair-skill.cjs: installed copies of the preset 预设-修复过期来源, which now repairs all of
 *       the Story State, take its new name 预设-修复剧情状态, with what refers to them.
 *     - short-term-ids.cjs: the term files in the Agent's workspace that still name their term by its full id,
 *       which are written again with the short one.
 *     Each step finds what is left from the data itself and does nothing once done.
 *
 * One-time migrations for updates from older versions: after March 2027, remove this script, the scripts it runs
 * and their tests, together with the launcher steps that run them.
 */

const fs = require('node:fs')
const path = require('node:path')

const { finishCodexToAgent } = require('./codex-to-agent.cjs')
const { finishDefaultTitleForm } = require('./default-title-form.cjs')
const { exportAiChats } = require('./export-ai-chats.cjs')
const { exportStoryFactPredicates } = require('./export-story-fact-predicates.cjs')
const { finishConnectionMerge } = require('./merge-connections.cjs')
const { finishNotesToMarkdown } = require('./notes-to-markdown.cjs')
const { finishPromptTemplateSyntax } = require('./prompt-template-syntax.cjs')
const { finishSceneRemoval } = require('./remove-scenes.cjs')
const { finishShortTermIds } = require('./short-term-ids.cjs')
const { finishSkillFolderNames } = require('./skill-folder-names.cjs')
const { finishStoryRepairSkillRename } = require('./rename-story-repair-skill.cjs')

const WEB_DIR = path.resolve(__dirname, '..')
// Next to web/, not inside it: Turbopack walks web/ on every build, so backups there slow the build and
// trip its "file pattern matches N files" warnings.
const BACKUP_DIR = path.join(path.dirname(WEB_DIR), 'backup')

/** Drops the AI chat tables, and the AI chat and scene operation prompts, which stay only in the backup. */
const REMOVE_AI_CHAT = '20261211120000_remove_ai_chat_and_scene_action_prompts'
/** Removes the components only AI chat used from every library; they too stay only in the backup. */
const REMOVE_AI_CHAT_COMPONENTS = '20261211130000_remove_ai_chat_components'
/** Moves the prose and everything kept per scene to chapters and drops the scenes. */
const REMOVE_SCENES = '20261212120000_remove_scenes'
/** Marks the stored prompt templates for conversion to the new template syntax, which the finish step does. */
const PROMPT_TEMPLATE_SYNTAX = '20261213120000_prompt_template_syntax'
/** Replaces each Story State fact's predicate with a category and deletes the facts an active source invalidates. */
const STORY_FACT_CATEGORIES = '20261213150000_story_fact_categories'

/** Migrations that move or remove user data, in order. A pending one means the database needs a backup first. */
const DATA_MIGRATIONS = [
    '20261206120000_agent_connections',
    '20261206180000_agent_rename',
    '20261206220000_merge_connections',
    '20261207120000_notes_markdown',
    REMOVE_AI_CHAT,
    REMOVE_AI_CHAT_COMPONENTS,
    REMOVE_SCENES,
    PROMPT_TEMPLATE_SYNTAX,
    STORY_FACT_CATEGORIES,
]

function loadEnvironment() {
    require('dotenv').config({ path: path.join(WEB_DIR, '.env'), quiet: true })
}

function getDatabasePath() {
    const { resolvePrismaSqliteUrl } = require('../src/lib/server/prisma-sqlite.cjs')
    const url = resolvePrismaSqliteUrl(process.env.DATABASE_URL, WEB_DIR)
    if (url === ':memory:') return null
    return url.slice('file:'.length)
}

function getDataDir() {
    return require('../src/lib/server/data-dir.cjs').getOpenNovelWriterDataDir()
}

function openDatabase(databasePath, options) {
    const Database = require('better-sqlite3')
    return new Database(databasePath, options)
}

function tableExists(db, name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

function getPendingMigrations(db) {
    if (!tableExists(db, '_prisma_migrations')) return []
    const applied = new Set(
        db.prepare('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')
            .all()
            .map((row) => row.migration_name),
    )
    return DATA_MIGRATIONS.filter((name) => !applied.has(name))
}

function timestamp(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0')
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** Returns the backup folder with the summary lines of what went into it, or null when nothing needed one. */
async function backup({ databasePath, dataDir, backupDir, uploadsDir }) {
    if (!databasePath || !fs.existsSync(databasePath)) return null
    const db = openDatabase(databasePath, { readonly: true, fileMustExist: true })
    try {
        // A database without tables is a fresh install: nothing to keep.
        if (!tableExists(db, 'User')) return null
        const pending = getPendingMigrations(db)
        if (pending.length === 0) return null

        const target = path.join(backupDir, `pre-migration-${timestamp()}`)
        fs.mkdirSync(target, { recursive: true, mode: 0o700 })
        await db.backup(path.join(target, path.basename(databasePath)))
        for (const relative of ['codex', path.join('agent', 'users'), 'skills']) {
            const source = path.join(dataDir, relative)
            if (!fs.existsSync(source)) continue
            fs.cpSync(source, path.join(target, 'data', relative), { recursive: true, verbatimSymlinks: true })
        }
        const summaries = []
        if (pending.includes(REMOVE_AI_CHAT) && tableExists(db, 'EditorChatConversation')) {
            summaries.push(exportAiChats(db, { targetDir: target, uploadsDir }))
        }
        if (pending.includes(STORY_FACT_CATEGORIES)) {
            summaries.push(exportStoryFactPredicates(db, { targetDir: target }))
        }
        return { target, summaries: summaries.filter(Boolean) }
    } finally {
        db.close()
    }
}

/** Returns the summary lines of the steps that changed something. */
async function finish({ databasePath, dataDir }) {
    if (!databasePath || !fs.existsSync(databasePath)) return []
    const db = openDatabase(databasePath, { fileMustExist: true })
    try {
        // A fresh database has no tables until `prisma migrate deploy` runs.
        if (!tableExists(db, 'User')) return []
        const pending = getPendingMigrations(db)
        if (pending.length > 0 || !tableExists(db, 'ModelPurpose')) {
            throw new Error(`Database migrations are not applied yet${pending.length > 0 ? ` (${pending.join(', ')})` : ''}. Run prisma migrate deploy first.`)
        }
        const summaries = []
        summaries.push(await finishCodexToAgent(db, dataDir))
        summaries.push(await finishConnectionMerge(db, { dataDir }))
        summaries.push(finishNotesToMarkdown(db))
        summaries.push(finishSkillFolderNames(db, dataDir))
        summaries.push(finishSceneRemoval(db, dataDir))
        summaries.push(finishDefaultTitleForm(db, dataDir))
        summaries.push(finishPromptTemplateSyntax(db))
        summaries.push(finishStoryRepairSkillRename(db, dataDir))
        summaries.push(finishShortTermIds(dataDir))
        return summaries.filter(Boolean)
    } finally {
        db.close()
    }
}

/**
 * Moves the backups an older version left in web/backup/ to backup/ (see BACKUP_DIR). An update takes the
 * folder's own .gitignore and README.md out of web/backup/; a copy of one that is still there moves along when
 * backup/ lacks it and is dropped otherwise. A backup whose name backup/ already has stays where it is. Never
 * throws, so it cannot stop a start. Returns a summary line, or null when no backup moved or stayed behind.
 */
function moveOldBackups(oldDir, backupDir) {
    let names
    try {
        names = fs.readdirSync(oldDir)
    } catch {
        return null
    }
    const folderFiles = new Set(['.gitignore', 'README.md', '.DS_Store'])
    const moved = []
    const left = []
    for (const name of names) {
        const source = path.join(oldDir, name)
        const target = path.join(backupDir, name)
        try {
            if (!fs.existsSync(target)) {
                fs.mkdirSync(backupDir, { recursive: true })
                fs.renameSync(source, target)
                if (!folderFiles.has(name)) moved.push(name)
            } else if (folderFiles.has(name)) {
                fs.rmSync(source, { recursive: true, force: true })
            } else {
                left.push(name)
            }
        } catch (error) {
            left.push(`${name} (${error instanceof Error ? error.message : String(error)})`)
        }
    }
    if (left.length === 0) {
        try {
            fs.rmdirSync(oldDir)
        } catch {
            // Something appeared in it meanwhile; the next start moves that too.
        }
    }
    const lines = []
    if (moved.length > 0) lines.push(`Moved ${moved.length} backup${moved.length === 1 ? '' : 's'} from web/backup/ to backup/.`)
    if (left.length > 0) lines.push(`Left in web/backup/ because backup/ already has the name or the move failed: ${left.join(', ')}.`)
    return lines.length > 0 ? lines.join(' ') : null
}

async function main() {
    const command = process.argv[2]
    loadEnvironment()
    const options = { databasePath: getDatabasePath(), dataDir: getDataDir(), backupDir: BACKUP_DIR, uploadsDir: path.join(WEB_DIR, 'public', 'uploads') }
    if (command === 'backup') {
        const result = await backup(options)
        if (result) {
            console.log(`Backed up the database, agent data and skills to ${result.target}`)
            for (const summary of result.summaries) console.log(summary)
        }
        return
    }
    if (command === 'finish') {
        const moved = moveOldBackups(path.join(WEB_DIR, 'backup'), BACKUP_DIR)
        if (moved) console.log(moved)
        for (const summary of await finish(options)) console.log(summary)
        return
    }
    throw new Error('Usage: node scripts/data-migration.cjs backup|finish')
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`Data migration failed: ${error instanceof Error ? error.message : String(error)}`)
        process.exit(1)
    })
}

module.exports = {
    BACKUP_DIR, DATA_MIGRATIONS, PROMPT_TEMPLATE_SYNTAX, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, STORY_FACT_CATEGORIES, backup, finish, getPendingMigrations, moveOldBackups,
}
