import { createLineLocator, findFencedLines, splitTemplateLines, type TemplateScan, type TemplateTag } from '@/lib/prompt-template-scan'

/**
 * Private-use characters the engine writes into a template so that, after rendering, it can tell which output
 * came from which source line. None of them occurs in the sources or the values of the render.
 */
export type TemplateMarkers = {
    /** Starts a source line that holds a tag. */
    lineStart: string
    /** Ends a source line that holds a tag. */
    lineEnd: string
    componentStart: string
    componentEnd: string
    /** Separates the messages of one prompt. */
    message: string
}

/** The template functions a prepared source calls; none of them can be written by an author. */
export type TemplateFunctionNames = {
    /** `at(sourceIndex, line)` records which statement runs next and returns ''. */
    at: string
    /** `check(value)` returns the value, or throws when it holds too much text or a function. */
    check: string
    /** `clean(value)` applies the whitespace rules to a captured value. */
    clean: string
}

const MARKER_NAMES = ['lineStart', 'lineEnd', 'componentStart', 'componentEnd', 'message'] as const

export function pickTemplateMarkers(texts: readonly string[]): TemplateMarkers {
    const chosen: string[] = []
    for (let code = 0xe000; code <= 0xf8ff && chosen.length < MARKER_NAMES.length; code += 1) {
        const char = String.fromCharCode(code)
        if (!texts.some((text) => text.includes(char))) chosen.push(char)
    }
    if (chosen.length < MARKER_NAMES.length) throw new Error('No free private-use characters for the template markers')
    return Object.fromEntries(MARKER_NAMES.map((name, index) => [name, chosen[index]])) as TemplateMarkers
}

/**
 * Rewrites one template source so that rendering it follows the whitespace rules: leading and trailing
 * whitespace of each line outside raw blocks and code fences is dropped, every line holding a tag is wrapped
 * in markers, and every captured value is cleaned right after its `endset`. Every statement that can fail
 * first records its place with `at`, and every expression of a variable, `if`, `elif` or `set` tag passes
 * through `check`. Every import sees its importer's variables. The line count stays the same.
 *
 * Every tag a branch or a capture starts or ends at sits on a wrapped line, so whatever the template skips
 * or captures, the output still pairs each line start with a line end: a skipped branch joins the start of
 * the line it opens on to the end of the line it closes on, which then holds what those two lines kept.
 */
export function prepareTemplateSource(scan: TemplateScan, markers: TemplateMarkers, functions: TemplateFunctionNames, sourceIndex: number) {
    const { source } = scan
    const lines = splitTemplateLines(scan)
    const fenced = findFencedLines(source, lines)
    const lineAt = createLineLocator(source)
    const captures: string[][] = []
    const at = (tag: TemplateTag) => `${functions.at}(${sourceIndex}, ${lineAt(tag.start)})`

    const tagText = (tag: TemplateTag) => {
        const text = source.slice(tag.start, tag.end)
        if (tag.kind === 'block' && (tag.name === 'include' || tag.name === 'from')) {
            return `{{${text.startsWith('{%-') ? '-' : ''} ${at(tag)} }}${tag.name === 'from' ? importWithContext(source, tag) : text}`
        }
        const expression = findExpression(tag)
        if (!expression) return text
        const [from, to] = expression
        return `${source.slice(tag.start, from)}${at(tag)} or ${functions.check}(${source.slice(from, to)})${source.slice(to, tag.end)}`
    }

    const afterTag = (tag: TemplateTag) => {
        if (tag.kind !== 'block') return ''
        if (tag.name === 'set' && !tag.tokens.some((token) => token.type === 'operator' && token.value === '=')) {
            captures.push(tag.tokens.slice(1).filter((token) => token.type === 'symbol').map((token) => token.value))
        }
        if (tag.name !== 'endset') return ''
        return (captures.pop() ?? []).map((name) => `{% set ${name} = ${at(tag)} or ${functions.clean}(${name}) %}`).join('')
    }

    return lines.map((line, index) => {
        const hasTag = line.fragments.some((fragment) => fragment.kind === 'tag')
        const last = line.fragments.length - 1
        let text = ''
        line.fragments.forEach((fragment, position) => {
            if (fragment.kind === 'tag') {
                text += tagText(fragment.tag) + afterTag(fragment.tag)
                return
            }
            let part = source.slice(fragment.start, fragment.end)
            if (fragment.kind === 'text' && !fenced[index]) {
                if (position === 0) part = part.replace(/^\s+/, '')
                if (position === last) part = part.replace(/\s+$/, '')
            }
            text += part
        })
        return hasTag ? markers.lineStart + text + markers.lineEnd : text
    }).join('\n')
}

/** Native imports run the component without its importer's variables; ours see them, as an include does. */
function importWithContext(source: string, tag: TemplateTag) {
    const text = source.slice(tag.start, tag.end)
    const [beforeLast, last] = tag.tokens.slice(-2)
    if (!last) return text
    if (beforeLast?.type === 'symbol' && beforeLast.value === 'with' && last.type === 'symbol' && last.value === 'context') return text
    return `${source.slice(tag.start, last.end)} with context${source.slice(last.end, tag.end)}`
}

/** Where the expression of a variable tag, an `if`/`elif` tag or an assigning `set` tag starts and ends. */
function findExpression(tag: TemplateTag): [number, number] | null {
    const { tokens } = tag
    const last = tokens.at(-1)
    if (!last) return null
    if (tag.kind === 'variable') return [tokens[0].start, last.end]
    if (tag.kind !== 'block') return null
    if ((tag.name === 'if' || tag.name === 'elif') && tokens.length > 1) return [tokens[1].start, last.end]
    if (tag.name !== 'set') return null
    const assignment = tokens.findIndex((token) => token.type === 'operator' && token.value === '=')
    return assignment >= 0 && assignment < tokens.length - 1 ? [tokens[assignment + 1].start, last.end] : null
}

/** Rule 7: a value loses its leading blank lines and its trailing whitespace; a blank value is ''. */
export function normalizeTemplateValue(value: string | null | undefined) {
    return (value ?? '').replace(/^(?:[^\S\n]*\n)+/, '').replace(/\s+$/, '')
}

/** Rules 3, 4 and 6 on a rendered message. */
export function finishRenderedMessage(text: string, markers: TemplateMarkers) {
    return normalizeBlankLines(removeMarkers(text, markers))
}

/** A captured value follows the same rules and is trimmed; its start and end count as line boundaries. */
export function cleanCapturedText(value: unknown, markers: TemplateMarkers) {
    return normalizeBlankLines(removeMarkers(markers.lineStart + String(value ?? '') + markers.lineEnd, markers))
}

function removeMarkers(text: string, markers: TemplateMarkers) {
    const { lineStart, lineEnd, componentStart, componentEnd } = markers
    // A line with a tag that rendered nothing (or whitespace) goes, with its newline. Repeated, because a
    // line that includes a component is empty only once the component's own empty lines are gone.
    const emptyLine = new RegExp(`${lineStart}[\\s${componentStart}${componentEnd}]*${lineEnd}\\n?`, 'g')
    let current = text
    for (let previous = ''; previous !== current;) {
        previous = current
        current = current.replace(emptyLine, '')
    }
    return current
        .replace(new RegExp(`${componentStart}\\s+`, 'g'), componentStart)
        .replace(new RegExp(`\\s+${componentEnd}`, 'g'), componentEnd)
        .replace(new RegExp(`[${lineStart}${lineEnd}${componentStart}${componentEnd}]`, 'g'), '')
}

function normalizeBlankLines(text: string) {
    return text
        .split('\n')
        .map((line) => (/\S/.test(line) ? line : ''))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}
