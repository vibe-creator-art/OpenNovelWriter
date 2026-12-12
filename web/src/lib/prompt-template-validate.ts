import { createNameScopes, type TemplateNameScope } from '@/lib/prompt-template-names'
import {
    BUILTIN_FILTER_NAMES,
    BUILTIN_TEST_NAMES,
    forEachStatement,
    nodeChildren,
    nodeField,
    nodeLine,
    parseNunjucks,
    type NunjucksNode,
} from '@/lib/prompt-template-nunjucks'
import { createLineLocator, normalizeLineEndings, scanTemplate, type TemplateScan } from '@/lib/prompt-template-scan'
import type {
    PromptTemplateErrorType,
    PromptTemplateInputKind,
    PromptTemplateIssue,
} from '@/lib/prompt-template-types'

const MAX_INCLUDE_DEPTH = 5

const NAME_RE = /^[\p{L}_][\p{L}\p{Mn}\p{Mc}\p{Nd}_]*$/u
const CONTEXT_FIELDS: Record<string, readonly string[]> = {
    novel: ['language', 'storySoFar', 'fullSummary'],
    chapter: ['textBefore', 'textAfter', 'outline'],
    act: ['outline'],
}
const CONTENT_FIELDS: readonly string[] = ['all', 'manuscript', 'snippets', 'actOutlines', 'chapterOutlines']
const FUNCTION_NAMES = new Set(['terms', 'range'])
const RESERVED_NAMES = new Set(['novel', 'chapter', 'act', 'instruction', 'inputs', ...FUNCTION_NAMES])
const BINARY_NODES = new Set(['In', 'Or', 'And', 'Add', 'Concat', 'Sub', 'Mul', 'Div', 'FloorDiv', 'Mod', 'Pow'])
const UNARY_NODES = new Set(['Not', 'Neg', 'Pos'])
const CONSTRUCT_NAMES: Record<string, string> = { Caller: 'call', KeywordArgs: 'keyword arguments' }

export type TemplateSourceLocation = {
    messageIndex?: number
    component?: string
}

export type CheckedTemplateSource = {
    location: TemplateSourceLocation
    /** The source with line endings normalised. */
    source: string
    scan: TemplateScan
    root: NunjucksNode | null
}

export type CheckedComponent = CheckedTemplateSource & {
    /** The name as first written by an including template, trimmed. */
    name: string
}

export type PromptTemplateAnalysis = {
    errors: PromptTemplateIssue[]
    warnings: PromptTemplateIssue[]
    messages: CheckedTemplateSource[]
    /** Every component the messages reach, keyed by its trimmed, lower-cased name, in the order found. */
    components: Map<string, CheckedComponent>
    /** Input names as the templates spell them, in the order found. */
    inputNames: string[]
}

type Position = 'value' | 'terms' | 'set'

type StaticKey = {
    key: string | number
    node: NunjucksNode
}

type InputKind = PromptTemplateInputKind | 'missing' | 'unchecked'

type CheckContext = {
    names: TemplateNameScope
    checkUnknownNames: boolean
    report: (type: PromptTemplateErrorType, detail: string, node: NunjucksNode) => void
    readInput: (name: string, node: NunjucksNode) => InputKind
    /** The kind of the inputs a name is an alias of, when it is one and they share a known kind. */
    aliasKind: (name: string) => PromptTemplateInputKind | null
}

export function componentKey(name: string) {
    return name.trim().toLowerCase()
}

export function validatePromptTemplate(params: {
    texts: string[]
    resolveInclude: (name: string) => string | null | undefined
    resolveInputKind?: (name: string) => PromptTemplateInputKind | null | undefined
    component?: boolean
}): { errors: PromptTemplateIssue[]; warnings: PromptTemplateIssue[] } {
    const { errors, warnings } = analyzePromptTemplate(params)
    return { errors, warnings }
}

export function analyzePromptTemplate(params: {
    texts: string[]
    resolveInclude: (name: string) => string | null | undefined
    resolveInputKind?: (name: string) => PromptTemplateInputKind | null | undefined
    component?: boolean
}): PromptTemplateAnalysis {
    const issues = new Map<CheckedTemplateSource, PromptTemplateIssue[]>()
    const seenIssues = new Set<string>()
    const add = (source: CheckedTemplateSource, issue: PromptTemplateIssue) => {
        const key = JSON.stringify([issue.type, issue.detail, issue.messageIndex, issue.component, issue.line])
        if (seenIssues.has(key)) return
        seenIssues.add(key)
        issues.set(source, [...(issues.get(source) ?? []), issue])
    }
    const report = (source: CheckedTemplateSource, type: PromptTemplateErrorType, detail: string, line: number | undefined) =>
        add(source, { type, detail, ...source.location, ...(line === undefined ? {} : { line }) })

    const messages = params.texts.map((text, messageIndex) => readSource(text, { messageIndex }, report))
    const components = new Map<string, CheckedComponent | null>()
    const loadComponent = (name: string) => {
        const key = componentKey(name)
        if (!components.has(key)) {
            const text = params.resolveInclude(name.trim())
            components.set(key, typeof text === 'string'
                ? { ...readSource(text, { component: name.trim() }, report), name: name.trim() }
                : null)
        }
        return components.get(key) ?? null
    }

    const visited = new Set<string>()
    const walkIncludes = (source: CheckedTemplateSource, depth: number, stack: string[]) => {
        for (const reference of findComponentReferences(source.root)) {
            const key = componentKey(reference.name)
            const line = nodeLine(reference.node)
            if (stack.includes(key)) {
                report(source, 'include_cycle', reference.name, line)
                continue
            }
            if (depth + 1 > MAX_INCLUDE_DEPTH) {
                report(source, 'include_depth_exceeded', reference.name, line)
                continue
            }
            const component = loadComponent(reference.name)
            if (!component) {
                report(source, 'missing_include', reference.name, line)
                continue
            }
            const visit = `${key}@${depth + 1}`
            if (visited.has(visit)) continue
            visited.add(visit)
            walkIncludes(component, depth + 1, [...stack, key])
        }
    }
    for (const message of messages) walkIncludes(message, 0, [])

    const reached = [...components.values()].filter((component): component is CheckedComponent => component !== null)
    const sources = [...messages, ...reached]
    const parsed = sources.every((source) => source.root !== null)
    // The entry's messages are one source of names; each component is one more.
    const scopeIndex = new Map(reached.map((component, index) => [componentKey(component.name), index + 1]))
    const includedScopes = (group: CheckedTemplateSource[]) => [...new Set(group
        .flatMap((source) => findComponentReferences(source.root))
        .map((reference) => scopeIndex.get(componentKey(reference.name)))
        .filter((index) => index !== undefined))]
    const scopes = createNameScopes([messages, ...reached.map((component) => [component])]
        .map((group) => ({ roots: group.map((source) => source.root), includes: includedScopes(group) })))

    const warnings: PromptTemplateIssue[] = []
    const inputKinds = new Map<string, InputKind>()
    const inputNames = new Set<string>()
    const kindOf = (name: string) => {
        if (!inputKinds.has(name)) inputKinds.set(name, params.resolveInputKind ? params.resolveInputKind(name) ?? 'missing' : 'unchecked')
        return inputKinds.get(name) ?? 'unchecked'
    }
    const readInput = (source: CheckedTemplateSource) => (name: string, node: NunjucksNode) => {
        const kind = kindOf(name)
        if (!inputNames.has(name) && kind === 'missing') warnings.push({ type: 'missing_input', detail: name, ...source.location, line: nodeLine(node) })
        inputNames.add(name)
        return kind
    }
    const aliasKind = (names: TemplateNameScope) => (name: string) => {
        const kinds = new Set(names.aliasedInputs(name)?.map(kindOf))
        const [kind] = kinds
        return kinds.size === 1 && kind !== 'missing' && kind !== 'unchecked' ? kind : null
    }

    sources.forEach((source, index) => {
        if (!source.root) return
        const names = scopes[index < messages.length ? 0 : index - messages.length + 1]
        checkStatement(source.root, {
            names,
            checkUnknownNames: parsed && !params.component,
            report: (type, detail, node) => report(source, type, detail, nodeLine(node)),
            readInput: readInput(source),
            aliasKind: aliasKind(names),
        })
    })

    const errors = sources.flatMap((source) => sortByLine(issues.get(source) ?? []))
    return {
        errors,
        warnings,
        messages,
        components: new Map(reached.map((component) => [componentKey(component.name), component])),
        inputNames: [...inputNames],
    }
}

function sortByLine(issues: PromptTemplateIssue[]) {
    return issues
        .map((issue, index) => ({ issue, index }))
        .sort((left, right) =>
            (left.issue.line ?? Infinity) - (right.issue.line ?? Infinity) || left.index - right.index)
        .map(({ issue }) => issue)
}

function readSource(
    text: string,
    location: TemplateSourceLocation,
    report: (source: CheckedTemplateSource, type: PromptTemplateErrorType, detail: string, line: number | undefined) => void
): CheckedTemplateSource {
    const source = normalizeLineEndings(text)
    const scan = scanTemplate(source)
    const checked: CheckedTemplateSource = { location, source, scan, root: null }
    const lineAt = createLineLocator(source)
    if (scan.error) {
        report(checked, 'syntax', scan.error.message, lineAt(scan.error.offset))
        return checked
    }
    for (const piece of scan.pieces) {
        // The parser reads `elseif` as `elif`; only the tag itself shows which one was written.
        if (piece.kind === 'tag' && piece.tag.kind === 'block' && piece.tag.name === 'elseif') {
            report(checked, 'unsupported_syntax', 'elseif', lineAt(piece.start))
        }
    }
    try {
        checked.root = parseNunjucks(source)
    } catch (thrown) {
        // Nunjucks gives no line when the source ends too early; the end is where the problem shows.
        const lineno = (thrown as { lineno?: unknown } | null)?.lineno
        report(checked, 'syntax', thrown instanceof Error ? thrown.message : String(thrown), typeof lineno === 'number' ? lineno : lineAt(source.length))
    }
    return checked
}

/** The `include` and `from … import` statements naming a component with a string literal. */
function findComponentReferences(root: NunjucksNode | null) {
    const references: Array<{ name: string; node: NunjucksNode }> = []
    forEachStatement(root, (node) => {
        if (node.typename !== 'Include' && node.typename !== 'FromImport') return
        const template = nodeField(node, 'template')
        if (template?.typename === 'Literal' && typeof template.value === 'string') references.push({ name: template.value, node })
    })
    return references
}

function checkStatement(node: NunjucksNode, context: CheckContext) {
    switch (node.typename) {
        case 'Root':
        case 'NodeList':
            for (const child of nodeChildren(node)) checkStatement(child, context)
            return
        case 'Output':
            for (const child of nodeChildren(node)) {
                if (child.typename !== 'TemplateData') checkExpression(child, context)
            }
            return
        case 'If': {
            checkExpression(nodeField(node, 'cond'), context)
            const body = nodeField(node, 'body')
            const otherwise = nodeField(node, 'else_')
            if (body) checkStatement(body, context)
            if (otherwise) checkStatement(otherwise, context)
            return
        }
        case 'Set':
            checkSet(node, context)
            return
        case 'Include':
            checkTemplateName(node, context)
            if (node.ignoreMissing) context.report('unsupported_syntax', 'ignore missing', node)
            return
        case 'FromImport':
            checkTemplateName(node, context)
            for (const name of nodeChildren(nodeField(node, 'names'))) checkImportedName(name, context)
            if (node.withContext === false) context.report('unsupported_syntax', 'without context', node)
            return
        default:
            context.report('unsupported_syntax', constructName(node), node)
    }
}

function checkSet(node: NunjucksNode, context: CheckContext) {
    for (const target of nodeChildren(node, 'targets')) {
        if (target.typename === 'Symbol') checkBindingName(String(target.value), target, context)
        else context.report('unsupported_syntax', `set ${describe(target)}`, target)
    }
    const value = nodeField(node, 'value')
    if (value) checkExpression(value, context, 'set')
    const capture = nodeField(node, 'body')
    const body = capture?.typename === 'Capture' ? nodeField(capture, 'body') : null
    if (body) checkStatement(body, context)
}

function checkTemplateName(node: NunjucksNode, context: CheckContext) {
    const template = nodeField(node, 'template')
    if (template?.typename !== 'Literal' || typeof template.value !== 'string') {
        context.report('dynamic_include', describe(template), template ?? node)
    }
}

function checkImportedName(node: NunjucksNode, context: CheckContext) {
    const imported = node.typename === 'Pair' ? nodeField(node, 'key') : node
    const binding = node.typename === 'Pair' ? nodeField(node, 'value') : node
    if (imported?.typename !== 'Symbol' || binding?.typename !== 'Symbol') {
        context.report('unsupported_syntax', `import ${describe(imported)}`, node)
        return
    }
    const name = String(imported.value)
    if (!NAME_RE.test(name)) context.report('unsupported_syntax', name, imported)
    else if (isForbiddenName(name)) context.report('forbidden_member', name, imported)
    if (binding !== imported) checkBindingName(String(binding.value), binding, context)
    else if (RESERVED_NAMES.has(name)) context.report('reserved_name', name, binding)
}

function checkBindingName(name: string, node: NunjucksNode, context: CheckContext) {
    if (!NAME_RE.test(name)) context.report('unsupported_syntax', name, node)
    else if (isForbiddenName(name)) context.report('forbidden_member', name, node)
    else if (RESERVED_NAMES.has(name)) context.report('reserved_name', name, node)
}

function checkExpression(node: NunjucksNode | null, context: CheckContext, position: Position = 'value') {
    if (!node) return
    if (BINARY_NODES.has(node.typename)) {
        checkExpression(nodeField(node, 'left'), context)
        checkExpression(nodeField(node, 'right'), context)
        return
    }
    if (UNARY_NODES.has(node.typename)) {
        checkExpression(nodeField(node, 'target'), context)
        return
    }
    switch (node.typename) {
        case 'Literal':
            if (node.value instanceof RegExp) context.report('unsupported_syntax', 'regex', node)
            return
        case 'Symbol':
            checkName(node, context, position)
            return
        case 'LookupVal':
            checkLookup(node, context, position)
            return
        case 'FunCall':
            checkCall(node, context)
            return
        case 'Filter':
            checkFilter(node, context)
            return
        case 'Is':
            checkTest(node, context)
            return
        case 'Group': {
            const children = nodeChildren(node)
            if (children.length === 1) checkExpression(children[0], context, position)
            else context.report('unsupported_syntax', 'tuple', node)
            return
        }
        case 'Array':
            for (const child of nodeChildren(node)) checkExpression(child, context, position === 'terms' ? 'terms' : 'value')
            return
        case 'InlineIf':
            checkExpression(nodeField(node, 'cond'), context)
            checkExpression(nodeField(node, 'body'), context)
            checkExpression(nodeField(node, 'else_'), context)
            return
        case 'Compare':
            checkExpression(nodeField(node, 'expr'), context)
            for (const operand of nodeChildren(node, 'ops')) checkExpression(nodeField(operand, 'expr'), context)
            return
        default:
            context.report('unsupported_syntax', constructName(node), node)
    }
}

function checkName(node: NunjucksNode, context: CheckContext, position: Position) {
    const name = String(node.value)
    if (!NAME_RE.test(name)) context.report('unsupported_syntax', name, node)
    else if (isForbiddenName(name)) context.report('forbidden_member', name, node)
    else if (FUNCTION_NAMES.has(name)) context.report('forbidden_call', name, node)
    else if (Object.hasOwn(CONTEXT_FIELDS, name) || name === 'inputs') context.report('object_needs_field', name, node)
    else if (name === 'instruction') return
    else if (!context.names.defines(name)) {
        if (context.checkUnknownNames) context.report('unknown_variable', name, node)
    } else {
        const kind = context.aliasKind(name)
        if (kind) checkInputValue(kind, name, [], 0, node, context, position)
    }
}

function checkLookup(node: NunjucksNode, context: CheckContext, position: Position) {
    const keys: StaticKey[] = []
    let base: NunjucksNode | null = node
    let usable = true
    while (base?.typename === 'LookupVal') {
        const key = nodeField(base, 'val')
        if (key?.typename === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) {
            if (typeof key.value === 'string' && isForbiddenName(key.value)) {
                context.report('forbidden_member', key.value, base)
                usable = false
            }
            keys.unshift({ key: key.value, node: base })
        } else {
            context.report('dynamic_member', describe(base), base)
            checkExpression(key, context)
            usable = false
        }
        base = nodeField(base, 'target')
    }
    if (!base) return
    if (base.typename !== 'Symbol') {
        checkExpression(base, context)
        return
    }
    if (!usable) return

    const name = String(base.value)
    if (!NAME_RE.test(name)) context.report('unsupported_syntax', name, base)
    else if (isForbiddenName(name)) context.report('forbidden_member', name, base)
    else if (Object.hasOwn(CONTEXT_FIELDS, name)) checkContextPath(name, keys, context)
    else if (name === 'inputs') checkInputPath(keys, context, position)
    else if (name === 'instruction' || FUNCTION_NAMES.has(name)) context.report('invalid_member', formatPath(name, keys, 1), keys[0].node)
    else if (!context.names.defines(name)) {
        if (context.checkUnknownNames) context.report('unknown_variable', name, base)
    } else {
        const kind = context.aliasKind(name)
        if (kind) checkInputValue(kind, name, keys, 0, base, context, position)
    }
}

function checkContextPath(name: string, keys: StaticKey[], context: CheckContext) {
    const [field, deeper] = keys
    if (!CONTEXT_FIELDS[name].includes(String(field.key)) || typeof field.key !== 'string') {
        context.report('invalid_member', formatPath(name, keys, 1), field.node)
    } else if (deeper) {
        context.report('invalid_member', formatPath(name, keys, 2), deeper.node)
    }
}

function checkInputPath(keys: StaticKey[], context: CheckContext, position: Position) {
    const [input] = keys
    const kind = context.readInput(String(input.key), input.node)
    if (kind !== 'missing') checkInputValue(kind, 'inputs', keys, 1, input.node, context, position)
}

/**
 * The members and bare use of an input's value, reached as `root` followed by the first `start` keys (the
 * input itself, or an alias of it). Without a known kind, a member is still only valid as a content field.
 */
function checkInputValue(
    kind: Exclude<InputKind, 'missing'>,
    root: string,
    keys: StaticKey[],
    start: number,
    node: NunjucksNode,
    context: CheckContext,
    position: Position
) {
    const [member, deeper] = keys.slice(start)
    if (kind === 'text' || kind === 'checkbox') {
        if (member) context.report('invalid_member', formatPath(root, keys, start + 1), member.node)
        return
    }
    if (!member) {
        if (kind === 'content' && position === 'value') context.report('object_needs_field', formatPath(root, keys, start), node)
        return
    }
    if (typeof member.key !== 'string' || !CONTENT_FIELDS.includes(member.key)) {
        context.report('invalid_member', formatPath(root, keys, start + 1), member.node)
    } else if (deeper) {
        context.report('invalid_member', formatPath(root, keys, start + 2), deeper.node)
    }
}

function checkCall(node: NunjucksNode, context: CheckContext) {
    const callee = nodeField(node, 'name')
    const args = nodeChildren(nodeField(node, 'args'))
    if (args.some(isCallerBlock)) {
        context.report('unsupported_syntax', 'call', node)
        return
    }
    const name = callee?.typename === 'Symbol' ? String(callee.value) : ''
    if (!FUNCTION_NAMES.has(name)) context.report('forbidden_call', describe(callee), node)
    for (const arg of args) {
        if (arg.typename === 'KeywordArgs') context.report('unsupported_syntax', CONSTRUCT_NAMES.KeywordArgs, arg)
        else checkExpression(arg, context, name === 'terms' ? 'terms' : 'value')
    }
}

function isCallerBlock(node: NunjucksNode) {
    return node.typename === 'KeywordArgs' && nodeChildren(node).some((pair) => nodeField(pair, 'value')?.typename === 'Caller')
}

function checkFilter(node: NunjucksNode, context: CheckContext) {
    const nameNode = nodeField(node, 'name')
    const name = nameNode?.typename === 'Symbol' ? String(nameNode.value) : describe(nameNode)
    const [input, ...args] = nodeChildren(nodeField(node, 'args'))
    if (input?.typename === 'Capture') {
        context.report('unsupported_syntax', 'filter', node)
        return
    }
    if (!BUILTIN_FILTER_NAMES.has(name)) context.report('unknown_filter', name, node)
    checkExpression(input ?? null, context)
    for (const arg of args) {
        if (arg.typename === 'KeywordArgs') context.report('unsupported_syntax', CONSTRUCT_NAMES.KeywordArgs, arg)
        else checkExpression(arg, context)
    }
    // These filters look up the test, or call the attribute, they are given at run time.
    const [first] = args
    if (!first) return
    if ((name === 'select' || name === 'reject') && !isTestNameLiteral(first)) {
        context.report('unsupported_syntax', `${name}(${describe(first)})`, first)
    }
    if (name === 'groupby' && !(first.typename === 'Literal' && (typeof first.value === 'string' || typeof first.value === 'number'))) {
        context.report('unsupported_syntax', `${name}(${describe(first)})`, first)
    }
}

function isTestNameLiteral(node: NunjucksNode) {
    return node.typename === 'Literal' && typeof node.value === 'string' && BUILTIN_TEST_NAMES.has(node.value)
}

function checkTest(node: NunjucksNode, context: CheckContext) {
    checkExpression(nodeField(node, 'left'), context)
    const test = nodeField(node, 'right')
    if (test?.typename === 'Symbol' && BUILTIN_TEST_NAMES.has(String(test.value))) return
    if (test?.typename === 'Literal' && test.value === null) return
    if (test?.typename === 'FunCall') {
        const name = nodeField(test, 'name')
        const args = nodeChildren(nodeField(test, 'args'))
        // Nunjucks writes a test's arguments into the compiled code without separators, so only one is safe.
        if (name?.typename === 'Symbol' && BUILTIN_TEST_NAMES.has(String(name.value)) && args.length === 1 && args[0].typename !== 'KeywordArgs') {
            checkExpression(args[0], context)
            return
        }
    }
    context.report('unsupported_syntax', `is ${describe(test)}`, test ?? node)
}

/** Names that reach JavaScript's object machinery through Nunjucks' plain-object lookups. */
function isForbiddenName(name: string) {
    return name.startsWith('__') || name === 'prototype' || name in Object.prototype
}

function formatKey(key: string | number) {
    if (typeof key === 'number') return `[${key}]`
    return NAME_RE.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`
}

function formatPath(root: string, keys: StaticKey[], count: number) {
    return root + keys.slice(0, count).map(({ key }) => formatKey(key)).join('')
}

function constructName(node: NunjucksNode) {
    return CONSTRUCT_NAMES[node.typename] ?? node.typename.charAt(0).toLowerCase() + node.typename.slice(1)
}

function describe(node: NunjucksNode | null): string {
    if (!node) return ''
    switch (node.typename) {
        case 'Symbol':
            return String(node.value)
        case 'Literal':
            return node.value instanceof RegExp ? String(node.value) : JSON.stringify(node.value)
        case 'LookupVal': {
            const key = nodeField(node, 'val')
            const target = describe(nodeField(node, 'target'))
            if (key?.typename === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) return target + formatKey(key.value)
            return `${target}[${describe(key)}]`
        }
        case 'FunCall':
            return `${describe(nodeField(node, 'name'))}(…)`
        case 'Filter':
            return `${describe(nodeChildren(nodeField(node, 'args'))[0] ?? null)} | ${describe(nodeField(node, 'name'))}`
        case 'Group':
            return `(${nodeChildren(node).map(describe).join(', ')})`
        case 'Array':
            return '[…]'
        default:
            return constructName(node)
    }
}
