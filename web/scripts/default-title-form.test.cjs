/* eslint-disable @typescript-eslint/no-require-imports */
// Migration 20261212130000_default_title_form and its finish step (scripts/default-title-form.cjs), on databases
// built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { finish } = require('./data-migration.cjs')
const { finishDefaultTitleForm } = require('./default-title-form.cjs')
const { finishSceneRemoval } = require('./remove-scenes.cjs')
const { dump, insert, migrate, openDatabase, tableNames } = require('../src/lib/server/migration-test-db.cjs')

const BEFORE = '20261212120000_remove_scenes'
const TABLE = '_DefaultTitleNovels'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-default-titles-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** Old-form titles and what the migration makes of them; null stands for "stays as it is". */
const CHAPTER_TITLES = [
    ['章 3', '第 3 章'],
    ['章12', '第 12 章'],
    ['章  147', '第 147 章'],
    ['章　7', '第 7 章'],
    ['章\t 8', '第 8 章'],
    ['章 007', '第 007 章'],
    ['章', null],
    ['章 ', null],
    ['章节', null],
    ['章 3a', null],
    ['章 3 ', null],
    ['章 三', null],
    ['章 １', null],
    [' 章 9', null],
    ['第 4 章', null],
    ['Chapter 5', null],
    ['回信', null],
    ['三章 3', null],
]
const ACT_TITLES = [
    ['卷 2', null],
    ['卷3', null],
    ['卷　4', null],
    ['卷', '卷'],
    ['卷二', '卷二'],
    ['卷 2 暗流', '卷 2 暗流'],
    ['第 3 卷', '第 3 卷'],
    ['Act 4', 'Act 4'],
    ['暗流', '暗流'],
    [null, null],
]

/**
 * Two users. Novel n1 (u1) holds every title of the two lists; n2 (u2) has two old-form chapters and one of its
 * own name; n3 (u1) has none to rename.
 */
function buildDatabase(file = ':memory:') {
    const db = migrate(openDatabase(file), BEFORE)
    for (const id of ['u1', 'u2']) insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: 'One', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Novel', { id: 'n2', title: 'Two', ownerId: 'u2', updatedAt: 1 })
    insert(db, 'Novel', { id: 'n3', title: 'Three', ownerId: 'u1', updatedAt: 1 })
    CHAPTER_TITLES.forEach(([title], index) => {
        insert(db, 'Chapter', { id: `c${index}`, title, order: index, novelId: 'n1', content: `<p>${index}</p>`, summary: `s${index}`, wordCount: 1, updatedAt: 5 })
    })
    ACT_TITLES.forEach(([title], index) => insert(db, 'Act', { id: `a${index}`, number: index + 1, title, summary: `act ${index}`, novelId: 'n1', updatedAt: 5 }))
    insert(db, 'Chapter', { id: 'd1', title: '章 1', order: 0, novelId: 'n2', updatedAt: 5 })
    insert(db, 'Chapter', { id: 'd2', title: '夜雨', order: 1, novelId: 'n2', updatedAt: 5 })
    insert(db, 'Chapter', { id: 'd3', title: '章 3', order: 2, novelId: 'n2', updatedAt: 5 })
    insert(db, 'Chapter', { id: 'e1', title: '第 1 章', order: 0, novelId: 'n3', updatedAt: 5 })
    insert(db, 'Act', { id: 'b1', number: 1, title: '卷 1', novelId: 'n2', updatedAt: 5 })
    return db
}

/** The workspace of a novel the way novel-workspace.ts leaves it: read-only projection files. */
function addWorkspace(dataDir, ownerId, novelId, chapterIds) {
    const root = path.join(dataDir, 'agent', 'novels', ownerId, novelId)
    const write = (relative, content) => {
        const file = path.join(root, relative)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, content)
        fs.chmodSync(file, 0o444)
    }
    write('outline.md', '# outline\n')
    write('index.md', '# index\n')
    write(path.join('terms', '林晚.md'), '# 林晚\n')
    for (const id of chapterIds) write(path.join('chapters', `${id}.md`), `# 章 ${id}\n`)
    return root
}

/** Every file under a folder, relative to it. */
function filesOf(root) {
    const files = []
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const absolute = path.join(directory, entry.name)
            if (entry.isDirectory()) visit(absolute)
            else files.push(path.relative(root, absolute).split(path.sep).join('/'))
        }
    }
    if (fs.existsSync(root)) visit(root)
    return files.sort()
}

const marked = (db) => db.prepare(`SELECT "novelId", "chapters" FROM "${TABLE}" ORDER BY "novelId"`).all()

test('the migration rewrites the old default titles and nothing else', () => {
    const db = buildDatabase()
    const before = dump(db)
    migrate(db, '20261212130000_default_title_form')

    const chapterTitle = db.prepare('SELECT "title" FROM "Chapter" WHERE "id" = ?')
    CHAPTER_TITLES.forEach(([old, expected], index) => {
        assert.equal(chapterTitle.get(`c${index}`).title, expected ?? old, JSON.stringify(old))
    })
    const actTitle = db.prepare('SELECT "title" FROM "Act" WHERE "id" = ?')
    ACT_TITLES.forEach(([old, expected], index) => {
        assert.equal(actTitle.get(`a${index}`).title, expected, JSON.stringify(old))
    })
    assert.equal(chapterTitle.get('d1').title, '第 1 章')
    assert.equal(chapterTitle.get('d2').title, '夜雨')
    assert.equal(chapterTitle.get('d3').title, '第 3 章')
    assert.equal(chapterTitle.get('e1').title, '第 1 章')
    assert.equal(actTitle.get('b1').title, null)

    // The novels that had chapters to rename, with how many; the working table is gone.
    assert.deepEqual(marked(db), [{ novelId: 'n1', chapters: 6 }, { novelId: 'n2', chapters: 2 }])
    assert.ok(!tableNames(db).includes('_default_title_chapter'))

    // Titles apart, every row of every table is as it was.
    const after = dump(db)
    delete after[TABLE]
    const withoutTitles = (tables) => ({
        ...tables,
        Chapter: tables.Chapter.map((row) => ({ ...row, title: null })),
        Act: tables.Act.map((row) => ({ ...row, title: null })),
    })
    assert.deepEqual(withoutTitles(after), withoutTitles(before))
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('the finish step removes the chapter files of the renamed novels, once', (t) => {
    const dataDir = tempDir(t)
    const db = migrate(buildDatabase())
    const n1 = addWorkspace(dataDir, 'u1', 'n1', ['c0', 'c1', 'c16'])
    const n2 = addWorkspace(dataDir, 'u2', 'n2', ['d1', 'd2'])
    const n3 = addWorkspace(dataDir, 'u1', 'n3', ['e1'])
    const rows = dump(db)
    delete rows[TABLE]

    assert.equal(
        finishDefaultTitleForm(db, dataDir),
        'Default titles: 8 chapter(s) titled "章 N" are now "第 N 章"; cleared the Agent\'s chapter files of 2 novel(s), which are written again when the novel opens.',
    )
    // The chapters folder goes whole, renamed chapter or not: the app only writes a novel's chapter files when none is there.
    assert.deepEqual(filesOf(n1), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.deepEqual(filesOf(n2), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.deepEqual(filesOf(n3), ['chapters/e1.md', 'index.md', 'outline.md', 'terms/林晚.md'])
    assert.ok(!tableNames(db).includes(TABLE))
    assert.deepEqual(dump(db), rows)

    // Chapter files written since then stay: the step is done.
    fs.mkdirSync(path.join(n1, 'chapters'))
    fs.writeFileSync(path.join(n1, 'chapters', 'c0.md'), '# 第 3 章\n')
    assert.equal(finishDefaultTitleForm(db, dataDir), null)
    assert.deepEqual(filesOf(n1), ['chapters/c0.md', 'index.md', 'outline.md', 'terms/林晚.md'])
})

test('renamed chapters without workspace files are reported without the files', (t) => {
    const dataDir = tempDir(t)
    const db = migrate(buildDatabase())
    assert.equal(finishDefaultTitleForm(db, dataDir), 'Default titles: 8 chapter(s) titled "章 N" are now "第 N 章".')
    assert.ok(!tableNames(db).includes(TABLE))
    assert.ok(!fs.existsSync(path.join(dataDir, 'agent')))
})

test('a novel deleted after the migration is counted and has nothing to remove', (t) => {
    const dataDir = tempDir(t)
    const db = migrate(buildDatabase())
    const n1 = addWorkspace(dataDir, 'u1', 'n1', ['c0'])
    db.prepare('DELETE FROM "Novel" WHERE "id" = ?').run('n2')
    assert.match(finishDefaultTitleForm(db, dataDir), /^Default titles: 8 chapter\(s\).*chapter files of 1 novel\(s\)/)
    assert.deepEqual(filesOf(n1), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.ok(!tableNames(db).includes(TABLE))
})

test('a folder that cannot be removed stays listed and is tried again', (t) => {
    const dataDir = tempDir(t)
    const db = migrate(buildDatabase())
    const n1 = addWorkspace(dataDir, 'u1', 'n1', ['c0'])
    const n2 = addWorkspace(dataDir, 'u2', 'n2', ['d1'])
    const removeFolder = (directory) => {
        if (directory.startsWith(n1)) throw new Error('busy')
        fs.rmSync(directory, { recursive: true, force: true })
    }

    const summary = finishDefaultTitleForm(db, dataDir, { removeFolder })
    assert.deepEqual(summary.split('\n'), [
        'Default titles: 2 chapter(s) titled "章 N" are now "第 N 章"; cleared the Agent\'s chapter files of 1 novel(s), which are written again when the novel opens.',
        `Default titles: could not remove these folders of chapter files, which still show the old titles to the Agent; they are tried again at the next start: ${path.join(n1, 'chapters')} (busy).`,
    ])
    assert.deepEqual(filesOf(n1), ['chapters/c0.md', 'index.md', 'outline.md', 'terms/林晚.md'])
    assert.deepEqual(filesOf(n2), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.deepEqual(marked(db), [{ novelId: 'n1', chapters: 6 }])

    assert.equal(
        finishDefaultTitleForm(db, dataDir),
        'Default titles: 6 chapter(s) titled "章 N" are now "第 N 章"; cleared the Agent\'s chapter files of 1 novel(s), which are written again when the novel opens.',
    )
    assert.deepEqual(filesOf(n1), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.ok(!tableNames(db).includes(TABLE))
})

/**
 * A database file at the scene removal with that migration's own launcher step done, as on an install that
 * updates from the release before this one. Returns the open database.
 */
async function databaseBeforeUpdate(dir, dataDir, fill) {
    const databasePath = path.join(dir, 'dev.db')
    const db = migrate(openDatabase(databasePath), BEFORE)
    fill(db)
    // That release's launcher step: finish itself now waits for the migrations after it.
    finishSceneRemoval(db, dataDir)
    db.close()
    return { databasePath, db: openDatabase(databasePath) }
}

test('a database with no old default title: the migration changes nothing and the launcher step only tidies up', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    const { databasePath, db } = await databaseBeforeUpdate(dir, dataDir, (fresh) => {
        insert(fresh, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
        insert(fresh, 'Novel', { id: 'n1', title: 'One', ownerId: 'u1', updatedAt: 1 })
        insert(fresh, 'Chapter', { id: 'c1', title: '第 1 章', order: 0, novelId: 'n1', updatedAt: 5 })
        insert(fresh, 'Chapter', { id: 'c2', title: 'Chapter 2', order: 1, novelId: 'n1', updatedAt: 5 })
        insert(fresh, 'Act', { id: 'a1', number: 1, title: '暗流', novelId: 'n1', updatedAt: 5 })
    })
    const root = addWorkspace(dataDir, 'u1', 'n1', ['c1', 'c2'])
    const before = dump(db)
    migrate(db)
    assert.deepEqual(marked(db), [])
    db.close()

    assert.deepEqual(await finish({ databasePath, dataDir }), [])
    const after = openDatabase(databasePath)
    t.after(() => after.close())
    // Later migrations add a column to Novel, with its default, drop another, and add a table.
    const novels = before.Novel.map((novel) => ({ ...novel, retrievalAutoEmbedding: 1 }))
    novels.forEach((novel) => delete novel.agentShowReasoning)
    assert.deepEqual(dump(after), { ...before, Novel: novels, ExternalWorkspace: [] })
    assert.deepEqual(filesOf(root), ['chapters/c1.md', 'chapters/c2.md', 'index.md', 'outline.md', 'terms/林晚.md'])
})

test('the launcher step reports the renamed chapters on the first start only', async (t) => {
    const dir = tempDir(t)
    const dataDir = path.join(dir, 'data')
    const { databasePath, db } = await databaseBeforeUpdate(dir, dataDir, (fresh) => {
        const filled = buildDatabase()
        for (const table of ['User', 'Novel', 'Chapter', 'Act']) {
            for (const row of filled.prepare(`SELECT * FROM "${table}"`).all()) insert(fresh, table, row)
        }
        filled.close()
    })
    const n2 = addWorkspace(dataDir, 'u2', 'n2', ['d1', 'd2', 'd3'])
    migrate(db).close()

    assert.deepEqual(await finish({ databasePath, dataDir }), [
        'Default titles: 8 chapter(s) titled "章 N" are now "第 N 章"; cleared the Agent\'s chapter files of 1 novel(s), which are written again when the novel opens.',
    ])
    assert.deepEqual(filesOf(n2), ['index.md', 'outline.md', 'terms/林晚.md'])
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
})

test('an update across the scene removal too: that step clears the workspace files first', async (t) => {
    const dir = tempDir(t)
    const databasePath = path.join(dir, 'dev.db')
    const dataDir = path.join(dir, 'data')
    migrate(buildDatabase(databasePath)).close()
    const n2 = addWorkspace(dataDir, 'u2', 'n2', ['d1', 'd2', 'd3'])

    assert.deepEqual(await finish({ databasePath, dataDir }), [
        'Scene removal: cleared the Agent workspace files of 1 novel(s), which are written again when the novel opens.',
        'Default titles: 8 chapter(s) titled "章 N" are now "第 N 章".',
    ])
    assert.deepEqual(filesOf(n2), [])
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
})
