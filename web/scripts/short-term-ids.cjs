/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Part of `scripts/data-migration.cjs finish`: the Agent's workspace names things by short ids now
 * (src/lib/short-id.cjs). A term's file, DATA/agent/novels/<user>/<novel>/terms/<title>.md, has the term's id
 * in its header and is written again only when the term is saved, so the files from before still have the full
 * id. This step removes those: the app writes the term files a novel is missing the next time the bookshelf or
 * an Agent session of it opens. The chapter, outline and snippet files are named by the id, so the app replaces
 * the old ones by itself.
 *
 * What is left is seen from the files, so once they are gone this does nothing. A file that cannot be removed
 * is named in a warning and tried again at the next start; it never keeps the launcher from starting.
 */

const fs = require('node:fs')
const path = require('node:path')

const HEADER_TERM_ID = /^<!-- term_id: (\S+) -->\r?$/m
/** Full ids have 22 characters or more (a UUID, or `term_…_…` from a browser without randomUUID), short ones about six. */
const FULL_ID_LENGTH = 20

function listFolder(directory) {
    try {
        return fs.readdirSync(directory)
    } catch {
        return []
    }
}

/** A projection file is read-only, which on Windows also keeps it from being removed. */
function removeReadonlyFile(file) {
    fs.chmodSync(file, 0o644)
    fs.rmSync(file)
}

/**
 * Returns the summary lines (one string), or null when there is nothing to do.
 * `deps.removeFile` stands in for the removal in tests.
 */
function finishShortTermIds(dataDir, deps = {}) {
    const removeFile = deps.removeFile ?? removeReadonlyFile
    const root = path.join(dataDir, 'agent', 'novels')
    let removed = 0
    const failed = []
    for (const owner of listFolder(root)) {
        for (const novel of listFolder(path.join(root, owner))) {
            const directory = path.join(root, owner, novel, 'terms')
            for (const name of listFolder(directory)) {
                if (!name.endsWith('.md')) continue
                const file = path.join(directory, name)
                try {
                    const id = fs.readFileSync(file, 'utf8').match(HEADER_TERM_ID)?.[1] ?? ''
                    if (id.length < FULL_ID_LENGTH) continue
                    removeFile(file)
                    removed += 1
                } catch (error) {
                    failed.push(`${file} (${error instanceof Error ? error.message : String(error)})`)
                }
            }
        }
    }

    const lines = []
    if (removed > 0) lines.push(`Short ids: removed ${removed} of the Agent's term file(s) that still had the full id; they are written again when the novel opens.`)
    if (failed.length > 0) lines.push(`Short ids: could not remove these term files, which still show the full id to the Agent; they are tried again at the next start: ${failed.join(', ')}.`)
    return lines.length > 0 ? lines.join('\n') : null
}

module.exports = { finishShortTermIds }
