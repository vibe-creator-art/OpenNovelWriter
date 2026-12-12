/**
 * ONW's `tool_search`. Most ONW tools are not declared to the model until it asks for them, and
 * every definition it loads stays in the context for the rest of the session.
 *
 * Pi's own `tool_search` ranks tools with BM25 and loads eight a call. A query that named several
 * tools often missed one of them and brought in unrelated ones. This one loads exactly the tools
 * a query names, and otherwise runs a small ranked search that loads few, names the declared tools
 * that fit as well, and lists the rest by name.
 */
import type { ExtensionFactory, ToolDefinition, ToolInfo } from '@earendil-works/pi-coding-agent'

export const TOOL_SEARCH_TOOL = 'tool_search'

const DEFAULT_LIMIT = 3
const MAX_LIMIT = 10
/** How many further matches a search names without loading them. */
const MAX_ALSO_MATCHING = 8

const DESCRIPTION = [
    'Load tools that are not declared yet, so you can call them from your next step. Most OpenNovelWriter tools are loaded this way: titles and summaries, creating and deleting acts and chapters, outlines, snippets, terms, Story State, continuation drafts, run_llm, generate_images, and web_search / fetch_content for the web.',
    '- When you know the names (skills and tool descriptions give them), put them all in `query` separated by spaces. Exactly those tools are loaded, in one call.',
    '- Otherwise describe what you need in a few words, in English or Chinese. The closest tools are loaded, and tools you already have that fit as well are named; weaker matches are only listed by name, to load in a second call if you need them.',
    'A loaded tool stays available for the rest of the session; do not load it again.',
].join('\n')

type LoadableTool = Pick<ToolInfo, 'name' | 'description' | 'exposure'>

export type ToolLoadPlan = {
    /** True when every word of the query was a tool name. */
    byName: boolean
    /** Tools to declare from the next model call. */
    load: string[]
    /** Declared tools that the query names, or that fit a described need as well as the tools loaded. */
    alreadyLoaded: string[]
    /** Named tools that exist but cannot be loaded in this session. */
    unavailable: string[]
    /** Search matches beyond the limit, best first. */
    alsoMatching: string[]
}

/** Whether `tool_search` may declare a tool with this exposure. */
export function isLoadable(tool: Pick<ToolInfo, 'exposure'>) {
    return tool.exposure === 'deferred' || tool.exposure === 'codemode'
}

const STOP_WORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'with', 'tool', 'tools'])

/** Naive singular form, so `chapters` matches `chapter`. */
function stem(word: string) {
    if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
    return word
}

function latinWords(text: string) {
    return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !STOP_WORDS.has(word)).map(stem)
}

/** Runs of Chinese, Japanese or Korean characters. They carry no spaces, so they match as substrings. */
function cjkRuns(text: string) {
    return text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu) ?? []
}

function scoreTool(tool: LoadableTool, queryNames: Set<string>, words: string[], runs: string[]) {
    const name = tool.name.toLowerCase()
    const nameWords = new Set(latinWords(name))
    const description = tool.description.toLowerCase()
    const descriptionWords = new Set(latinWords(description))
    // A tool the query names outright comes before anything that only resembles it.
    let score = queryNames.has(name) ? 100 : 0
    for (const word of words) {
        if (nameWords.has(word)) score += 3
        else if (descriptionWords.has(word)) score += 1
    }
    for (const run of runs) {
        if (description.includes(run)) {
            score += 3
            continue
        }
        // A phrase the description does not hold whole still counts by the character pairs it shares.
        const pairs = Array.from({ length: Math.max(0, run.length - 1) }, (_, index) => run.slice(index, index + 2))
        const shared = pairs.filter((pair) => description.includes(pair)).length
        if (shared > 0) score += (2 * shared) / pairs.length
    }
    return score
}

/**
 * Decide what a `tool_search` call loads. `tools` is every registered tool in registration order,
 * `active` the names declared to the model now.
 */
export function planToolLoad(query: string, limit: number, tools: LoadableTool[], active: readonly string[]): ToolLoadPlan {
    const byName = new Map(tools.map((tool) => [tool.name.toLowerCase(), tool]))
    const activeNames = new Set(active)
    const tokens = [...new Set(query.toLowerCase().split(/[\s,，、;；`'"]+/).filter(Boolean))]
    const plan: ToolLoadPlan = { byName: false, load: [], alreadyLoaded: [], unavailable: [], alsoMatching: [] }

    if (tokens.length > 0 && tokens.every((token) => byName.has(token))) {
        plan.byName = true
        for (const token of tokens) {
            const tool = byName.get(token) as LoadableTool
            if (activeNames.has(tool.name)) plan.alreadyLoaded.push(tool.name)
            else if (isLoadable(tool)) plan.load.push(tool.name)
            else plan.unavailable.push(tool.name)
        }
        return plan
    }

    const queryNames = new Set(tokens.filter((token) => byName.has(token)))
    const words = latinWords(query)
    const runs = cjkRuns(query)
    // Declared tools are ranked too: when the session can meet the need already, the model hears so
    // instead of getting weaker tools loaded and no word about the ones it has. A declared tool the
    // query names outright is reported anyway; ranked, its name would crowd out everything else.
    const ranked = tools
        .filter((tool) => tool.name !== TOOL_SEARCH_TOOL && (activeNames.has(tool.name)
            ? !queryNames.has(tool.name.toLowerCase())
            : isLoadable(tool)))
        .map((tool, index) => ({ name: tool.name, index, declared: activeNames.has(tool.name), score: scoreTool(tool, queryNames, words, runs) }))
        .filter((item) => item.score > 0)
        .sort((left, right) => right.score - left.score || left.index - right.index)
    // A tool that matches half as well as the best one is a guess: name it, do not load it.
    const closest = ranked.filter((item) => item.score * 2 >= ranked[0].score)
    const loading = closest.filter((item) => !item.declared).slice(0, limit)
    plan.load = loading.map((item) => item.name)
    plan.alsoMatching = ranked
        .filter((item) => !item.declared && !plan.load.includes(item.name))
        .slice(0, MAX_ALSO_MATCHING)
        .map((item) => item.name)
    // A declared tool is named when it fits at least as well as the best tool this call loads.
    const fitting = closest.filter((item) => item.declared && item.score >= (loading[0]?.score ?? 0)).map((item) => item.name)
    const named = [...queryNames].map((name) => (byName.get(name) as LoadableTool).name).filter((name) => activeNames.has(name))
    plan.alreadyLoaded = [...new Set([...named, ...fitting])]
    return plan
}

/** What the model reads back. Definitions arrive with its next call, so names are enough here. */
export function describeToolLoad(plan: ToolLoadPlan) {
    const lines: string[] = []
    if (plan.load.length > 0) lines.push(`Loaded, available from your next call: ${plan.load.join(', ')}.`)
    if (plan.alreadyLoaded.length > 0) lines.push(`Already available, call them directly: ${plan.alreadyLoaded.join(', ')}.`)
    if (plan.unavailable.length > 0) lines.push(`Not available in this session: ${plan.unavailable.join(', ')}.`)
    if (plan.alsoMatching.length > 0) lines.push(`Also matching, not loaded: ${plan.alsoMatching.join(', ')}. Pass the names you need to load them.`)
    if (lines.length === 0) lines.push('No matching tools. Describe the task in other words, or pass exact tool names.')
    return lines.join('\n')
}

export function createOnwToolLoaderExtension(): ExtensionFactory {
    return (pi) => {
        const definition: ToolDefinition = {
            name: TOOL_SEARCH_TOOL,
            label: TOOL_SEARCH_TOOL,
            description: DESCRIPTION,
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Tool names separated by spaces, or a few words describing what you need.' },
                    limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `For a described need only: the most tools to load. Defaults to ${DEFAULT_LIMIT}.` },
                },
                required: ['query'],
                additionalProperties: false,
            } as unknown as ToolDefinition['parameters'],
            // It changes what the model sees; scripts have no use for it.
            exposure: 'model-only',
            reachesTools: () => 'all',
            async execute(_toolCallId, params) {
                const { query, limit } = (params ?? {}) as { query?: unknown; limit?: unknown }
                if (typeof query !== 'string' || !query.trim()) throw new Error('query must not be empty.')
                if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)) {
                    throw new Error(`limit must be an integer from 1 to ${MAX_LIMIT}.`)
                }
                const active = pi.getActiveTools()
                const plan = planToolLoad(query, limit ?? DEFAULT_LIMIT, pi.getAllTools(), active)
                // Going through the active tool set records the change in the transcript, so it survives a resume.
                if (plan.load.length > 0) pi.setActiveTools([...active, ...plan.load])
                return { content: [{ type: 'text', text: describeToolLoad(plan) }], details: { loaded: plan.load } }
            },
        }
        pi.registerTool(definition)
    }
}
