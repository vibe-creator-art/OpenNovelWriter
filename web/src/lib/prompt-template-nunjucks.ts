import nunjucks from 'nunjucks'

// The lexer, parser and node classes are part of Nunjucks' default export but not of its type declarations.

export type NunjucksToken = {
    type: string
    value: unknown
    lineno: number
    colno: number
}

export type NunjucksTokenizer = {
    index: number
    nextToken: () => NunjucksToken | null
}

export type NunjucksNode = {
    typename: string
    lineno: number
    colno: number
    [field: string]: unknown
}

type NunjucksInternals = {
    lexer: { lex: (source: string) => NunjucksTokenizer }
    parser: { parse: (source: string) => NunjucksNode }
}

type EnvironmentRegistries = {
    filters: Record<string, unknown>
    tests: Record<string, unknown>
}

const internals = nunjucks as unknown as NunjucksInternals
const builtins = new nunjucks.Environment([]) as unknown as EnvironmentRegistries

export const BUILTIN_FILTER_NAMES: ReadonlySet<string> = new Set(Object.keys(builtins.filters))
export const BUILTIN_TEST_NAMES: ReadonlySet<string> = new Set(Object.keys(builtins.tests))

export function lexNunjucks(source: string) {
    return internals.lexer.lex(source)
}

export function parseNunjucks(source: string) {
    return internals.parser.parse(source)
}

function isNunjucksNode(value: unknown): value is NunjucksNode {
    return typeof value === 'object' && value !== null && typeof (value as { typename?: unknown }).typename === 'string'
}

export function nodeField(node: NunjucksNode | null | undefined, field: string): NunjucksNode | null {
    const value = node?.[field]
    return isNunjucksNode(value) ? value : null
}

export function nodeChildren(node: NunjucksNode | null | undefined, field = 'children'): NunjucksNode[] {
    const value = node?.[field]
    return Array.isArray(value) ? value.filter(isNunjucksNode) : []
}

export function nodeLine(node: NunjucksNode) {
    return typeof node.lineno === 'number' ? node.lineno + 1 : undefined
}

/** Visits every statement of a parsed template that the template language allows to hold statements. */
export function forEachStatement(node: NunjucksNode | null, visit: (node: NunjucksNode) => void) {
    if (!node) return
    visit(node)
    switch (node.typename) {
        case 'Root':
        case 'NodeList':
            for (const child of nodeChildren(node)) forEachStatement(child, visit)
            return
        case 'If':
            forEachStatement(nodeField(node, 'body'), visit)
            forEachStatement(nodeField(node, 'else_'), visit)
            return
        case 'Set':
            forEachStatement(nodeField(nodeField(node, 'body'), 'body'), visit)
            return
    }
}
