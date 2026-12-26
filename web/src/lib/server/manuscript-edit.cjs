/* eslint-disable @typescript-eslint/no-require-imports */
// Block-level search/replace for manuscript (chapter) HTML.
//
// Chapter content is stored as TipTap HTML (a flat sequence of block elements such
// as <p>, <h2>, <blockquote>, <hr>). Agent reads a Markdown projection that preserves
// bold and italic marks and colored text, and shows a section break (<hr>) as a line
// `* * *`, then proposes { old_text -> new_text } search/replace hunks against it. This
// module performs the matching and the limited HTML/Markdown round trip while leaving
// untouched blocks byte-identical.

const { mergeBlocks } = require('../merge-blocks.cjs')
const { colorEachLine, colorStyle, findColorTags, openTag } = require('../text-color.cjs')

const BLOCK_RE = /<(p|h[1-6]|blockquote|pre|ul|ol|figure|table)\b[^>]*>[\s\S]*?<\/\1>|<hr\b[^>]*>/gi

const HR_TAG_RE = /<hr\b[^>]*>/gi

// How a section break (<hr>) reads, in the plain text and in the Markdown projection.
const SECTION_BREAK = '* * *'

// A Markdown thematic break: three or more of the same `*`, `-` or `_`, spaces allowed.
const THEMATIC_BREAK_RE = /^[ \t]*([*_-])(?:[ \t]*\1){2,}[ \t]*$/

// A line of the projection that is a section break.
const SECTION_BREAK_LINE_RE = /^\* \* \*$/m

function decodeEntities(value) {
    return String(value)
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
        .replace(/&amp;/g, '&')
        .replace(/ /g, ' ')
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function escapeMarkdownText(value) {
    return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/\*/g, '\\*')
        .replace(/_/g, '\\_')
        .replace(/<(?=\/?span\b)/gi, '\\<')
}

// A paragraph or heading with nothing in it, as TipTap writes one.
const EMPTY_TEXTBLOCK_RE = /^<(p|h[1-6])\b[^>]*><\/\1>$/i

function isEmptyTextblock(block) {
    return EMPTY_TEXTBLOCK_RE.test(block)
}

// Split chapter HTML into an ordered list of top-level block strings. Whitespace-only
// gaps between blocks are dropped, so blocks.join('') reproduces clean TipTap output.
// A chapter that is one empty paragraph has no blocks: the editor saves a chapter emptied by
// hand that way, and counts its blocks the same way (documentBlocks in manuscript-revisions).
function splitBlocks(html) {
    const src = String(html ?? '')
    const blocks = []
    let lastIndex = 0
    let match

    BLOCK_RE.lastIndex = 0
    while ((match = BLOCK_RE.exec(src)) !== null) {
        if (match.index > lastIndex) {
            const gap = src.slice(lastIndex, match.index)
            if (gap.trim()) blocks.push(gap)
        }
        blocks.push(match[0])
        lastIndex = match.index + match[0].length
    }
    if (lastIndex < src.length) {
        const tail = src.slice(lastIndex)
        if (tail.trim()) blocks.push(tail)
    }
    if (blocks.length === 0 && src.trim()) blocks.push(src)
    if (blocks.length === 1 && isEmptyTextblock(blocks[0])) return []
    return blocks
}

// Plain text of a single block, matching how the workspace projection degrades HTML.
function blockText(blockHtml) {
    const stripped = String(blockHtml)
        .replace(HR_TAG_RE, `\n${SECTION_BREAK}\n`)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|h[1-6]|blockquote|pre)\s*>/gi, '\n')
        .replace(/<\/(li|tr)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    return decodeEntities(stripped)
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{2,}/g, '\n')
        .trim()
}

// Markdown for a single block. Only bold, italic and color are projected as formatting;
// every other inline tag is intentionally flattened to its text content. A section
// break is the line `* * *`.
function blockMarkdown(blockHtml) {
    return String(blockHtml)
        .split(HR_TAG_RE)
        .map(textMarkdown)
        .join(`\n${SECTION_BREAK}\n`)
        .replace(/\n{2,}/g, '\n')
        .trim()
}

/**
 * A piece of a paragraph with one formatting. A line break is a run with the text `\n`.
 * @typedef {{ text: string, bold: boolean, italic: boolean, color: string | null }} Run
 */

// The marks of runs, in the order they are set when they begin and end together.
const MARK_NAMES = ['bold', 'italic', 'color']

const MARKDOWN_TAGS = {
    bold: () => ['**', '**'],
    italic: () => ['*', '*'],
    color: (color) => [openTag(color), '</span>'],
}

const HTML_TAGS = {
    bold: () => ['<strong>', '</strong>'],
    italic: () => ['<em>', '</em>'],
    color: (color) => [`<span style="${colorStyle(color)}">`, '</span>'],
}

// A line break shows no color, so it has the one of the text around it, or none where that differs.
// Written either way the paragraph then reads the same.
function settleBreakColors(runs) {
    const isBreak = (run) => run.text === '\n'
    return runs.map((run, index) => {
        if (!isBreak(run)) return run
        const before = runs.slice(0, index).findLast((other) => !isBreak(other))
        const after = runs.slice(index + 1).find((other) => !isBreak(other))
        return { ...run, color: before && after && before.color === after.color ? before.color : null }
    })
}

// Runs as text with tags around it. The result depends on the runs alone, not on how the tags were
// nested where they came from: the editor and an Agent nest them differently, and a paragraph must
// read the same after either saved it. Of marks that begin together the one that lasts longest
// goes outside.
function writeRuns(source, tags, writeText) {
    const runs = settleBreakColors(source.filter((run) => run.text))
    let result = ''
    let open = []
    const lasts = (name, from) => {
        let end = from
        while (end < runs.length && runs[end][name] === runs[from][name]) end += 1
        return end
    }
    runs.forEach((run, index) => {
        const holds = (mark) => run[mark.name] === mark.value
        const firstEnded = open.findIndex((mark) => !holds(mark))
        const kept = firstEnded < 0 ? open : open.slice(0, firstEnded)
        for (const mark of open.slice(kept.length).reverse()) result += tags[mark.name](mark.value)[1]
        const added = MARK_NAMES
            .filter((name) => run[name] && !kept.some((mark) => mark.name === name))
            .map((name) => ({ name, value: run[name], end: lasts(name, index) }))
            .sort((left, right) => right.end - left.end)
        for (const mark of added) result += tags[mark.name](mark.value)[0]
        open = [...kept, ...added]
        result += writeText(run.text)
    })
    for (const mark of open.reverse()) result += tags[mark.name](mark.value)[1]
    return result
}

function htmlRuns(html) {
    const colorTags = new Map(findColorTags(html).map((tag) => [tag.start, tag]))
    const colors = []
    const depth = { bold: 0, italic: 0 }
    const runs = []

    for (const match of html.matchAll(/<[^>]+>|[^<]+/g)) {
        const token = match[0]
        const push = (text) => runs.push({ text, bold: depth.bold > 0, italic: depth.italic > 0, color: colors.at(-1) ?? null })
        if (!token.startsWith('<')) {
            push(decodeEntities(token))
            continue
        }

        const colorTag = colorTags.get(match.index)
        if (colorTag) {
            if (colorTag.color) colors.push(colorTag.color)
            else colors.pop()
            continue
        }

        const tagMatch = token.match(/^<\s*(\/?)\s*([a-z0-9-]+)/i)
        if (!tagMatch) continue
        const closing = tagMatch[1] === '/'
        const tag = tagMatch[2].toLowerCase()

        if (tag === 'br') {
            push('\n')
        } else if (tag === 'strong' || tag === 'b') {
            depth.bold = Math.max(0, depth.bold + (closing ? -1 : 1))
        } else if (tag === 'em' || tag === 'i') {
            depth.italic = Math.max(0, depth.italic + (closing ? -1 : 1))
        } else if (closing && /^(p|h[1-6]|blockquote|pre|li|tr)$/.test(tag)) {
            push('\n')
        }
    }
    return runs
}

// Markdown for HTML without section breaks. A line of text that would read as a
// thematic break keeps its first character escaped, so it stays text.
function textMarkdown(html) {
    const markdown = writeRuns(htmlRuns(html), MARKDOWN_TAGS, escapeMarkdownText)

    return markdown
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\t+\n/g, '\n')
        .replace(/\n{2,}/g, '\n')
        .trim()
        .split('\n')
        .map((line) => (THEMATIC_BREAK_RE.test(line) ? line.replace(/[*_-]/, '\\$&') : line))
        .join('\n')
}

// Build the projection text plus, for each block, the [start, end) range it occupies.
function buildProjection(blocks) {
    let text = ''
    const ranges = []
    blocks.forEach((block, index) => {
        const value = blockText(block)
        const separator = text ? '\n\n' : ''
        const start = text.length + separator.length
        text += separator + value
        ranges.push({ blockIndex: index, start, end: text.length })
    })
    return { text, ranges }
}

function buildMarkdownProjection(blocks) {
    let text = ''
    const ranges = []
    blocks.forEach((block, index) => {
        const value = blockMarkdown(block)
        const separator = text && value ? '\n\n' : ''
        const start = text.length + separator.length
        text += separator + value
        ranges.push({ blockIndex: index, start, end: text.length })
    })
    return { text, ranges }
}

function htmlToText(html) {
    return buildProjection(splitBlocks(html)).text
}

function htmlToManuscriptMarkdown(html) {
    return buildMarkdownProjection(splitBlocks(html)).text
}

// A regex that matches old_text with flexible whitespace (Agent may copy it with
// different spacing/newlines than the projection produced). A section break line in
// old_text only matches a whole `* * *` line, never the asterisks of an italic mark
// next to it.
function buildFlexibleMatcher(oldText, flags = '') {
    const pattern = oldText
        .trim()
        .split(SECTION_BREAK_LINE_RE)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
        .join(SECTION_BREAK_LINE_RE.source)
    return new RegExp(pattern, `${flags}m`)
}

function tokenizeInlineMarkdown(value) {
    const colorTags = new Map(findColorTags(value, { escapes: true }).map((tag) => [tag.start, tag]))
    const tokens = []
    let text = ''
    const flushText = () => {
        if (!text) return
        tokens.push({ type: 'text', value: text })
        text = ''
    }

    for (let index = 0; index < value.length;) {
        const char = value[index]
        const colorTag = colorTags.get(index)
        if (colorTag) {
            flushText()
            tokens.push({ type: 'color', color: colorTag.color })
            index = colorTag.end
            continue
        }
        if (char === '\\' && index + 1 < value.length) {
            text += value[index + 1]
            index += 2
            continue
        }
        if (char === '\n') {
            flushText()
            tokens.push({ type: 'break' })
            index += 1
            continue
        }
        if (char === '*') {
            let end = index + 1
            while (end < value.length && value[end] === '*') end += 1
            const length = end - index
            if (length <= 3) {
                flushText()
                tokens.push({ type: 'marker', length })
            } else {
                text += '*'.repeat(length)
            }
            index = end
            continue
        }
        text += char
        index += 1
    }
    flushText()
    return tokens
}

function inlineMarkdownRuns(value) {
    const tokens = tokenizeInlineMarkdown(value)
    // Three asterisks turn both marks over, wherever they stand.
    const turnsBold = (token) => token.type === 'marker' && token.length >= 2
    const turnsItalic = (token) => token.type === 'marker' && token.length !== 2
    // With a mark left open, the asterisks of the paragraph are text.
    const hasMarks = tokens.filter(turnsBold).length % 2 === 0 && tokens.filter(turnsItalic).length % 2 === 0

    const colors = []
    let bold = false
    let italic = false
    const runs = []
    for (const token of tokens) {
        const push = (text) => runs.push({ text, bold, italic, color: colors.at(-1) ?? null })
        if (token.type === 'text') {
            push(token.value)
        } else if (token.type === 'break') {
            push('\n')
        } else if (token.type === 'color') {
            if (token.color) colors.push(token.color)
            else colors.pop()
        } else if (hasMarks) {
            if (turnsBold(token)) bold = !bold
            if (turnsItalic(token)) italic = !italic
        } else {
            push('*'.repeat(token.length))
        }
    }
    return runs
}

function inlineMarkdownToHtml(value) {
    return writeRuns(inlineMarkdownRuns(value), HTML_TAGS, (text) => escapeHtml(text).replace(/\n/g, '<br>'))
}

// Paragraphs are separated by a blank line. A line that is a thematic break (`* * *`,
// `***`, `---`, `___`, ...) is a section break, with or without blank lines around it.
// A color may run over several paragraphs.
function manuscriptMarkdownToHtml(markdown) {
    const blocks = []
    const text = colorEachLine(String(markdown).replace(/\r\n?/g, '\n'), {
        escapes: true,
        isPlain: (line) => THEMATIC_BREAK_RE.test(line),
    })
    for (const paragraph of text.split(/\n{2,}/)) {
        let lines = []
        const flush = () => {
            const content = lines.join('\n').trim()
            if (content) blocks.push(`<p>${inlineMarkdownToHtml(content)}</p>`)
            lines = []
        }
        for (const line of paragraph.split('\n')) {
            if (THEMATIC_BREAK_RE.test(line)) {
                flush()
                blocks.push('<hr>')
            } else {
                lines.push(line)
            }
        }
        flush()
    }
    return blocks.join('')
}

// Each line of old_text that is a thematic break, written as the projection writes a section break.
function normalizeSectionBreaks(markdown) {
    return markdown
        .split('\n')
        .map((line) => (THEMATIC_BREAK_RE.test(line) ? SECTION_BREAK : line))
        .join('\n')
}

// Apply one { oldText -> newText } hunk to chapter HTML.
// Returns { ok: true, newHtml } or { ok: false, error }.
function applyHunk(html, oldText, newText) {
    const rawOld = typeof oldText === 'string' ? normalizeSectionBreaks(oldText.replace(/\r\n?/g, '\n')).trim() : ''
    const rawNew = typeof newText === 'string' ? newText : ''

    // Empty old_text = append new_text as new paragraph(s) at the end of the chapter.
    // This is also the only way to write into an empty chapter (there is no anchor to match).
    // The new text follows the last block that holds something: empty paragraphs at the end
    // stay after it, so it does not open with a blank line.
    if (!rawOld) {
        const appended = manuscriptMarkdownToHtml(rawNew)
        if (!appended) {
            return { ok: false, error: 'old_text 与 new_text 不能同时为空。' }
        }
        const blocks = splitBlocks(html)
        let end = blocks.length
        while (end > 0 && isEmptyTextblock(blocks[end - 1])) end -= 1
        return { ok: true, newHtml: [...blocks.slice(0, end), appended, ...blocks.slice(end)].join('') }
    }

    const blocks = splitBlocks(html)
    const projection = buildMarkdownProjection(blocks)

    let matcher
    try {
        matcher = buildFlexibleMatcher(rawOld, 'g')
    } catch {
        return { ok: false, error: '无法解析 old_text。' }
    }

    const matches = [...projection.text.matchAll(matcher)]
    if (matches.length === 0) {
        return { ok: false, error: '在该章节里找不到 old_text（可能已被改动，或空白/标点不一致）。' }
    }
    if (matches.length > 1) {
        return { ok: false, error: 'old_text 在该章节里出现多次，请补充上下文让它唯一。' }
    }

    const match = matches[0]
    const matchStart = match.index
    const matchEnd = matchStart + match[0].length

    const covered = projection.ranges.filter((range) => range.start < matchEnd && range.end > matchStart)
    if (covered.length === 0) {
        return { ok: false, error: '无法定位 old_text 对应的段落。' }
    }
    const firstBlock = covered[0].blockIndex
    const lastBlock = covered[covered.length - 1].blockIndex

    const sourceText = blocks.slice(firstBlock, lastBlock + 1).map(blockMarkdown).filter(Boolean).join('\n\n')
    const replacedText = sourceText.replace(buildFlexibleMatcher(rawOld), () => rawNew.trim())
    const afterHtml = manuscriptMarkdownToHtml(replacedText)

    const newHtml = [
        ...blocks.slice(0, firstBlock),
        ...(afterHtml ? [afterHtml] : []),
        ...blocks.slice(lastBlock + 1),
    ].join('')

    return { ok: true, newHtml }
}

/**
 * Three-way merge of chapter HTML by block. `mine` (the author's editor) and `theirs` (what is
 * stored now, changed by Agent since) both started from `base`. Changes to different blocks are
 * both kept, and so are insertions at the same place (the author's first). Where both changed
 * the same blocks differently the author's version stays and Agent's goes into `dropped`:
 * `afterHtml` is what Agent had there, which stood at blocks `[start, end)` of `theirs` (equal
 * for a removal: the removed blocks stood in front of block `start`), and `beforeHtml` the base
 * blocks it replaced.
 */
function mergeChapterContent(baseHtml, mineHtml, theirsHtml) {
    const base = splitBlocks(baseHtml)
    const dropped = []
    const merged = mergeBlocks(base, splitBlocks(mineHtml), splitBlocks(theirsHtml), blockMarkdown, ({ mine, theirHunks }) => {
        for (const hunk of theirHunks) {
            dropped.push({
                beforeHtml: base.slice(hunk.start, hunk.end).join(''),
                afterHtml: hunk.blocks.join(''),
                start: hunk.at,
                end: hunk.at + hunk.blocks.length,
            })
        }
        return mine
    })
    return { html: merged.join(''), dropped }
}

// Whether a line of plain text reads as a section break: `* * *` once its spaces are evened out.
// That is how an <hr> reads, and a paragraph typed that way stands for a break just the same:
// neither is text, and neither counts words.
function isSectionBreakLine(line) {
    return String(line).replace(/\s+/g, ' ').trim() === SECTION_BREAK
}

module.exports = {
    applyHunk,
    mergeChapterContent,
    htmlToText,
    htmlToManuscriptMarkdown,
    manuscriptMarkdownToHtml,
    splitBlocks,
    blockText,
    blockMarkdown,
    isSectionBreakLine,
}
