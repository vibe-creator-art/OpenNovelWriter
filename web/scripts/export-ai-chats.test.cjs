/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/export-ai-chats.cjs: the backup before the migration that removes AI chat writes every chat out as
// Markdown, on a database file built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { REMOVE_AI_CHAT, backup, finish } = require('./data-migration.cjs')
const { MIGRATIONS, insert, migrate, openDatabase, tableNames } = require('../src/lib/server/migration-test-db.cjs')

const BEFORE_REMOVAL = MIGRATIONS[MIGRATIONS.indexOf(REMOVE_AI_CHAT) - 1]

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-ai-chats-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** 2026-09-25 14:mm, local time like the export. */
const at = (minute) => new Date(2026, 8, 25, 14, minute).getTime()

test('the backup before the AI chat removal exports every chat as Markdown, with its images', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    const uploadsDir = path.join(dir, 'uploads')
    fs.mkdirSync(uploadsDir)
    fs.writeFileSync(path.join(uploadsDir, 'cat.png'), 'png')

    const databasePath = path.join(dir, 'dev.db')
    const db = openDatabase(databasePath)
    migrate(db, BEFORE_REMOVAL)
    insert(db, 'User', { id: 'u1', username: 'writer', email: 'writer@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: '药堂/旧事', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Prompt', { id: 'chat', name: '预设-通用聊天', category: 'ai_chat', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Prompt', { id: 'summary', name: '预设-通用场景总结', category: 'scene_action', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Prompt', { id: 'continue', name: '预设-通用续写', category: 'scene_continuation', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'PromptDefault', { id: 'd1', category: 'ai_chat', promptId: 'chat', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'PromptDefault', { id: 'd2', category: 'scene_continuation', promptId: 'continue', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'EditorChatConversation', { id: 'c1', title: '你好', promptId: 'chat', selectedModelId: 'deepseek-v4.1-flash', novelId: 'n1', ownerId: 'u1', createdAt: at(0), updatedAt: at(5) })
    insert(db, 'EditorChatMessage', { id: 'm1', role: 'user', content: '看看这张图', attachmentsJson: JSON.stringify(['/uploads/cat.png', '/uploads/gone.png']), conversationId: 'c1', createdAt: at(1) })
    insert(db, 'EditorChatMessage', { id: 'm2', role: 'assistant', content: '一只猫。\n', sentContent: 'rendered', fullRenderedContent: 'rendered', conversationId: 'c1', createdAt: at(2) })
    // The same title on the same day, with only unsent input; and a chat with nothing in it.
    insert(db, 'EditorChatConversation', { id: 'c2', title: '你好', draftContent: '还没发出去的话', novelId: 'n1', ownerId: 'u1', createdAt: at(10), updatedAt: at(10) })
    insert(db, 'EditorChatConversation', { id: 'c3', novelId: 'n1', ownerId: 'u1', createdAt: at(20), updatedAt: at(20) })
    db.close()

    const result = await backup({ databasePath, dataDir, backupDir: path.join(dir, 'backup'), uploadsDir })
    const chatsDir = path.join(result.target, 'ai-chats')
    assert.deepEqual(result.summaries, [`AI chats: exported 2 chat(s) as Markdown, with 1 attached image(s), to ${chatsDir}.`])
    const novelDir = path.join(chatsDir, 'writer', '药堂-旧事')
    assert.deepEqual(fs.readdirSync(novelDir).sort(), ['2026-09-25-你好-2.md', '2026-09-25-你好.md', 'images'])
    assert.equal(fs.readFileSync(path.join(novelDir, 'images', 'cat.png'), 'utf8'), 'png')
    assert.equal(fs.readFileSync(path.join(novelDir, '2026-09-25-你好.md'), 'utf8'), [
        '# 你好',
        '',
        '- Novel: 药堂/旧事',
        '- Prompt: 预设-通用聊天',
        '- Model: deepseek-v4.1-flash',
        '- Started: 2026-09-25 14:00',
        '- Updated: 2026-09-25 14:05',
        '',
        '## User · 2026-09-25 14:01',
        '',
        '看看这张图',
        '',
        '![](images/cat.png)',
        '',
        '![](</uploads/gone.png>)',
        '',
        '## Assistant · 2026-09-25 14:02',
        '',
        '一只猫。',
        '',
    ].join('\n'))
    assert.equal(fs.readFileSync(path.join(novelDir, '2026-09-25-你好-2.md'), 'utf8'), [
        '# 你好',
        '',
        '- Novel: 药堂/旧事',
        '- Started: 2026-09-25 14:10',
        '- Updated: 2026-09-25 14:10',
        '',
        '## Unsent input',
        '',
        '还没发出去的话',
        '',
    ].join('\n'))

    // Then the migration drops the chats with the AI chat and scene operation prompts; nothing is left to finish.
    const migrated = openDatabase(databasePath)
    migrate(migrated)
    assert.ok(!tableNames(migrated).some((table) => table.startsWith('EditorChat')))
    assert.deepEqual(migrated.prepare('SELECT id FROM "Prompt"').all(), [{ id: 'continue' }])
    assert.deepEqual(migrated.prepare('SELECT id FROM "PromptDefault"').all(), [{ id: 'd2' }])
    assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), [])
    migrated.close()
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
    assert.equal(await backup({ databasePath, dataDir, backupDir: path.join(dir, 'backup'), uploadsDir }), null)
})

test('a database from before chat images and the connection merge has its chats exported too', async (t) => {
    const dir = tempDir(t)
    const databasePath = path.join(dir, 'dev.db')
    const db = openDatabase(databasePath)
    migrate(db, '20260428143000_add_editor_chat_message_usage')
    insert(db, 'User', { id: 'u1', username: 'writer', email: 'writer@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'EditorChatConversation', { id: 'c1', title: 'Hi', selectedGroupId: 'g1', novelId: 'n1', ownerId: 'u1', createdAt: at(0), updatedAt: at(1) })
    insert(db, 'EditorChatMessage', { id: 'm1', role: 'user', content: 'hello', conversationId: 'c1', createdAt: at(1) })
    db.close()

    const result = await backup({ databasePath, dataDir: path.join(dir, 'data'), backupDir: path.join(dir, 'backup'), uploadsDir: path.join(dir, 'uploads') })
    assert.deepEqual(result.summaries, [`AI chats: exported 1 chat(s) as Markdown to ${path.join(result.target, 'ai-chats')}.`])
    assert.equal(fs.readFileSync(path.join(result.target, 'ai-chats', 'writer', 'Novel', '2026-09-25-Hi.md'), 'utf8'), [
        '# Hi',
        '',
        '- Novel: Novel',
        '- Started: 2026-09-25 14:00',
        '- Updated: 2026-09-25 14:01',
        '',
        '## User · 2026-09-25 14:01',
        '',
        'hello',
        '',
    ].join('\n'))
})

test('a backup with no chat to keep exports nothing', async (t) => {
    const dir = tempDir(t)
    const databasePath = path.join(dir, 'dev.db')
    const db = openDatabase(databasePath)
    migrate(db, BEFORE_REMOVAL)
    insert(db, 'User', { id: 'u1', username: 'writer', email: 'writer@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'EditorChatConversation', { id: 'c1', novelId: 'n1', ownerId: 'u1', createdAt: at(0), updatedAt: at(0) })
    db.close()

    const result = await backup({ databasePath, dataDir: path.join(dir, 'data'), backupDir: path.join(dir, 'backup'), uploadsDir: path.join(dir, 'uploads') })
    assert.deepEqual(result.summaries, [])
    assert.ok(fs.existsSync(path.join(result.target, 'dev.db')))
    assert.ok(!fs.existsSync(path.join(result.target, 'ai-chats')))
})
