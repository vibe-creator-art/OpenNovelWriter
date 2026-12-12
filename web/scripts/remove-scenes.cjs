/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of migration 20261212120000_remove_scenes, run by `scripts/data-migration.cjs finish` after the
 * other steps. The migration moved prose, summaries, edits, retrieval rows and story state from scenes to
 * chapters and left "_SceneChapterMap" (scene id -> chapter id) behind; while that table exists this step has
 * work left. In order:
 * 1. The merged story sources the migration made carry an empty content hash: they get the hash story-state.ts
 *    gives their content, so a source whose chapter summary still says the same shows as up to date. Links
 *    `scene:<chapter>:<scene>` and `continuation:<chapter>:<scene>:<panel>` in notes (snippets and chapter
 *    outlines, with their history) and in unsent Agent drafts become `chapter:<chapter>` and
 *    `continuation:<chapter>:<panel>`. Sent messages stay as they are.
 * 2. Prompt templates and prompt snapshots: remove-scenes-prompts.cjs.
 * 3. User skills, DATA/skills/<user>/<skill>/.
 *    - Four built-in presets were renamed (场景 -> 章节), and updating a preset finds the installed copy by name:
 *      preset-copy-names.cjs gives the installed copies the new names, with what refers to them. A copy whose new
 *      name another skill already has keeps the old one and is listed in the summary.
 *    - The category in onw.json becomes chapter_action or chapter_continuation (the app refuses to load an
 *      unknown one) and SKILL.md names the four renamed Agent tools. Nothing else in a skill is rewritten for
 *      scenes: skills that still mention a removed tool or sceneId are listed in the summary for the author.
 * 4. The Agent's read-only projection of each novel, DATA/agent/novels/<user>/<novel>/ (index.md, outline.md,
 *    snippet.md, chapters/, terms/, snippets/, materials/, story-state/, DetailedOutline/), is deleted: the app
 *    writes it again in the chapter format the next time the bookshelf or an Agent session of the novel opens
 *    (in chapters/ and terms/ it writes the files that are missing, so they have to be gone). Anything else in
 *    those folders stays. Session folders (artifacts, novel/ links) and Pi's state are not touched; a session
 *    links its novel/ again when it starts.
 * 5. "_SceneChapterMap" is dropped.
 * Each part finds its own work, so a run stopped anywhere can run again, and nothing happens once the table is gone.
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const { renamePresetCopies } = require('./preset-copy-names.cjs')

const MAP_TABLE = '_SceneChapterMap'

const SKILL_CATEGORY_RENAMES = {
    scene_action: 'chapter_action',
    scene_continuation: 'chapter_continuation',
}
const TOOL_RENAMES = {
    edit_scene_content: 'edit_chapter_content',
    update_scene_summary: 'update_chapter_summary',
    compose_scene_continuation: 'compose_chapter_continuation',
    sync_scene_story_episode: 'sync_chapter_story_episode',
}
const TOOL_NAME_RE = new RegExp(`\\b(${Object.keys(TOOL_RENAMES).join('|')})\\b`, 'g')
/** What a skill can still say about scenes once its tool names are rewritten. */
const SCENE_LEFTOVER_RE = new RegExp(`\\b(create_scene|delete_scene|sceneId|${Object.keys(TOOL_RENAMES).join('|')})\\b`)
const SKILL_TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.js', '.cjs', '.mjs', '.ts', '.py', '.sh'])
const SKILL_TEXT_MAX_BYTES = 2 * 1024 * 1024

/** Built-in skill presets renamed with the scene removal: preset id -> the name of its copies, and its name now. */
const PRESET_RENAMES = {
    'skill-1ny6m95': { from: '预设-总结场景+更新经历/关系', to: '预设-总结章节+更新经历/关系' },
    'skill-1aaphsb': { from: '预设-总结场景+更新经历/关系+同步故事状态', to: '预设-总结章节+更新经历/关系+同步故事状态' },
    'skill-gmwqc8': { from: '预设-使用提示词进行场景续写', to: '预设-使用提示词进行章节续写' },
    'skill-vr44hb': { from: '预设-场景续写', to: '预设-章节续写' },
}

/** The projection files of novel-workspace.ts, in DATA/agent/novels/<user>/<novel>/. */
const PROJECTION_ENTRIES = ['index.md', 'outline.md', 'snippet.md', 'chapters', 'terms', 'snippets', 'materials', 'story-state', 'DetailedOutline']

const ID = '[^\\s():\\]]+'
const SCENE_LINK_RE = new RegExp(`\\]\\(scene:(${ID}):(${ID})\\)`, 'g')
const CONTINUATION_LINK_RE = new RegExp(`\\]\\(continuation:(${ID}):(${ID}):(${ID})\\)`, 'g')

function tableExists(db, name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

/** hashStoryContent of src/lib/server/story-state.ts. */
function hashStoryContent(value) {
    return crypto.createHash('sha256').update(value.normalize('NFKC').trim(), 'utf8').digest('hex')
}

// ---------------------------------------------------------------------------
// 1. Story sources and links

function hashMergedStorySources(db) {
    const rows = db.prepare(`SELECT id, content FROM "StoryEpisode" WHERE contentHash = ''`).all()
    const update = db.prepare('UPDATE "StoryEpisode" SET contentHash = ? WHERE id = ?')
    for (const row of rows) update.run(hashStoryContent(row.content), row.id)
    return rows.length
}

/** `text` with its scene and continuation links pointing at chapters, through the scene's chapter when it is known. */
function rewriteLinks(text, chapterOfScene) {
    return text
        .replace(SCENE_LINK_RE, (_match, chapterId, sceneId) => `](chapter:${chapterOfScene.get(sceneId) ?? chapterId})`)
        .replace(CONTINUATION_LINK_RE, (_match, chapterId, sceneId, panelId) => `](continuation:${chapterOfScene.get(sceneId) ?? chapterId}:${panelId})`)
}

/** Notes (with their history, a JSON array whose strings never need these characters escaped) and unsent drafts. */
function rewriteStoredLinks(db) {
    const chapterOfScene = new Map(db.prepare(`SELECT sceneId, chapterId FROM "${MAP_TABLE}"`).all().map((row) => [row.sceneId, row.chapterId]))
    const targets = [['Snippet', ['content', 'historyJson']], ['Outline', ['content', 'historyJson']], ['AgentSession', ['draftContent']]]
    let rewritten = 0
    for (const [table, columns] of targets) {
        const where = columns.map((column) => `"${column}" LIKE '%](scene:%' OR "${column}" LIKE '%](continuation:%'`).join(' OR ')
        // updatedAt stays: pointing a link at the chapter is not an edit.
        const update = db.prepare(`UPDATE "${table}" SET ${columns.map((column) => `"${column}" = ?`).join(', ')} WHERE id = ?`)
        for (const row of db.prepare(`SELECT id, ${columns.map((column) => `"${column}"`).join(', ')} FROM "${table}" WHERE ${where}`).all()) {
            const next = columns.map((column) => rewriteLinks(row[column], chapterOfScene))
            if (next.every((value, index) => value === row[columns[index]])) continue
            update.run(...next, row.id)
            rewritten += 1
        }
    }
    return rewritten
}

// ---------------------------------------------------------------------------
// 3. Skills

/** Writes through a file beside it, so a stop halfway leaves the old file or the new one. */
function writeFileAtomic(file, content) {
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.remove-scenes-${process.pid}`)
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

/** Whether a text file of the skill (SKILL.md, references, scripts) still mentions scenes the way Agent's tools did. */
function mentionsScenes(directory) {
    const visit = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const file = path.join(current, entry.name)
            if (entry.isDirectory()) {
                if (visit(file)) return true
                continue
            }
            if (!entry.isFile() || !SKILL_TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
            if (fs.statSync(file).size > SKILL_TEXT_MAX_BYTES) continue
            if (SCENE_LEFTOVER_RE.test(fs.readFileSync(file, 'utf8'))) return true
        }
        return false
    }
    return visit(directory)
}

/** One skill folder: returns what changed and whether it still mentions scenes. */
function rewriteSkill(directory) {
    const result = { category: false, toolNames: false, unreadable: false, mentionsScenes: false }
    const metadataFile = path.join(directory, 'onw.json')
    if (fs.existsSync(metadataFile)) {
        try {
            const metadata = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
            const next = metadata && typeof metadata === 'object' ? SKILL_CATEGORY_RENAMES[metadata.category] : undefined
            if (next) {
                writeFileAtomic(metadataFile, `${JSON.stringify({ ...metadata, category: next }, null, 2)}\n`)
                result.category = true
            }
        } catch {
            result.unreadable = true
        }
    }
    const skillFile = path.join(directory, 'SKILL.md')
    if (fs.existsSync(skillFile)) {
        const content = fs.readFileSync(skillFile, 'utf8')
        const next = content.replace(TOOL_NAME_RE, (name) => TOOL_RENAMES[name])
        if (next !== content) {
            writeFileAtomic(skillFile, next)
            result.toolNames = true
        }
    }
    result.mentionsScenes = mentionsScenes(directory)
    return result
}

function rewriteSkills(dataDir) {
    const root = path.join(dataDir, 'skills')
    const counts = { category: 0, toolNames: 0, unreadable: [], mentionsScenes: [] }
    for (const owner of listDirectories(root)) {
        // Hidden folders included: one set aside by an interrupted move is still a skill.
        for (const folder of listDirectories(path.join(root, owner))) {
            const directory = path.join(root, owner, folder)
            if (!fs.existsSync(path.join(directory, 'SKILL.md')) && !fs.existsSync(path.join(directory, 'onw.json'))) continue
            const result = rewriteSkill(directory)
            if (result.category) counts.category += 1
            if (result.toolNames) counts.toolNames += 1
            if (result.unreadable) counts.unreadable.push(`${owner}/${folder}`)
            if (result.mentionsScenes) counts.mentionsScenes.push(`${owner}/${folder}`)
        }
    }
    return counts
}

// ---------------------------------------------------------------------------
// 4. Agent workspace projections

function clearNovelProjections(dataDir) {
    const root = path.join(dataDir, 'agent', 'novels')
    let cleared = 0
    for (const owner of listDirectories(root)) {
        for (const novel of listDirectories(path.join(root, owner))) {
            const directory = path.join(root, owner, novel)
            const present = PROJECTION_ENTRIES.filter((name) => fs.existsSync(path.join(directory, name)))
            if (present.length === 0) continue
            for (const name of present) fs.rmSync(path.join(directory, name), { recursive: true, force: true })
            try {
                fs.rmdirSync(directory)
            } catch {
                // Something else is in it: it stays.
            }
            cleared += 1
        }
    }
    return cleared
}

// ---------------------------------------------------------------------------

function loadRewritePromptData() {
    return require('./remove-scenes-prompts.cjs').rewritePromptData
}

/**
 * Returns the summary lines (one string), or null when there was nothing to do. `deps.rewritePromptData` stands in
 * for remove-scenes-prompts.cjs in tests.
 */
function finishSceneRemoval(db, dataDir, deps = {}) {
    if (!tableExists(db, MAP_TABLE)) return null

    const { hashed, links } = db.transaction(() => ({ hashed: hashMergedStorySources(db), links: rewriteStoredLinks(db) }))()
    const prompts = (deps.rewritePromptData ?? loadRewritePromptData())(db)
    const presets = renamePresetCopies(db, dataDir, PRESET_RENAMES)
    const skills = rewriteSkills(dataDir)
    const projections = clearNovelProjections(dataDir)
    db.exec(`DROP TABLE "${MAP_TABLE}"`)

    const parts = []
    if (hashed > 0) parts.push(`hashed ${hashed} merged story source(s)`)
    if (links > 0) parts.push(`pointed the scene links of ${links} note(s) or draft(s) at their chapters`)
    if (presets.renamed > 0) parts.push(`gave ${presets.renamed} installed preset skill(s) the preset's new name`)
    if (presets.drafts > 0) parts.push(`pointed ${presets.drafts} unsent draft(s) at the renamed preset skills`)
    if (presets.mentions > 0) parts.push(`wrote the new preset names into ${presets.mentions} preset skill(s) that mention them`)
    if (skills.category > 0) parts.push(`moved ${skills.category} skill(s) to the chapter categories`)
    if (skills.toolNames > 0) parts.push(`renamed the Agent tools in ${skills.toolNames} SKILL.md file(s)`)
    if (projections > 0) parts.push(`cleared the Agent workspace files of ${projections} novel(s), which are written again when the novel opens`)
    const lines = []
    if (parts.length > 0) lines.push(`Scene removal: ${parts.join(', ')}.`)
    if (presets.clashes.length > 0) {
        lines.push(`Scene removal: these preset skills keep their old names because another skill already has the preset's new name, so updating the preset would replace that skill instead; check them by hand: ${presets.clashes.join(', ')}.`)
    }
    if (presets.unnamed.length > 0) {
        lines.push(`Scene removal: could not give these preset skills the preset's new name (no plain name line in SKILL.md); rename them by hand: ${presets.unnamed.join(', ')}.`)
    }
    if (skills.mentionsScenes.length > 0) {
        lines.push(`Scene removal: these skills still mention create_scene, delete_scene, sceneId or an old tool name; check them by hand: ${skills.mentionsScenes.join(', ')}.`)
    }
    if (skills.unreadable.length > 0) lines.push(`Scene removal: could not read onw.json of these skills: ${skills.unreadable.join(', ')}.`)
    if (prompts) lines.push(prompts)
    return lines.length > 0 ? lines.join('\n') : null
}

module.exports = { finishSceneRemoval, hashStoryContent }
