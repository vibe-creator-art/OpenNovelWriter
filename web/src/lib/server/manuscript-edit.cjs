/* eslint-disable @typescript-eslint/no-require-imports */
// Block-level search/replace for manuscript (chapter) HTML.
//
// Chapter content is stored as TipTap HTML (a flat sequence of block elements such
// as <p>, <h2>, <blockquote>, <hr>). Agent reads a Markdown projection that preserves
// bold and italic marks and shows a section break (<hr>) as a line `* * *`, then
// proposes { old_text -> new_text } search/replace hunks against it. This module
// performs the matching and the limited HTML/Markdown round trip while leaving
// untouched blocks byte-identical.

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

// Markdown for a single block. Only bold and italic are projected as formatting;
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

// Markdown for HTML without section breaks. A line of text that would read as a
// thematic break keeps its first character escaped, so it stays text.
function textMarkdown(html) {
    const tokens = html.match(/<[^>]+>|[^<]+/g) ?? []
    let markdown = ''

    for (const token of tokens) {
        if (!token.startsWith('<')) {
            markdown += escapeMarkdownText(decodeEntities(token))
            continue
        }

        const tagMatch = token.match(/^<\s*(\/?)\s*([a-z0-9-]+)/i)
        if (!tagMatch) continue
        const closing = tagMatch[1] === '/'
        const tag = tagMatch[2].toLowerCase()

        if (tag === 'br') {
            markdown += '\n'
        } else if (tag === 'strong' || tag === 'b') {
            markdown += '**'
        } else if (tag === 'em' || tag === 'i') {
            markdown += '*'
        } else if (closing && /^(p|h[1-6]|blockquote|pre|li|tr)$/.test(tag)) {
            markdown += '\n'
        }
    }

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
    const tokens = []
    let text = ''
    const flushText = () => {
        if (!text) return
        tokens.push({ type: 'text', value: text })
        text = ''
    }

    for (let index = 0; index < value.length;) {
        const char = value[index]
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

function markerStateAfter(tokens) {
    let bold = false
    let italic = false
    for (const token of tokens) {
        if (token.type !== 'marker') continue
        if (token.length === 1) {
            italic = !italic
        } else if (token.length === 2) {
            bold = !bold
        } else if (bold && italic) {
            bold = false
            italic = false
        } else if (bold) {
            bold = false
            italic = true
        } else if (italic) {
            italic = false
            bold = true
        } else {
            bold = true
            italic = true
        }
    }
    return { bold, italic }
}

function inlineMarkdownToHtml(value) {
    const tokens = tokenizeInlineMarkdown(String(value))
    const finalState = markerStateAfter(tokens)
    const hasBalancedMarks = !finalState.bold && !finalState.italic
    if (!hasBalancedMarks) {
        return tokens.map((token) => {
            if (token.type === 'break') return '<br>'
            if (token.type === 'marker') return '*'.repeat(token.length)
            return escapeHtml(token.value)
        }).join('')
    }

    let html = ''
    const stack = []
    const tagByMark = { bold: 'strong', italic: 'em' }
    const toggleMark = (mark) => {
        const openIndex = stack.lastIndexOf(mark)
        if (openIndex < 0) {
            html += `<${tagByMark[mark]}>`
            stack.push(mark)
            return
        }

        const temporarilyClosed = stack.splice(openIndex + 1)
        for (let index = temporarilyClosed.length - 1; index >= 0; index -= 1) {
            html += `</${tagByMark[temporarilyClosed[index]]}>`
        }
        html += `</${tagByMark[mark]}>`
        stack.pop()
        for (const nestedMark of temporarilyClosed) {
            html += `<${tagByMark[nestedMark]}>`
            stack.push(nestedMark)
        }
    }

    for (const token of tokens) {
        if (token.type === 'text') {
            html += escapeHtml(token.value)
        } else if (token.type === 'break') {
            html += '<br>'
        } else if (token.length === 1) {
            toggleMark('italic')
        } else if (token.length === 2) {
            toggleMark('bold')
        } else {
            const hasBold = stack.includes('bold')
            const hasItalic = stack.includes('italic')
            if (hasBold && hasItalic) {
                toggleMark('italic')
                toggleMark('bold')
            } else if (hasBold) {
                toggleMark('bold')
                toggleMark('italic')
            } else if (hasItalic) {
                toggleMark('italic')
                toggleMark('bold')
            } else {
                toggleMark('bold')
                toggleMark('italic')
            }
        }
    }
    return html
}

// Paragraphs are separated by a blank line. A line that is a thematic break (`* * *`,
// `***`, `---`, `___`, ...) is a section break, with or without blank lines around it.
function manuscriptMarkdownToHtml(markdown) {
    const blocks = []
    for (const paragraph of String(markdown).replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
        let lines = []
        const flush = () => {
            const text = lines.join('\n').trim()
            if (text) blocks.push(`<p>${inlineMarkdownToHtml(text)}</p>`)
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

// LCS-based block diff: which original blocks were deleted, which final blocks inserted.
function diffBlockOps(aKeys, bKeys) {
    const n = aKeys.length
    const m = bKeys.length
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            dp[i][j] = aKeys[i] === bKeys[j]
                ? dp[i + 1][j + 1] + 1
                : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
    }

    const ops = []
    let i = 0
    let j = 0
    while (i < n && j < m) {
        if (aKeys[i] === bKeys[j]) {
            ops.push({ type: 'equal', b: j })
            i += 1
            j += 1
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            ops.push({ type: 'delete', a: i })
            i += 1
        } else {
            ops.push({ type: 'insert', b: j })
            j += 1
        }
    }
    while (i < n) { ops.push({ type: 'delete', a: i }); i += 1 }
    while (j < m) { ops.push({ type: 'insert', b: j }); j += 1 }
    return ops
}

// One side's changes against the base, as runs of replaced base blocks. `start`/`end` are base
// block positions (end exclusive; equal for a pure insertion), `blocks` is what the side has there,
// starting at the side's own block `at`. `kept[i]` is the side's own block for base block i when
// the side left it alone.
function changeHunks(baseKeys, sideBlocks) {
    const hunks = []
    const kept = []
    let current = null
    let basePos = 0
    let sidePos = 0
    for (const op of diffBlockOps(baseKeys, sideBlocks.map(blockMarkdown))) {
        if (op.type === 'equal') {
            if (current) hunks.push(current)
            current = null
            kept[basePos] = sideBlocks[op.b]
            basePos += 1
            sidePos += 1
            continue
        }
        if (!current) current = { start: basePos, end: basePos, blocks: [], at: sidePos }
        if (op.type === 'delete') {
            basePos += 1
            current.end = basePos
        } else {
            current.blocks.push(sideBlocks[op.b])
            sidePos += 1
        }
    }
    if (current) hunks.push(current)
    return { hunks, kept }
}

function sameBlocks(a, b) {
    return a.length === b.length && a.every((block, index) => blockMarkdown(block) === blockMarkdown(b[index]))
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
    const baseKeys = base.map(blockMarkdown)
    const mine = changeHunks(baseKeys, splitBlocks(mineHtml))
    const theirs = changeHunks(baseKeys, splitBlocks(theirsHtml))
    const merged = []
    const dropped = []
    let pos = 0
    let i = 0
    let j = 0

    // Blocks neither side touched, up to base position `to`.
    const emitKept = (to) => {
        for (; pos < to; pos += 1) merged.push(mine.kept[pos])
    }
    // One side's version of base[lo, hi) given its hunks inside that range.
    const render = (side, hunks, lo, hi) => {
        const out = []
        let at = lo
        for (const hunk of hunks) {
            for (; at < hunk.start; at += 1) out.push(side.kept[at])
            out.push(...hunk.blocks)
            at = hunk.end
        }
        for (; at < hi; at += 1) out.push(side.kept[at])
        return out
    }
    // Hunks whose ends only touch do not collide, except two insertions at the same place.
    const before = (a, b) => a.end <= b.start && !(a.start === a.end && b.start === b.end && a.start === b.start)

    while (i < mine.hunks.length || j < theirs.hunks.length) {
        const a = mine.hunks[i]
        const b = theirs.hunks[j]
        if (!b || (a && before(a, b))) {
            emitKept(a.start)
            merged.push(...a.blocks)
            pos = a.end
            i += 1
            continue
        }
        if (!a || before(b, a)) {
            emitKept(b.start)
            merged.push(...b.blocks)
            pos = b.end
            j += 1
            continue
        }

        // The two hunks cover common base blocks. Pull in every later hunk that reaches into the range.
        const lo = Math.min(a.start, b.start)
        let hi = Math.max(a.end, b.end)
        const mineHunks = [a]
        const theirHunks = [b]
        i += 1
        j += 1
        for (;;) {
            if (i < mine.hunks.length && mine.hunks[i].start < hi) {
                hi = Math.max(hi, mine.hunks[i].end)
                mineHunks.push(mine.hunks[i])
                i += 1
            } else if (j < theirs.hunks.length && theirs.hunks[j].start < hi) {
                hi = Math.max(hi, theirs.hunks[j].end)
                theirHunks.push(theirs.hunks[j])
                j += 1
            } else {
                break
            }
        }

        emitKept(lo)
        const mineBlocks = render(mine, mineHunks, lo, hi)
        const theirBlocks = render(theirs, theirHunks, lo, hi)
        merged.push(...mineBlocks)
        if (lo === hi) {
            if (!sameBlocks(mineBlocks, theirBlocks)) merged.push(...theirBlocks)
        } else if (!sameBlocks(mineBlocks, theirBlocks)) {
            for (const hunk of theirHunks) {
                dropped.push({
                    beforeHtml: base.slice(hunk.start, hunk.end).join(''),
                    afterHtml: hunk.blocks.join(''),
                    start: hunk.at,
                    end: hunk.at + hunk.blocks.length,
                })
            }
        }
        pos = hi
    }
    emitKept(base.length)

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
