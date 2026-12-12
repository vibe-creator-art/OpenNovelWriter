// The materials folder the Agent reads: one file per reader page with a numbered header, a page
// list per material stamped with its layout, a top-level list of the materials in the novel's
// language, and a sync that builds a material's folder once and afterwards reads and writes nothing
// unless the list changed.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { MaterialFormat, MaterialPageInfo } from '@/lib/materials'
import { measureMaterial } from './material-stats'
import { analyzeMaterial } from './material-text'
import {
    buildMaterialFolderIndex,
    buildMaterialPageFile,
    buildMaterialsIndexMarkdown,
    MATERIAL_PROJECTION_LAYOUT,
    MATERIAL_READ_WHOLE_MAX_CHARS,
    MATERIAL_READ_WHOLE_MAX_PAGES,
    materialFolderStamp,
    materialMentionInstruction,
    materialPageFileName,
    syncMaterialsProjection,
} from './material-projection'

const paragraph = (sentence: string, lines: number) => `　　${sentence.repeat(8)}\n`.repeat(lines)
/** A novel of three chapters, the last one long enough to be cut into parts. */
const NOVEL = [
    '第一卷 风起\n',
    `第一章 初入京城\n${paragraph('他走过长街，看见了城门上的旗。', 20)}`,
    `第二章 夜雨\n${paragraph('雨下了一整夜，屋檐滴水不停。', 20)}`,
    `第三章 议会改革\n${paragraph('议员们争论到深夜，谁也不肯让步。', 140)}`,
].join('')

const page = (fields: Partial<MaterialPageInfo>): MaterialPageInfo => ({ index: 0, title: '', part: 1, partCount: 1, start: 0, end: 0, ...fields })

async function temporaryFolder(t: TestContext): Promise<string> {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-material-projection-'))
    t.after(() => fs.rm(folder, { recursive: true, force: true }))
    return folder
}

/** Every file under `folder`, as paths relative to it. */
async function listFiles(folder: string): Promise<string[]> {
    const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
    return entries.filter((entry) => entry.isFile())
        .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
        .sort()
}

/** A sync over materials held in memory, counting the texts it reads and the files it writes through `writeFile`. */
function projection(directory: string, texts: Map<string, string>) {
    const loads: string[] = []
    const writes: string[] = []
    return {
        loads,
        writes,
        sync: (materials: Array<{ id: string; name: string; note?: string; format?: MaterialFormat }>, language: string | null = 'zh') => syncMaterialsProjection({
            directory,
            language,
            materials: materials.map((material) => ({ note: '', format: 'text', ...material })),
            loadContent: async (id) => {
                loads.push(id)
                return texts.get(id) ?? null
            },
            writeFile: async (filePath, content) => {
                writes.push(path.relative(directory, filePath))
                await fs.mkdir(path.dirname(filePath), { recursive: true })
                await fs.rm(filePath, { force: true })
                await fs.writeFile(filePath, content, { mode: 0o444 })
            },
        }),
    }
}

let nextId = 0
/** Material stats are kept per id for the whole process: each test uses ids of its own. */
const freshId = (label: string) => `${label}-${++nextId}-${Date.now().toString(36)}`

test('a page file starts with its number, the page count, its title and part, then the text as stored', () => {
    const content = '第三章 议会改革\n正文第一行\n'
    const titled = buildMaterialPageFile(content, page({ index: 12, title: '第三章 议会改革', part: 2, partCount: 3, start: 0, end: content.length }), 986)
    assert.equal(titled, `<!-- 13/986 · 第三章 议会改革 (2/3) -->\n\n${content}`)

    // A title cannot close the comment, and a text that does not end a line gets one line break.
    const dashed = buildMaterialPageFile('A -- B\nText', page({ title: 'A -- B --> C ---', start: 0, end: 11 }), 5)
    assert.equal(dashed, '<!-- 1/5 · A — B —> C — -->\n\nA -- B\nText\n')
    assert.equal(dashed.indexOf('-->'), dashed.indexOf('\n') - 3)

    const untitled = buildMaterialPageFile('前言之前的几句话。', page({ index: 1, start: 2, end: 9 }), 2)
    assert.equal(untitled, '<!-- 2/2 -->\n\n之前的几句话。\n')
    assert.ok(!untitled.endsWith('\n\n'))
})

test('page files are numbered from 0001, wider only when there are more pages than four digits hold', () => {
    assert.deepEqual([0, 4].map((index) => materialPageFileName(index, 5)), ['0001.md', '0005.md'])
    assert.deepEqual([0, 9998, 11_999].map((index) => materialPageFileName(index, 12_000)), ['00001.md', '09999.md', '12000.md'])
    assert.equal(materialPageFileName(9998, 9999), '9999.md')
})

test('a material\'s index lists each page by title and part, or an untitled page by its first words', () => {
    const titled = '# 第一卷 风起 · 第一章 初入京城\n正文。\n'
    const untitled = [
        '　　  \n',
        '\n　　\n　　一八三二年的春天，伦敦的雾比往年更浓，街上的行人都裹紧了大衣。\n第二行\n',
        '短的一行\n后面的行\n',
        '  first   words\tof a   line  \n',
        `a${'😀'.repeat(15)}\n`,
        `${'　'.repeat(2000)}x\n`,
        '　\n  \n',
    ]
    let content = titled
    const pages: MaterialPageInfo[] = [
        page({ index: 0, title: '第一卷 风起 · 第一章 初入京城', start: 0, end: titled.length }),
        page({ index: 1, title: '第三章\n议会改革', part: 1, partCount: 3, start: titled.length, end: titled.length }),
    ]
    for (const text of untitled) {
        pages.push(page({ index: pages.length, start: content.length, end: content.length + text.length }))
        content += text
    }
    const index = buildMaterialFolderIndex('mat-1', content, pages)
    assert.equal(index, [
        `<!-- material_id: mat-1 · layout: ${MATERIAL_PROJECTION_LAYOUT} -->`,
        '<!-- file · title (part/parts) · a page without a title shows its first words in quotes -->',
        '',
        '0001.md 第一卷 风起 · 第一章 初入京城',
        '0002.md 第三章 议会改革 (1/3)',
        '0003.md',
        '0004.md "一八三二年的春天，伦敦的雾比往年更浓，街上的行人都裹紧了大衣…"',
        '0005.md "短的一行"',
        '0006.md "first words of a line"',
        // 30 code units end inside the 15th emoji, which is left out whole.
        `0007.md "a${'😀'.repeat(14)}…"`,
        '0008.md "x"',
        '0009.md',
        '',
    ].join('\n'))
    assert.equal(index.split('\n')[0], materialFolderStamp('mat-1'))
})

test('the top-level index lists the materials with their notes, sizes and folders, in the novel\'s language', () => {
    const history = { id: 'm1', name: ' 英国近代史\n笔记 ', note: '写议会改革那条线时参考', charCount: 20_000, wordCount: 18_234, chapterCount: 3, pageCount: 5 }
    const notes = { id: 'm2', name: '  ', note: '', charCount: 10, wordCount: 1, chapterCount: 0, pageCount: 1 }
    assert.equal(buildMaterialsIndexMarkdown('zh-CN', [history, notes]), [
        '<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->',
        '',
        '# 参考资料',
        '',
        '作者导入了 2 份参考资料，都是只读的。每份资料一个目录：目录里的 index.md 是它的分页目录，正文按章节分成 0001.md、0002.md……每页一个文件。',
        '',
        '## 英国近代史 笔记 <!-- material_id: m1 -->',
        '',
        '- 用途：写议会改革那条线时参考',
        '- 规模：18,234 字，3 章，5 页',
        '- 位置：novel/materials/m1/',
        '',
        '## 未命名 <!-- material_id: m2 -->',
        '',
        '- 规模：1 字，1 页',
        '- 位置：novel/materials/m2/',
        '',
    ].join('\n'))

    assert.equal(buildMaterialsIndexMarkdown('en', [history, notes]), [
        '<!-- Generated from OpenNovelWriter. Do not edit this file directly. -->',
        '',
        '# Reference materials',
        '',
        'The author imported 2 reference materials, all read-only. Each has its own folder: index.md there lists its pages, and the text is split by chapter into 0001.md, 0002.md… one file per page.',
        '',
        '## 英国近代史 笔记 <!-- material_id: m1 -->',
        '',
        '- Note: 写议会改革那条线时参考',
        '- Size: 18,234 words, 3 chapters, 5 pages',
        '- Folder: novel/materials/m1/',
        '',
        '## Untitled <!-- material_id: m2 -->',
        '',
        '- Size: 1 word, 1 page',
        '- Folder: novel/materials/m2/',
        '',
    ].join('\n'))

    const single = buildMaterialsIndexMarkdown(null, [{ ...notes, name: 'Notes', chapterCount: 1, note: ' a\n note ' }])
    assert.match(single, /^The author imported 1 reference material, read-only\. It has its own folder: /m)
    assert.match(single, /^- Note: a note$/m)
    assert.match(single, /^- Size: 1 word, 1 chapter, 1 page$/m)
    assert.match(buildMaterialsIndexMarkdown('zh', [notes]), /^作者导入了 1 份参考资料，是只读的。/m)

    assert.equal(buildMaterialsIndexMarkdown('zh', []), '<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->\n\n# 参考资料\n\n还没有导入参考资料。\n')
    assert.equal(buildMaterialsIndexMarkdown('en', []), '<!-- Generated from OpenNovelWriter. Do not edit this file directly. -->\n\n# Reference materials\n\nNo reference materials have been imported.\n')
})

test('a sync writes a folder per material with every page and its index, all read-only, and the list', async (t) => {
    const directory = await temporaryFolder(t)
    const id = freshId('novel')
    const notes = freshId('notes')
    const texts = new Map([[id, NOVEL], [notes, '# 笔记\n\n短短一段。\n']])
    const { sync, loads, writes } = projection(directory, texts)

    const result = await sync([{ id, name: '英国近代史笔记', note: '写议会改革那条线时参考' }, { id: notes, name: '笔记', format: 'markdown' }])
    assert.deepEqual(result, { built: [id, notes], removed: [] })
    assert.deepEqual(loads, [id, notes], 'each text is read once')
    assert.deepEqual(writes, ['index.md'])

    const { pages } = analyzeMaterial(NOVEL, 'text')
    assert.ok(pages.length >= 4)
    assert.deepEqual(await listFiles(directory), [
        'index.md',
        ...pages.map((item) => path.join(id, materialPageFileName(item.index, pages.length))),
        path.join(id, 'index.md'),
        path.join(notes, '0001.md'),
        path.join(notes, 'index.md'),
    ].sort())
    for (const item of pages) {
        const file = await fs.readFile(path.join(directory, id, materialPageFileName(item.index, pages.length)), 'utf8')
        assert.equal(file, buildMaterialPageFile(NOVEL, item, pages.length))
    }
    // The pages hold the whole text, in order.
    const bodies = await Promise.all(pages.map(async (item) => {
        const file = await fs.readFile(path.join(directory, id, materialPageFileName(item.index, pages.length)), 'utf8')
        return file.slice(file.indexOf('\n\n') + 2)
    }))
    assert.equal(bodies.join(''), NOVEL)
    assert.equal(await fs.readFile(path.join(directory, id, 'index.md'), 'utf8'), buildMaterialFolderIndex(id, NOVEL, pages))

    const stats = measureMaterial(NOVEL, 'text')
    assert.equal(await fs.readFile(path.join(directory, 'index.md'), 'utf8'), buildMaterialsIndexMarkdown('zh', [
        { id, name: '英国近代史笔记', note: '写议会改革那条线时参考', ...stats },
        { id: notes, name: '笔记', note: '', ...measureMaterial(texts.get(notes)!, 'markdown') },
    ]))

    for (const file of await listFiles(directory)) {
        assert.equal((await fs.stat(path.join(directory, file))).mode & 0o777, 0o444, file)
    }
})

test('a second sync with nothing changed reads no text and writes nothing; a rename rewrites only the list', async (t) => {
    const directory = await temporaryFolder(t)
    const id = freshId('novel')
    const { sync, loads, writes } = projection(directory, new Map([[id, NOVEL]]))
    await sync([{ id, name: '旧名字' }])
    const files = await listFiles(directory)
    const times = async () => Promise.all(files.map(async (file) => (await fs.stat(path.join(directory, file))).mtimeMs))
    const before = await times()
    loads.length = 0
    writes.length = 0

    assert.deepEqual(await sync([{ id, name: '旧名字' }]), { built: [], removed: [] })
    assert.deepEqual(loads, [])
    assert.deepEqual(writes, [])
    assert.deepEqual(await times(), before)

    assert.deepEqual(await sync([{ id, name: '新名字', note: '查年代' }]), { built: [], removed: [] })
    assert.deepEqual(loads, [])
    assert.deepEqual(writes, ['index.md'])
    assert.deepEqual(await listFiles(directory), files)
    const after = await times()
    files.forEach((file, index) => {
        if (file !== 'index.md') assert.equal(after[index], before[index], file)
    })
    const list = await fs.readFile(path.join(directory, 'index.md'), 'utf8')
    assert.match(list, /^## 新名字 <!-- material_id: /m)
    assert.match(list, /^- 用途：查年代$/m)

    // The list follows the novel's language; the folders do not depend on it.
    writes.length = 0
    await sync([{ id, name: '新名字', note: '查年代' }], 'en')
    assert.deepEqual(writes, ['index.md'])
    assert.match(await fs.readFile(path.join(directory, 'index.md'), 'utf8'), /^# Reference materials$/m)
})

test('a sync removes what does not belong and rebuilds a folder that is unfinished or of another layout', async (t) => {
    const directory = await temporaryFolder(t)
    const kept = freshId('kept')
    const deleted = freshId('deleted')
    const stale = freshId('stale')
    const half = freshId('half')
    const texts = new Map([[kept, NOVEL], [deleted, NOVEL], [stale, '旧的一段话。\n'], [half, '没写完的一段。\n']])
    const { sync, loads } = projection(directory, texts)
    await sync([{ id: kept, name: '留下' }, { id: deleted, name: '删掉' }])

    // A single-file projection, a folder stamped by another layout, a folder whose index.md was
    // never written, and a stray file inside a kept folder's parent.
    await fs.writeFile(path.join(directory, `${kept}.md`), '# old\n', { mode: 0o444 })
    await fs.mkdir(path.join(directory, stale))
    await fs.writeFile(path.join(directory, stale, '0001.md'), 'old page', { mode: 0o444 })
    await fs.writeFile(path.join(directory, stale, 'index.md'), `<!-- material_id: ${stale} · layout: 0 -->\n`, { mode: 0o444 })
    await fs.mkdir(path.join(directory, half))
    await fs.writeFile(path.join(directory, half, '0001.md'), 'half', { mode: 0o444 })
    await fs.writeFile(path.join(directory, 'notes.txt'), 'stray', { mode: 0o444 })
    texts.delete(deleted)
    loads.length = 0

    const result = await sync([{ id: kept, name: '留下' }, { id: stale, name: '旧' }, { id: half, name: '半' }])
    assert.deepEqual(result.built, [stale, half])
    assert.deepEqual(result.removed.sort(), [`${kept}.md`, deleted, half, 'notes.txt', stale].sort())
    assert.deepEqual(loads, [stale, half])
    assert.deepEqual(await listFiles(directory), [
        'index.md',
        ...(await listFiles(path.join(directory, kept))).map((file) => path.join(kept, file)),
        path.join(half, '0001.md'),
        path.join(half, 'index.md'),
        path.join(stale, '0001.md'),
        path.join(stale, 'index.md'),
    ].sort())
    assert.equal(await fs.readFile(path.join(directory, stale, '0001.md'), 'utf8'), '<!-- 1/1 -->\n\n旧的一段话。\n')
    assert.ok((await fs.readFile(path.join(directory, stale, 'index.md'), 'utf8')).startsWith(`${materialFolderStamp(stale)}\n`))
    const list = await fs.readFile(path.join(directory, 'index.md'), 'utf8')
    assert.ok(!list.includes(deleted))
    assert.match(list, /作者导入了 3 份参考资料/)
})

test('a material whose text is gone gets no folder and is left out of the list', async (t) => {
    const directory = await temporaryFolder(t)
    const present = freshId('present')
    const gone = freshId('gone')
    const { sync, loads } = projection(directory, new Map([[present, '一段话。\n']]))
    const result = await sync([{ id: gone, name: '已删除' }, { id: present, name: '还在' }])
    assert.deepEqual(result, { built: [present], removed: [] })
    assert.deepEqual(loads, [gone, present], 'the gone text is asked for once')
    assert.deepEqual(await listFiles(directory), ['index.md', path.join(present, '0001.md'), path.join(present, 'index.md')].sort())
    const list = await fs.readFile(path.join(directory, 'index.md'), 'utf8')
    assert.ok(!list.includes(gone))
    assert.match(list, /作者导入了 1 份参考资料/)

    // With no materials left, the list says so and the folders go.
    assert.deepEqual(await sync([]), { built: [], removed: [present] })
    assert.deepEqual(await listFiles(directory), ['index.md'])
    assert.match(await fs.readFile(path.join(directory, 'index.md'), 'utf8'), /还没有导入参考资料。/)
})

test('a mention tells the Agent to read a short material whole and to look through any other', () => {
    assert.equal(materialMentionInstruction('笔记', null), '笔记')
    assert.equal(
        materialMentionInstruction('笔记', { id: 'm1', note: '', charCount: 900, pageCount: 1 }),
        '笔记 (reference material — read all of it before responding: novel/materials/m1/0001.md)'
    )
    assert.equal(
        materialMentionInstruction('笔记', { id: 'm1', note: '查年代', charCount: MATERIAL_READ_WHOLE_MAX_CHARS, pageCount: 3 }),
        '笔记 (reference material; the author\'s note on it: "查年代" — read all of it before responding: novel/materials/m1/0001.md to novel/materials/m1/0003.md)'
    )
    assert.equal(
        materialMentionInstruction('史书', { id: 'm2', note: '', charCount: 4_200_000, pageCount: 12_000 }),
        '史书 (reference material — 4,200,000 characters in 12,000 page files under novel/materials/m2/. Do not read it whole. Read novel/materials/m2/index.md for its page list, search that folder with grep for what this request needs, then read only the pages that matter)'
    )
    assert.equal(
        materialMentionInstruction('史书', { id: 'm2', note: '写议会改革那条线时参考', charCount: MATERIAL_READ_WHOLE_MAX_CHARS + 1, pageCount: 3 }),
        '史书 (reference material; the author\'s note on it: "写议会改革那条线时参考" — 20,001 characters in 3 page files under novel/materials/m2/. Do not read it whole. Read novel/materials/m2/index.md for its page list, search that folder with grep for what this request needs, then read only the pages that matter)'
    )
    // A short text in many short sections is looked through too, but may be read whole.
    assert.equal(
        materialMentionInstruction('设定集', { id: 'm3', note: '', charCount: 4_440, pageCount: MATERIAL_READ_WHOLE_MAX_PAGES + 1 }),
        '设定集 (reference material — 4,440 characters in 9 page files under novel/materials/m3/. Read novel/materials/m3/index.md for its page list, search that folder with grep for what this request needs, then read only the pages that matter)'
    )
    assert.match(
        materialMentionInstruction('设定集', { id: 'm3', note: '', charCount: 4_440, pageCount: MATERIAL_READ_WHOLE_MAX_PAGES }),
        /read all of it before responding: novel\/materials\/m3\/0001\.md to novel\/materials\/m3\/0008\.md\)$/
    )
})
