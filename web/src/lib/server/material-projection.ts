import fs, { type FileHandle } from 'fs/promises'
import path from 'path'

import type { MaterialFormat, MaterialPageInfo } from '@/lib/materials'
import { materialStats, type MaterialStats } from '@/lib/server/material-stats'
import { analyzeMaterial } from '@/lib/server/material-text'
import { isChineseLanguage, normalizeOptionalMarkdownHeading } from '@/lib/server/novel-workspace-projection.cjs'

/**
 * Reference materials (资料) as the Agent reads them, in a novel workspace's materials folder:
 *
 *     index.md                 the materials: name, the author's note, size, folder
 *     <material_id>/index.md   the material's pages; its first line is the stamp
 *     <material_id>/0001.md …  one file per page, numbered as the reader numbers its pages
 *
 * The pages are the reader's (analyzeMaterial), at most about 12,000 characters each, so a page is
 * a size the Agent can read, and a page number means the same in the reader and to the Agent.
 *
 * A material's text never changes after its import, so its folder depends only on the text and on
 * MATERIAL_PROJECTION_LAYOUT: it is written once, its index.md last, and left alone for as long as
 * that index.md starts with the stamp. The name and the note, which do change, live only in the
 * top-level index.md.
 */

/**
 * The version of what a material's folder holds. Raise it whenever the page files, the
 * per-material index.md, or the paging rules in material-text.ts change, so that every existing
 * folder is rebuilt.
 */
export const MATERIAL_PROJECTION_LAYOUT = 1

/**
 * A material the author mentions is read whole when it is no longer than this many characters and
 * in no more than this many pages. A short text in many short sections would take a read per
 * section; its page list and a search get to the right section in fewer steps.
 */
export const MATERIAL_READ_WHOLE_MAX_CHARS = 20_000
export const MATERIAL_READ_WHOLE_MAX_PAGES = 8

/** Where an Agent session finds the materials folder, from the session's root. */
const SESSION_MATERIALS_PATH = 'novel/materials'
const INDEX_FILE_NAME = 'index.md'
/** Page files written at once while a folder is built. */
const WRITE_CONCURRENCY = 16
/** An untitled page is listed by its first words: at most this many UTF-16 code units of them. */
const PREVIEW_MAX_CHARS = 30
/** How far into its first line an untitled page's preview looks. */
const PREVIEW_SCAN_CHARS = 1_000

/** A material as the materials folder lists it. */
export interface MaterialProjectionSource {
    id: string
    name: string
    note: string
    format: MaterialFormat
}

function singleLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
}

const formatCount = (value: number) => value.toLocaleString('en-US')

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff

/** A page's file name: its page number as the reader shows it, zero-padded to the same width for every page. */
export function materialPageFileName(index: number, pageCount: number): string {
    const width = Math.max(4, String(pageCount).length)
    return `${String(index + 1).padStart(width, '0')}.md`
}

/** The first line of a material's index.md. A folder whose index.md starts otherwise is rebuilt. */
export function materialFolderStamp(id: string): string {
    return `<!-- material_id: ${id} · layout: ${MATERIAL_PROJECTION_LAYOUT} -->`
}

function partSuffix(page: MaterialPageInfo): string {
    return page.partCount > 1 ? ` (${page.part}/${page.partCount})` : ''
}

/**
 * A page file: a comment with the page's number, the page count, its title and part, then a blank
 * line and the page's text as stored, ending in a line break.
 */
export function buildMaterialPageFile(content: string, page: MaterialPageInfo, pageCount: number): string {
    // A title must not close the comment early.
    const title = singleLine(page.title).replace(/-{2,}/g, '—')
    const header = `<!-- ${page.index + 1}/${pageCount}${title ? ` · ${title}` : ''}${partSuffix(page)} -->`
    const text = content.slice(page.start, page.end)
    return `${header}\n\n${text}${text.endsWith('\n') ? '' : '\n'}`
}

/**
 * The first words of a page: its first line with any text, on one line, cut to PREVIEW_MAX_CHARS
 * with an ellipsis. Empty when the page holds only whitespace.
 */
function pagePreview(content: string, page: MaterialPageInfo): string {
    let first = page.start
    while (first < page.end && /\s/.test(content[first])) first++
    if (first === page.end) return ''
    const stop = Math.min(page.end, first + PREVIEW_SCAN_CHARS)
    let lineEnd = first
    while (lineEnd < stop && content.charCodeAt(lineEnd) !== 10) lineEnd++
    const line = singleLine(content.slice(first, lineEnd))
    const lineGoesOn = lineEnd === stop && stop < page.end && content.charCodeAt(stop) !== 10
    if (line.length <= PREVIEW_MAX_CHARS && !lineGoesOn) return line
    let preview = line.slice(0, PREVIEW_MAX_CHARS)
    if (isHighSurrogate(preview.charCodeAt(preview.length - 1))) preview = preview.slice(0, -1)
    return `${preview.trimEnd()}…`
}

/**
 * A material's index.md: the stamp, a line saying how to read the list, then one short line per
 * page: its file and its title, or the first words of an untitled page in quotes. It names nothing
 * that depends on the novel's language, the material's name or its note.
 */
export function buildMaterialFolderIndex(id: string, content: string, pages: MaterialPageInfo[]): string {
    const lines = [
        materialFolderStamp(id),
        '<!-- file · title (part/parts) · a page without a title shows its first words in quotes -->',
        '',
    ]
    for (const page of pages) {
        const file = materialPageFileName(page.index, pages.length)
        const title = singleLine(page.title)
        if (title) {
            lines.push(`${file} ${title}${partSuffix(page)}`)
            continue
        }
        const preview = pagePreview(content, page)
        lines.push(preview ? `${file} "${preview}"` : file)
    }
    return `${lines.join('\n')}\n`
}

/** The top-level index.md: every material in list order, with the author's note, its size and its folder. */
export function buildMaterialsIndexMarkdown(
    language: string | null,
    materials: Array<{ id: string; name: string; note: string } & MaterialStats>,
): string {
    const chinese = isChineseLanguage(language)
    const lines = [
        chinese
            ? '<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->'
            : '<!-- Generated from OpenNovelWriter. Do not edit this file directly. -->',
        '',
        chinese ? '# 参考资料' : '# Reference materials',
        '',
    ]
    if (materials.length === 0) {
        lines.push(chinese ? '还没有导入参考资料。' : 'No reference materials have been imported.')
        return `${lines.join('\n')}\n`
    }

    const count = materials.length
    if (chinese) {
        lines.push(`作者导入了 ${count} 份参考资料，${count === 1 ? '是' : '都是'}只读的。每份资料一个目录：目录里的 index.md 是它的分页目录，正文按章节分成 0001.md、0002.md……每页一个文件。`)
    } else if (count === 1) {
        lines.push('The author imported 1 reference material, read-only. It has its own folder: index.md there lists its pages, and the text is split by chapter into 0001.md, 0002.md… one file per page.')
    } else {
        lines.push(`The author imported ${count} reference materials, all read-only. Each has its own folder: index.md there lists its pages, and the text is split by chapter into 0001.md, 0002.md… one file per page.`)
    }

    const english = (value: number, one: string, many: string) => `${formatCount(value)} ${value === 1 ? one : many}`
    for (const material of materials) {
        const name = normalizeOptionalMarkdownHeading(material.name) || (chinese ? '未命名' : 'Untitled')
        const note = singleLine(material.note)
        const folder = `${SESSION_MATERIALS_PATH}/${material.id}/`
        const size = chinese
            ? [
                  `${formatCount(material.wordCount)} 字`,
                  ...(material.chapterCount > 0 ? [`${formatCount(material.chapterCount)} 章`] : []),
                  `${formatCount(material.pageCount)} 页`,
              ].join('，')
            : [
                  english(material.wordCount, 'word', 'words'),
                  ...(material.chapterCount > 0 ? [english(material.chapterCount, 'chapter', 'chapters')] : []),
                  english(material.pageCount, 'page', 'pages'),
              ].join(', ')
        lines.push('', `## ${name} <!-- material_id: ${material.id} -->`, '')
        if (note) lines.push(chinese ? `- 用途：${note}` : `- Note: ${note}`)
        lines.push(chinese ? `- 规模：${size}` : `- Size: ${size}`, chinese ? `- 位置：${folder}` : `- Folder: ${folder}`)
    }
    return `${lines.join('\n')}\n`
}

/**
 * What a `[label](material:ID)` mention in a message to the Agent becomes: the files to read for a
 * short material, the way to look through any other. Just the label when the material is gone.
 */
export function materialMentionInstruction(
    label: string,
    material: { id: string; note: string; charCount: number; pageCount: number } | null,
): string {
    if (!material) return label
    const folder = `${SESSION_MATERIALS_PATH}/${material.id}`
    const noteText = singleLine(material.note)
    const note = noteText ? `; the author's note on it: "${noteText}"` : ''
    const short = material.charCount <= MATERIAL_READ_WHOLE_MAX_CHARS
    if (short && material.pageCount <= MATERIAL_READ_WHOLE_MAX_PAGES) {
        const first = `${folder}/${materialPageFileName(0, material.pageCount)}`
        const last = material.pageCount > 1 ? ` to ${folder}/${materialPageFileName(material.pageCount - 1, material.pageCount)}` : ''
        return `${label} (reference material${note} — read all of it before responding: ${first}${last})`
    }
    const size = `${formatCount(material.charCount)} characters in ${formatCount(material.pageCount)} page files under ${folder}/`
    return `${label} (reference material${note} — ${size}.${short ? '' : ' Do not read it whole.'} Read ${folder}/index.md for its page list, search that folder with grep for what this request needs, then read only the pages that matter)`
}

/** Whether a file starts with `expected`; false when there is no such file. */
async function fileStartsWith(filePath: string, expected: string): Promise<boolean> {
    const bytes = Buffer.from(expected, 'utf8')
    let handle: FileHandle
    try {
        handle = await fs.open(filePath, 'r')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw error
    }
    try {
        const buffer = Buffer.alloc(bytes.length)
        const { bytesRead } = await handle.read(buffer, 0, bytes.length, 0)
        return bytesRead === bytes.length && buffer.equals(bytes)
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EISDIR') return false
        throw error
    } finally {
        await handle.close()
    }
}

/** Writes a material's folder: every page file, a few at a time, then its index.md. */
async function writeMaterialFolder(folder: string, id: string, content: string, format: MaterialFormat) {
    const { pages } = analyzeMaterial(content, format)
    await fs.mkdir(folder, { recursive: true })
    let next = 0
    const writePages = async () => {
        while (next < pages.length) {
            const page = pages[next++]
            const filePath = path.join(folder, materialPageFileName(page.index, pages.length))
            await fs.writeFile(filePath, buildMaterialPageFile(content, page, pages.length), { mode: 0o444 })
        }
    }
    await Promise.all(Array.from({ length: Math.min(WRITE_CONCURRENCY, pages.length) }, writePages))
    // Renamed into place, so an index.md that starts with the stamp is always whole.
    const partialPath = path.join(folder, `${INDEX_FILE_NAME}.partial`)
    await fs.writeFile(partialPath, buildMaterialFolderIndex(id, content, pages), { mode: 0o444 })
    await fs.rename(partialPath, path.join(folder, INDEX_FILE_NAME))
}

/**
 * Brings a novel workspace's materials folder in line with the novel's materials. Everything in it
 * but the top-level index.md and the finished folders of current materials is removed; a material
 * without a finished folder gets one, read and written one material at a time; the top-level
 * index.md is written when it has changed. Nothing changed, it reads no text whose size is already
 * known and writes nothing. Answers the ids of the folders it built and the entries it removed.
 */
export async function syncMaterialsProjection(input: {
    /** The novel workspace's materials folder. */
    directory: string
    language: string | null
    /** In list order. */
    materials: MaterialProjectionSource[]
    /** The material's text, or null when it is gone. */
    loadContent: (id: string) => Promise<string | null>
    /** Writes a read-only projection file (novel-workspace's writeReadonlyProjectionFile). */
    writeFile: (filePath: string, content: string) => Promise<void>
}): Promise<{ built: string[]; removed: string[] }> {
    const { directory, materials, loadContent } = input
    await fs.mkdir(directory, { recursive: true })

    const ids = new Set(materials.map((material) => material.id))
    const entries = await fs.readdir(directory, { withFileTypes: true })
    const kept = new Set<string>()
    const removed: string[] = []
    const finished = await Promise.all(entries.map((entry) => {
        if (entry.name === INDEX_FILE_NAME) return entry.isFile()
        if (!entry.isDirectory() || !ids.has(entry.name)) return false
        return fileStartsWith(path.join(directory, entry.name, INDEX_FILE_NAME), `${materialFolderStamp(entry.name)}\n`)
    }))
    for (const [index, entry] of entries.entries()) {
        if (finished[index]) {
            kept.add(entry.name)
            continue
        }
        await fs.rm(path.join(directory, entry.name), { recursive: true, force: true })
        removed.push(entry.name)
    }

    const built: string[] = []
    const gone = new Set<string>()
    for (const material of materials) {
        if (kept.has(material.id)) continue
        const content = await loadContent(material.id)
        if (content === null) {
            gone.add(material.id)
            continue
        }
        await writeMaterialFolder(path.join(directory, material.id), material.id, content, material.format)
        // Measured while the text is at hand, so the index below does not read it again.
        await materialStats(material.id, material.format, async () => content)
        built.push(material.id)
    }

    const listed: Array<MaterialProjectionSource & MaterialStats> = []
    for (const material of materials) {
        if (gone.has(material.id)) continue
        const stats = await materialStats(material.id, material.format, () => loadContent(material.id))
        if (stats) listed.push({ ...material, ...stats })
    }
    const indexPath = path.join(directory, INDEX_FILE_NAME)
    const markdown = buildMaterialsIndexMarkdown(input.language, listed)
    const current = await fs.readFile(indexPath, 'utf8').catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
    })
    if (current !== markdown) await input.writeFile(indexPath, markdown)

    return { built, removed }
}
