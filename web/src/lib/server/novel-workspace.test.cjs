/* eslint-disable @typescript-eslint/no-require-imports */
// The workspace sync that runs when the bookshelf or an Agent session opens (ensureNovelWorkspace), against a
// SQLite database built from the real migrations and a temporary data folder: what it does to chapters/ and
// terms/, whose files are otherwise written one at a time as chapters and terms are saved. Needs the
// generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, test } = require('node:test')
const { jiti } = require('./agent/tools/test-harness.cjs')
const { migrate, openDatabase } = require('./migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('./prisma-sqlite.cjs')

const OWNER = 'owner'
const NOVEL = 'novel'
const LONG_NOVEL = 'long-novel'
const CHAPTER_FILES = ['c1.md', 'c2.md', 'c3.md', 'c4.md', 'c5.md']
const TERM_FILES = ['南云乡.md', '洛海瑶.md', '锈剑.md']
const LONG_AGO = new Date('2020-01-01T00:00:00Z')

let folder
let prisma
let workspace

function termState(overrides = {}) {
    return JSON.stringify({ entries: [
        { id: 't1', title: '洛海瑶', categoryId: 'characters', description: '草药堂的学徒。' },
        { id: 't2', title: '锈剑', categoryId: 'items', description: '魏无极的残魂寄居其中。' },
        { id: 't3', title: '南云乡', categoryId: 'locations', ...overrides.t3 },
        { id: 't4', title: '旧稿', categoryId: 'lore', archived: true },
    ] })
}

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-novel-workspace-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    // The workspace module reads its client and its data folder from here when it is first loaded.
    globalThis.prisma = prisma
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(folder, 'data')

    await prisma.user.create({ data: { id: OWNER, username: OWNER, email: 'owner@example.com', password: 'x' } })
    await prisma.novel.create({ data: { id: NOVEL, title: '剑起星河', ownerId: OWNER } })
    await prisma.chapter.createMany({
        data: [1, 2, 3, 4, 5].map((number) => ({
            id: `c${number}`,
            novelId: NOVEL,
            title: `第 ${number} 章`,
            order: number - 1,
            summary: `第 ${number} 章的摘要。`,
            content: `<p>第 ${number} 章的正文。</p>`,
        })),
    })
    await prisma.novelTermState.create({ data: { novelId: NOVEL, stateJson: termState() } })

    workspace = jiti('@/lib/server/novel-workspace')
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

function chaptersFolder(novelId = NOVEL) {
    return path.join(workspace.getNovelWorkspacePath(OWNER, novelId), 'chapters')
}

function termsFolder() {
    return workspace.getNovelWorkspaceTermsPath(OWNER, NOVEL)
}

function names(directory) {
    return fs.readdirSync(directory).sort()
}

/** Date a file long ago, so a later write of it shows. */
function backdate(file) {
    fs.utimesSync(file, LONG_AGO, LONG_AGO)
}

function assertNotWrittenAgain(file) {
    assert.equal(fs.statSync(file).mtimeMs, LONG_AGO.getTime(), path.basename(file))
}

function plant(file) {
    fs.writeFileSync(file, '# left over\n')
    fs.chmodSync(file, 0o444)
}

test('the first sync writes a read-only file per chapter and per active term', async () => {
    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    assert.deepEqual(names(chaptersFolder()), CHAPTER_FILES)
    assert.deepEqual(names(termsFolder()), TERM_FILES)
    assert.match(fs.readFileSync(path.join(chaptersFolder(), 'c3.md'), 'utf8'), /<!-- chapter_id: c3 -->\n# 第 3 章\n[\s\S]*第 3 章的摘要。[\s\S]*第 3 章的正文。/)
    assert.match(fs.readFileSync(path.join(termsFolder(), '锈剑.md'), 'utf8'), /魏无极的残魂寄居其中。/)
    for (const file of [path.join(chaptersFolder(), 'c1.md'), path.join(termsFolder(), '洛海瑶.md')]) {
        assert.equal(fs.statSync(file).mode & 0o777, 0o444, file)
    }
})

test('a chapters folder that was removed is completed by the next save, and by the next sync', async () => {
    fs.rmSync(chaptersFolder(), { recursive: true, force: true })
    await workspace.syncNovelWorkspaceChapter(OWNER, NOVEL, 'c2')
    assert.deepEqual(names(chaptersFolder()), CHAPTER_FILES)

    fs.rmSync(path.join(chaptersFolder(), 'c5.md'), { force: true })
    backdate(path.join(chaptersFolder(), 'c2.md'))
    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    assert.deepEqual(names(chaptersFolder()), CHAPTER_FILES)
    assert.match(fs.readFileSync(path.join(chaptersFolder(), 'c5.md'), 'utf8'), /第 5 章的正文。/)
    assert.equal(fs.statSync(path.join(chaptersFolder(), 'c5.md')).mode & 0o777, 0o444)
    assertNotWrittenAgain(path.join(chaptersFolder(), 'c2.md'))
})

test('a sync of a complete workspace writes no chapter or term file again', async () => {
    const files = [...CHAPTER_FILES.map((name) => path.join(chaptersFolder(), name)), ...TERM_FILES.map((name) => path.join(termsFolder(), name))]
    files.forEach(backdate)

    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    files.forEach(assertNotWrittenAgain)
})

test('term files that went missing are written again', async () => {
    fs.rmSync(path.join(termsFolder(), '锈剑.md'), { force: true })
    fs.rmSync(path.join(termsFolder(), '南云乡.md'), { force: true })
    backdate(path.join(termsFolder(), '洛海瑶.md'))

    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    assert.deepEqual(names(termsFolder()), TERM_FILES)
    assert.match(fs.readFileSync(path.join(termsFolder(), '锈剑.md'), 'utf8'), /<!-- term_id: t2/)
    assertNotWrittenAgain(path.join(termsFolder(), '洛海瑶.md'))
})

test('files of chapters and terms that are gone are removed, anything that is not Markdown stays', async () => {
    plant(path.join(chaptersFolder(), 'gone.md'))
    plant(path.join(termsFolder(), '已删.md'))
    fs.writeFileSync(path.join(chaptersFolder(), 'notes.txt'), 'mine')
    // Gone from the database without their files being removed.
    await prisma.chapter.delete({ where: { id: 'c5' } })
    await prisma.novelTermState.update({ where: { novelId: NOVEL }, data: { stateJson: termState({ t3: { archived: true } }) } })

    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    assert.deepEqual(names(chaptersFolder()), ['c1.md', 'c2.md', 'c3.md', 'c4.md', 'notes.txt'])
    assert.deepEqual(names(termsFolder()), ['洛海瑶.md', '锈剑.md'])
    assert.doesNotMatch(fs.readFileSync(path.join(workspace.getNovelWorkspacePath(OWNER, NOVEL), 'chapters.md'), 'utf8'), /c5/)
})

test('the top level holds the outline, the chapter list and the snippet index, and no other Markdown file', async () => {
    const root = workspace.getNovelWorkspacePath(OWNER, NOVEL)
    plant(path.join(root, 'left-over.md'))
    fs.writeFileSync(path.join(root, 'notes.txt'), 'mine')

    await workspace.ensureNovelWorkspace(OWNER, NOVEL)

    const files = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
    assert.deepEqual(files, ['chapters.md', 'notes.txt', 'outline.md', 'snippets.md'])
    assert.match(fs.readFileSync(path.join(root, 'chapters.md'), 'utf8'), /<!-- c1 -->/)
})

test('a long novel gets every chapter file, whatever is missing', async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `long-${String(index + 1).padStart(3, '0')}`)
    await prisma.novel.create({ data: { id: LONG_NOVEL, title: '长篇', ownerId: OWNER } })
    await prisma.chapter.createMany({
        data: ids.map((id, index) => ({ id, novelId: LONG_NOVEL, title: `第 ${index + 1} 章`, order: index, content: `<p>${id} 的正文。</p>` })),
    })
    const expected = ids.map((id) => `${id.slice(-6)}.md`)

    await workspace.ensureNovelWorkspace(OWNER, LONG_NOVEL)
    assert.deepEqual(names(chaptersFolder(LONG_NOVEL)), expected)

    // All but two are lost, as on a real workspace of 147 chapters that held 2 files.
    for (const name of expected.slice(2)) fs.rmSync(path.join(chaptersFolder(LONG_NOVEL), name), { force: true })
    await workspace.ensureNovelWorkspace(OWNER, LONG_NOVEL)
    assert.deepEqual(names(chaptersFolder(LONG_NOVEL)), expected)
    assert.match(fs.readFileSync(path.join(chaptersFolder(LONG_NOVEL), 'ng-250.md'), 'utf8'), /long-250 的正文。/)

    // The other novel's files are its own.
    assert.deepEqual(names(chaptersFolder()).filter((name) => name.startsWith('long-')), [])
})

test('files are named by short ids: old names go, and only chapters whose ids end alike get longer ones', async () => {
    const novelId = 'short-ids'
    const id = (ending) => `cmqwng5xq001xbl970${ending}`
    const first = id('sk9b7cr5')
    const second = id('x1aaaaaa')
    const third = id('x2aaaaaa')
    const snippetId = id('00snip01')
    const termId = '0f8fad5b-d9cb-469f-a165-70867728950e'
    await prisma.novel.create({ data: { id: novelId, title: '短名', ownerId: OWNER } })
    await prisma.chapter.createMany({ data: [first, second].map((chapterId, order) => ({ id: chapterId, novelId, title: `第 ${order + 1} 章`, order, content: '<p>正文。</p>' })) })
    await prisma.outline.create({ data: { novelId, type: 'CHAPTER', chapterId: second, content: '章纲。' } })
    await prisma.snippet.create({ data: { id: snippetId, novelId, title: '笔记', content: '内容。' } })
    await prisma.novelTermState.create({ data: { novelId, stateJson: JSON.stringify({ entries: [{ id: termId, title: '锈剑', categoryId: 'items' }] }) } })

    // What the version before short ids left.
    const root = workspace.getNovelWorkspacePath(OWNER, novelId)
    const outlines = path.join(root, 'DetailedOutline', 'chapters')
    const snippets = path.join(root, 'snippets')
    for (const [directory, name] of [[chaptersFolder(novelId), first], [outlines, second], [snippets, snippetId]]) {
        fs.mkdirSync(directory, { recursive: true })
        plant(path.join(directory, `${name}.md`))
    }
    await workspace.ensureNovelWorkspace(OWNER, novelId)

    const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')
    assert.deepEqual(names(chaptersFolder(novelId)), ['9b7cr5.md', 'aaaaaa.md'])
    assert.deepEqual(names(outlines), ['aaaaaa.md'])
    assert.deepEqual(names(snippets), ['snip01.md'])
    assert.match(read('chapters', '9b7cr5.md'), /<!-- chapter_id: 9b7cr5 -->/)
    assert.match(read('DetailedOutline', 'chapters', 'aaaaaa.md'), /-->\n\n<!-- chapter_id: aaaaaa -->\n# /)
    assert.match(read('snippets', 'snip01.md'), /<!-- snippet_id: snip01 -->/)
    assert.match(read('terms', '锈剑.md'), /<!-- term_id: 28950e -->/)
    assert.match(read('chapters.md'), /<!-- aaaaaa -->/)

    // index.md reads which chapters have an outline from the file names.
    const indexPath = path.join(folder, 'index.md')
    await jiti('@/lib/server/agent-workspace-index').writeAgentWorkspaceIndex({ ownerId: OWNER, novelId, filePath: indexPath })
    assert.match(fs.readFileSync(indexPath, 'utf8'), /1 chapter outline \(chapter 2\)/)

    // A new chapter whose id ends like the second one's: both get one character more, the first is left alone.
    backdate(path.join(chaptersFolder(novelId), '9b7cr5.md'))
    await prisma.chapter.create({ data: { id: third, novelId, title: '第 3 章', order: 2, content: '<p>新的一章。</p>' } })
    await workspace.syncNovelWorkspaceChapter(OWNER, novelId, third)
    assert.deepEqual(names(chaptersFolder(novelId)), ['1aaaaaa.md', '2aaaaaa.md', '9b7cr5.md'])
    assert.match(read('chapters', '1aaaaaa.md'), /<!-- chapter_id: 1aaaaaa -->\n# 第 2 章/)
    assertNotWrittenAgain(path.join(chaptersFolder(novelId), '9b7cr5.md'))

    // Deleted again: the second one's short name comes back.
    await prisma.chapter.delete({ where: { id: third } })
    await workspace.syncNovelWorkspaceChapterFiles(OWNER, novelId)
    assert.deepEqual(names(chaptersFolder(novelId)), ['9b7cr5.md', 'aaaaaa.md'])

    // Saving one snippet leaves the others alone; a deleted one's file goes with the next sync.
    const other = id('00snip02')
    await prisma.snippet.create({ data: { id: other, novelId, title: '另一条', content: '内容。' } })
    backdate(path.join(snippets, 'snip01.md'))
    await workspace.syncNovelWorkspaceSnippet(OWNER, novelId, other)
    assert.deepEqual(names(snippets), ['snip01.md', 'snip02.md'])
    assertNotWrittenAgain(path.join(snippets, 'snip01.md'))
    await prisma.snippet.delete({ where: { id: snippetId } })
    await workspace.syncNovelWorkspaceSnippets(OWNER, novelId)
    assert.deepEqual(names(snippets), ['snip02.md'])
})
