/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of migration 20261212130000_default_title_form, run by `scripts/data-migration.cjs finish`.
 *
 * The migration renamed the chapters stored under the old Chinese default title ("章 N") to the new one
 * ("第 N 章") and left "_DefaultTitleNovels" behind: the novels that had such chapters, with how many. A
 * chapter's file in the Agent's workspace, DATA/agent/novels/<user>/<novel>/chapters/<chapter>.md, has the
 * title as its heading and is written again only when the chapter is saved, so those files still say "章 N".
 * This step removes the chapters folder of the listed novels: the app writes the chapter files a novel is
 * missing the next time the bookshelf or an Agent session of it opens. The other workspace files that show
 * titles (outline.md, index.md) are written again at the same moment anyway.
 *
 * While the table exists this step has work left; it drops the table last, so it runs once. A folder that
 * cannot be removed stays listed, with a warning, and is tried again at the next start: stale headings never
 * keep the launcher from starting.
 */

const fs = require('node:fs')
const path = require('node:path')

const TABLE = '_DefaultTitleNovels'

function tableExists(db, name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

/**
 * Returns the summary lines (one string), or null when the migration renamed nothing or this step is done.
 * `deps.removeFolder` stands in for the removal in tests.
 */
function finishDefaultTitleForm(db, dataDir, deps = {}) {
    if (!tableExists(db, TABLE)) return null
    const removeFolder = deps.removeFolder ?? ((directory) => fs.rmSync(directory, { recursive: true, force: true }))

    // A novel deleted since the migration has no owner here, and no files to remove.
    const rows = db.prepare(`SELECT m."novelId", m."chapters", n."ownerId" FROM "${TABLE}" m LEFT JOIN "Novel" n ON n."id" = m."novelId" ORDER BY m."novelId"`).all()
    const forget = db.prepare(`DELETE FROM "${TABLE}" WHERE "novelId" = ?`)
    let chapters = 0
    let cleared = 0
    const failed = []
    for (const row of rows) {
        if (row.ownerId) {
            const directory = path.join(dataDir, 'agent', 'novels', row.ownerId, row.novelId, 'chapters')
            try {
                if (fs.existsSync(directory)) {
                    removeFolder(directory)
                    cleared += 1
                }
            } catch (error) {
                failed.push(`${directory} (${error instanceof Error ? error.message : String(error)})`)
                continue
            }
        }
        chapters += row.chapters
        forget.run(row.novelId)
    }
    if (failed.length === 0) db.exec(`DROP TABLE "${TABLE}"`)

    const lines = []
    if (chapters > 0) {
        const files = cleared > 0 ? `; cleared the Agent's chapter files of ${cleared} novel(s), which are written again when the novel opens` : ''
        lines.push(`Default titles: ${chapters} chapter(s) titled "章 N" are now "第 N 章"${files}.`)
    }
    if (failed.length > 0) {
        lines.push(`Default titles: could not remove these folders of chapter files, which still show the old titles to the Agent; they are tried again at the next start: ${failed.join(', ')}.`)
    }
    return lines.length > 0 ? lines.join('\n') : null
}

module.exports = { finishDefaultTitleForm }
