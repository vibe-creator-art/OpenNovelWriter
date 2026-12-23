// The frontmatter of a SKILL.md: YAML between two `---` lines, in which ONW reads and writes the
// name and the description. The Skills page, the server and the launcher all do it with this. The
// Agent gets its skills through Pi's YAML parser, so a text has to read here as it does there. What
// that parser refuses is read here as it stands: the author can see it, and an edit mends it.

/**
 * The frontmatter is empty when the file does not begin with one.
 *
 * @param {string} markdown
 */
function splitFrontmatter(markdown) {
    const normalized = markdown.replace(/\r\n/g, '\n')
    const end = normalized.startsWith('---\n') ? normalized.indexOf('\n---\n', 4) : -1
    if (end < 0) return { frontmatter: '', body: normalized }
    return { frontmatter: normalized.slice(4, end), body: normalized.slice(end + 5) }
}

const joinFrontmatter = (/** @type {string} */ frontmatter, /** @type {string} */ body) => `---\n${frontmatter}\n---\n${body}`

/** YAML indents with these only: a full-width space, say, belongs to the text. */
const isBlank = (/** @type {string} */ line) => /^[ \t]*$/.test(line)

/**
 * The lines of a field: the one that begins with its name, and the indented ones its value goes on in.
 *
 * @param {string[]} lines
 * @param {string} key
 */
function findField(lines, key) {
    const start = lines.findIndex((line) => line.startsWith(key) && /^[ \t]*:/.test(line.slice(key.length)))
    if (start < 0) return null
    let end = start + 1
    for (let at = end; at < lines.length && /^([ \t]|$)/.test(lines[at]); at += 1) {
        if (!isBlank(lines[at])) end = at + 1
    }
    return { start, end }
}

/**
 * The text of a field, however it is written: on one line, wrapped, or as a block after `|` or `>`.
 * Null when the field is not there.
 *
 * @param {string} markdown
 * @param {string} key
 */
function readFrontmatterField(markdown, key) {
    const lines = splitFrontmatter(markdown).frontmatter.split('\n')
    const field = findField(lines, key)
    if (!field) return null
    const first = lines[field.start].replace(/^[^:]*:[ \t]*/, '')
    const more = lines.slice(field.start + 1, field.end)
    const block = /^([|>])[-+]?([1-9]?)[-+]?[ \t]*(?:#.*)?$/.exec(first)
    return block ? readBlock(more, block[1] === '>', Number(block[2])) : readFlow([first, ...more].join('\n').trim())
}

/** In a wrapped text a line break is a space, and of several the first one does not count. */
const unwrap = (/** @type {string} */ gap) => gap.replace(/[ \t]/g, '').slice(1) || ' '

/**
 * @param {string[]} lines
 * @param {boolean} wrapped
 * @param {number} givenIndent 0 when it is that of the first line
 */
function readBlock(lines, wrapped, givenIndent) {
    const indent = givenIndent || lines.find((line) => !isBlank(line))?.search(/[^ ]/)
    const text = lines.map((line) => line.replace(new RegExp(`^ {0,${indent}}`), '')).join('\n')
    // Lines that are indented further keep their breaks.
    return (wrapped ? text.replace(/(?<=^|\n)([^ \t\n][^\n]*)(\n+)(?=[^ \t\n])/g, (_, line, gap) => line + unwrap(gap)) : text).trim()
}

/** @type {Record<string, string>} */
const ESCAPES = {
    '"': '"', '\\': '\\', '/': '/', ' ': ' ', '\t': '\t',
    0: '\0', a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029',
}

/** What double quotes hold. A backslash begins an escape; at the end of a line it takes the break away. */
const readEscapes = (/** @type {string} */ text) => text.replace(/\\\n[ \t]*|[ \t]*\n[ \t\n]*|\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U(00(?:0[\da-fA-F]|10)[\da-fA-F]{4})|([^\n]))/g, (match, x, u, long, char) => {
    const code = x ?? u ?? long
    if (code) return String.fromCodePoint(parseInt(code, 16))
    if (char) return ESCAPES[char] ?? match
    return match.startsWith('\\') ? '' : unwrap(match)
})

/** In double quotes, in single quotes, or without any. @param {string} text */
function readFlow(text) {
    const double = /^"((?:[^"\\]|\\[^])*)"$/.exec(text)
    if (double) return readEscapes(double[1])
    const single = /^'((?:[^']|'')*)'$/.exec(text)
    const unwrapped = (single?.[1] ?? text).replace(/[ \t]*\n[ \t\n]*/g, unwrap)
    return single ? unwrapped.replaceAll("''", "'") : unwrapped
}

/** On one line: YAML takes a JSON string as it is, with its quotes, backslashes and line breaks escaped. */
const writeField = (/** @type {string} */ key, /** @type {string} */ text) => `${key}: ${JSON.stringify(text)}`

/**
 * Puts another text into a field, whose old one goes with all its lines. The rest stays as it is.
 *
 * @param {string} markdown
 * @param {string} key
 * @param {string} text
 */
function setFrontmatterField(markdown, key, text) {
    const { frontmatter, body } = splitFrontmatter(markdown)
    if (!frontmatter) return body
    const lines = frontmatter.split('\n')
    const { start, end } = findField(lines, key) ?? { start: lines.length, end: lines.length }
    lines.splice(start, end - start, writeField(key, text))
    return joinFrontmatter(lines.join('\n'), body)
}

module.exports = { joinFrontmatter, readFrontmatterField, setFrontmatterField, splitFrontmatter, writeField }
