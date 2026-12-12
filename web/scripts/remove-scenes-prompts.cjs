#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Part of the finish step of migration 20261212120000_remove_scenes, called by finishSceneRemoval
 * (scripts/remove-scenes.cjs) while the table "_SceneChapterMap" (scene id -> chapter id) still exists:
 * stored prompt data that speaks of scenes is rewritten once to speak of chapters.
 *
 * Templates (Prompt.messagesJson, every version in Prompt.historyJson). The app renders the messages of a
 * prompt as one template, in order, so a variable set in one message is seen in the ones after it; they
 * are read and rewritten that way here too. A history version is an earlier first message: it is read
 * in that place, followed by the prompt's other messages. A component is rendered inside the templates
 * that include it and sees their variables. Continuation draft snapshots hold rendered messages only, so
 * they have no template text. Only template code is read, with Nunjucks' own lexer: text, comments,
 * string literals and raw blocks are never touched.
 * - The context object `scene` becomes `chapter`; `chapterOutline` becomes `outline` and
 *   `hasChapterOutline` becomes `hasOutline`, every other key keeps its name. Members called `scene`
 *   (`foo.scene`) and local variables called `scene` (set, for, macro and call arguments) are not it.
 * - Scenes picked in a content-selection input are folded into its chapters, and `inputs.X.scene` goes
 *   away. For each input X a template reads `.scene` of:
 *   - when the template also reads X.chapter, the scene part is removed: an `if` block on X.scene whose
 *     body prints only X.scene, when a sibling prints the same of X.chapter (bare or in an `if` on
 *     X.chapter), and an `or` operand X.scene.* beside an X.chapter.* operand that is true whenever it is;
 *   - when it does not, `.scene` becomes `.chapter`, provided nothing else rendered with the template
 *     (the components it includes, the prompts and versions that include it) reads X.chapter, X.scene or
 *     X's whole value, so nothing gets printed twice;
 *   - anything else (and any use that cannot be resolved to one input) is not guessed at.
 * The messages of a prompt (or a version with the messages after the first) are rewritten together or
 * not at all, and a version only when the messages after the first come out as the prompt's own do. The
 * rewrite is then rendered against the original with stand-in values; when the two disagree, or when a
 * rule above does not apply, the template stays as it is and the summary names it (owner, prompt,
 * messages or version) for the owner to fix by hand. A template Nunjucks rejects (the app shows it as it
 * is) only has `scene` itself renamed, and only when it, and what includes it, has no variable `scene`
 * or `chapter` of its own and it reads no input's `.scene`.
 *
 * Input definitions (Prompt.inputsJson and the definitions in draft snapshots): the content-selection
 * option `scene` merges into `chapter` (enabled when either was, chapter's treatAs unless only the scene
 * was enabled) and `label.sceneTreatAs` becomes `label.chapterTreatAs`.
 *
 * Selections in draft snapshots (`inputValues` and `inputs.contentSelection`): `{kind:'scene', sceneId}`
 * becomes `{kind:'chapter', chapterId}` of its chapter, unless that chapter is selected already; a scene
 * with no chapter in the map is dropped.
 *
 * Rows that need nothing keep their bytes; updatedAt is not touched. Running it again changes nothing.
 */

const nunjucks = require('nunjucks')
const lexer = require('nunjucks/src/lexer')
const parser = require('nunjucks/src/parser')

const MAP_TABLE = '_SceneChapterMap'

/** Keys of the context object `scene` and what they are called on `chapter`. */
const ROOT_KEYS = {
    text: 'text',
    previousText: 'previousText',
    followText: 'followText',
    hasPreviousText: 'hasPreviousText',
    hasFollowText: 'hasFollowText',
    chapterOutline: 'outline',
    hasChapterOutline: 'hasOutline',
    actOutline: 'actOutline',
    hasActOutline: 'hasActOutline',
}
/** Keys `chapter` has that `scene` did not: `scene.outline` read nothing and must not start reading. */
const NEW_ROOT_KEYS = new Set(Object.values(ROOT_KEYS).filter((key) => !Object.hasOwn(ROOT_KEYS, key)))
/** Names a template can read that are never a prompt input. */
const KNOWN_NAMES = new Set(['novel', 'instruction', 'loop', 'caller', 'range', 'cycler', 'joiner', 'roll', 'termsfrom'])
const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'if', 'else'])
/** Members of an input that hold its whole value. */
const WHOLE_MEMBERS = new Set(['value', 'text'])

const BLOCK_ENDS = {
    if: 'endif', ifAsync: 'endif', for: 'endfor', asyncEach: 'endeach', asyncAll: 'endall', macro: 'endmacro',
    call: 'endcall', filter: 'endfilter', block: 'endblock', switch: 'endswitch', raw: 'endraw', verbatim: 'endverbatim',
}
const MIDDLE_TAGS = {
    elif: ['if', 'ifAsync'], elseif: ['if', 'ifAsync'], else: ['if', 'ifAsync', 'for', 'asyncEach', 'asyncAll'],
    case: ['switch'], default: ['switch'],
}
const LOOP_TAGS = new Set(['for', 'asyncEach', 'asyncAll'])
const INCLUDING_TAGS = new Set(['include', 'import', 'from', 'extends'])

// ---------------------------------------------------------------------------
// Lexing, with the positions of every token in the source.

/** The template as data, comments and tags; a tag keeps its code tokens without whitespace. */
function lexTemplate(text) {
    const tokenizer = lexer.lex(text)
    const items = []
    let tag = null
    for (;;) {
        const start = tokenizer.index
        const token = tokenizer.nextToken()
        if (!token) break
        const end = tokenizer.index
        if (tag) {
            if (token.type !== lexer.TOKEN_BLOCK_END && token.type !== lexer.TOKEN_VARIABLE_END) {
                if (token.type === lexer.TOKEN_STRING) tag.code.push({ type: token.type, value: token.value, start, end, quote: text.charAt(start) })
                else if (token.type !== lexer.TOKEN_WHITESPACE) tag.code.push({ type: token.type, value: token.value, start, end })
                continue
            }
            tag.end = end
            tag.rtrim = token.value.startsWith('-')
            tag.name = tag.kind === 'block' && tag.code[0]?.type === lexer.TOKEN_SYMBOL ? tag.code[0].value : null
            tag.index = items.length
            items.push(tag)
            const closed = tag
            tag = null
            // A raw block is text up to its end tag, found the way the Nunjucks parser finds it.
            if ((closed.name === 'raw' || closed.name === 'verbatim') && closed.code.length === 1) {
                const rawEnd = findRawEnd(text, end, closed.name)
                if (rawEnd === -1) throw new Error(`{% ${closed.name} %} is not closed.`)
                if (rawEnd > end) items.push({ type: 'data', start: end, end: rawEnd, raw: true, index: items.length })
                tokenizer.index = rawEnd
            }
        } else if (token.type === lexer.TOKEN_DATA) {
            items.push({ type: 'data', start, end, index: items.length })
        } else if (token.type === lexer.TOKEN_COMMENT) {
            const value = token.value
            items.push({ type: 'comment', start, end, ltrim: value.charAt(2) === '-', rtrim: value.charAt(value.length - 3) === '-', index: items.length })
        } else if (token.type === lexer.TOKEN_BLOCK_START || token.type === lexer.TOKEN_VARIABLE_START) {
            tag = { type: 'tag', kind: token.type === lexer.TOKEN_BLOCK_START ? 'block' : 'var', start, ltrim: token.value.endsWith('-'), code: [] }
        } else {
            throw new Error(`Unexpected ${token.type} outside a tag.`)
        }
    }
    if (tag) throw new Error('A tag is not closed.')
    return items
}

function findRawEnd(text, from, tagName) {
    const pattern = new RegExp(`^([\\s\\S]*?){%\\s*(${tagName}|end${tagName})\\s*(?=%})%}`)
    let index = from
    let level = 1
    for (;;) {
        const match = pattern.exec(text.slice(index))
        if (!match) return -1
        level += match[2] === tagName ? 1 : -1
        if (level === 0) return index + match[1].length
        index += match[0].length
    }
}

/** Nests the items into blocks. Every tag learns the blocks around it (`scope`); an opening tag its block. */
function buildTree(items) {
    const root = { type: 'root', bodies: [[]] }
    const stack = [root]
    const scopeOf = () => stack.slice(1).map((node) => ({ node, body: node.bodies.length - 1 }))
    for (const item of items) {
        const top = stack.at(-1)
        if (item.type === 'tag' && item.kind === 'block') {
            if (top.type === 'block' && item.name === top.endName) {
                stack.pop()
                item.scope = scopeOf()
                top.tags.push(item)
                top.end = item.end
                continue
            }
            if (top.type === 'block' && MIDDLE_TAGS[item.name]?.includes(top.name)) {
                stack.pop()
                item.scope = scopeOf()
                stack.push(top)
                top.tags.push(item)
                top.bodies.push([])
                continue
            }
            const endName = item.name === 'set' ? (isCaptureSet(item) ? 'endset' : null) : BLOCK_ENDS[item.name]
            if (endName) {
                item.scope = scopeOf()
                const node = { type: 'block', name: item.name, endName, tags: [item], bodies: [[]], start: item.start, parent: top, parentBody: top.bodies.at(-1) }
                item.node = node
                top.bodies.at(-1).push(node)
                stack.push(node)
                continue
            }
        }
        if (item.type === 'tag') item.scope = scopeOf()
        top.bodies.at(-1).push(item)
    }
    if (stack.length !== 1) throw new Error(`{% ${stack.at(-1).name} %} is not closed.`)
    return root
}

function isCaptureSet(tag) {
    return !tag.code.some((token) => isOperator(token, '='))
}

const isOperator = (token, value) => token?.type === lexer.TOKEN_OPERATOR && token.value === value
const isSymbol = (token, value) => token?.type === lexer.TOKEN_SYMBOL && (value === undefined || token.value === value)
const isOpening = (token) => token && (token.type === lexer.TOKEN_LEFT_PAREN || token.type === lexer.TOKEN_LEFT_BRACKET || token.type === lexer.TOKEN_LEFT_CURLY)
const isClosing = (token) => token && (token.type === lexer.TOKEN_RIGHT_PAREN || token.type === lexer.TOKEN_RIGHT_BRACKET || token.type === lexer.TOKEN_RIGHT_CURLY)

/** Index of the token closing the bracket opened at `index`. */
function matchingClose(code, index) {
    let depth = 0
    for (let i = index; i < code.length; i += 1) {
        if (isOpening(code[i])) depth += 1
        else if (isClosing(code[i]) && --depth === 0) return i
    }
    return code.length - 1
}

// ---------------------------------------------------------------------------
// What the code of a tag reads and binds.

/**
 * The names a tag binds and the variable reads in it. A read is a path: the name, then its members
 * (`.name`, `["literal"]`, or a computed `[...]`, which ends the path).
 */
function readTag(tag) {
    const code = tag.code
    const skip = new Set()
    const bindings = []
    const bind = (index, kind, extra = {}) => {
        skip.add(index)
        bindings.push({ name: code[index].value, kind, tag, index, ...extra })
    }
    if (tag.kind === 'block') {
        skip.add(0)
        const name = tag.name
        if (name === 'set') {
            const equals = code.findIndex((token) => isOperator(token, '='))
            const last = equals === -1 ? code.length : equals
            const targets = []
            for (let i = 1; i < last; i += 1) if (isSymbol(code[i])) targets.push(i)
            for (const i of targets) bind(i, 'set', { value: equals === -1 ? null : [equals + 1, code.length - 1], single: targets.length === 1 })
        } else if (LOOP_TAGS.has(name)) {
            const inIndex = code.findIndex((token, i) => i > 0 && isSymbol(token, 'in'))
            for (let i = 1; i < (inIndex === -1 ? code.length : inIndex); i += 1) if (isSymbol(code[i])) bind(i, 'loop', { iterable: [inIndex + 1, code.length - 1] })
        } else if (name === 'macro' || name === 'call') {
            let open = 1
            if (name === 'macro' && isSymbol(code[1])) {
                bind(1, 'set', { value: null })
                open = 2
            }
            if (code[open]?.type === lexer.TOKEN_LEFT_PAREN) {
                const close = matchingClose(code, open)
                let depth = 0
                for (let i = open; i <= close; i += 1) {
                    if (isOpening(code[i])) depth += 1
                    else if (isClosing(code[i])) depth -= 1
                    else if (depth === 1 && isSymbol(code[i]) && (code[i - 1]?.type === lexer.TOKEN_LEFT_PAREN || code[i - 1]?.type === lexer.TOKEN_COMMA)) bind(i, 'param')
                }
            }
        } else if (name === 'import') {
            const as = code.findIndex((token) => isSymbol(token, 'as'))
            if (as !== -1 && isSymbol(code[as + 1])) {
                skip.add(as)
                bind(as + 1, 'set', { value: null })
            }
            for (let i = as + 2; as !== -1 && i < code.length; i += 1) skip.add(i)
        } else if (name === 'from') {
            const importIndex = code.findIndex((token, i) => i > 0 && isSymbol(token, 'import'))
            for (let i = importIndex; importIndex !== -1 && i < code.length; i += 1) {
                if (!isSymbol(code[i])) continue
                skip.add(i)
                const imported = i > importIndex && !['as', 'with', 'without', 'context'].includes(code[i].value)
                if (imported && !isSymbol(code[i + 1], 'as')) bind(i, 'set', { value: null })
            }
        } else if (name === 'include') {
            for (let i = 1; i < code.length; i += 1) if (isSymbol(code[i], 'ignore') || isSymbol(code[i], 'missing')) skip.add(i)
        } else if (name === 'filter' || name === 'block') {
            skip.add(1)
        }
    }

    const reads = []
    const brackets = []
    for (let i = 0; i < code.length; i += 1) {
        const token = code[i]
        if (isOpening(token)) brackets.push(token.type)
        else if (isClosing(token)) brackets.pop()
        if (!isSymbol(token) || skip.has(i) || KEYWORDS.has(token.value)) continue
        const previous = code[i - 1]
        if (isOperator(previous, '.') || previous?.type === lexer.TOKEN_PIPE) continue
        if (isSymbol(previous, 'is') || (isSymbol(previous, 'not') && isSymbol(code[i - 2], 'is'))) continue
        const next = code[i + 1]
        if (isOperator(next, '=') && brackets.at(-1) === lexer.TOKEN_LEFT_PAREN) continue
        if (next?.type === lexer.TOKEN_COLON && brackets.at(-1) === lexer.TOKEN_LEFT_CURLY) continue
        reads.push(readPath(tag, i))
    }
    return { bindings, reads }
}

function readPath(tag, index) {
    const code = tag.code
    const members = []
    let j = index + 1
    while (j < code.length) {
        if (isOperator(code[j], '.') && isSymbol(code[j + 1])) {
            members.push({ kind: 'dot', name: code[j + 1].value, token: code[j + 1] })
            j += 2
        } else if (code[j].type === lexer.TOKEN_LEFT_BRACKET) {
            const close = matchingClose(code, j)
            if (close === j + 2 && code[j + 1].type === lexer.TOKEN_STRING) {
                members.push({ kind: 'literal', name: code[j + 1].value, token: code[j + 1] })
                j = close + 1
            } else {
                members.push({ kind: 'computed' })
                j = close + 1
                break
            }
        } else {
            break
        }
    }
    return { tag, name: code[index].value, token: code[index], members, first: index, last: j - 1 }
}

// ---------------------------------------------------------------------------
// Analysis of one template.

/**
 * Reads what a template does with `scene`, with inputs and with includes. A template Nunjucks rejects
 * (it is shown as it is) is read as a flat list of tags, and `parsed` is false.
 */
function analyzeTemplate(text) {
    const analysis = {
        text,
        lexed: false,
        parsed: false,
        uncertain: [],
        rootScene: [],
        freeChapter: false,
        bound: new Set(),
        inputs: new Map(),
        unknown: { scene: false, chapter: false, whole: false },
        includes: new Set(),
        includesAll: false,
    }
    const input = (key) => {
        if (!analysis.inputs.has(key)) analysis.inputs.set(key, { scene: [], chapter: [], whole: false })
        return analysis.inputs.get(key)
    }
    try {
        parser.parse(text)
        analysis.parsed = true
    } catch {
        // Read flat below.
    }
    try {
        analysis.items = lexTemplate(text)
        if (analysis.parsed) analysis.tree = buildTree(analysis.items)
        else for (const item of analysis.items) if (item.type === 'tag') item.scope = []
    } catch {
        // Not even the tokens can be told apart: nothing in it is touched, and it may bind what it names.
        const code = [...text.matchAll(/\{[{%]-?[\s\S]*?-?[}%]\}/g)].map((match) => match[0]).join('\n')
        if (/\bscene\b/.test(code)) analysis.uncertain.push('the template has a syntax error')
        if (/\bchapter\b|\binputs\b/.test(code)) Object.assign(analysis.unknown, { chapter: true, whole: true })
        if (/\binclude\b|\bimport\b|\bextends\b/.test(code)) analysis.includesAll = true
        analysis.bound = new Set(['scene', 'chapter'].filter((name) => new RegExp(`\\b${name}\\b`).test(code)))
        return analysis
    }
    analysis.lexed = true

    const tags = analysis.items.filter((item) => item.type === 'tag')
    const reads = []
    const bindings = new Map()
    for (const tag of tags) {
        const read = readTag(tag)
        tag.reads = read.reads
        reads.push(...read.reads)
        for (const binding of read.bindings) {
            if (!bindings.has(binding.name)) bindings.set(binding.name, [])
            bindings.get(binding.name).push(binding)
        }
        if (INCLUDING_TAGS.has(tag.name)) {
            const target = tag.code[1]
            if (target?.type === lexer.TOKEN_STRING && (tag.name !== 'from' || isSymbol(tag.code[2], 'import'))) analysis.includes.add(normalizeKey(target.value))
            else analysis.includesAll = true
        }
    }
    analysis.bound = new Set(bindings.keys())
    analysis.bindings = bindings
    analysis.resolver = createResolver(bindings)

    for (const path of reads) {
        const resolved = analysis.resolver.resolvePath(path)
        path.resolved = resolved
        if (resolved.alias || resolved.kind === 'other') continue
        if (resolved.kind === 'root') {
            if (path.name === 'scene') analysis.rootScene.push(path)
            else analysis.freeChapter = true
            continue
        }
        if (resolved.kind === 'ambiguous' && (path.name === 'scene' || path.name === 'inputs')) {
            analysis.uncertain.push(`"${path.name}" may or may not be a local variable, depending on how the template runs`)
            continue
        }
        // An input, or a name that may hold one (ambiguous, or bound outside this template).
        const collection = path.members[resolved.consumed ?? 0]
        if (collection?.kind === 'computed') {
            if (resolved.kind === 'input') analysis.uncertain.push(`prompt input "${resolved.key}" is read by a computed name`)
            else Object.assign(analysis.unknown, { chapter: true, whole: true })
            continue
        }
        const name = collection?.name
        const use = name === 'scene' ? 'scene' : name === 'chapter' ? 'chapter' : !name || WHOLE_MEMBERS.has(name) ? 'whole' : null
        if (!use) continue
        if (resolved.kind !== 'input') {
            analysis.unknown[use] = true
            if (use === 'scene') analysis.uncertain.push(`"${path.name}.scene" cannot be traced to one prompt input`)
        } else if (use === 'whole') {
            input(resolved.key).whole = true
        } else {
            input(resolved.key)[use].push(path)
        }
    }
    return analysis
}

/** Resolves names and paths at the place they are read, from the bindings of the template. */
function createResolver(bindings) {
    const classes = new Map()

    function resolveName(name, tag) {
        for (const { node, body } of [...tag.scope].reverse()) {
            const opening = node.tags[0]
            const local = (bindings.get(name) ?? []).find((binding) => binding.tag === opening && (binding.kind === 'param' || (binding.kind === 'loop' && body === 0)))
            if (local) return { kind: 'binding', binding: local }
        }
        const sets = (bindings.get(name) ?? []).filter((binding) => binding.kind === 'set')
        if (sets.length === 0) return { kind: 'free' }
        if (sets.some((binding) => binding.tag.scope.length > 0)) return { kind: 'ambiguous' }
        // Set at the top: a read inside a macro runs when the macro is called, which can be either side.
        if (tag.scope.some(({ node }) => node.name === 'macro')) return { kind: 'ambiguous' }
        const before = sets.filter((binding) => bindingEnd(binding) <= tag.start)
        return before.length === 0 ? { kind: 'free' } : { kind: 'binding', binding: before.at(-1) }
    }

    function bindingEnd(binding) {
        return binding.tag.node ? (binding.tag.node.end ?? binding.tag.end) : binding.tag.end
    }

    /**
     * root: the context object of that name; input: an input object (key) or an alias of one;
     * unknown: may be an input object; other: not an input; ambiguous.
     * `consumed` is how many members the input part of the path takes.
     */
    function resolvePath(path, depth = 0) {
        const found = resolveName(path.name, path.tag)
        if (found.kind === 'ambiguous') return { kind: 'ambiguous' }
        if (found.kind === 'free') {
            if (path.name === 'inputs') {
                const member = path.members[0]
                if (!member || member.kind === 'computed') return { kind: 'unknown', consumed: member ? 1 : 0 }
                return { kind: 'input', key: normalizeKey(member.name), consumed: 1 }
            }
            if (path.name === 'scene' || path.name === 'chapter') return { kind: 'root' }
            if (KNOWN_NAMES.has(path.name)) return { kind: 'other' }
            return { kind: 'unknown', consumed: 0 }
        }
        const value = classify(found.binding, depth)
        if (value.kind === 'alias') return { kind: 'input', key: value.key, consumed: 0 }
        if (value.kind === 'unknown') return { kind: 'unknown', consumed: 0 }
        return { kind: 'other' }
    }

    /**
     * What a local name holds: alias (of one input: `{% set a = inputs["X"] %}`), unknown (may hold an
     * input object) or other. Bindings only see earlier ones, so this ends.
     */
    function classify(binding, depth) {
        if (classes.has(binding)) return classes.get(binding)
        let result = { kind: 'other' }
        if (binding.kind === 'param' || (binding.kind === 'set' && binding.value === null && binding.tag.name !== 'set') || depth > 16) {
            result = { kind: 'unknown' }
        } else if (binding.kind === 'loop' || (binding.kind === 'set' && binding.value)) {
            const [first, last] = binding.kind === 'loop' ? binding.iterable : binding.value
            const objects = binding.tag.reads.filter((path) => {
                if (path.first < first || path.last > last) return false
                const resolved = resolvePath(path, depth + 1)
                return resolved.kind === 'ambiguous' || ((resolved.kind === 'input' || resolved.kind === 'unknown') && path.members.length === resolved.consumed)
            })
            if (objects.length > 0) {
                const [only] = objects
                const resolved = objects.length === 1 && only.first === first && only.last === last && binding.kind === 'set' && binding.single
                    ? resolvePath(only, depth + 1)
                    : null
                if (resolved?.kind === 'input') {
                    // The value of an alias is the alias, not a use of the input.
                    only.aliasValue = true
                    result = { kind: 'alias', key: resolved.key }
                } else {
                    result = { kind: 'unknown' }
                }
            }
        }
        classes.set(binding, result)
        return result
    }

    for (const list of bindings.values()) for (const binding of list) classify(binding, 0)

    return {
        resolveName,
        resolvePath(path) {
            const resolved = resolvePath(path)
            return path.aliasValue ? { ...resolved, alias: true } : resolved
        },
    }
}

function normalizeKey(value) {
    return String(value ?? '').trim().toLowerCase()
}

// ---------------------------------------------------------------------------
// The rewrite of one template.

/**
 * Rewrites one template. `others` are the analyses of the templates rendered with it (see the file
 * comment), and `outer` the names bound in the templates that include it, which it sees; leave them out
 * for a template rendered alone. Returns { text, changed, uncertain }: when `uncertain` lists reasons,
 * `text` is the template as it was.
 */
function rewriteTemplate(text, { analysis = analyzeTemplate(text), others = [], outer = new Set() } = {}) {
    const unchanged = (uncertain = []) => ({ text, changed: false, uncertain })
    if (!analysis.lexed) return unchanged(analysis.uncertain)
    if (!analysis.parsed) {
        // Nothing can be rendered to compare, and blocks cannot be told apart: only `scene` itself is
        // renamed, and only where no name in the template could be a local one.
        const sceneInputs = [...analysis.inputs.values()].some((uses) => uses.scene.length > 0)
        const local = ['scene', 'chapter'].some((name) => analysis.bound.has(name) || outer.has(name))
        if (sceneInputs || analysis.uncertain.length > 0 || (analysis.rootScene.length > 0 && (local || analysis.freeChapter))) {
            return unchanged(['the template has a syntax error'])
        }
    }
    const uncertain = [...analysis.uncertain]
    const edits = []
    const removed = new Set()
    const renamed = new Set()

    if (analysis.rootScene.length > 0) {
        if (outer.has('scene')) uncertain.push('"scene" may be a variable of a template that includes it')
        if (outer.has('chapter')) uncertain.push('a template that includes it has its own variable "chapter"')
    }
    for (const path of analysis.rootScene) {
        const member = path.members[0]
        if (analysis.resolver.resolveName('chapter', path.tag).kind !== 'free') {
            uncertain.push('the template has its own variable "chapter"')
            continue
        }
        edits.push({ start: path.token.start, end: path.token.end, text: 'chapter' })
        if (!member) continue
        if (member.kind === 'computed') {
            uncertain.push('"scene" is read with a computed key')
            continue
        }
        if (NEW_ROOT_KEYS.has(member.name)) {
            uncertain.push(`"scene.${member.name}" would start reading "chapter.${member.name}"`)
            continue
        }
        const key = ROOT_KEYS[member.name] ?? member.name
        if (key !== member.name) edits.push(renameMember(member, key))
    }
    if (analysis.rootScene.length > 0 && analysis.freeChapter) uncertain.push('the template already reads "chapter", which now has a value')

    for (const [key, uses] of analysis.inputs) {
        if (uses.scene.length === 0) continue
        if (uses.chapter.length === 0) {
            const clash = uses.whole || analysis.unknown.chapter || analysis.unknown.whole || others.some((other) => {
                const otherUses = other.inputs?.get(key)
                return other.unknown.chapter || other.unknown.whole || other.unknown.scene ||
                    (otherUses && (otherUses.scene.length > 0 || otherUses.chapter.length > 0 || otherUses.whole))
            })
            if (clash) {
                uncertain.push(`"${key}" scenes would be printed twice once they are chapters`)
                continue
            }
            for (const path of uses.scene) edits.push(renameMember(path.members[path.resolved.consumed], 'chapter'))
            renamed.add(key)
        } else {
            const removal = planSceneRemoval(analysis, key)
            if (removal.uncertain) {
                uncertain.push(removal.uncertain)
                continue
            }
            edits.push(...removal.edits)
            removed.add(key)
        }
    }

    if (uncertain.length > 0) return unchanged([...new Set(uncertain)])
    if (edits.length === 0) return unchanged()
    const next = applyEdits(text, edits)
    if (analysis.parsed && !rendersAlike(text, next, { removed, renamed })) return unchanged(['the rewrite would change what the template prints'])
    return { text: next, changed: next !== text, uncertain: [] }
}

/**
 * Messages as the app renders them: one template, each message between two boundaries that occur
 * nowhere else. Returns { boundary, text, starts }, `starts` being where each message begins in `text`.
 */
function joinMessages(texts) {
    for (let nonce = 0; ; nonce += 1) {
        const boundary = `__ONW_TEMPLATE_MESSAGE_BOUNDARY_${nonce}__`
        const text = `${boundary}${texts.join(boundary)}${boundary}`
        const sections = text.split(boundary)
        if (sections.length !== texts.length + 2 || texts.some((value, index) => sections[index + 1] !== value)) continue
        const starts = []
        let index = boundary.length
        for (const value of texts) {
            starts.push(index)
            index += value.length + boundary.length
        }
        return { boundary, text, starts }
    }
}

/**
 * Rewrites the messages of a prompt together, as one template in their order (see joinMessages).
 * Options as for rewriteTemplate, plus the `joined` messages and their `analysis` when already made.
 * Returns { texts, changed, uncertain }: when `uncertain` lists reasons, `texts` are the messages as they were.
 */
function rewriteMessages(texts, { joined = joinMessages(texts), analysis = analyzeTemplate(joined.text), others = [], outer = new Set() } = {}) {
    const result = rewriteTemplate(joined.text, { analysis, others, outer })
    if (!result.changed) return { texts, changed: false, uncertain: result.uncertain }
    const sections = result.text.split(joined.boundary)
    if (sections.length !== texts.length + 2 || sections[0] !== '' || sections.at(-1) !== '') {
        return { texts, changed: false, uncertain: ['the rewrite would reach from one message into another'] }
    }
    return { texts: sections.slice(1, -1), changed: true, uncertain: [] }
}

function renameMember(member, name) {
    const token = member.token
    // A literal key keeps its quotes.
    return { start: token.start, end: token.end, text: member.kind === 'dot' ? name : `${token.quote}${name}${token.quote}` }
}

/** Applies the edits; deletions may overlap each other, replacements inside a deletion fall away. */
function applyEdits(text, edits) {
    const deletions = edits.filter((edit) => edit.text === '').sort((a, b) => a.start - b.start)
    const merged = []
    for (const deletion of deletions) {
        const last = merged.at(-1)
        if (last && deletion.start <= last.end) last.end = Math.max(last.end, deletion.end)
        else merged.push({ ...deletion })
    }
    const inside = (edit) => merged.some((deletion) => edit.start >= deletion.start && edit.end <= deletion.end)
    const all = [...merged, ...edits.filter((edit) => edit.text !== '' && !inside(edit))].sort((a, b) => a.start - b.start)
    let result = ''
    let index = 0
    for (const edit of all) {
        if (edit.start < index) throw new Error('Overlapping template edits.')
        result += text.slice(index, edit.start) + edit.text
        index = edit.end
    }
    return result + text.slice(index)
}

// ---------------------------------------------------------------------------
// Removing the scene part of an input whose chapters the template prints too.

/** The read covering code[first..last] exactly, when it is `key`.collection or `key`.collection.member. */
function inputPathAt(tag, first, last, key) {
    const path = tag.reads.find((read) => read.first === first && read.last === last)
    const resolved = path?.resolved
    if (!resolved || resolved.kind !== 'input' || resolved.key !== key) return null
    const members = path.members.slice(resolved.consumed)
    if (members.length === 0 || members.length > 2 || members.some((member) => member.kind === 'computed')) return null
    return { path, collection: members[0].name, member: members[1]?.name ?? null }
}

/** For a tag `{{ path | filter ... }}` printing an input collection: the path and the member printed. */
function printedPath(tag, key, collection) {
    if (tag.type !== 'tag' || tag.kind !== 'var') return null
    const code = tag.code
    let last = code.length - 1
    while (last >= 1 && code[last - 1]?.type === lexer.TOKEN_PIPE && isSymbol(code[last])) last -= 2
    const found = inputPathAt(tag, 0, last, key)
    if (!found || found.collection !== collection || !(found.member === null || found.member === 'value' || found.member === 'text')) return null
    return { path: found.path, printed: found.member === 'text' ? 'text' : 'value' }
}

/** An `if` block with no other branch whose condition is one path to `key`.`collection`. */
function conditionOn(node, key, collection) {
    if (node.type !== 'block' || node.name !== 'if' || node.tags.length !== 2) return null
    const tag = node.tags[0]
    const found = inputPathAt(tag, 1, tag.code.length - 1, key)
    return found && found.collection === collection ? found : null
}

/** What a sibling prints of `key`.chapter: printed members, or null. */
function chapterPrints(item, key) {
    const printed = new Set()
    if (item.type === 'tag') {
        const found = printedPath(item, key, 'chapter')
        if (found) printed.add(found.printed)
    } else if (conditionOn(item, key, 'chapter')) {
        for (const child of item.bodies[0]) {
            const found = child.type === 'tag' ? printedPath(child, key, 'chapter') : null
            if (found) printed.add(found.printed)
        }
    }
    return printed.size > 0 ? printed : null
}

function planSceneRemoval(analysis, key) {
    const covered = new Set()
    const edits = []
    const text = analysis.text
    const notClean = `the "${key}" scene part cannot be removed cleanly`

    // `{% if X.scene.* %}` blocks that only print X.scene, beside a part printing the same of X.chapter.
    const visit = (body) => {
        for (const node of body) {
            if (node.type !== 'block') continue
            const condition = conditionOn(node, key, 'scene')
            if (condition && [null, 'count', 'value', 'text'].includes(condition.member)) {
                const printed = new Set()
                const paths = [condition.path]
                const onlyScene = node.bodies[0].every((child) => {
                    if (child.type === 'data' || child.type === 'comment') return true
                    const found = printedPath(child, key, 'scene')
                    if (!found) return false
                    printed.add(found.printed)
                    paths.push(found.path)
                    return true
                })
                const mirror = new Set(body.flatMap((sibling) => (sibling === node ? [] : [...(chapterPrints(sibling, key) ?? [])])))
                const coveredByMirror = printed.size > 0 && (!printed.has('value') || mirror.has('value')) && (!printed.has('text') || mirror.has('text') || mirror.has('value'))
                const span = onlyScene && coveredByMirror ? blockDeletion(text, analysis.items, node) : null
                if (span) {
                    edits.push(span)
                    for (const path of paths) covered.add(path)
                    continue
                }
            }
            for (const nested of node.bodies) visit(nested)
        }
    }
    visit(analysis.tree.bodies[0])

    // `X.scene.*` beside `X.chapter.*` in an `or` chain: the chapter operand is true whenever it was.
    const strongerThan = { value: ['value', 'count', 'text', null], count: ['count', 'text', null], text: ['count', 'text', null] }
    for (const tag of analysis.items) {
        if (tag.type !== 'tag' || !['if', 'elif', 'elseif'].includes(tag.name)) continue
        const operands = splitOr(tag.code)
        if (!operands || operands.length < 2) continue
        const found = operands.map(([first, last]) => inputPathAt(tag, first, last, key))
        const chapters = found.filter((item) => item?.collection === 'chapter').map((item) => item.member)
        const drop = found.map((item) => item?.collection === 'scene' && Object.hasOwn(strongerThan, item.member ?? '') &&
            chapters.some((member) => strongerThan[item.member].includes(member)))
        for (let a = 0; a < operands.length; a += 1) {
            if (!drop[a]) continue
            let b = a
            while (b + 1 < operands.length && drop[b + 1]) b += 1
            const start = a > 0 ? tag.code[operands[a - 1][1]].end : tag.code[operands[a][0]].start
            const end = a > 0 ? tag.code[operands[b][1]].end : tag.code[operands[b + 1][0]].start
            edits.push({ start, end, text: '' })
            for (let i = a; i <= b; i += 1) covered.add(found[i].path)
            a = b
        }
    }

    if (analysis.inputs.get(key).scene.some((path) => !covered.has(path))) return { uncertain: notClean }
    return { edits }
}

/** The operands of a condition's top-level `or` chain, as [first, last] token indexes; null for `a if b else c`. */
function splitOr(code) {
    const operands = []
    let depth = 0
    let start = 1
    for (let i = 1; i < code.length; i += 1) {
        if (isOpening(code[i])) depth += 1
        else if (isClosing(code[i])) depth -= 1
        else if (depth === 0 && (isSymbol(code[i], 'if') || isSymbol(code[i], 'else'))) return null
        else if (depth === 0 && isSymbol(code[i], 'or')) {
            if (i === start) return null
            operands.push([start, i - 1])
            start = i + 1
        }
    }
    if (start > code.length - 1) return null
    operands.push([start, code.length - 1])
    return operands
}

/**
 * The span to delete for a block, with the whitespace its outer tags strip anyway, or null when deleting
 * it would change the whitespace around it.
 */
function blockDeletion(text, items, node) {
    const open = node.tags[0]
    const close = node.tags.at(-1)
    const before = items[open.index - 1]
    const after = items[close.index + 1]
    let start = open.start
    let end = close.end
    if (open.ltrim && before?.type === 'data') start = before.start + text.slice(before.start, open.start).replace(/\s*$/, '').length
    if (close.rtrim && after?.type === 'data') end = close.end + /^\s*/.exec(text.slice(close.end, after.end))[0].length
    const leftData = before?.type === 'data' ? text.slice(before.start, start) : ''
    const rightData = after?.type === 'data' ? text.slice(end, after.end) : ''
    const stripsAfter = (item) => Boolean(item && item.type !== 'data' && item.rtrim)
    const stripsBefore = (item) => Boolean(item && item.type !== 'data' && item.ltrim)
    const leftStrip = stripsAfter(before?.type === 'data' ? items[open.index - 2] : before)
    const rightStrip = stripsBefore(after?.type === 'data' ? items[close.index + 2] : after)
    const strip = (value, leading, trailing) => {
        let result = leading ? value.replace(/^\s*/, '') : value
        if (trailing) result = result.replace(/\s*$/, '')
        return result
    }
    const was = strip(leftData, leftStrip, false) + strip(rightData, false, rightStrip)
    const becomes = strip(leftData + rightData, leftStrip, rightStrip)
    return was === becomes ? { start, end, text: '' } : null
}

// ---------------------------------------------------------------------------
// The rewrite and the original, rendered with stand-in values, must print the same.

function standInList(label, filled) {
    const text = filled ? `[${label} titles]` : ''
    const value = filled ? `[${label}]` : ''
    return { count: filled ? 1 : 0, text, value, ids: filled ? [label] : [], toString: () => value }
}

function standInContext(side, filled, { removed, renamed }) {
    const scene = {}
    const chapter = {}
    for (const [oldKey, newKey] of Object.entries(ROOT_KEYS)) {
        const value = oldKey.startsWith('has') ? filled('scene', oldKey) : filled('scene', oldKey) ? `[scene.${oldKey}]` : ''
        scene[oldKey] = value
        chapter[newKey] = value
    }
    const input = (key) => {
        const list = (collection) => standInList(`${key}.${collection}`, filled(key, collection))
        const value = filled(key, 'value') ? `[${key}]` : ''
        const result = { text: value, value }
        for (const collection of ['term', 'termTag', 'snippet', 'fullNovel', 'act', 'actOutline', 'chapterOutline']) result[collection] = list(collection)
        const picked = standInList(`${key}.picked`, filled(key, 'scene'))
        if (side === 'old') {
            result.chapter = list('chapter')
            result.scene = removed.has(key) ? standInList('', false) : renamed.has(key) ? picked : list('scene')
        } else {
            result.chapter = renamed.has(key) ? picked : list('chapter')
        }
        return result
    }
    const inputs = new Proxy({}, { get: (_target, name) => (typeof name === 'string' ? input(normalizeKey(name)) : undefined) })
    const outline = filled('novel', 'outline') ? '[novel.outline]' : ''
    return {
        ...(side === 'old' ? { scene } : { chapter }),
        novel: { language: filled('novel', 'language') ? '[novel.language]' : '', outline: { full: outline, storysofar: outline, toString: () => outline } },
        instruction: { text: filled('instruction', 'text') ? '[instruction.text]' : '', terms: standInList('instruction.terms', filled('instruction', 'terms')) },
        inputs,
    }
}

let standInEnvironment = null

function standInRender(text, context) {
    if (!standInEnvironment) {
        standInEnvironment = new nunjucks.Environment({ async: false, getSource: (name) => ({ src: '', path: name, noCache: true }) }, {
            autoescape: false, throwOnUndefined: false, trimBlocks: false, lstripBlocks: false,
        })
        const join = (...values) => {
            const value = values.map((item) => (item && typeof item === 'object' && 'value' in item ? item.value : String(item ?? ''))).join('|')
            return { count: value ? 1 : 0, text: value, value, ids: [], toString: () => value }
        }
        standInEnvironment.addFilter('union', join)
        standInEnvironment.addGlobal('termsfrom', join)
        standInEnvironment.addGlobal('roll', () => '')
    }
    try {
        return standInEnvironment.renderString(text, context)
    } catch (error) {
        return `error: ${String(error?.message ?? error).replace(/\[Line \d+, Column \d+\]/g, '')}`
    }
}

function rendersAlike(before, after, plan) {
    const variants = [() => true, () => false]
    for (const key of plan.removed) {
        variants.push((name, collection) => !(name === key && collection === 'chapter'))
        variants.push((name, collection) => name === key && collection === 'chapter')
    }
    for (const key of plan.renamed) {
        variants.push((name, collection) => !(name === key && collection === 'scene'))
        variants.push((name, collection) => name === key && collection === 'scene')
    }
    try {
        parser.parse(after)
    } catch {
        return false
    }
    return variants.every((filled) => standInRender(before, standInContext('old', filled, plan)) === standInRender(after, standInContext('new', filled, plan)))
}

// ---------------------------------------------------------------------------
// Input definitions and selections.

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const treatAs = (value) => (value === 'full_text' || value === 'summary' ? value : 'full_text')

/** A content-selection input definition with the scene option merged into chapter; the same object when there is none. */
function rewriteInputDefinition(definition) {
    if (!isRecord(definition) || definition.type !== 'content_selection' || !isRecord(definition.contentSelection)) return definition
    const options = definition.contentSelection.options
    if (!isRecord(options)) return definition
    const hasScene = Object.hasOwn(options, 'scene')
    const hasLabelScene = isRecord(options.label) && Object.hasOwn(options.label, 'sceneTreatAs')
    if (!hasScene && !hasLabelScene) return definition

    const next = {}
    for (const [name, value] of Object.entries(options)) {
        if (name === 'scene') {
            if (!Object.hasOwn(options, 'chapter')) next.chapter = mergeChapterOption({}, value)
        } else if (name === 'chapter' && hasScene) {
            next.chapter = mergeChapterOption(value, options.scene)
        } else if (name === 'label' && hasLabelScene) {
            const label = {}
            for (const [field, fieldValue] of Object.entries(value)) {
                if (field !== 'sceneTreatAs') label[field] = fieldValue
                else if (!Object.hasOwn(value, 'chapterTreatAs')) label.chapterTreatAs = treatAs(fieldValue)
            }
            next.label = label
        } else {
            next[name] = value
        }
    }
    return { ...definition, contentSelection: { ...definition.contentSelection, options: next } }
}

/** Missing values read as the input editor reads them: enabled, full text. */
function mergeChapterOption(chapterValue, sceneValue) {
    const chapter = isRecord(chapterValue) ? chapterValue : {}
    const scene = isRecord(sceneValue) ? sceneValue : {}
    const chapterEnabled = typeof chapter.enabled === 'boolean' ? chapter.enabled : true
    const sceneEnabled = typeof scene.enabled === 'boolean' ? scene.enabled : true
    return {
        ...chapter,
        enabled: chapterEnabled || sceneEnabled,
        treatAs: !chapterEnabled && sceneEnabled ? treatAs(scene.treatAs) : treatAs(chapter.treatAs),
    }
}

/** Returns the definitions and how many changed; the same array when none did. */
function rewriteInputDefinitions(definitions) {
    if (!Array.isArray(definitions)) return { definitions, changed: 0 }
    const next = definitions.map(rewriteInputDefinition)
    const changed = next.filter((definition, index) => definition !== definitions[index]).length
    return { definitions: changed > 0 ? next : definitions, changed }
}

/**
 * Scene selections become selections of their chapter, unless that chapter is selected already;
 * a scene that has no chapter is dropped. Returns the same array when there is no scene. `stats`
 * counts the scenes that became a chapter, that were one already, and that were dropped.
 */
function rewriteSelections(selections, chapterOfScene, stats = {}) {
    if (!Array.isArray(selections) || !selections.some((target) => target?.kind === 'scene')) return selections
    const chapters = new Set(selections.filter((target) => target?.kind === 'chapter').map((target) => target.chapterId))
    const next = []
    for (const target of selections) {
        if (target?.kind !== 'scene') {
            next.push(target)
            continue
        }
        const chapterId = typeof target.sceneId === 'string' ? chapterOfScene.get(target.sceneId) : undefined
        const outcome = !chapterId ? 'dropped' : chapters.has(chapterId) ? 'merged' : 'moved'
        stats[outcome] = (stats[outcome] ?? 0) + 1
        if (outcome !== 'moved') continue
        chapters.add(chapterId)
        next.push({ kind: 'chapter', chapterId })
    }
    return next
}

/** A continuation draft's prompt snapshot with its definitions and selections rewritten; the same object when nothing changed. */
function rewriteSnapshot(snapshot, chapterOfScene, stats = {}) {
    if (!isRecord(snapshot)) return snapshot
    let next = snapshot
    const definitions = rewriteInputDefinitions(snapshot.inputDefinitions)
    if (definitions.changed > 0) next = { ...next, inputDefinitions: definitions.definitions }
    if (isRecord(snapshot.inputValues)) {
        let changed = false
        const values = {}
        for (const [name, value] of Object.entries(snapshot.inputValues)) {
            const selections = isRecord(value) && value.kind === 'content_selection' ? rewriteSelections(value.selections, chapterOfScene, stats) : null
            changed ||= Boolean(selections && selections !== value.selections)
            values[name] = selections && selections !== value.selections ? { ...value, selections } : value
        }
        if (changed) next = { ...next, inputValues: values }
    }
    if (isRecord(snapshot.inputs) && isRecord(snapshot.inputs.contentSelection)) {
        let changed = false
        const selected = {}
        for (const [name, value] of Object.entries(snapshot.inputs.contentSelection)) {
            selected[name] = rewriteSelections(value, chapterOfScene)
            changed ||= selected[name] !== value
        }
        if (changed) next = { ...next, inputs: { ...snapshot.inputs, contentSelection: selected } }
    }
    return next
}

// ---------------------------------------------------------------------------
// The database.

function parseJson(text) {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

function tableExists(db, name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

/**
 * What of the prompts is rendered as one template, analysed: the messages of each prompt, and each
 * history version followed by the messages after the first. Each unit learns what is rendered with it
 * (`others`) and the names bound in the units that include it (`outer`).
 */
function collectUnits(prompts) {
    const createUnit = (prompt, kind, parts, extra = {}) => {
        const joined = joinMessages(parts.map((part) => part.text))
        return { prompt, kind, parts, joined, analysis: analyzeTemplate(joined.text), ...extra }
    }
    for (const prompt of prompts) {
        const messages = parseJson(prompt.messagesJson)
        const history = parseJson(prompt.historyJson)
        prompt.messages = Array.isArray(messages) ? messages : null
        prompt.history = Array.isArray(history) ? history : null
        const parts = (prompt.messages ?? []).flatMap((message, index) => (
            typeof message?.content === 'string' ? [{ index, role: message.role, text: message.content }] : []
        ))
        prompt.unit = parts.length > 0 ? createUnit(prompt, 'messages', parts) : null
        const rest = parts.filter((part) => part.index !== 0)
        prompt.versions = (prompt.history ?? []).flatMap((version, index) => (typeof version?.value === 'string'
            ? [createUnit(prompt, 'version', [{ index: 0, text: version.value }, ...rest], { index, ts: version.ts })]
            : []))
    }

    const byOwner = new Map()
    for (const prompt of prompts) {
        if (!byOwner.has(prompt.ownerId)) byOwner.set(prompt.ownerId, [])
        byOwner.get(prompt.ownerId).push(prompt)
    }
    for (const owned of byOwner.values()) {
        const components = owned.filter((prompt) => prompt.category === 'component' && prompt.unit)
        const reached = new Map()
        /** The components a unit includes, through includes at any depth. */
        const reach = (unit) => {
            if (reached.has(unit)) return reached.get(unit)
            const found = new Set()
            const queue = [unit]
            while (queue.length > 0) {
                const { analysis } = queue.shift()
                const targets = analysis.includesAll ? components : components.filter((prompt) => analysis.includes.has(normalizeKey(prompt.name)))
                for (const target of targets) {
                    if (found.has(target.unit)) continue
                    found.add(target.unit)
                    queue.push(target.unit)
                }
            }
            reached.set(unit, found)
            return found
        }
        // What is rendered together: a prompt that is run (or one of its versions, restored), and the
        // components it reaches.
        const groups = owned
            .filter((prompt) => prompt.category !== 'component')
            .flatMap((prompt) => [...(prompt.unit ? [prompt.unit] : []), ...prompt.versions])
            .map((unit) => [unit, ...reach(unit)])
        for (const prompt of owned) {
            for (const unit of [...(prompt.unit ? [prompt.unit] : []), ...prompt.versions]) {
                // A component's version is rendered where the component is, in its place.
                const self = prompt.category === 'component' && prompt.unit ? prompt.unit : unit
                const others = new Set(reach(unit))
                const outer = new Set()
                for (const group of groups) {
                    if (!group.includes(self)) continue
                    for (const item of group) {
                        others.add(item)
                        if (item !== self && reach(item).has(self)) for (const name of item.analysis.bound) outer.add(name)
                    }
                }
                others.delete(self)
                others.delete(unit)
                unit.others = others
                unit.outer = outer
            }
        }
    }
}

/** Where the unit reads `scene`: the messages, or the version, to look at. */
function describeUnit(unit, owners) {
    const owner = owners.get(unit.prompt.ownerId) ?? unit.prompt.ownerId
    let where
    if (unit.kind === 'version') {
        where = `history version of ${Number.isFinite(unit.ts) ? new Date(unit.ts).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : `#${unit.index + 1}`}`
    } else {
        const { analysis, joined, parts } = unit
        const readsScene = (part, position) => {
            const start = joined.starts[position]
            if (!analysis.lexed) return /\bscene\b/.test(part.text)
            return analysis.items.some((item) => item.type === 'tag' && item.start >= start && item.start < start + part.text.length && item.code.some((token) => isSymbol(token, 'scene')))
        }
        const found = parts.filter(readsScene)
        const shown = found.length > 0 ? found : parts
        where = shown.length === 1
            ? `message ${shown[0].index + 1}${shown[0].role ? ` (${shown[0].role})` : ''}`
            : `messages ${shown.map((part) => part.index + 1).join(', ')}`
    }
    return `user "${owner}", prompt "${unit.prompt.name}", ${where}`
}

/** Rewrites the stored prompt data; returns a summary line, or null when nothing needed it. */
function rewritePromptData(db) {
    if (!tableExists(db, MAP_TABLE)) return null
    const chapterOfScene = new Map(db.prepare(`SELECT "sceneId", "chapterId" FROM "${MAP_TABLE}"`).all().map((row) => [row.sceneId, row.chapterId]))
    const owners = new Map(tableExists(db, 'User') ? db.prepare('SELECT id, username FROM "User"').all().map((row) => [row.id, row.username]) : [])
    const prompts = db.prepare('SELECT id, name, category, ownerId, messagesJson, inputsJson, historyJson FROM "Prompt" ORDER BY rowid').all()
    collectUnits(prompts)

    const counts = { prompts: 0, messages: 0, versions: 0, definitions: 0, inputPrompts: 0, drafts: 0 }
    const selections = {}
    const review = []
    const rewrite = (unit) => {
        const result = rewriteMessages(unit.parts.map((part) => part.text), {
            joined: unit.joined, analysis: unit.analysis, others: [...unit.others].map((other) => other.analysis), outer: unit.outer,
        })
        return result.changed ? result : { ...result, texts: null }
    }
    const report = (unit, uncertain) => {
        if (uncertain.length > 0) review.push(`${describeUnit(unit, owners)}: ${uncertain.join('; ')}`)
    }
    for (const prompt of prompts) {
        const result = prompt.unit ? rewrite(prompt.unit) : null
        if (result) report(prompt.unit, result.uncertain)
        // The message contents as they will be stored, by index.
        prompt.contents = new Map(prompt.unit?.parts.map((part, position) => [part.index, result.texts?.[position] ?? part.text]) ?? [])
        for (const version of prompt.versions) {
            const outcome = rewrite(version)
            version.next = null
            if (outcome.uncertain.length > 0) {
                report(version, outcome.uncertain)
                continue
            }
            // Restored, a version is followed by the prompt's other messages as they will be stored.
            const texts = outcome.texts ?? version.parts.map((part) => part.text)
            if (version.parts.some((part, position) => position > 0 && texts[position] !== prompt.contents.get(part.index))) {
                report(version, ['restored, it would not render the same with the prompt\'s other messages as they are rewritten'])
                continue
            }
            if (texts[0] !== version.parts[0].text) version.next = texts[0]
        }
    }

    const updateMessages = db.prepare('UPDATE "Prompt" SET "messagesJson" = ? WHERE id = ?')
    const updateHistory = db.prepare('UPDATE "Prompt" SET "historyJson" = ? WHERE id = ?')
    const updateInputs = db.prepare('UPDATE "Prompt" SET "inputsJson" = ? WHERE id = ?')
    const draftTable = tableExists(db, 'ContinuationDraft') ? 'ContinuationDraft' : null
    const drafts = draftTable ? db.prepare(`SELECT "panelId", "promptSnapshotJson" FROM "${draftTable}" WHERE "promptSnapshotJson" IS NOT NULL`).all() : []
    const updateDraft = draftTable ? db.prepare(`UPDATE "${draftTable}" SET "promptSnapshotJson" = ? WHERE "panelId" = ?`) : null

    db.transaction(() => {
        for (const prompt of prompts) {
            let promptChanged = false
            const messages = (prompt.messages ?? []).flatMap((message, index) => (
                prompt.contents.has(index) && prompt.contents.get(index) !== message.content ? [index] : []
            ))
            if (messages.length > 0) {
                const next = prompt.messages.map((message, index) => (
                    messages.includes(index) ? { ...message, content: prompt.contents.get(index) } : message
                ))
                updateMessages.run(JSON.stringify(next), prompt.id)
                counts.messages += messages.length
                promptChanged = true
            }
            const versions = prompt.versions.filter((version) => version.next !== null)
            if (versions.length > 0) {
                const next = prompt.history.map((version, index) => {
                    const unit = versions.find((item) => item.index === index)
                    return unit ? { ...version, value: unit.next } : version
                })
                updateHistory.run(JSON.stringify(next), prompt.id)
                counts.versions += versions.length
                promptChanged = true
            }
            if (promptChanged) counts.prompts += 1
            const definitions = rewriteInputDefinitions(parseJson(prompt.inputsJson))
            if (definitions.changed > 0) {
                updateInputs.run(JSON.stringify(definitions.definitions), prompt.id)
                counts.definitions += definitions.changed
                counts.inputPrompts += 1
            }
        }
        for (const draft of drafts) {
            const snapshot = parseJson(draft.promptSnapshotJson)
            const next = rewriteSnapshot(snapshot, chapterOfScene, selections)
            if (next === snapshot) continue
            updateDraft.run(JSON.stringify(next), draft.panelId)
            counts.drafts += 1
        }
    })()

    const parts = []
    if (counts.prompts > 0) parts.push(`rewrote scene macros in ${counts.prompts} prompt(s) (${counts.messages} message(s), ${counts.versions} history version(s))`)
    if (counts.definitions > 0) parts.push(`merged the scene option into chapter in ${counts.definitions} input definition(s) of ${counts.inputPrompts} prompt(s)`)
    if (counts.drafts > 0) {
        const moved = Object.entries(selections).map(([outcome, count]) => `${count} ${{ moved: 'became their chapter', merged: 'were in a selected chapter', dropped: 'had no chapter and were dropped' }[outcome]}`)
        parts.push(`updated the prompt snapshot of ${counts.drafts} continuation draft(s)${moved.length > 0 ? ` (selected scenes: ${moved.join(', ')})` : ''}`)
    }
    if (review.length > 0) parts.push(`left ${review.length} template(s) as they were, to fix by hand: ${review.join(' | ')}`)
    return parts.length > 0 ? `Prompts: ${parts.join('; ')}.` : null
}

module.exports = {
    analyzeTemplate,
    isClosing,
    isOpening,
    isOperator,
    isSymbol,
    joinMessages,
    matchingClose,
    normalizeKey,
    parseJson,
    rewriteInputDefinition,
    rewriteInputDefinitions,
    rewriteMessages,
    rewritePromptData,
    rewriteSelections,
    rewriteSnapshot,
    rewriteTemplate,
    splitOr,
    tableExists,
}
