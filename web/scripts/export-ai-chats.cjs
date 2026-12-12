/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Backup step run by `scripts/data-migration.cjs backup` before the migration that removes AI chat drops its
 * tables: every chat is written out as Markdown into the pre-migration backup, in ai-chats/<user>/<novel>/.
 *
 * A file holds the chat as it was shown: each message as typed or received, with its time, then the input that
 * was never sent. Images attached to a message are copied to images/ beside the files, because the image sweep
 * deletes them once no chat refers to them. What the model was sent (the rendered prompt and its context) is only
 * in the database copy of the same backup. A chat with neither messages nor unsent input is left out.
 *
 * One-time, like data-migration.cjs: remove after March 2027.
 */

const fs = require('node:fs')
const path = require('node:path')

const { sanitizeSkillDirectoryName } = require('../src/lib/server/skill-document.cjs')

/** Attachments are stored as `/uploads/<file>` addresses of files in web/public/uploads. */
const UPLOAD_URL_RE = /^\/uploads\/([A-Za-z0-9][\w.-]*)(?:[?#].*)?$/
const ROLE_LABELS = { user: 'User', assistant: 'Assistant' }

function parseJson(text, fallback) {
    try {
        return JSON.parse(text)
    } catch {
        return fallback
    }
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

/** `column` of `table` when the table has it, or `fallback` named like it: the database may be from any older version. */
function columnOr(db, table, alias, column, fallback) {
    const exists = db.prepare(`PRAGMA table_info("${table}")`).all().some((row) => row.name === column)
    return exists ? `${alias}."${column}"` : `${fallback} AS "${column}"`
}

/**
 * @param {import('better-sqlite3').Database} db the database before the AI chat tables are dropped
 * @param {{ targetDir: string; uploadsDir: string }} options the backup folder, and web/public/uploads
 * @returns {string | null} a summary line, or null when there was no chat to export
 */
function exportAiChats(db, { targetDir, uploadsDir }) {
    // Chats name their model since the connection merge, and messages hold images since June 2026.
    const chats = db.prepare(`
        SELECT c.id, c.title, ${columnOr(db, 'EditorChatConversation', 'c', 'selectedModelId', 'NULL')}, c.draftContent,
               c.promptSnapshotJson, c.createdAt, c.updatedAt, c.ownerId, u.username, c.novelId, n.title AS novelTitle,
               p.name AS promptName
        FROM "EditorChatConversation" c
        JOIN "User" u ON u.id = c.ownerId
        JOIN "Novel" n ON n.id = c.novelId
        LEFT JOIN "Prompt" p ON p.id = c.promptId
        ORDER BY u.username, c.ownerId, n.title, c.novelId, c.createdAt, c.id
    `).all()
    const readMessages = db.prepare(`
        SELECT m.role, m.content, ${columnOr(db, 'EditorChatMessage', 'm', 'attachmentsJson', "'[]'")}, m.createdAt
        FROM "EditorChatMessage" m WHERE m.conversationId = ? ORDER BY m.createdAt, m.rowid
    `)

    const root = path.join(targetDir, 'ai-chats')
    const userFolders = new Set()
    /** @type {Map<string, { dir: string; novelFolders: Set<string> }>} */
    const users = new Map()
    /** @type {Map<string, { dir: string; files: Set<string> }>} */
    const novels = new Map()
    let exported = 0
    let copied = 0

    for (const chat of chats) {
        const messages = readMessages.all(chat.id)
        const draft = chat.draftContent.trim()
        if (messages.length === 0 && !draft) continue

        let user = users.get(chat.ownerId)
        if (!user) {
            user = { dir: path.join(root, pickName(chat.username, userFolders, 'user')), novelFolders: new Set() }
            users.set(chat.ownerId, user)
        }
        let novel = novels.get(chat.novelId)
        if (!novel) {
            novel = { dir: path.join(user.dir, pickName(chat.novelTitle, user.novelFolders, 'novel')), files: new Set() }
            novels.set(chat.novelId, novel)
            fs.mkdirSync(novel.dir, { recursive: true })
        }

        const title = chat.title?.trim() || 'Untitled chat'
        const snapshotName = parseJson(chat.promptSnapshotJson, null)?.name
        const promptName = typeof snapshotName === 'string' && snapshotName ? snapshotName : chat.promptName
        const lines = [`# ${title}`, '', `- Novel: ${chat.novelTitle}`]
        if (promptName) lines.push(`- Prompt: ${promptName}`)
        if (chat.selectedModelId) lines.push(`- Model: ${chat.selectedModelId}`)
        lines.push(`- Started: ${formatTime(chat.createdAt)}`, `- Updated: ${formatTime(chat.updatedAt)}`)

        for (const message of messages) {
            lines.push('', `## ${ROLE_LABELS[message.role] ?? message.role} · ${formatTime(message.createdAt)}`)
            if (message.content.trim()) lines.push('', message.content.trim())
            const attachments = parseJson(message.attachmentsJson, [])
            for (const url of Array.isArray(attachments) ? attachments : []) {
                if (typeof url !== 'string') continue
                const file = UPLOAD_URL_RE.exec(url)?.[1]
                const source = file ? path.join(uploadsDir, file) : null
                if (source && fs.existsSync(source)) {
                    const target = path.join(novel.dir, 'images', file)
                    if (!fs.existsSync(target)) {
                        fs.mkdirSync(path.dirname(target), { recursive: true })
                        fs.copyFileSync(source, target)
                        copied += 1
                    }
                    lines.push('', `![](images/${file})`)
                } else {
                    // Already gone from the uploads: the address it had.
                    lines.push('', `![](<${url}>)`)
                }
            }
        }
        if (draft) lines.push('', '## Unsent input', '', draft)

        const day = formatTime(chat.createdAt).slice(0, 10)
        const name = pickName(`${day} ${title}`, novel.files, 'chat')
        fs.writeFileSync(path.join(novel.dir, `${name}.md`), `${lines.join('\n')}\n`)
        exported += 1
    }

    if (exported === 0) return null
    const images = copied > 0 ? `, with ${copied} attached image(s),` : ''
    return `AI chats: exported ${exported} chat(s) as Markdown${images} to ${root}.`
}

module.exports = { exportAiChats }
