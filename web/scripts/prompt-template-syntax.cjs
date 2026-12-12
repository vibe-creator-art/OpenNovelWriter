#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of migration 20261213120000_prompt_template_syntax, run by `scripts/data-migration.cjs finish` after
 * the other steps. The template engine became a strict Nunjucks subset with new names (one function, `terms(...)`,
 * plain strings instead of objects). The app knows only the new syntax; this file is the one place that still knows
 * the old one, and goes with data-migration.cjs after March 2027. The migration left "_PromptTemplateSyntax"
 * behind: while it exists, the templates stored in "Prompt" are converted once, and it is dropped at the end.
 *
 * What is read, and how, follows remove-scenes-prompts.cjs: Prompt.messagesJson (every message's content) and every
 * version in Prompt.historyJson. The messages of a prompt are one template, rendered in order; a history version is
 * an earlier first message, read with the prompt's other messages; a component is rendered inside the templates
 * that include it and sees their variables. Only template code is touched, located with Nunjucks' own lexer: text,
 * comments, string literals and raw blocks never. Input definitions and draft snapshots do not change.
 *
 * The rules, for names of the context (not local variables of the same name):
 * - novel.outline and novel.outline.storysofar -> novel.storySoFar, novel.outline.full -> novel.fullSummary;
 *   chapter.previousText / hasPreviousText -> chapter.textBefore, followText / hasFollowText -> chapter.textAfter,
 *   hasOutline -> chapter.outline, actOutline / hasActOutline -> act.outline; instruction.text -> instruction.
 *   chapter.text has no equivalent.
 * - Inputs, typed by the definitions of the prompt that is run and of the components it includes (the prompt's own
 *   first, then the components in include order; names match trimmed and in any case): `.value` / `.text` of a
 *   custom input is the input itself; of a checkbox, the input itself in an if condition and elsewhere an
 *   expression printing what was printed (its display name, or its name) when checked; of a content selection,
 *   `.all`. Content parts: `.snippet` -> `.snippets`, `.actOutline` -> `.actOutlines`, `.chapterOutline` ->
 *   `.chapterOutlines`, `.fullNovel` / `.act` / `.chapter` -> `.manuscript` (bare, `.value`, or `.count` in an if
 *   condition; `.text`, a list of titles, has no equivalent). An input no definition provides is, where the
 *   template reads one of its parts or term lists anywhere, a content selection with the options a new one gets in
 *   the app (all on): both engines read it as empty today, and the rewrite must still print the same once the owner
 *   defines it. Read only through `.value` / `.text`, it is the input itself.
 * - Term lists (instruction.terms, an input's .term / .termTag, termsfrom(...), `a | union(b)`, and a variable set
 *   once at the top to one of these) become one `terms(...)` call, keeping the order of their parts: instruction,
 *   the content-selection input itself, and termsfrom's arguments as text (a whole input meant its value). A list
 *   is printed, its `.value` read, its `.count` tested in an if condition, set to a variable, or joined to another
 *   one; any other use, `.text` or `.ids` has no equivalent. A variable only ever joined to other lists goes; one
 *   used on its own keeps the finished text. terms(input) gives what was picked and what was tagged together, so a
 *   list with only one of .term / .termTag converts only where the definition offers nothing for the other.
 * - roll("1dM") with M up to 1000 -> range(1, M+1) | random.
 * - A local variable with a name the new syntax keeps (novel, chapter, act, instruction, inputs, terms, range) is
 *   renamed wherever it is seen, to a name nothing rendered with it uses.
 * - Afterwards, an or-chain of an if whose operands became the same keeps one, and neighbouring if blocks that
 *   differ only in which part of the manuscript they print (fullNovel, act, chapter) keep the first, so
 *   `.manuscript` is printed once. Minus signs go where the engine leaves them nothing to strip: on a line that
 *   holds only tags, unless whitespace stands between the tag and its neighbour on the line.
 * A unit (the messages of a prompt, or a version with them) is converted together or not at all. The conversion
 * must then use only the new names, and the old and the new template, rendered with stand-in values of the old and
 * of the new shape built from the same data, must print the same (whitespace aside, term blocks in any order) with
 * everything filled, everything empty, each value alone and each value missing. Anything else stays as it is and the
 * summary names it (owner, prompt, message or version, reason) for its owner to fix. A template Nunjucks rejects
 * stays as it is too.
 *
 * Then, in every message and history version not left for its owner, converted or not: the new engine trims what an
 * included component prints, so the blank line a component opened with inside its `if` is gone, and includes
 * listed on neighbouring lines would run together. A line holding only `{% include "C" %}` (the name written out)
 * gets a blank line before it when C, a component of the same owner, opens with one (in its first message as stored
 * after this step, the first line neither blank nor only tags follows a blank line) and the line before it in the
 * message is not blank; never at the start of a message. That include loses its minus signs.
 *
 * Rows that need nothing keep their bytes; updatedAt is not touched. Running it again changes nothing.
 */

const nunjucks = require('nunjucks')
const lexer = require('nunjucks/src/lexer')

const {
    analyzeTemplate, isClosing, isOpening, isOperator, isSymbol, joinMessages, matchingClose, normalizeKey, parseJson, splitOr, tableExists,
} = require('./remove-scenes-prompts.cjs')

const MARKER_TABLE = '_PromptTemplateSyntax'

/** What the new syntax reads of each context object. */
const NEW_MEMBERS = { novel: new Set(['language', 'storySoFar', 'fullSummary']), chapter: new Set(['textBefore', 'textAfter', 'outline']), act: new Set(['outline']) }
/** Names the new syntax keeps for itself: no local variable may have them. */
const RESERVED_NAMES = new Set(['novel', 'chapter', 'act', 'instruction', 'inputs', 'terms', 'range'])
/** Reserved names that were nothing before: every variable of that name was a local one. */
const UNDEFINED_BEFORE = new Set(['act', 'terms'])
/** Names the old engine gave a value whatever the template set. */
const OLD_GLOBALS = new Set(['novel', 'chapter', 'instruction', 'inputs', 'termsfrom', 'roll'])
const CHAPTER_RENAMES = { previousText: 'textBefore', hasPreviousText: 'textBefore', followText: 'textAfter', hasFollowText: 'textAfter', hasOutline: 'outline' }
const ACT_OUTLINE_KEYS = new Set(['actOutline', 'hasActOutline'])
const OLD_CHAPTER_KEYS = new Set([...Object.keys(CHAPTER_RENAMES), ...ACT_OUTLINE_KEYS, 'text', 'outline'])
const INPUT_WHOLE = new Set(['value', 'text'])
const INPUT_TERMS = new Set(['term', 'termTag'])
/** The parts of a content selection and the field that holds them now. */
const CONTENT_PARTS = { fullNovel: 'manuscript', act: 'manuscript', chapter: 'manuscript', snippet: 'snippets', actOutline: 'actOutlines', chapterOutline: 'chapterOutlines' }
const CONTENT_FIELDS = new Set(['all', 'manuscript', 'snippets', 'actOutlines', 'chapterOutlines'])
const OLD_INPUT_MEMBERS = new Set([...INPUT_WHOLE, ...INPUT_TERMS, ...Object.keys(CONTENT_PARTS)])
/** Members only a content selection had: a read of one says what an input without a definition was meant to be. */
const CONTENT_ONLY_MEMBERS = new Set([...INPUT_TERMS, ...Object.keys(CONTENT_PARTS)])
const CONDITION_TAGS = new Set(['if', 'elif', 'elseif'])
const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'if', 'else'])
const ROLL_MAX = 1000

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isType = (token, type) => token?.type === type

// ---------------------------------------------------------------------------
// Input definitions.

const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback)

/** The parts of a content selection that can hold something, read as prompt-inputs.ts reads the options. */
function contentParts(options) {
    const option = (key) => (isRecord(options) && isRecord(options[key]) ? options[key] : {})
    const outline = flag(option('outline').enabled, false)
    const outlineOf = (key) => outline && flag(isRecord(option('outline')[key]) ? option('outline')[key].enabled : undefined, true)
    const label = flag(option('label').enabled, false)
    const parts = {
        fullNovel: flag(option('fullNovel').enabled, true),
        act: flag(option('act').enabled, true) || label,
        chapter: flag(option('chapter').enabled, true) || label,
        snippets: flag(option('snippet').enabled, true),
        actOutlines: outlineOf('act'),
        chapterOutlines: outlineOf('chapter'),
        termPicks: flag(option('term').enabled, true),
        termTags: flag(option('termTag').enabled, false),
    }
    return new Set(Object.keys(parts).filter((part) => parts[part]))
}

/** What an input is, from its definition; null for one the app does not read (normalizePromptInputs). */
function describeInput(definition) {
    if (!isRecord(definition)) return null
    const type = typeof definition.type === 'string' && definition.type.trim() ? definition.type.trim() : 'custom'
    const name = typeof definition.name === 'string' ? definition.name : ''
    if (type === 'custom') return { kind: 'custom', name, signature: 'custom' }
    if (type === 'checkbox') {
        const displayName = isRecord(definition.checkbox) && typeof definition.checkbox.displayName === 'string' ? definition.checkbox.displayName : ''
        const label = (displayName || name).trim()
        return { kind: 'checkbox', name, label, signature: `checkbox:${label}` }
    }
    if (type === 'content_selection') {
        return { kind: 'content', name, parts: contentParts(isRecord(definition.contentSelection) ? definition.contentSelection.options : null), signature: 'content' }
    }
    return null
}

/** Input key -> description, from definition lists in order: the first definition of a name wins. */
function indexInputs(lists) {
    const index = new Map()
    for (const list of lists) {
        if (!Array.isArray(list)) continue
        const ids = new Set()
        for (const definition of list) {
            const described = describeInput(definition)
            if (!described) continue
            const id = typeof definition.id === 'string' ? definition.id.trim() : ''
            if (id && ids.has(id)) continue
            if (id) ids.add(id)
            const key = normalizeKey(described.name)
            if (key && !index.has(key)) index.set(key, described)
        }
    }
    return index
}

/** The input types a unit is rendered with, merged over every prompt it is rendered in. */
function mergeInputTypes(indexes) {
    const merged = new Map()
    for (const index of indexes) {
        for (const [key, type] of index) {
            const known = merged.get(key)
            if (!known) merged.set(key, type.kind === 'content' ? { ...type, parts: new Set(type.parts) } : type)
            else if (known.kind === 'conflict' || known.signature !== type.signature) merged.set(key, { kind: 'conflict', signature: 'conflict' })
            else if (type.kind === 'content') for (const part of type.parts) known.parts.add(part)
        }
    }
    return merged
}

/** The options a content-selection input gets when added in the app (createPromptContentSelectionInput): all on. */
const NEW_CONTENT_OPTIONS = {
    fullNovel: { enabled: true }, act: { enabled: true }, chapter: { enabled: true }, snippet: { enabled: true }, term: { enabled: true },
    label: { enabled: true }, outline: { enabled: true, act: { enabled: true }, chapter: { enabled: true } }, termTag: { enabled: true },
}

/**
 * The types a template is converted and checked with: an input no definition provides, read anywhere in it through a
 * part or a term list, is a content selection with the options a new one gets. Both engines read such an input as
 * empty today; checked this way, the rewrite also prints what the original did once the owner adds the definition.
 */
function inferInputTypes(analysis, types) {
    let inferred = null
    for (const item of analysis.items) {
        if (item.type !== 'tag') continue
        for (const path of item.reads) {
            const resolved = path.resolved
            if (resolved?.kind !== 'input' || resolved.alias || types.has(resolved.key) || inferred?.has(resolved.key)) continue
            const member = path.members[resolved.consumed]
            if (!member || member.kind === 'computed' || !CONTENT_ONLY_MEMBERS.has(member.name)) continue
            inferred ??= new Map(types)
            inferred.set(resolved.key, { kind: 'content', name: resolved.key, parts: contentParts(NEW_CONTENT_OPTIONS), signature: 'content' })
        }
    }
    return inferred ?? types
}

// ---------------------------------------------------------------------------
// Edits. A later phase may replace a span holding earlier edits: the outer edit wins.

/** Applies the edits; an edit inside another one gives way to it. Throws when two edits cross. */
function applyEdits(text, edits, start = 0, end = text.length) {
    const sorted = edits
        .filter((edit) => edit.start >= start && edit.end <= end)
        .sort((a, b) => a.start - b.start || b.end - a.end || b.phase - a.phase)
    const kept = []
    for (const edit of sorted) {
        if (kept.some((other) => other.start < other.end && edit.start >= other.start && edit.end <= other.end)) continue
        if (kept.some((other) => edit.start < other.end && edit.end > other.start)) throw new Error('Overlapping template edits.')
        kept.push(edit)
    }
    kept.sort((a, b) => a.start - b.start)
    let result = ''
    let index = start
    for (const edit of kept) {
        result += text.slice(index, edit.start) + edit.text
        index = edit.end
    }
    return result + text.slice(index, end)
}

// ---------------------------------------------------------------------------
// Reading paths and tags.

const tokenIndex = (tag, token) => tag.code.indexOf(token)

/** The span of `.name` or `["name"]` of a member. */
function memberSpan(tag, member) {
    const index = tokenIndex(tag, member.token)
    return member.kind === 'dot'
        ? { start: tag.code[index - 1].start, end: member.token.end }
        : { start: tag.code[index - 1].start, end: tag.code[index + 1].end }
}

/** The path as written, for reasons. */
function pathText(text, tag, path, last = path.last) {
    return text.slice(path.token.start, tag.code[last].end).replace(/\s+/g, '')
}

/** A symbol that, before `(`, makes it a call rather than a group. */
const isCallee = (token) => Boolean(token) && ((isSymbol(token) && !KEYWORDS.has(token.value)) || isClosing(token) || isType(token, lexer.TOKEN_STRING))

/** Whether code[first..last] is tested for truth by an if or elif: an operand of and / or / not, in parentheses or not. */
function inCondition(tag, first, last) {
    if (tag.kind !== 'block' || !CONDITION_TAGS.has(tag.name)) return false
    const code = tag.code
    if (code.some((token, index) => index > 0 && (isSymbol(token, 'if') || isSymbol(token, 'else')))) return false
    const groups = []
    for (let index = 1; index < first; index += 1) {
        if (isOpening(code[index])) groups.push(isType(code[index], lexer.TOKEN_LEFT_PAREN) && !isCallee(code[index - 1]))
        else if (isClosing(code[index])) groups.pop()
    }
    if (groups.some((grouping) => !grouping)) return false
    const before = code[first - 1]
    const after = code[last + 1]
    const startsOperand = first === 1 || isSymbol(before, 'and') || isSymbol(before, 'or') || isSymbol(before, 'not') || isType(before, lexer.TOKEN_LEFT_PAREN)
    const endsOperand = !after || isSymbol(after, 'and') || isSymbol(after, 'or') || isType(after, lexer.TOKEN_RIGHT_PAREN)
    return startsOperand && endsOperand
}

/** Whether code[from + 1..] holds only filters other than union. */
function onlyFiltersAfter(code, from) {
    let index = from + 1
    while (index < code.length) {
        if (!isType(code[index], lexer.TOKEN_PIPE) || !isSymbol(code[index + 1]) || code[index + 1].value === 'union') return false
        index += 2
        if (isType(code[index], lexer.TOKEN_LEFT_PAREN)) index = matchingClose(code, index) + 1
    }
    return true
}

/** The name of the function whose call parentheses directly hold code[index], or null. */
function enclosingCall(code, index) {
    let depth = 0
    for (let i = index - 1; i >= 0; i -= 1) {
        if (isClosing(code[i])) depth += 1
        else if (isOpening(code[i])) {
            if (depth > 0) {
                depth -= 1
                continue
            }
            return isType(code[i], lexer.TOKEN_LEFT_PAREN) && isSymbol(code[i - 1]) ? code[i - 1].value : null
        }
    }
    return null
}

/** The top-level arguments of the call whose `(` is at `open`, as [first, last] token indexes. */
function callArguments(code, open) {
    const close = matchingClose(code, open)
    const args = []
    let depth = 0
    let start = open + 1
    for (let index = open + 1; index < close; index += 1) {
        if (isOpening(code[index])) depth += 1
        else if (isClosing(code[index])) depth -= 1
        else if (depth === 0 && isType(code[index], lexer.TOKEN_COMMA)) {
            args.push([start, index - 1])
            start = index + 1
        }
    }
    if (start <= close - 1) args.push([start, close - 1])
    return { args, close }
}

/**
 * The lines of a template: the items on each and its span. A message boundary ends a line too. A line holds only
 * tags when it has a tag or comment and nothing else but whitespace.
 */
function readLines(text, items, boundary) {
    const lines = []
    let line = { start: 0, items: [], tagsOnly: true, hasTag: false }
    const breaker = new RegExp(boundary ? `\\n|${escapeRegExp(boundary)}` : '\\n', 'g')
    for (const item of items) {
        if (item.type !== 'data') {
            line.items.push(item)
            line.hasTag = true
            continue
        }
        const value = text.slice(item.start, item.end)
        let from = 0
        for (const match of value.matchAll(breaker)) {
            if (item.raw || /\S/.test(value.slice(from, match.index))) line.tagsOnly = false
            lines.push({ ...line, end: item.start + match.index })
            from = match.index + match[0].length
            line = { start: item.start + from, items: [], tagsOnly: true, hasTag: false }
        }
        if (item.raw || /\S/.test(value.slice(from))) line.tagsOnly = false
    }
    lines.push({ ...line, end: text.length })
    return lines.map((entry) => ({ ...entry, tagsOnly: entry.tagsOnly && entry.hasTag }))
}

// ---------------------------------------------------------------------------
// Converting one template.

/** Which reads of an analysed template are free (not a local variable everywhere they are read). */
function readsFree(analysis, name) {
    if (!analysis.lexed) return new RegExp(`(^|[^\\w.])${escapeRegExp(name)}\\b`).test(analysis.text)
    return analysis.items.some((item) => item.type === 'tag' && item.reads?.some((path) => path.name === name && (!analysis.parsed || analysis.resolver.resolveName(name, item).kind !== 'binding')))
}

/** Whether a template Nunjucks rejects still shows old syntax, as far as it can be read. */
function showsOldSyntax(analysis) {
    if (!analysis.lexed) {
        const code = [...analysis.text.matchAll(/\{[{%]-?[\s\S]*?-?[}%]\}/g)].map((match) => match[0]).join('\n')
        return /\b(termsfrom|roll|union)\b|\bnovel\s*\.\s*outline\b|\bchapter\s*\.\s*(text|previousText|followText|has\w+|actOutline)\b|\binstruction\s*\.\s*(text|terms)\b|\.\s*(value|term|termTag|snippet|fullNovel|actOutline|chapterOutline)\b/.test(code)
    }
    for (const item of analysis.items) {
        if (item.type !== 'tag') continue
        if (item.code.some((token, index) => isType(token, lexer.TOKEN_PIPE) && isSymbol(item.code[index + 1], 'union'))) return true
        for (const path of item.reads ?? []) {
            const [first, second] = path.members
            if (path.name === 'termsfrom' || path.name === 'roll') return true
            if (path.name === 'novel' && first?.name === 'outline') return true
            if (path.name === 'chapter' && OLD_CHAPTER_KEYS.has(first?.name) && first.name !== 'outline') return true
            if (path.name === 'instruction' && (first?.name === 'text' || first?.name === 'terms')) return true
            if (path.name === 'inputs' && OLD_INPUT_MEMBERS.has(second?.name)) return true
        }
    }
    return [...analysis.bound].some((name) => RESERVED_NAMES.has(name))
}

function createPlan(text, analysis, options) {
    const symbols = new Set(options.symbols ?? [])
    for (const item of analysis.items) if (item.type === 'tag') for (const token of item.code) if (isSymbol(token)) symbols.add(token.value)
    const plan = {
        text,
        analysis,
        types: options.types,
        outer: options.outer,
        reached: options.reached,
        boundary: options.boundary,
        edits: [],
        reasons: [],
        soft: [],
        triggered: false,
        renamed: new Map(),
        compounds: [],
        manuscript: [],
        removeTags: [],
        termVars: new Map(),
        symbols,
    }
    plan.fail = (reason, at) => {
        plan.triggered = true
        plan.reasons.push({ reason, at })
    }
    plan.edit = (start, end, replacement, phase = 1) => plan.edits.push({ start, end, text: replacement, phase })
    plan.converted = (start, end) => applyEdits(text, plan.edits, start, end)
    plan.freshName = (name) => {
        for (let count = 1; ; count += 1) {
            const candidate = `${name}Text${count === 1 ? '' : count}`
            if (!plan.symbols.has(candidate)) {
                plan.symbols.add(candidate)
                return candidate
            }
        }
    }
    plan.type = (key) => plan.types.get(key) ?? { kind: 'missing', signature: 'missing' }
    return plan
}

/** Local variables with a reserved name get a new one, with every read that is theirs. */
function planRenames(plan) {
    const { analysis } = plan
    for (const [name, bindings] of analysis.bindings) {
        if (!RESERVED_NAMES.has(name)) continue
        plan.triggered = true
        const at = bindings[0].tag.start
        if (bindings.some((binding) => binding.tag.name === 'import' || binding.tag.name === 'from')) {
            plan.fail(`imports a variable called "${name}", a name the new syntax keeps for itself`, at)
            continue
        }
        if (plan.reached.some((other) => readsFree(other, name))) {
            plan.fail(`a component it includes reads its variable "${name}"`, at)
            continue
        }
        const reads = analysis.items.flatMap((item) => (item.type === 'tag' ? item.reads.filter((path) => path.name === name).map((path) => ({ tag: item, path })) : []))
        const ambiguous = reads.find(({ tag }) => analysis.resolver.resolveName(name, tag).kind === 'ambiguous')
        if (ambiguous && !UNDEFINED_BEFORE.has(name)) {
            plan.fail(`"${name}" may or may not be its own variable, depending on how the template runs`, ambiguous.path.token.start)
            continue
        }
        const next = plan.freshName(name)
        plan.renamed.set(name, next)
        for (const binding of bindings) plan.edit(binding.tag.code[binding.index].start, binding.tag.code[binding.index].end, next)
        for (const { tag, path } of reads) {
            if (UNDEFINED_BEFORE.has(name) || analysis.resolver.resolveName(name, tag).kind === 'binding') plan.edit(path.token.start, path.token.end, next)
        }
    }
}

/** A member renamed; a literal key keeps its quotes. */
function renameMember(plan, member, name) {
    plan.edit(member.token.start, member.token.end, member.kind === 'dot' ? name : `${member.token.quote}${name}${member.token.quote}`)
}

function removeMember(plan, tag, member) {
    const span = memberSpan(tag, member)
    plan.edit(span.start, span.end, '')
}

function planContextPath(plan, tag, path) {
    const { text } = plan
    const [first, second, third] = path.members
    if (!first) return
    if (first.kind === 'computed') {
        plan.soft.push({ reason: `reads "${path.name}" with a computed key`, at: path.token.start })
        return
    }
    const rename = (member, name) => renameMember(plan, member, name)
    const remove = (member) => removeMember(plan, tag, member)
    const deeper = () => plan.fail(`reads ${pathText(text, tag, path)}, which has no equivalent`, path.token.start)
    if (path.name === 'novel') {
        if (first.name !== 'outline') {
            if (!NEW_MEMBERS.novel.has(first.name)) plan.soft.push({ reason: `reads ${pathText(text, tag, path)}, which neither syntax has`, at: path.token.start })
            return
        }
        plan.triggered = true
        const sub = second?.name
        if (sub === 'storysofar' || sub === 'full') {
            if (third) return deeper()
            rename(first, sub === 'full' ? 'fullSummary' : 'storySoFar')
            remove(second)
        } else if (second) {
            deeper()
        } else {
            rename(first, 'storySoFar')
        }
        return
    }
    if (path.name === 'chapter') {
        if (!OLD_CHAPTER_KEYS.has(first.name) || first.name === 'outline') {
            if (!NEW_MEMBERS.chapter.has(first.name)) plan.soft.push({ reason: `reads ${pathText(text, tag, path)}, which neither syntax has`, at: path.token.start })
            return
        }
        plan.triggered = true
        if (first.name === 'text') return plan.fail('reads chapter.text, which has no equivalent', path.token.start)
        if (second) return deeper()
        if (ACT_OUTLINE_KEYS.has(first.name)) {
            plan.edit(path.token.start, path.token.end, 'act')
            rename(first, 'outline')
        } else {
            rename(first, CHAPTER_RENAMES[first.name])
        }
        return
    }
    // instruction
    if (first.name === 'terms') return
    if (first.name !== 'text') {
        plan.soft.push({ reason: `reads ${pathText(text, tag, path)}, which neither syntax has`, at: path.token.start })
        return
    }
    plan.triggered = true
    if (second) return deeper()
    remove(first)
}

/** roll("1dM") with a literal: a number from 1 to M. */
function planRoll(plan, tag, path) {
    const code = tag.code
    const open = path.first + 1
    if (!isType(code[open], lexer.TOKEN_LEFT_PAREN)) return
    plan.triggered = true
    const close = matchingClose(code, open)
    const literal = close === open + 2 && isType(code[open + 1], lexer.TOKEN_STRING) ? /^\s*(1?)d(\d+)\s*$/i.exec(code[open + 1].value) : null
    const sides = literal ? Number(literal[2]) : NaN
    if (!literal || !Number.isSafeInteger(sides) || sides < 1 || sides > ROLL_MAX) {
        plan.fail(`roll(...) is not a single die with up to ${ROLL_MAX} sides written out`, path.token.start)
        return
    }
    const whole = tag.kind === 'var' && path.first === 0 && close === code.length - 1
    const expression = `range(1, ${sides + 1}) | random`
    plan.edit(code[path.first].start, code[close].end, whole ? expression : `(${expression})`)
}

/** What a printed checkbox printed: its label when checked. */
function checkboxExpression(label, reference, whole) {
    const literal = `"${label.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`
    const expression = `${literal} if ${reference} else ""`
    return whole ? expression : `(${expression})`
}

function planInputPath(plan, tag, path, resolved) {
    const { text } = plan
    const members = path.members.slice(resolved.consumed)
    const [first, second, third] = members
    if (!first) return
    const key = resolved.key
    if (first.kind === 'computed' || !OLD_INPUT_MEMBERS.has(first.name)) {
        if (first.kind === 'computed' || !CONTENT_FIELDS.has(first.name)) {
            plan.soft.push({ reason: `reads ${pathText(text, tag, path)}, which has no equivalent`, at: path.token.start })
        }
        return
    }
    plan.triggered = true
    const type = plan.type(key)
    const at = path.token.start
    if (type.kind === 'conflict') return plan.fail(`the prompts it is rendered in define input "${key}" as different types`, at)
    if (INPUT_TERMS.has(first.name)) return
    const rename = (member, name) => renameMember(plan, member, name)
    const remove = (member) => removeMember(plan, tag, member)
    const condition = () => inCondition(tag, path.first, path.last)
    if (INPUT_WHOLE.has(first.name)) {
        if (second) return plan.fail(`reads ${pathText(text, tag, path)}, which has no equivalent`, at)
        if (type.kind === 'content') return rename(first, 'all')
        if (type.kind !== 'checkbox' || condition()) return remove(first)
        const span = memberSpan(tag, first)
        const whole = tag.kind === 'var' && path.first === 0 && path.last === tag.code.length - 1
        plan.compounds.push({ start: path.token.start, end: span.end, build: () => checkboxExpression(type.label, plan.converted(path.token.start, span.start), whole) })
        return
    }
    if (type.kind !== 'content') return plan.fail(`input "${key}" is not a content selection, so its .${first.name} has no equivalent`, at)
    if (third) return plan.fail(`reads ${pathText(text, tag, path)}, which has no equivalent`, at)
    const field = CONTENT_PARTS[first.name]
    const renameField = () => {
        rename(first, field)
        if (field === 'manuscript') plan.manuscript.push({ start: first.token.start, end: first.token.end, text: 'manuscript', phase: 1 })
    }
    if (!second || second.name === 'value') {
        renameField()
        if (second) remove(second)
    } else if (second.name === 'count' && condition()) {
        renameField()
        remove(second)
    } else if (second.name === 'count') {
        plan.fail(`uses ${pathText(text, tag, path)} as a number, which has no equivalent`, at)
    } else if (second.name === 'text') {
        plan.fail(`reads ${pathText(text, tag, path)} (titles only), which has no equivalent`, at)
    } else {
        plan.fail(`reads ${pathText(text, tag, path)}, which has no equivalent`, at)
    }
}

/** Phase 1: names, inputs, roll, renames. Term lists are left to planTermLists. */
function planNames(plan) {
    const { analysis } = plan
    planRenames(plan)
    for (const tag of analysis.items) {
        if (tag.type !== 'tag') continue
        for (const path of tag.reads) {
            const name = path.name
            const found = analysis.resolver.resolveName(name, tag)
            if (found.kind === 'binding' && plan.termVars.has(found.binding)) continue
            if (found.kind === 'free' && plan.outer.has(name) && (RESERVED_NAMES.has(name) || OLD_GLOBALS.has(name))) {
                plan.soft.push({ reason: `a template that includes it has its own variable "${name}"`, at: path.token.start })
                if (path.members.some((member) => OLD_INPUT_MEMBERS.has(member.name) || OLD_CHAPTER_KEYS.has(member.name))) plan.triggered = true
                continue
            }
            if (found.kind === 'free') {
                if (name === 'novel' || name === 'chapter' || name === 'instruction') {
                    planContextPath(plan, tag, path)
                    continue
                }
                if (name === 'roll') {
                    planRoll(plan, tag, path)
                    continue
                }
                if (name === 'termsfrom') {
                    plan.triggered = true
                    continue
                }
                if (name === 'inputs' && path.members[0]?.kind === 'computed') {
                    if (path.members[1] && OLD_INPUT_MEMBERS.has(path.members[1].name)) plan.fail('reads a prompt input by a computed name', path.token.start)
                    continue
                }
            }
            const resolved = path.resolved
            if (!resolved) continue
            if (resolved.kind === 'input' && !resolved.alias) {
                planInputPath(plan, tag, path, resolved)
                continue
            }
            if (resolved.kind === 'ambiguous' || resolved.kind === 'unknown') {
                const member = path.members[resolved.consumed ?? 0]
                if (!member || !OLD_INPUT_MEMBERS.has(member.name)) continue
                const traced = resolved.kind === 'ambiguous' || found.kind === 'binding' || (found.kind === 'free' && plan.outer.has(name))
                if (traced) plan.fail(`"${name}.${member.name}" may be a prompt input it cannot trace`, path.token.start)
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Term lists.

/**
 * The term-list atoms of every tag: instruction.terms, an input's .term / .termTag, termsfrom(...) and variables
 * holding a list. Variables are found in order: a set whose whole value is a term list, made once at the top.
 */
function findTermLists(plan) {
    const { analysis } = plan
    const atomsByTag = new Map()
    const notVariables = new Map()
    for (const tag of analysis.items) {
        if (tag.type !== 'tag') continue
        const atoms = new Map()
        for (const path of tag.reads) {
            const found = analysis.resolver.resolveName(path.name, tag)
            const resolved = path.resolved
            const first = path.members[0]
            if (path.name === 'instruction' && found.kind === 'free' && first?.kind !== 'computed' && first?.name === 'terms' && !plan.outer.has('instruction')) {
                atoms.set(path.first, { kind: 'instruction', tag, path, first: path.first, last: tokenIndex(tag, first.token) })
            } else if (resolved?.kind === 'input' && !resolved.alias && INPUT_TERMS.has(path.members[resolved.consumed]?.name)) {
                const member = path.members[resolved.consumed]
                atoms.set(path.first, { kind: 'input', tag, path, key: resolved.key, first: path.first, last: tokenIndex(tag, member.token), referenceEnd: memberSpan(tag, member).start })
            } else if (path.name === 'termsfrom' && found.kind === 'free' && isType(tag.code[path.first + 1], lexer.TOKEN_LEFT_PAREN) && !plan.outer.has('termsfrom')) {
                atoms.set(path.first, { kind: 'termsfrom', tag, path, first: path.first, last: matchingClose(tag.code, path.first + 1) })
            } else if (found.kind === 'binding' && plan.termVars.has(found.binding)) {
                atoms.set(path.first, { kind: 'variable', tag, path, variable: plan.termVars.get(found.binding), first: path.first, last: path.first })
            }
        }
        if (atoms.size > 0) atomsByTag.set(tag, atoms)
        // A set of a term list: a variable when made once, at the top, with one name.
        if (tag.name !== 'set') continue
        const equals = tag.code.findIndex((token) => isOperator(token, '='))
        if (equals < 0 || atoms.size === 0) continue
        const parsed = parseTermList(tag, atoms, equals + 1)
        if (!parsed || parsed.end !== tag.code.length - 1) continue
        const binding = (analysis.bindings.get(tag.code[1]?.value) ?? []).find((item) => item.tag === tag)
        if (!binding) continue
        const all = analysis.bindings.get(binding.name)
        const reason = !binding.single ? 'is set together with other variables'
            : all.length > 1 ? 'is set more than once'
                : tag.scope.length > 0 ? 'is set inside a block'
                    : plan.reached.some((other) => readsFree(other, binding.name)) ? 'is read by a component it includes'
                        : plan.outer.has(binding.name) ? 'has the name of a variable of a template that includes it' : null
        if (reason) notVariables.set(tag, `the term list "${binding.name}" ${reason}`)
        else plan.termVars.set(binding, { binding, tag, name: binding.name, parts: parsed.parts, uses: { alone: 0, joined: 0 } })
    }
    plan.termAtoms = atomsByTag
    plan.notTermVariables = notVariables
}

/** A term list starting at code[index]: an atom or a group, joined with `| union(...)`. */
function parseTermList(tag, atoms, index) {
    const code = tag.code
    const term = (at) => {
        if (isType(code[at], lexer.TOKEN_LEFT_PAREN) && !isCallee(code[at - 1])) {
            const inner = list(at + 1)
            return inner && isType(code[inner.end + 1], lexer.TOKEN_RIGHT_PAREN) ? { end: inner.end + 1, parts: inner.parts } : null
        }
        const atom = atoms.get(at)
        return atom ? { end: atom.last, parts: [atom] } : null
    }
    const list = (at) => {
        let result = term(at)
        while (result) {
            const pipe = result.end + 1
            if (!isType(code[pipe], lexer.TOKEN_PIPE) || !isSymbol(code[pipe + 1], 'union') || !isType(code[pipe + 2], lexer.TOKEN_LEFT_PAREN)) break
            const inner = list(pipe + 3)
            if (!inner || !isType(code[inner.end + 1], lexer.TOKEN_RIGHT_PAREN)) break
            result = { end: inner.end + 1, parts: [...result.parts, ...inner.parts] }
        }
        return result
    }
    return list(index)
}

/**
 * The arguments of terms(...) for the parts of a term list, as converted text, and which of .term / .termTag each
 * content-selection input took part with (`members`: key -> set).
 */
function termArguments(plan, parts) {
    const args = []
    const members = new Map()
    const took = (key, names) => {
        if (!members.has(key)) members.set(key, new Set())
        for (const name of names) members.get(key).add(name)
    }
    for (const atom of parts) {
        const code = atom.tag.code
        if (atom.kind === 'instruction') args.push('instruction')
        else if (atom.kind === 'input') {
            const type = plan.type(atom.key)
            const member = atom.path.members[atom.path.resolved.consumed].name
            if (type.kind !== 'content') {
                plan.fail(`input "${atom.key}" is not a content selection, so its .${member} has no equivalent`, atom.path.token.start)
                continue
            }
            args.push(plan.converted(atom.path.token.start, atom.referenceEnd))
            took(atom.key, [member])
        } else if (atom.kind === 'variable') {
            args.push(...(atom.variable.args ?? []))
            for (const [key, names] of atom.variable.members ?? []) took(key, names)
        } else {
            const { args: ranges } = callArguments(code, atom.first + 1)
            for (const [first, last] of ranges) args.push(termsfromArgument(plan, atom.tag, first, last))
        }
    }
    const seen = new Set()
    const unique = args.filter((arg) => {
        const key = arg.replace(/\s+/g, '')
        if (!arg || seen.has(key)) return false
        seen.add(key)
        return true
    })
    return { args: unique, members }
}

/** terms(input) gives what was picked and what was tagged together: a list that took one of them can only become it when the other cannot hold anything. */
function checkTermMembers(plan, members, at) {
    for (const [key, names] of members) {
        const parts = plan.type(key).parts ?? new Set()
        const missing = [['term', 'termPicks'], ['termTag', 'termTags']].find(([name, part]) => parts.has(part) && !names.has(name))
        if (missing) plan.fail(`terms() gives the picked terms and the term tags of input "${key}" together, and this list leaves out its .${missing[0]}`, at)
    }
}

/** An argument of termsfrom as text to detect terms in: a whole input meant its value. */
function termsfromArgument(plan, tag, first, last) {
    const code = tag.code
    const whole = tag.reads.filter((path) => path.first >= first && path.last <= last && path.resolved?.kind === 'input' && !path.resolved.alias && path.members.length === path.resolved.consumed)
    const nested = [...(plan.termAtoms.get(tag)?.values() ?? [])].find((atom) => atom.first >= first && atom.last <= last)
    if (nested) {
        plan.fail('termsfrom() is given a term list, which has no equivalent', code[first].start)
        return ''
    }
    if (whole.length === 0) return plan.converted(code[first].start, code[last].end)
    const [path] = whole
    if (whole.length > 1 || path.first !== first || path.last !== last) {
        plan.fail('termsfrom() is given an input inside an expression', code[first].start)
        return ''
    }
    const type = plan.type(path.resolved.key)
    const reference = plan.converted(code[first].start, code[last].end)
    if (type.kind === 'conflict') {
        plan.fail(`the prompts it is rendered in define input "${path.resolved.key}" as different types`, code[first].start)
        return ''
    }
    if (type.kind === 'content') return `${reference}.all`
    if (type.kind === 'checkbox') return checkboxExpression(type.label, reference, false)
    return reference
}

/** Phase 2: every term list becomes terms(...), or the variable holding the finished text. */
function planTermLists(plan) {
    for (const compound of plan.compounds) plan.edit(compound.start, compound.end, compound.build(), 2)
    const occurrences = []
    const consumed = new Set()
    for (const [tag, atoms] of plan.termAtoms) {
        plan.triggered = true
        const code = tag.code
        for (let index = 0; index < code.length; index += 1) {
            if (!atoms.has(index) && !isType(code[index], lexer.TOKEN_LEFT_PAREN)) continue
            const parsed = parseTermList(tag, atoms, index)
            if (!parsed || parsed.parts.length === 0) continue
            occurrences.push({ tag, first: index, last: parsed.end, parts: parsed.parts })
            for (const atom of parsed.parts) consumed.add(atom)
            index = parsed.end
        }
    }
    // In order of the text, so a variable's arguments are known before it is used.
    occurrences.sort((a, b) => a.tag.start - b.tag.start || a.first - b.first)
    const settings = []
    for (const occurrence of occurrences) {
        const { tag, first, last, parts } = occurrence
        const code = tag.code
        let use = null
        let end = last
        if (isOperator(code[last + 1], '.') && isSymbol(code[last + 2])) {
            use = code[last + 2].value
            end = last + 2
        } else if (isType(code[last + 1], lexer.TOKEN_LEFT_BRACKET) && isType(code[last + 2], lexer.TOKEN_STRING) && isType(code[last + 3], lexer.TOKEN_RIGHT_BRACKET)) {
            use = code[last + 2].value
            end = last + 3
        }
        const at = code[first].start
        const deeper = isOperator(code[end + 1], '.') || isType(code[end + 1], lexer.TOKEN_LEFT_BRACKET)
        const equals = code.findIndex((token) => isOperator(token, '='))
        const single = parts.length === 1 && parts[0].kind === 'variable' && parts[0].first === first
        if (parts.length > 1) for (const atom of parts) if (atom.kind === 'variable') atom.variable.uses.joined += 1
        if (tag.name === 'set' && use === null && first === equals + 1 && last === code.length - 1) {
            const variable = [...plan.termVars.values()].find((item) => item.tag === tag)
            if (!variable) {
                plan.fail(plan.notTermVariables.get(tag) ?? 'sets a term list in a way terms() cannot express', at)
                continue
            }
            if (single) parts[0].variable.uses.joined += 1
            Object.assign(variable, termArguments(plan, parts))
            settings.push({ variable, start: code[first].start, end: code[last].end, at })
            continue
        }
        // `.value` is the text terms() returns; printing a list printed it; a list itself was always true, so a
        // condition meant its count.
        const asText = use === 'value' && !deeper
        const printed = use === null && tag.kind === 'var' && first === 0 && onlyFiltersAfter(code, end)
        const tested = use === 'count' && !deeper && inCondition(tag, first, end)
        if (!asText && !printed && !tested) {
            const shown = plan.text.slice(code[first].start, code[end].end).replace(/\s+/g, '')
            plan.fail(`uses the term list ${shown.length > 60 ? `${shown.slice(0, 57)}...` : shown} in a way terms() cannot express`, at)
            continue
        }
        if (single) {
            const variable = parts[0].variable
            variable.uses.alone += 1
            plan.edit(code[first].start, code[end].end, plan.renamed.get(variable.name) ?? variable.name, 2)
        } else {
            const { args, members } = termArguments(plan, parts)
            checkTermMembers(plan, members, at)
            plan.edit(code[first].start, code[end].end, `terms(${args.join(', ')})`, 2)
        }
    }
    for (const atoms of plan.termAtoms.values()) {
        for (const atom of atoms.values()) {
            if (consumed.has(atom)) continue
            const shown = pathText(plan.text, atom.tag, atom.path, Math.max(atom.path.last, atom.last))
            plan.fail(`uses ${shown.length > 60 ? `${shown.slice(0, 57)}...` : shown} in a way terms() cannot express`, atom.path.token.start)
        }
    }
    for (const tag of plan.analysis.items) {
        if (tag.type !== 'tag') continue
        tag.code.forEach((token, index) => {
            if (!isType(token, lexer.TOKEN_PIPE) || !isSymbol(tag.code[index + 1], 'union')) return
            plan.triggered = true
            const inside = occurrences.some((occurrence) => occurrence.tag === tag && index > occurrence.first && index < occurrence.last)
            if (!inside) plan.fail('uses the union filter on something that is not a term list', token.start)
        })
    }
    for (const { variable, start, end, at } of settings) {
        if (variable.uses.alone === 0 && variable.uses.joined > 0) {
            plan.removeTags.push(variable.tag)
            continue
        }
        checkTermMembers(plan, variable.members, at)
        plan.edit(start, end, `terms(${variable.args.join(', ')})`, 2)
    }
}

// ---------------------------------------------------------------------------
// Phase 3: or-chains and neighbouring blocks that became the same, unused sets, minus signs.

const squeeze = (value) => value.replace(/\s+/g, '')

function planStructure(plan) {
    const { text, analysis } = plan
    const before = (start, end) => squeeze(text.slice(start, end))
    const after = (start, end) => squeeze(plan.converted(start, end))
    const deletions = []

    for (const tag of analysis.items) {
        if (tag.type !== 'tag' || tag.kind !== 'block' || !CONDITION_TAGS.has(tag.name)) continue
        const operands = splitOr(tag.code)
        if (!operands || operands.length < 2) continue
        const code = tag.code
        const seen = []
        operands.forEach(([first, last], index) => {
            const now = after(code[first].start, code[last].end)
            const was = before(code[first].start, code[last].end)
            const same = seen.find((other) => other.now === now && other.was !== was)
            if (same && index > 0) deletions.push({ start: code[operands[index - 1][1]].end, end: code[last].end })
            else seen.push({ now, was })
        })
    }

    // Neighbouring if blocks that differ only in which part of the manuscript they print (fullNovel, act,
    // chapter) print `.manuscript` alike now: the first stays, and prints all three in their order.
    const byPart = (start, end) => squeeze(applyEdits(text, plan.manuscript, start, end))
    const visit = (body) => {
        let previous = null
        for (const node of body) {
            if (node.type === 'data' && !node.raw && !/\S/.test(text.slice(node.start, node.end))) continue
            if (node.type === 'block') for (const nested of node.bodies) visit(nested)
            const single = node.type === 'block' && node.name === 'if' && node.tags.length === 2
            if (single && previous) {
                const samePart = byPart(node.start, node.end) === byPart(previous.start, previous.end)
                const sameNow = after(node.start, node.end) === after(previous.start, previous.end)
                const sameBefore = before(node.start, node.end) === before(previous.start, previous.end)
                if (samePart && sameNow && !sameBefore) deletions.push({ start: previous.end, end: node.end })
            }
            previous = single ? node : null
        }
    }
    visit(analysis.tree.bodies[0])

    const lines = readLines(text, analysis.items, plan.boundary)
    const lineOf = new Map()
    for (const line of lines) for (const item of line.items) lineOf.set(item, line)
    for (const tag of plan.removeTags) {
        const line = lineOf.get(tag)
        const alone = line && line.tagsOnly && line.items.length === 1
        deletions.push(alone ? { start: line.start, end: line.end + (text.charAt(line.end) === '\n' ? 1 : 0) } : { start: tag.start, end: tag.end })
    }
    // On a line of tags alone the engine drops the whitespace a minus sign strips; one between two tags of the
    // line, with whitespace between them, still strips it and stays.
    for (const line of lines) {
        if (!line.tagsOnly) continue
        line.items.forEach((item, index) => {
            const previous = line.items[index - 1]
            const next = line.items[index + 1]
            if (item.ltrim && (!previous || previous.end === item.start)) deletions.push({ start: item.start + 2, end: item.start + 3 })
            if (item.rtrim && (!next || next.start === item.end)) deletions.push({ start: item.end - 3, end: item.end - 2 })
        })
    }
    for (const deletion of deletions) plan.edit(deletion.start, deletion.end, '', 3)
}

// ---------------------------------------------------------------------------
// Checking the result: only the new names.

/** What in a converted template the new syntax does not have, as reasons. */
function checkNames(text, types) {
    const analysis = analyzeTemplate(text)
    if (!analysis.parsed) return [{ reason: 'the rewrite would not parse' }]
    const problems = []
    const type = (key) => types.get(key) ?? { kind: 'missing' }
    const report = (tag, path, last = path.last) => problems.push({ reason: `the rewrite would still read ${pathText(text, tag, path, last)}`, at: path.token.start })
    for (const [name] of analysis.bindings) if (RESERVED_NAMES.has(name)) problems.push({ reason: `the rewrite would still set a variable called "${name}"` })
    for (const tag of analysis.items) {
        if (tag.type !== 'tag') continue
        tag.code.forEach((token, index) => {
            if (isType(token, lexer.TOKEN_PIPE) && isSymbol(tag.code[index + 1], 'union')) problems.push({ reason: 'the rewrite would still use the union filter', at: token.start })
        })
        for (const path of tag.reads) {
            const found = analysis.resolver.resolveName(path.name, tag)
            const resolved = path.resolved
            if (resolved?.kind === 'input') {
                const members = path.members.slice(resolved.consumed)
                const input = type(resolved.key)
                if (input.kind === 'missing') continue
                if (members.length === 0) {
                    const allowed = input.kind !== 'content' || resolved.alias || path.aliasValue || enclosingCall(tag.code, path.first) === 'terms' || found.kind === 'binding'
                    if (!allowed) report(tag, path)
                    continue
                }
                const ok = input.kind === 'content' && members.length === 1 && members[0].kind !== 'computed' && CONTENT_FIELDS.has(members[0].name)
                if (!ok) report(tag, path)
                continue
            }
            if (found.kind !== 'free') continue
            const members = path.members
            if (NEW_MEMBERS[path.name]) {
                if (members.length !== 1 || members[0].kind === 'computed' || !NEW_MEMBERS[path.name].has(members[0].name)) report(tag, path)
            } else if (path.name === 'instruction') {
                if (members.length > 0) report(tag, path)
            } else if (path.name === 'termsfrom' || path.name === 'roll') {
                report(tag, path)
            } else if ((path.name === 'terms' || path.name === 'range') && !isType(tag.code[path.first + 1], lexer.TOKEN_LEFT_PAREN)) {
                report(tag, path)
            }
        }
    }
    return problems
}

// ---------------------------------------------------------------------------
// The rewrite and the original, rendered with stand-in values, must print the same.

const MENTION_OPEN = '\uE000'
const MENTION_CLOSE = '\uE001'
const TERM_OPEN = '\uE002'
const TERM_CLOSE = '\uE003'
const TERM_IDS = Symbol('term ids')
const ALWAYS = 'always'

const CONTEXT_SLOTS = ['novel.language', 'novel.storySoFar', 'novel.fullSummary', 'chapter.textBefore', 'chapter.textAfter', 'chapter.outline', 'act.outline', 'instruction', 'chapter.text', 'terms.always']
const CONTENT_SLOTS = ['fullNovel', 'act', 'chapter', 'snippets', 'actOutlines', 'chapterOutlines', 'termPicks', 'termTags']

/** A filled value: its name, and a mention of a term of its own, so terms found in it can be told apart. */
const standInValue = (slot) => `[${slot}]${MENTION_OPEN}${slot}${MENTION_CLOSE}`
const termBlock = (id) => `${TERM_OPEN}${id}${TERM_CLOSE}`
const mentions = (value) => [...String(value ?? '').matchAll(new RegExp(`${MENTION_OPEN}([^${MENTION_CLOSE}]*)${MENTION_CLOSE}`, 'g'))].map((match) => match[1])

function createWorld(filled) {
    const has = (slot) => filled.has(slot)
    const value = (slot) => (has(slot) ? standInValue(slot) : '')
    const policy = (ids) => [...new Set([...ids, ...(has('terms.always') ? [ALWAYS] : [])])]
    const termText = (ids) => policy(ids).map(termBlock).join('\n\n')
    return { has, value, policy, termText }
}

/** What an input holds in a world, by its type. */
function inputData(world, key, input) {
    if (input.kind === 'custom') return { kind: 'custom', value: world.value(`${key}:value`) }
    if (input.kind === 'checkbox') return { kind: 'checkbox', checked: world.has(`${key}:checked`), label: input.label }
    if (input.kind !== 'content') return { kind: 'missing' }
    const part = (name) => (input.parts.has(name) ? world.value(`${key}:${name}`) : '')
    const picks = input.parts.has('termPicks') && world.has(`${key}:termPicks`) ? [`${key}:pick`] : []
    const tags = input.parts.has('termTags') && world.has(`${key}:termTags`) ? [`${key}:tag`] : []
    const join = (values) => values.filter(Boolean).join('\n\n')
    const data = { kind: 'content', picks, tags }
    for (const name of ['fullNovel', 'act', 'chapter', 'snippets', 'actOutlines', 'chapterOutlines']) data[name] = part(name)
    data.manuscript = join([data.fullNovel, data.act, data.chapter])
    data.all = join([data.manuscript, data.actOutlines, data.chapterOutlines, data.snippets, ...[...picks, ...tags].map(termBlock)])
    return data
}

/** A term list of the old engine: the policy applied, as it applied it even to an empty list. */
function oldTermList(world, ids) {
    const kept = world.policy(ids)
    const value = kept.map(termBlock).join('\n\n')
    return { ids: kept, count: kept.length, text: kept.map((id) => `[title ${id}]`).join('\n'), value, toString: () => value }
}

function oldContext(world, types) {
    const collection = (ids) => oldTermList(world, ids)
    const list = (value) => ({ count: value ? 1 : 0, text: value ? '[titles]' : '', value, toString: () => value })
    const input = (key) => {
        const data = inputData(world, key, types.get(key) ?? { kind: 'missing' })
        const whole = data.kind === 'custom' ? data.value : data.kind === 'checkbox' ? (data.checked ? data.label : '') : data.kind === 'content' ? data.all : ''
        const content = data.kind === 'content' ? data : {}
        return {
            text: whole,
            value: whole,
            term: collection(content.picks ?? []),
            termTag: collection(content.tags ?? []),
            snippet: list(content.snippets ?? ''),
            fullNovel: list(content.fullNovel ?? ''),
            act: list(content.act ?? ''),
            chapter: list(content.chapter ?? ''),
            actOutline: list(content.actOutlines ?? ''),
            chapterOutline: list(content.chapterOutlines ?? ''),
        }
    }
    const storySoFar = world.value('novel.storySoFar')
    const previous = world.value('chapter.textBefore')
    const follow = world.value('chapter.textAfter')
    const outline = world.value('chapter.outline')
    const actOutline = world.value('act.outline')
    const instruction = world.value('instruction')
    return {
        novel: {
            language: world.value('novel.language'),
            outline: { full: world.value('novel.fullSummary'), storysofar: storySoFar, toString: () => storySoFar, valueOf: () => storySoFar, [Symbol.toPrimitive]: () => storySoFar },
        },
        chapter: {
            text: world.value('chapter.text'), previousText: previous, followText: follow, hasPreviousText: Boolean(previous), hasFollowText: Boolean(follow),
            outline, actOutline, hasOutline: Boolean(outline), hasActOutline: Boolean(actOutline),
        },
        instruction: { text: instruction, terms: collection(mentions(instruction)) },
        inputs: new Proxy({}, { get: (_target, name) => (typeof name === 'string' ? input(normalizeKey(name)) : undefined) }),
    }
}

function newContext(world, types) {
    const input = (key) => {
        const data = inputData(world, key, types.get(key) ?? { kind: 'missing' })
        if (data.kind === 'custom') return data.value
        if (data.kind === 'checkbox') return data.checked
        if (data.kind !== 'content') return ''
        return {
            all: data.all, manuscript: data.manuscript, snippets: data.snippets, actOutlines: data.actOutlines, chapterOutlines: data.chapterOutlines,
            [TERM_IDS]: [...data.picks, ...data.tags], toString: () => data.all,
        }
    }
    const terms = (...args) => {
        const ids = []
        const visit = (value) => {
            if (Array.isArray(value)) value.forEach(visit)
            else if (typeof value === 'string') ids.push(...mentions(value))
            else if (isRecord(value) && Array.isArray(value[TERM_IDS])) ids.push(...value[TERM_IDS])
        }
        args.forEach(visit)
        return world.termText(ids)
    }
    return {
        novel: { language: world.value('novel.language'), storySoFar: world.value('novel.storySoFar'), fullSummary: world.value('novel.fullSummary') },
        chapter: { textBefore: world.value('chapter.textBefore'), textAfter: world.value('chapter.textAfter'), outline: world.value('chapter.outline') },
        act: { outline: world.value('act.outline') },
        instruction: world.value('instruction'),
        inputs: new Proxy({}, { get: (_target, name) => (typeof name === 'string' ? input(normalizeKey(name)) : undefined) }),
        terms,
    }
}

let environments = null
/** The world being rendered: rendering is synchronous, and the old engine's functions apply its term policy. */
let renderedWorld = null

/** The old engine's functions and the new one's, both with `random` taking the last item so renders can be compared. */
function standInEnvironments() {
    if (environments) return environments
    const loader = { async: false, getSource: (name) => ({ src: '', path: name, noCache: true }) }
    const options = { autoescape: false, throwOnUndefined: false, trimBlocks: false, lstripBlocks: false }
    const last = (value) => (Array.isArray(value) || typeof value === 'string' ? value[value.length - 1] : value)
    const old = new nunjucks.Environment(loader, options)
    const ids = (value) => (isRecord(value) && Array.isArray(value.ids) && typeof value.count === 'number' ? value.ids : Array.isArray(value) ? value : [])
    old.addFilter('union', (left, right) => oldTermList(renderedWorld, [...ids(left), ...ids(right)]))
    old.addGlobal('termsfrom', (...values) => {
        const expand = (value) => {
            if (value == null) return ''
            if (Array.isArray(value)) return value.map(expand).filter(Boolean).join('\n\n')
            if (typeof value === 'object' && 'value' in value && typeof value.value === 'string') return value.value
            return String(value)
        }
        const text = expand(values).trim()
        return oldTermList(renderedWorld, text ? mentions(text) : [])
    })
    old.addGlobal('roll', (expression) => {
        const match = String(expression ?? '').trim().match(/^(\d*)d(\d+)$/i)
        if (!match) return ''
        const count = match[1] ? Number(match[1]) : 1
        const sides = Number(match[2])
        return count >= 1 && count <= 1000 && sides >= 1 ? count * sides : ''
    })
    old.addFilter('random', last)
    const next = new nunjucks.Environment(loader, options)
    next.addFilter('random', last)
    environments = { old, next }
    return environments
}

/** The output, or { error } when Nunjucks throws. */
function render(environment, text, context, world) {
    renderedWorld = world
    try {
        return new nunjucks.Template(text, environment).render(context)
    } catch (error) {
        return { error: String(error?.message ?? error).replace(/\(unknown path\)/g, '').replace(/\s+/g, ' ').trim() }
    } finally {
        renderedWorld = null
    }
}

/** Whitespace aside, with every run of term blocks in one order. */
function normalizeRender(value) {
    const block = new RegExp(`${TERM_OPEN}[^${TERM_CLOSE}]*${TERM_CLOSE}`, 'g')
    return value.replace(/\s+/g, '').replace(new RegExp(`(?:${TERM_OPEN}[^${TERM_CLOSE}]*${TERM_CLOSE})+`, 'g'), (run) => run.match(block).sort().join(''))
}

/** The input keys a template reads. */
function readInputKeys(text) {
    const analysis = analyzeTemplate(text)
    const keys = new Set()
    for (const item of analysis.items ?? []) {
        if (item.type !== 'tag') continue
        for (const path of item.reads) if (path.resolved?.kind === 'input') keys.add(path.resolved.key)
    }
    return keys
}

/** The combinations tried: everything, nothing, each slot alone, and everything but each slot. */
function standInWorlds(types, keys) {
    const slots = [...CONTEXT_SLOTS]
    for (const key of [...keys].sort()) {
        const input = types.get(key)
        if (input?.kind === 'custom') slots.push(`${key}:value`)
        else if (input?.kind === 'checkbox') slots.push(`${key}:checked`)
        else if (input?.kind === 'content') slots.push(...CONTENT_SLOTS.filter((part) => input.parts.has(part)).map((part) => `${key}:${part}`))
    }
    const worlds = [{ label: 'everything filled', filled: new Set(slots) }, { label: 'everything empty', filled: new Set() }]
    for (const slot of slots) {
        worlds.push({ label: `only ${slot} filled`, filled: new Set([slot]) })
        worlds.push({ label: `only ${slot} empty`, filled: new Set(slots.filter((other) => other !== slot)) })
    }
    return worlds
}

/** Null when the two print the same in every combination; else the first combination where they do not. */
function compareRenders(before, after, types, boundary) {
    const { old, next } = standInEnvironments()
    const keys = new Set([...readInputKeys(before), ...readInputKeys(after)])
    for (const world of standInWorlds(types, keys)) {
        const state = createWorld(world.filled)
        const was = render(old, before, oldContext(state, types), state)
        if (typeof was !== 'string') return { reason: `it cannot be rendered to check the rewrite (${was.error.slice(0, 80)})` }
        const now = render(next, after, newContext(state, types), state)
        if (typeof now !== 'string') return { reason: `the rewrite would not render (${now.error.slice(0, 80)})` }
        if (normalizeRender(was) === normalizeRender(now)) continue
        let messages = null
        if (boundary) {
            const wasParts = was.split(boundary)
            const nowParts = now.split(boundary)
            if (wasParts.length === nowParts.length) messages = wasParts.flatMap((part, index) => (normalizeRender(part) === normalizeRender(nowParts[index]) ? [] : [index - 1])).filter((index) => index >= 0)
        }
        return { reason: `the rewrite would print something else (${world.label})`, messages }
    }
    return null
}

// ---------------------------------------------------------------------------

/**
 * Converts one template (the messages of a prompt joined, when `boundary` is given). Options: `types` (input key ->
 * type, see indexInputs), `outer` (names bound in the templates that include it), `reached` (analyses of the
 * components it includes), `symbols` (names in use around it). Returns { text, changed, uncertain }: `uncertain`
 * lists { reason, at?, messages? } and then `text` is the template as it was.
 */
function convertTemplate(text, options = {}) {
    const analysis = options.analysis ?? analyzeTemplate(text)
    const unchanged = (uncertain = []) => ({ text, changed: false, uncertain })
    if (!analysis.lexed || !analysis.parsed) return unchanged(showsOldSyntax(analysis) ? [{ reason: 'Nunjucks cannot read it (a syntax error)' }] : [])

    const types = inferInputTypes(analysis, options.types ?? new Map())
    const plan = createPlan(text, analysis, { types, outer: options.outer ?? new Set(), reached: options.reached ?? [], boundary: options.boundary ?? null, symbols: options.symbols })
    findTermLists(plan)
    planNames(plan)
    planTermLists(plan)
    if (!plan.triggered) return unchanged()
    const reasons = [...plan.reasons, ...plan.soft]
    if (reasons.length > 0) return unchanged(reasons)
    planStructure(plan)
    let next
    try {
        next = applyEdits(text, plan.edits)
    } catch {
        return unchanged([{ reason: 'the rewrites of two names overlap' }])
    }
    if (next === text) return unchanged()
    // Positions in the rewrite say which message, not where in the original.
    const problems = checkNames(next, types).map(({ reason, at }) => ({ reason, messages: plan.boundary && Number.isInteger(at) ? [next.slice(0, at).split(plan.boundary).length - 2] : null }))
    if (problems.length > 0) return unchanged(problems)
    const difference = compareRenders(text, next, types, plan.boundary)
    if (difference) return unchanged([difference])
    return { text: next, changed: true, uncertain: [] }
}

/**
 * Converts the messages of a prompt together, as one template in their order. Options as for convertTemplate, plus
 * the `joined` messages and their `analysis` when already made. Returns { texts, changed, uncertain }.
 */
function convertMessages(texts, { joined = joinMessages(texts), analysis = analyzeTemplate(joined.text), ...options } = {}) {
    const result = convertTemplate(joined.text, { ...options, analysis, boundary: joined.boundary })
    if (!result.changed) return { texts, changed: false, uncertain: result.uncertain }
    const sections = result.text.split(joined.boundary)
    if (sections.length !== texts.length + 2 || sections[0] !== '' || sections.at(-1) !== '') {
        return { texts, changed: false, uncertain: [{ reason: 'the rewrite would reach from one message into another' }] }
    }
    return { texts: sections.slice(1, -1), changed: true, uncertain: [] }
}

// ---------------------------------------------------------------------------
// Blank lines before included components. The new engine trims what a component prints where it is included, so the
// blank line a component opened with is gone and only the includer's lines space it out.

const isBlankLine = (text, line) => !line.hasTag && !/\S/.test(text.slice(line.start, line.end))

/** The lines of one message, or null when Nunjucks' lexer cannot read it. */
function messageLines(text) {
    if (typeof text !== 'string') return null
    const analysis = analyzeTemplate(text)
    return analysis.lexed ? readLines(text, analysis.items, null) : null
}

/** Whether the first line of a message that is neither blank nor only tags follows a blank line. */
function opensWithBlankLine(text) {
    const lines = messageLines(text)
    if (!lines) return false
    const first = lines.findIndex((line) => !line.tagsOnly && !isBlankLine(text, line))
    return first > 0 && isBlankLine(text, lines[first - 1])
}

/**
 * A blank line before each line holding only `{% include "C" %}` (the name written out) where `opens(key of C)` and
 * the line before it in the message is not blank; never before the first line. The include's minus signs go with
 * it: on a line of its own they strip nothing in the new engine, and they would look as if they took the blank line.
 */
function separateIncludes(text, opens) {
    const lines = messageLines(text)
    if (!lines) return text
    const edits = []
    lines.forEach((line, index) => {
        if (index === 0 || !line.tagsOnly || line.items.length !== 1) return
        const [tag] = line.items
        const code = tag.code ?? []
        if (tag.type !== 'tag' || tag.name !== 'include' || code.length !== 2 || !isType(code[1], lexer.TOKEN_STRING)) return
        if (!opens(normalizeKey(code[1].value)) || isBlankLine(text, lines[index - 1])) return
        edits.push({ start: line.start, end: line.start, text: '\n', phase: 1 })
        if (tag.ltrim) edits.push({ start: tag.start + 2, end: tag.start + 3, text: '', phase: 1 })
        if (tag.rtrim) edits.push({ start: tag.end - 3, end: tag.end - 2, text: '', phase: 1 })
    })
    return edits.length > 0 ? applyEdits(text, edits) : text
}

/**
 * Adds the blank lines to what will be stored: the messages of each prompt and its history versions, unless they
 * were left for their owner. Whether a component opens with a blank line is read from its first message as stored
 * after this step; of components sharing a name, the first is the one the app includes.
 */
function separateIncludedComponents(prompts) {
    const opening = new Map()
    for (const prompt of prompts) {
        if (prompt.category !== 'component') continue
        if (!opening.has(prompt.ownerId)) opening.set(prompt.ownerId, new Map())
        const byName = opening.get(prompt.ownerId)
        const key = normalizeKey(prompt.name)
        if (key && !byName.has(key)) byName.set(key, opensWithBlankLine(prompt.contents.get(0)))
    }
    for (const prompt of prompts) {
        const byName = opening.get(prompt.ownerId)
        if (!byName) continue
        const opens = (key) => byName.get(key) === true
        if (!prompt.left) for (const [index, text] of prompt.contents) prompt.contents.set(index, separateIncludes(text, opens))
        for (const version of prompt.versions) {
            if (version.left) continue
            const original = version.parts[0].text
            const text = separateIncludes(version.next ?? original, opens)
            version.next = text !== original ? text : null
        }
    }
}

// ---------------------------------------------------------------------------
// The database.

/**
 * What of the prompts is rendered as one template: the messages of each prompt, and each history version followed
 * by the messages after the first. Each unit learns the input types it is rendered with, the names bound in the
 * units that include it (`outer`), the components it includes (`reached`) and the names in use around it.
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
        prompt.inputs = parseJson(prompt.inputsJson)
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
        /** The components a unit includes, at any depth, in the order the app collects them. */
        const reach = (unit) => {
            if (reached.has(unit)) return reached.get(unit)
            const found = []
            const walk = (current, stack) => {
                const { analysis } = current
                const targets = analysis.includesAll
                    ? components
                    : [...analysis.includes].flatMap((key) => components.filter((prompt) => normalizeKey(prompt.name) === key))
                for (const target of targets) {
                    if (stack.includes(target.unit) || stack.length > 5) continue
                    if (!found.includes(target.unit)) found.push(target.unit)
                    walk(target.unit, [...stack, target.unit])
                }
            }
            walk(unit, [unit])
            const result = found.filter((item) => item !== unit)
            reached.set(unit, result)
            return result
        }
        const groups = owned
            .filter((prompt) => prompt.category !== 'component')
            .flatMap((prompt) => [...(prompt.unit ? [prompt.unit] : []), ...prompt.versions].map((unit) => ({ entry: prompt, members: [unit, ...reach(unit)] })))
        // A component nothing includes is read on its own, with its own definitions.
        for (const prompt of components) {
            if (!groups.some((group) => group.members.includes(prompt.unit))) groups.push({ entry: prompt, members: [prompt.unit, ...reach(prompt.unit)] })
        }
        for (const group of groups) group.inputs = indexInputs([group.entry.inputs, ...group.members.slice(1).map((unit) => unit.prompt.inputs)])

        for (const prompt of owned) {
            for (const unit of [...(prompt.unit ? [prompt.unit] : []), ...prompt.versions]) {
                // A component's version is rendered where the component is, in its place.
                const self = prompt.category === 'component' && prompt.unit ? prompt.unit : unit
                const rendered = groups.filter((group) => group.members.includes(self))
                unit.types = mergeInputTypes(rendered.map((group) => group.inputs))
                unit.reached = reach(unit)
                unit.outer = new Set()
                unit.symbols = new Set()
                for (const group of rendered) {
                    for (const member of group.members) {
                        if (member !== self && reach(member).includes(self)) for (const name of member.analysis.bound) unit.outer.add(name)
                        for (const item of member.analysis.items ?? []) if (item.type === 'tag') for (const token of item.code) if (isSymbol(token)) unit.symbols.add(token.value)
                    }
                }
            }
        }
    }
}

const formatTime = (ts) => (Number.isFinite(ts) ? `${new Date(ts).toISOString().slice(0, 16).replace('T', ' ')} UTC` : null)

/** Where a unit was left, with why: the messages (or the version) and the reasons. */
function describeUnit(unit, uncertain) {
    let where = null
    if (unit.kind !== 'version') {
        const { joined, parts } = unit
        const positions = new Set()
        for (const item of uncertain) {
            if (Array.isArray(item.messages)) for (const index of item.messages) positions.add(index)
            if (Number.isInteger(item.at)) {
                const position = joined.starts.findLastIndex((start) => start <= item.at)
                if (position >= 0) positions.add(position)
            }
        }
        const shown = positions.size > 0 ? [...positions].sort((a, b) => a - b).map((position) => parts[position]).filter(Boolean) : parts
        where = shown.length === 1
            ? `message ${shown[0].index + 1}${shown[0].role ? ` (${shown[0].role})` : ''}`
            : `messages ${shown.map((part) => part.index + 1).join(', ')}`
    }
    return { unit, where, reasons: [...new Set(uncertain.map((item) => item.reason))].join('; ') }
}

/** The summary entries: history versions of one prompt left for the same reasons are named together. */
function formatReview(review, owners) {
    const entries = []
    for (const item of review) {
        const same = item.unit.kind === 'version' && entries.find((entry) => entry.versions && entry.unit.prompt === item.unit.prompt && entry.reasons === item.reasons)
        if (same) same.versions.push(item.unit)
        else entries.push({ ...item, versions: item.unit.kind === 'version' ? [item.unit] : null })
    }
    return entries.map(({ unit, where, reasons, versions }) => {
        const owner = owners.get(unit.prompt.ownerId) ?? unit.prompt.ownerId
        const time = (version) => formatTime(version.ts) ?? `#${version.index + 1}`
        const sorted = versions && [...versions].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
        const place = !versions ? where
            : versions.length === 1 ? `history version of ${time(versions[0])}`
                : time(sorted[0]) === time(sorted.at(-1)) ? `${versions.length} history versions of ${time(sorted[0])}`
                    : `${versions.length} history versions from ${time(sorted[0])} to ${time(sorted.at(-1))}`
        return `user "${owner}", prompt "${unit.prompt.name}", ${place}: ${reasons}`
    })
}

/** Converts the stored templates; returns a summary line, or null when nothing needed it. */
function convertPromptTemplates(db) {
    const owners = new Map(tableExists(db, 'User') ? db.prepare('SELECT id, username FROM "User"').all().map((row) => [row.id, row.username]) : [])
    const prompts = db.prepare('SELECT id, name, category, ownerId, messagesJson, inputsJson, historyJson FROM "Prompt" ORDER BY rowid').all()
    collectUnits(prompts)

    const counts = { prompts: 0, messages: 0, versions: 0 }
    const review = []
    const convert = (unit) => convertMessages(unit.parts.map((part) => part.text), {
        joined: unit.joined, analysis: unit.analysis, types: unit.types, outer: unit.outer, reached: unit.reached.map((other) => other.analysis), symbols: unit.symbols,
    })
    const report = (unit, uncertain) => {
        if (uncertain.length > 0) review.push(describeUnit(unit, uncertain))
    }
    for (const prompt of prompts) {
        const result = prompt.unit ? convert(prompt.unit) : null
        if (result) report(prompt.unit, result.uncertain)
        prompt.left = Boolean(result?.uncertain.length)
        // The message contents as they will be stored, by index.
        prompt.contents = new Map(prompt.unit?.parts.map((part, position) => [part.index, result.changed ? result.texts[position] : part.text]) ?? [])
        for (const version of prompt.versions) {
            const outcome = convert(version)
            version.next = null
            version.left = true
            if (outcome.uncertain.length > 0) {
                report(version, outcome.uncertain)
                continue
            }
            // Restored, a version is followed by the prompt's other messages as they will be stored.
            const texts = outcome.texts
            if (version.parts.some((part, position) => position > 0 && texts[position] !== prompt.contents.get(part.index))) {
                report(version, [{ reason: 'restored, it would not render the same with the prompt\'s other messages as they are converted' }])
                continue
            }
            version.left = false
            if (texts[0] !== version.parts[0].text) version.next = texts[0]
        }
    }
    separateIncludedComponents(prompts)

    const updateMessages = db.prepare('UPDATE "Prompt" SET "messagesJson" = ? WHERE id = ?')
    const updateHistory = db.prepare('UPDATE "Prompt" SET "historyJson" = ? WHERE id = ?')
    db.transaction(() => {
        for (const prompt of prompts) {
            let changed = false
            const messages = (prompt.messages ?? []).flatMap((message, index) => (
                prompt.contents.has(index) && prompt.contents.get(index) !== message.content ? [index] : []
            ))
            if (messages.length > 0) {
                updateMessages.run(JSON.stringify(prompt.messages.map((message, index) => (
                    messages.includes(index) ? { ...message, content: prompt.contents.get(index) } : message
                ))), prompt.id)
                counts.messages += messages.length
                changed = true
            }
            const versions = prompt.versions.filter((version) => version.next !== null)
            if (versions.length > 0) {
                updateHistory.run(JSON.stringify(prompt.history.map((version, index) => {
                    const unit = versions.find((item) => item.index === index)
                    return unit ? { ...version, value: unit.next } : version
                })), prompt.id)
                counts.versions += versions.length
                changed = true
            }
            if (changed) counts.prompts += 1
        }
    })()

    const parts = []
    if (counts.prompts > 0) parts.push(`converted ${counts.prompts} prompt(s) to the new template syntax (${counts.messages} message(s), ${counts.versions} history version(s))`)
    if (review.length > 0) parts.push(`left ${review.length} template(s) as they were, for their owners to fix: ${formatReview(review, owners).join(' | ')}`)
    return parts.length > 0 ? `Prompt templates: ${parts.join('; ')}.` : null
}

/** Returns the summary line, or null when there was nothing to do. Drops the marker table at the end. */
function finishPromptTemplateSyntax(db) {
    if (!tableExists(db, MARKER_TABLE)) return null
    const summary = convertPromptTemplates(db)
    db.exec(`DROP TABLE "${MARKER_TABLE}"`)
    return summary
}

module.exports = {
    MARKER_TABLE,
    convertMessages,
    convertPromptTemplates,
    convertTemplate,
    finishPromptTemplateSyntax,
    indexInputs,
}
