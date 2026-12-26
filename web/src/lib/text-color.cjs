// Coloured text in the manuscript. In every kind of source it is a span with a color style: in the
// chapter's HTML, in the Markdown an Agent reads and writes, and in text typed or pasted by the author.
// Only the color of such a tag counts; a span without one is not a tag of ours and stays what it is.

const COLOR_NAMES = new Map(`
    aliceblue f0f8ff, antiquewhite faebd7, aqua 00ffff, aquamarine 7fffd4, azure f0ffff, beige f5f5dc,
    bisque ffe4c4, black 000000, blanchedalmond ffebcd, blue 0000ff, blueviolet 8a2be2, brown a52a2a,
    burlywood deb887, cadetblue 5f9ea0, chartreuse 7fff00, chocolate d2691e, coral ff7f50,
    cornflowerblue 6495ed, cornsilk fff8dc, crimson dc143c, cyan 00ffff, darkblue 00008b, darkcyan 008b8b,
    darkgoldenrod b8860b, darkgray a9a9a9, darkgreen 006400, darkgrey a9a9a9, darkkhaki bdb76b,
    darkmagenta 8b008b, darkolivegreen 556b2f, darkorange ff8c00, darkorchid 9932cc, darkred 8b0000,
    darksalmon e9967a, darkseagreen 8fbc8f, darkslateblue 483d8b, darkslategray 2f4f4f, darkslategrey 2f4f4f,
    darkturquoise 00ced1, darkviolet 9400d3, deeppink ff1493, deepskyblue 00bfff, dimgray 696969,
    dimgrey 696969, dodgerblue 1e90ff, firebrick b22222, floralwhite fffaf0, forestgreen 228b22,
    fuchsia ff00ff, gainsboro dcdcdc, ghostwhite f8f8ff, gold ffd700, goldenrod daa520, gray 808080,
    green 008000, greenyellow adff2f, grey 808080, honeydew f0fff0, hotpink ff69b4, indianred cd5c5c,
    indigo 4b0082, ivory fffff0, khaki f0e68c, lavender e6e6fa, lavenderblush fff0f5, lawngreen 7cfc00,
    lemonchiffon fffacd, lightblue add8e6, lightcoral f08080, lightcyan e0ffff, lightgoldenrodyellow fafad2,
    lightgray d3d3d3, lightgreen 90ee90, lightgrey d3d3d3, lightpink ffb6c1, lightsalmon ffa07a,
    lightseagreen 20b2aa, lightskyblue 87cefa, lightslategray 778899, lightslategrey 778899,
    lightsteelblue b0c4de, lightyellow ffffe0, lime 00ff00, limegreen 32cd32, linen faf0e6, magenta ff00ff,
    maroon 800000, mediumaquamarine 66cdaa, mediumblue 0000cd, mediumorchid ba55d3, mediumpurple 9370db,
    mediumseagreen 3cb371, mediumslateblue 7b68ee, mediumspringgreen 00fa9a, mediumturquoise 48d1cc,
    mediumvioletred c71585, midnightblue 191970, mintcream f5fffa, mistyrose ffe4e1, moccasin ffe4b5,
    navajowhite ffdead, navy 000080, oldlace fdf5e6, olive 808000, olivedrab 6b8e23, orange ffa500,
    orangered ff4500, orchid da70d6, palegoldenrod eee8aa, palegreen 98fb98, paleturquoise afeeee,
    palevioletred db7093, papayawhip ffefd5, peachpuff ffdab9, peru cd853f, pink ffc0cb, plum dda0dd,
    powderblue b0e0e6, purple 800080, rebeccapurple 663399, red ff0000, rosybrown bc8f8f, royalblue 4169e1,
    saddlebrown 8b4513, salmon fa8072, sandybrown f4a460, seagreen 2e8b57, seashell fff5ee, sienna a0522d,
    silver c0c0c0, skyblue 87ceeb, slateblue 6a5acd, slategray 708090, slategrey 708090, snow fffafa,
    springgreen 00ff7f, steelblue 4682b4, tan d2b48c, teal 008080, thistle d8bfd8, tomato ff6347,
    turquoise 40e0d0, violet ee82ee, wheat f5deb3, white ffffff, whitesmoke f5f5f5, yellow ffff00,
    yellowgreen 9acd32
`.split(',').map((entry) => /** @type {[string, string]} */ (entry.trim().split(' '))))

const clamp = (/** @type {number} */ value, /** @type {number} */ most) => Math.min(most, Math.max(0, value))

const toHex = (/** @type {number[]} */ channels) =>
    `#${channels.map((channel) => Math.round(clamp(channel, 255)).toString(16).padStart(2, '0')).join('')}`

/** @returns {[number, number, number]} */
function hslToRgb(/** @type {number} */ hue, /** @type {number} */ saturation, /** @type {number} */ lightness) {
    const channel = (/** @type {number} */ offset) => {
        const at = (((offset + hue / 30) % 12) + 12) % 12
        return 255 * (lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(at - 3, 9 - at, 1)))
    }
    return [channel(0), channel(8), channel(4)]
}

/**
 * A CSS color as `#rrggbb`: a hex color, a color name, rgb() or hsl(). Text has no transparency
 * here, so an alpha value is dropped. Null for anything else.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function parseColor(value) {
    const text = String(value ?? '').trim().toLowerCase().replace(/\s*!important$/, '')

    const digits = /^#([0-9a-f]+)$/.exec(text)?.[1]
    if (digits) {
        if (digits.length === 3 || digits.length === 4) return `#${[...digits.slice(0, 3)].map((digit) => digit + digit).join('')}`
        return digits.length === 6 || digits.length === 8 ? `#${digits.slice(0, 6)}` : null
    }

    const call = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(text)
    if (call) {
        const parts = call[2].trim().split(/\s*[,/]\s*|\s+/)
        if (parts.length < 3 || parts.length > 4) return null
        const [first, second, third] = parts
        if (call[1] === 'rgb') {
            if (![first, second, third].every((part) => /^\d+(\.\d+)?%?$/.test(part))) return null
            return toHex([first, second, third].map((part) => (part.endsWith('%') ? parseFloat(part) * 2.55 : parseFloat(part))))
        }
        if (!/^-?\d+(\.\d+)?(deg)?$/.test(first) || ![second, third].every((part) => /^\d+(\.\d+)?%$/.test(part))) return null
        return toHex(hslToRgb(parseFloat(first), clamp(parseFloat(second) / 100, 1), clamp(parseFloat(third) / 100, 1)))
    }

    const named = COLOR_NAMES.get(text)
    return named ? `#${named}` : null
}

/**
 * The style of coloured text in stored HTML, spelled as a browser spells it: what the server writes
 * is then the same text the editor saves.
 * @param {string} color `#rrggbb`
 */
function colorStyle(color) {
    const channels = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
    return `color: rgb(${channels.join(', ')});`
}

const TAG_RE = /<span\b[^<>\n]*>|<\/span[^\S\n]*>/gi
const TAG_OR_ESCAPE_RE = new RegExp(`\\\\[\\s\\S]|${TAG_RE.source}`, 'gi')

/** The color a `<span …>` tag sets, or null. */
function tagColor(/** @type {string} */ tag) {
    const style = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const declared = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style?.[1] ?? style?.[2] ?? '')
    return declared ? parseColor(declared[1]) : null
}

/**
 * @typedef {{ start: number, end: number, color: string | null }} ColorTag a tag at `[start, end)`; `color` is null for a closing one
 */

/**
 * The tags in a text that color something, in reading order. Each opening tag has its closing one:
 * a tag without a partner, or without a color, is left out.
 * @param {string} text
 * @param {{ escapes?: boolean }} [options] `escapes`: a character after a backslash is text, as in Markdown
 * @returns {ColorTag[]}
 */
function findColorTags(text, options = {}) {
    if (!/<span\b/i.test(text)) return []
    /** @type {ColorTag[]} */
    const tags = []
    /** @type {ColorTag[]} */
    const open = []
    for (const match of text.matchAll(options.escapes ? TAG_OR_ESCAPE_RE : TAG_RE)) {
        const tag = match[0]
        if (tag.startsWith('\\')) continue
        const place = { start: match.index, end: match.index + tag.length }
        if (!tag.startsWith('</')) {
            open.push({ ...place, color: tagColor(tag) })
            continue
        }
        const opening = open.pop()
        if (opening?.color) tags.push(opening, { ...place, color: null })
    }
    return tags.sort((left, right) => left.start - right.start)
}

/**
 * The text without its color tags, in pieces of one color each. Inside a colored piece another tag
 * may set its own color.
 * @param {string} text
 * @param {{ escapes?: boolean }} [options]
 * @returns {Array<{ text: string, color: string | null }>}
 */
function splitColors(text, options) {
    /** @type {Array<{ text: string, color: string | null }>} */
    const pieces = []
    /** @type {string[]} */
    const colors = []
    let at = 0
    const take = (/** @type {number} */ end) => {
        if (end > at) pieces.push({ text: text.slice(at, end), color: colors.at(-1) ?? null })
    }
    for (const tag of findColorTags(text, options)) {
        take(tag.start)
        at = tag.end
        if (tag.color) colors.push(tag.color)
        else colors.pop()
    }
    take(text.length)
    return pieces
}

const openTag = (/** @type {string} */ color) => `<span style="color:${color}">`

/**
 * The same text with every line complete in itself: a color that runs over several lines is closed
 * at the end of each and set again on the next. A line that held nothing but tags is taken out.
 * @param {string} text
 * @param {{ escapes?: boolean, isPlain?: (line: string) => boolean }} [options] `isPlain`: lines that take no color, as a section break
 */
function colorEachLine(text, options = {}) {
    const tags = findColorTags(text, options)
    if (tags.length === 0) return text
    /** @type {string[]} */
    const lines = []
    /** @type {string[]} */
    const colors = []
    let next = 0
    let start = 0
    for (const line of text.split('\n')) {
        const end = start + line.length
        const before = colors.map(openTag).join('')
        let own = ''
        let at = start
        const first = next
        for (; next < tags.length && tags[next].start < end; next += 1) {
            const tag = tags[next]
            own += text.slice(at, tag.start)
            at = tag.end
            if (tag.color) colors.push(tag.color)
            else colors.pop()
        }
        own += text.slice(at, end)
        const tagged = next > first
        if (!own.trim() || (!tagged && options.isPlain?.(line))) {
            if (!tagged) lines.push(line)
        } else {
            lines.push(before + line + '</span>'.repeat(colors.length))
        }
        start = end + 1
    }
    return lines.join('\n')
}

module.exports = {
    colorEachLine,
    colorStyle,
    findColorTags,
    openTag,
    parseColor,
    splitColors,
}
