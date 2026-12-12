#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of migration 20261207120000_notes_markdown, run by `scripts/data-migration.cjs finish`:
 * snippets and chapter outlines stored as Tiptap HTML, and the HTML revisions in their historyJson,
 * become Markdown. Text is written as it stands, without backslash escapes, so Markdown that was stored
 * literally inside paragraphs (`**bold**`, `# heading`, pipe tables split over lines) becomes formatting.
 * The migration sets the word count of every note that exists at that moment to -1; the step reads only
 * those notes, converts what starts with an HTML block tag (old notes saved as plain text or Markdown stay
 * as they are) and writes each note's real word count, which clears the mark. Notes written afterwards are
 * Markdown, whatever they start with, and the step never reads them.
 *
 *   node scripts/notes-to-markdown.cjs --dry-run --db <path> [--out <dir>]
 *     Opens the database read-only and reports what the step would change, including every note whose
 *     visible text would differ once read back through the app's Markdown parser. On a database without
 *     the notes migration it looks at every note; once the migration is applied, at the marked ones. With
 *     --out, writes each note's HTML and Markdown to <dir> for review.
 */

const fs = require('node:fs')
const path = require('node:path')

/** HTML as Tiptap stores it: the note starts with one of its block tags. */
const NOTE_HTML_RE = /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|hr|table|div)[\s>/]/i
const NOTE_TABLES = ['Snippet', 'Outline']
const NOTES_MIGRATION = '20261207120000_notes_markdown'

const TEXT_NODE = 3
const ELEMENT_NODE = 1

const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
    'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL',
    'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])
const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'INPUT', 'BUTTON'])
const MARKS = { STRONG: '**', B: '**', EM: '*', I: '*', S: '~~', DEL: '~~', STRIKE: '~~' }

/** A list marker at the start of a line of text: `-`, `*`, `+`, `1.` or `1)`. */
const LIST_LINE_RE = /^([-*+]|\d{1,9}[.)])(?=[ \t]|$)/
const BULLET_LINE_RE = /^[-*+](?=[ \t]|$)/
const ORDERED_LINE_RE = /^\d{1,9}[.)](?=[ \t]|$)/
const TABLE_LINE_RE = /^\|/

// ---------------------------------------------------------------------------
// HTML -> Markdown

function parseBody(html) {
    const { parseHTML } = require('linkedom')
    return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document.body
}

function childNodes(node) {
    return Array.from(node.childNodes)
}

function isBlockElement(node) {
    return node.nodeType === ELEMENT_NODE && BLOCK_TAGS.has(node.tagName)
}

/** Text of a node with <br> as a newline (textContent drops them). */
function textOf(node) {
    if (node.nodeType === TEXT_NODE) return node.nodeValue ?? ''
    if (node.nodeType !== ELEMENT_NODE || IGNORED_TAGS.has(node.tagName)) return ''
    if (node.tagName === 'BR') return '\n'
    return childNodes(node).map(textOf).join('')
}

function trimAscii(line) {
    return line.replace(/^[ \t]+|[ \t]+$/g, '')
}

function leadingWidth(line) {
    let width = 0
    for (const char of line) {
        if (char === ' ') width += 1
        else if (char === '\t') width += 4 - (width % 4)
        else break
    }
    return width
}

/** Each line of `text` gets the mark; whitespace at either end stays outside it, blank lines get none. */
function wrapMark(text, mark) {
    return text.split('\n').map((line) => {
        const [, before, inner, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line)
        return inner ? `${before}${mark}${inner}${mark}${after}` : line
    }).join('\n')
}

function codeSpan(text) {
    const value = text.replace(/\n+/g, ' ')
    if (!value.trim()) return value
    const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length))
    const fence = '`'.repeat(longest + 1)
    // Markdown drops one space from each end when both ends have one, and a backtick at an end needs one.
    const pad = /^`|`$/.test(value) || /^ [\s\S]* $/.test(value) ? ' ' : ''
    return `${fence}${pad}${value}${pad}${fence}`
}

function linkDestination(href) {
    return /[\s()<>]/.test(href) ? `<${href.replace(/[<>\r\n]/g, encodeURIComponent)}>` : href
}

function markOf(node) {
    if (node.nodeType !== ELEMENT_NODE) return null
    // A <b> that only carries a style (pasted from Google Docs) is not bold.
    if (node.tagName === 'B' && /font-weight:\s*(normal|[1-4]00)/i.test(node.getAttribute('style') ?? '')) return null
    return MARKS[node.tagName] ?? null
}

function isCode(node) {
    return node.nodeType === ELEMENT_NODE && node.tagName === 'CODE'
}

const OPAQUE_INLINE_TAGS = new Set(['A', 'BR', 'CODE', 'IMG'])

/**
 * Inline nodes with plain wrappers replaced by their children: <u>, <span>, empty marks and marks
 * already open further out. What is left next to each other can then be merged.
 */
function flattenInline(nodes, marks) {
    return nodes.flatMap((node) => {
        if (node.nodeType === TEXT_NODE) return node.nodeValue ? [node] : []
        if (node.nodeType !== ELEMENT_NODE || IGNORED_TAGS.has(node.tagName)) return []
        const mark = markOf(node)
        if (OPAQUE_INLINE_TAGS.has(node.tagName) || BLOCK_TAGS.has(node.tagName)) return [node]
        if (mark && !marks.has(mark) && textOf(node)) return [node]
        return flattenInline(childNodes(node), marks)
    })
}

function renderInline(nodes, marks = new Set()) {
    const flat = flattenInline(nodes, marks)
    let text = ''
    for (let index = 0; index < flat.length; index += 1) {
        const mark = markOf(flat[index])
        // Adjacent elements with one mark (<b>a</b><strong>b</strong>, <code>a</code><code>b</code>) are written as one.
        if (isCode(flat[index])) {
            let code = ''
            for (; index < flat.length && isCode(flat[index]); index += 1) code += textOf(flat[index])
            index -= 1
            text += codeSpan(code)
        } else if (mark) {
            const children = []
            for (; index < flat.length && markOf(flat[index]) === mark; index += 1) children.push(...childNodes(flat[index]))
            index -= 1
            text += wrapMark(renderInline(children, new Set([...marks, mark])), mark)
        } else {
            text += renderInlineNode(flat[index], marks)
        }
    }
    return text
}

function renderInlineNode(node, marks) {
    if (node.nodeType === TEXT_NODE) return (node.nodeValue ?? '').replace(/\r\n?/g, '\n')
    if (node.nodeType !== ELEMENT_NODE) return ''
    const tag = node.tagName
    if (IGNORED_TAGS.has(tag)) return ''
    if (tag === 'BR') return '\n'
    if (tag === 'IMG') {
        const src = (node.getAttribute('src') ?? '').trim()
        return src ? `![${node.getAttribute('alt') ?? ''}](${linkDestination(src)})` : ''
    }
    if (tag === 'A') {
        const href = (node.getAttribute('href') ?? '').trim()
        const label = renderInline(childNodes(node), marks).replace(/\n{2,}/g, '\n')
        if (!href || /^(javascript|vbscript|data):/i.test(href)) return label
        return `[${label.trim() ? label : href}](${linkDestination(href)})`
    }
    if (BLOCK_TAGS.has(tag)) return joinBlocks(renderBlocks([node]))
    return renderInline(childNodes(node), marks)
}

/**
 * Lines of a paragraph: ASCII spaces trimmed (four would start a code block; full-width spaces stay),
 * runs of blank lines reduced to one. A list line under another list line keeps its indent, up to one
 * level deeper, so literal nested lists stay nested.
 */
function paragraphText(text) {
    const lines = []
    let listContent = null
    for (const raw of text.split('\n')) {
        const line = trimAscii(raw)
        if (!line) {
            if (lines.length > 0 && lines.at(-1) !== '') lines.push('')
            listContent = null
            continue
        }
        const marker = LIST_LINE_RE.exec(line)
        const indent = marker && listContent !== null ? Math.min(leadingWidth(raw), listContent) : 0
        lines.push(' '.repeat(indent) + line)
        if (marker) listContent = indent + marker[1].length + 1
    }
    while (lines.at(-1) === '') lines.pop()
    return lines.join('\n')
}

function paragraphBlock(text) {
    const value = paragraphText(text)
    return value ? { kind: 'p', text: value } : null
}

function headingBlock(element) {
    const text = renderInline(childNodes(element)).split('\n').map(trimAscii).filter(Boolean).join(' ')
    return text ? { kind: 'other', text: `${'#'.repeat(Number(element.tagName[1]))} ${text}` } : null
}

function codeBlock(element) {
    const text = textOf(element).replace(/\r\n?/g, '\n').replace(/\n+$/, '')
    if (!text.trim()) return null
    const classes = `${element.getAttribute('class') ?? ''} ${element.querySelector('code')?.getAttribute('class') ?? ''}`
    const language = /(?:^|\s)lang(?:uage)?-(\S+)/.exec(classes)?.[1] ?? ''
    const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
    const fence = '`'.repeat(Math.max(3, longest + 1))
    return { kind: 'other', text: `${fence}${language}\n${text}\n${fence}` }
}

function quoteBlock(element) {
    const inner = joinBlocks(renderBlocks(childNodes(element)))
    if (!inner) return null
    return { kind: 'other', text: inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n') }
}

function listStart(element) {
    const start = (element.getAttribute('start') ?? '').trim()
    return /^\d{1,9}$/.test(start) ? Number(start) : 1
}

function isChecked(item) {
    if (item.hasAttribute('data-checked')) return item.getAttribute('data-checked') === 'true'
    const label = Array.from(item.children).find((child) => child.tagName === 'LABEL')
    return Boolean(label?.querySelector('input')?.hasAttribute('checked'))
}

/** Items one per line; continuation lines indented by the marker width. Empty items are dropped. */
function listBlock(element, start) {
    const ordered = element.tagName === 'OL'
    const taskList = element.getAttribute('data-type') === 'taskList'
    let number = start
    const items = []
    for (const item of Array.from(element.children)) {
        const task = taskList || item.getAttribute('data-type') === 'taskItem'
        const nodes = item.tagName === 'LI' ? childNodes(item) : [item]
        const body = joinBlocks(renderBlocks(task ? nodes.filter((node) => node.tagName !== 'LABEL') : nodes), true)
        if (!body) continue
        const marker = ordered ? `${number}.` : '-'
        number += 1
        const head = `${marker} ${task ? (isChecked(item) ? '[x] ' : '[ ] ') : ''}`
        const indent = ' '.repeat(marker.length + 1)
        items.push(body.split('\n').map((line, index) => (index === 0 ? head + line : line ? indent + line : '')).join('\n'))
    }
    if (items.length === 0) return null
    return { kind: ordered ? 'ol' : 'ul', text: items.join('\n'), start, next: number }
}

function tableCell(cell) {
    return joinBlocks(renderBlocks(childNodes(cell)))
        .split('\n').map(trimAscii).filter(Boolean).join('<br>')
        .replace(/\|/g, '\\|')
}

function cellAlignment(cell) {
    const style = /text-align:\s*(left|center|right)/i.exec(cell.getAttribute('style') ?? '')?.[1] ?? cell.getAttribute('align') ?? ''
    return { left: ':---', center: ':---:', right: '---:' }[style.toLowerCase()] ?? '---'
}

/** A GFM pipe table; the first row is the header. */
function tableBlock(element) {
    const rows = []
    const collect = (node) => {
        for (const child of Array.from(node.children)) {
            if (child.tagName === 'TR') rows.push(Array.from(child.children).filter((cell) => cell.tagName === 'TD' || cell.tagName === 'TH'))
            else if (child.tagName === 'THEAD' || child.tagName === 'TBODY' || child.tagName === 'TFOOT') collect(child)
        }
    }
    collect(element)
    const width = Math.max(0, ...rows.map((row) => row.length))
    if (width === 0) return null
    const line = (cells) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ')} |`
    const [header, ...body] = rows
    return {
        kind: 'other',
        text: [
            line(header.map(tableCell)),
            line(Array.from({ length: width }, (_, index) => (header[index] ? cellAlignment(header[index]) : '---'))),
            ...body.map((row) => line(row.map(tableCell))),
        ].join('\n'),
    }
}

/** Appends the blocks of one block element; containers such as <div> add their children's blocks. */
function renderBlock(element, blocks) {
    const tag = element.tagName
    let block = null
    if (tag === 'P') block = paragraphBlock(renderInline(childNodes(element)))
    else if (/^H[1-6]$/.test(tag)) block = headingBlock(element)
    else if (tag === 'HR') block = { kind: 'other', text: '---' }
    else if (tag === 'PRE') block = codeBlock(element)
    else if (tag === 'BLOCKQUOTE') block = quoteBlock(element)
    else if (tag === 'TABLE') block = tableBlock(element)
    else if (tag === 'UL' || tag === 'OL') {
        // Markdown merges adjacent lists of one kind, so an <ol> right after another continues its numbers.
        const previous = blocks.at(-1)
        block = listBlock(element, tag === 'OL' && previous?.kind === 'ol' ? previous.next : listStart(element))
    } else {
        blocks.push(...renderBlocks(childNodes(element)))
        return
    }
    if (block) blocks.push(block)
}

/** Blocks of `nodes`; inline content between block elements becomes a paragraph. */
function renderBlocks(nodes) {
    const blocks = []
    let inline = []
    const flush = () => {
        const block = inline.length > 0 ? paragraphBlock(renderInline(inline)) : null
        if (block) blocks.push(block)
        inline = []
    }
    for (const node of nodes) {
        if (isBlockElement(node)) {
            flush()
            renderBlock(node, blocks)
        } else {
            inline.push(node)
        }
    }
    flush()
    return blocks
}

/**
 * Blocks are separated by a blank line, except: adjacent lists of one kind (Markdown merges them, written
 * tight), consecutive paragraphs that continue a literal pipe table or list, and a list nested right
 * under the paragraph of a list item.
 */
function separator(previous, next, inItem) {
    if ((next.kind === 'ul' || next.kind === 'ol') && previous.kind === next.kind) return '\n'
    if (previous.kind === 'p' && next.kind === 'p') {
        const last = previous.text.slice(previous.text.lastIndexOf('\n') + 1).trimStart()
        const first = next.text.split('\n', 1)[0]
        if ([TABLE_LINE_RE, BULLET_LINE_RE, ORDERED_LINE_RE].some((pattern) => pattern.test(last) && pattern.test(first))) return '\n'
    }
    // An ordered list can interrupt a paragraph only when it starts at 1.
    if (inItem && previous.kind === 'p' && (next.kind === 'ul' || (next.kind === 'ol' && next.start === 1))) return '\n'
    return '\n\n'
}

function joinBlocks(blocks, inItem = false) {
    return blocks.map((block, index) => (index === 0 ? '' : separator(blocks[index - 1], block, inItem)) + block.text).join('')
}

function isNoteHtml(value) {
    return typeof value === 'string' && NOTE_HTML_RE.test(value)
}

/** Tiptap HTML of a snippet or outline as the app's Markdown. */
function htmlToNoteMarkdown(html) {
    if (typeof html !== 'string' || !html.trim()) return ''
    return joinBlocks(renderBlocks(childNodes(parseBody(html)))).replace(/^\n+|\n+$/g, '')
}

// ---------------------------------------------------------------------------
// Word count

const CJK_CHARACTER_RE = /[㐀-䶿一-鿿぀-ヿ가-힯]/g
const QUOTE_RE = /^[ \t]*>[ \t]?/
const LIST_MARKER_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\](?=[ \t]|$))?(?:[ \t]+|$)/
const HR_RE = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const TABLE_DELIMITER_RE = /^[ \t]*\|?(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*(?::?-+:?[ \t]*)?\|?[ \t]*$/

function stripLinePrefixes(line, pattern) {
    let current = line
    for (let previous = null; previous !== current;) {
        previous = current
        current = current.replace(QUOTE_RE, '')
        if (pattern) current = current.replace(pattern, '')
    }
    return current
}

function inlinePlainText(line) {
    return line
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^\s)]*)\)/g, '$1')
        .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, '$1')
        .replace(/\\([!-/:-@[-`{-~])/g, '$1')
        .replace(/\*+|~~|`+/g, '')
}

/**
 * The text a reader sees in a converted note, close to markdownToPlainText in src/lib/markdown/plain-text.ts
 * (which needs TypeScript): marks, list markers, quote marks, table pipes and fences removed.
 */
function notePlainText(markdown) {
    const lines = []
    let fence = null
    for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
        if (fence) {
            const line = stripLinePrefixes(raw).trim()
            if (line.length >= fence.length && line === fence[0].repeat(line.length)) fence = null
            else lines.push(line)
            continue
        }
        if (HR_RE.test(stripLinePrefixes(raw))) continue
        let line = stripLinePrefixes(raw, LIST_MARKER_RE).trim()
        const open = /^(`{3,}|~{3,})/.exec(line)
        if (open) {
            fence = open[1]
            continue
        }
        if (HR_RE.test(line) || /^=+$/.test(line) || (line.includes('|') && TABLE_DELIMITER_RE.test(line))) continue
        line = line.replace(/^#{1,6}(?:[ \t]+|$)/, '').replace(/[ \t]+#+$/, '')
        if (TABLE_LINE_RE.test(line)) {
            line = line.replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim()).join(' ').replace(/\\\|/g, '|')
        }
        lines.push(inlinePlainText(line))
    }
    return lines.join('\n').replace(/\u00a0/g, ' ').trim()
}

/** countMarkdownWords in src/lib/markdown/plain-text.ts: each CJK character is a word, other text by spaces. */
function countNoteWords(markdown) {
    const text = notePlainText(markdown)
    if (!text) return 0
    const cjkCharacters = text.match(CJK_CHARACTER_RE)?.length ?? 0
    const otherWords = text.replace(CJK_CHARACTER_RE, ' ').trim().split(/\s+/).filter(Boolean).length
    return cjkCharacters + otherWords
}

// ---------------------------------------------------------------------------
// Rows

function parseHistory(historyJson) {
    try {
        const parsed = JSON.parse(historyJson)
        return Array.isArray(parsed) ? parsed : null
    } catch {
        return null
    }
}

/**
 * The columns of a snippet or outline row once converted: the content as Markdown when it was HTML, the
 * HTML entries of its history as Markdown, and the word count of the resulting content. `contentConverted`
 * says whether the content was HTML; `revisions` are the indexes of the history entries that were.
 */
function convertNoteRow(row) {
    const contentConverted = isNoteHtml(row.content)
    const content = contentConverted ? htmlToNoteMarkdown(row.content) : row.content
    const history = parseHistory(row.historyJson)
    const revisions = []
    const nextHistory = history?.map((entry, index) => {
        if (!entry || typeof entry !== 'object' || !isNoteHtml(entry.value)) return entry
        revisions.push(index)
        return { ...entry, value: htmlToNoteMarkdown(entry.value) }
    })
    return {
        content,
        wordCount: countNoteWords(content),
        historyJson: revisions.length > 0 ? JSON.stringify(nextHistory) : row.historyJson,
        contentConverted,
        revisions,
    }
}

/** The notes of `table`; with `markedOnly`, those the notes migration marked with a negative word count. */
function selectNotes(db, table, markedOnly) {
    return db.prepare(`SELECT id, content, historyJson, wordCount FROM "${table}"${markedOnly ? ' WHERE wordCount < 0' : ''}`).all()
}

/**
 * Converts and recounts the notes the migration marked, in one transaction; returns a summary line, or null
 * when no note was marked.
 */
function finishNotesToMarkdown(db) {
    const counts = { Snippet: 0, Outline: 0, revisions: 0, recounted: 0 }
    db.transaction(() => {
        for (const table of NOTE_TABLES) {
            // updatedAt stays: converting the format is not an edit.
            const update = db.prepare(`UPDATE "${table}" SET content = ?, wordCount = ?, historyJson = ? WHERE id = ?`)
            for (const row of selectNotes(db, table, true)) {
                const next = convertNoteRow(row)
                update.run(next.content, next.wordCount, next.historyJson, row.id)
                counts.recounted += 1
                if (next.contentConverted || next.revisions.length > 0) counts[table] += 1
                counts.revisions += next.revisions.length
            }
        }
    })()
    if (counts.recounted === 0) return null
    return `Notes to Markdown: converted ${counts.Snippet} snippet(s) and ${counts.Outline} outline(s), ${counts.revisions} history revision(s) among them; recounted the words of ${counts.recounted} note(s).`
}

// ---------------------------------------------------------------------------
// Dry run

/** Visible text of HTML: blocks and <br> on their own lines, table cells apart. */
function htmlVisibleText(html) {
    const walk = (node) => {
        if (node.nodeType === TEXT_NODE) return node.nodeValue ?? ''
        if (node.nodeType !== ELEMENT_NODE || IGNORED_TAGS.has(node.tagName)) return ''
        if (node.tagName === 'BR') return '\n'
        const inner = childNodes(node).map(walk).join('')
        if (node.tagName === 'TD' || node.tagName === 'TH') return `${inner} `
        return BLOCK_TAGS.has(node.tagName) ? `\n${inner}\n` : inner
    }
    return walk(parseBody(html))
}

function normalizeVisible(text) {
    return text.replace(/\s+/g, ' ').trim()
}

function excerpt(text, index) {
    const start = Math.max(0, index - 30)
    const end = Math.min(text.length, index + 60)
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

function firstDifference(a, b) {
    let index = 0
    while (index < a.length && index < b.length && a[index] === b[index]) index += 1
    return index
}

function loadPlainText() {
    const { createJiti } = require('jiti')
    const webDir = path.resolve(__dirname, '..')
    const jiti = createJiti(__filename, { alias: { '@': path.join(webDir, 'src') } })
    return jiti(path.join(webDir, 'src/lib/markdown/plain-text.ts'))
}

function rowLabel(db, table, id) {
    if (table === 'Snippet') return db.prepare('SELECT title FROM Snippet WHERE id = ?').get(id)?.title ?? ''
    const row = db.prepare('SELECT o.type, o.actNumber, c.title, c."order" AS chapterOrder FROM Outline o LEFT JOIN Chapter c ON c.id = o.chapterId WHERE o.id = ?').get(id)
    if (!row) return ''
    if (row.title !== null && row.title !== undefined) return `${row.type} #${row.chapterOrder} ${row.title}`
    return row.actNumber !== null ? `${row.type} act ${row.actNumber}` : row.type
}

/** Whether _prisma_migrations records the notes migration as applied (as data-migration.cjs reads it). */
function isNotesMigrationApplied(db) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'").get()) return false
    return Boolean(db.prepare('SELECT 1 FROM _prisma_migrations WHERE migration_name = ? AND finished_at IS NOT NULL AND rolled_back_at IS NULL').get(NOTES_MIGRATION))
}

function dryRun(databasePath, outDir) {
    const Database = require('better-sqlite3')
    const { markdownToPlainText, countMarkdownWords } = loadPlainText()
    const db = new Database(databasePath, { readonly: true, fileMustExist: true })
    const report = []
    const differences = []
    const wordCountMismatches = []
    const readsDifferently = []
    if (outDir) fs.mkdirSync(outDir, { recursive: true })
    try {
        report.push(`Database: ${databasePath} (read-only)`)
        // Before the migration every note is one it will mark; after it, only the marked ones are left to do.
        const markedOnly = isNotesMigrationApplied(db)
        report.push(markedOnly
            ? `${NOTES_MIGRATION} is applied: looking at the notes it marked (word count below 0).`
            : `${NOTES_MIGRATION} is not applied: looking at every note.`)
        for (const table of NOTE_TABLES) {
            const rows = selectNotes(db, table, markedOnly)
            let contents = 0
            let historyOnly = 0
            let revisions = 0
            let wordCountChanges = 0
            for (const row of rows) {
                const next = convertNoteRow(row)
                const label = rowLabel(db, table, row.id)
                if (next.contentConverted) contents += 1
                else if (next.revisions.length > 0) historyOnly += 1
                revisions += next.revisions.length
                if (next.wordCount !== row.wordCount) wordCountChanges += 1
                const real = countMarkdownWords(next.content)
                if (next.wordCount !== real) wordCountMismatches.push({ table, id: row.id, label, local: next.wordCount, real })

                if (!next.contentConverted) {
                    // Kept as it is: plain text or Markdown already. Note where the Markdown parser reads it differently.
                    const raw = normalizeVisible(row.content)
                    const read = normalizeVisible(markdownToPlainText(row.content))
                    if (raw !== read) {
                        const at = firstDifference(raw, read)
                        readsDifferently.push({ table, id: row.id, label, before: excerpt(raw, at), after: excerpt(read, at) })
                    }
                }

                const history = parseHistory(row.historyJson)
                const nextHistory = parseHistory(next.historyJson)
                const pieces = [
                    ...(next.contentConverted ? [{ where: 'content', html: row.content, markdown: next.content }] : []),
                    ...next.revisions.map((index) => ({ where: `history[${index}]`, html: history[index].value, markdown: nextHistory[index].value })),
                ]
                for (const piece of pieces) {
                    const before = normalizeVisible(htmlVisibleText(piece.html))
                    const after = normalizeVisible(markdownToPlainText(piece.markdown))
                    if (before !== after) {
                        const at = firstDifference(before, after)
                        differences.push({ table, id: row.id, label, where: piece.where, before: excerpt(before, at), after: excerpt(after, at) })
                    }
                    if (outDir) {
                        const name = `${table}-${row.id}-${piece.where.replace(/\W+/g, '')}`
                        fs.writeFileSync(path.join(outDir, `${name}.html`), piece.html)
                        fs.writeFileSync(path.join(outDir, `${name}.md`), piece.markdown)
                    }
                }
            }
            report.push(`${table}: ${rows.length} row(s); would convert the content of ${contents}, only the history of ${historyOnly}; ${revisions} history revision(s); word count changes on ${wordCountChanges}.`)
        }

        const show = (items, describe) => {
            for (const item of items) {
                report.push(`  ${item.table} ${item.id}${item.label ? ` "${item.label}"` : ''}${item.where ? ` ${item.where}` : ''}`)
                report.push(...describe(item).map((line) => `      ${line}`))
            }
        }
        report.push('', `Visible text differs in ${differences.length} converted note(s) (HTML text vs. Markdown read back through markdownToPlainText):`)
        show(differences, (item) => [`html: ${item.before}`, `md:   ${item.after}`])
        report.push('', `Local word count differs from countMarkdownWords in ${wordCountMismatches.length} note(s):`)
        show(wordCountMismatches, (item) => [`local ${item.local}, countMarkdownWords ${item.real}`])
        report.push('', `Left alone (not HTML) but read differently as Markdown: ${readsDifferently.length} note(s):`)
        show(readsDifferently, (item) => [`text: ${item.before}`, `md:   ${item.after}`])
        if (outDir) report.push('', `Wrote the HTML and Markdown of every converted note to ${outDir}`)
    } finally {
        db.close()
    }
    return report.join('\n')
}

function main(argv) {
    const option = (name) => {
        const index = argv.indexOf(name)
        return index >= 0 ? argv[index + 1] : undefined
    }
    const databasePath = option('--db')
    if (!argv.includes('--dry-run') || !databasePath) {
        throw new Error('Usage: node scripts/notes-to-markdown.cjs --dry-run --db <path> [--out <dir>]')
    }
    console.log(dryRun(path.resolve(databasePath), option('--out') && path.resolve(option('--out'))))
}

if (require.main === module) {
    try {
        main(process.argv.slice(2))
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        process.exit(1)
    }
}

module.exports = {
    convertNoteRow,
    countNoteWords,
    finishNotesToMarkdown,
    htmlToNoteMarkdown,
    isNoteHtml,
    notePlainText,
}
