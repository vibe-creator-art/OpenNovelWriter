import { indexPromptInputs, type PromptInputDefinition } from '@/lib/prompt-inputs'
import { collectIncludedComponentPrompts } from '@/lib/prompt-template'
import type { PromptTemplateInputKind, PromptTemplateInputValue, PromptTemplateIssue } from '@/lib/prompt-template-types'
import { analyzePromptTemplate, componentKey } from '@/lib/prompt-template-validate'
import type { PromptMessage } from '@/lib/prompts'

export type CheckablePrompt = {
    name: string
    category: string
    messages: PromptMessage[]
    inputs: PromptInputDefinition[]
}

export type PromptTemplateIssues = {
    errors: PromptTemplateIssue[]
    warnings: PromptTemplateIssue[]
}

/** An issue an entry's check finds in a component's own source. */
export type PromptIssueInEntries = {
    type: PromptTemplateIssue['type']
    detail: string
    /** 1-based line in the component's source. */
    line?: number
    /** The names of the entries whose check finds it. */
    entries: string[]
}

export type PromptLibraryIssues = PromptTemplateIssues & {
    /** A component: what the checks of the entries that use it find in its source. Empty for an entry. */
    inEntries: { errors: PromptIssueInEntries[]; warnings: PromptIssueInEntries[] }
    /** A component: the names of the entries that reach it, directly or through other components. Empty for an entry. */
    users: string[]
    /** A component: the inputs it and the components it reaches read but do not define, as first spelled. */
    unprovidedInputs: string[]
}

export const NO_PROMPT_LIBRARY_ISSUES: PromptLibraryIssues = {
    errors: [],
    warnings: [],
    inEntries: { errors: [], warnings: [] },
    users: [],
    unprovidedInputs: [],
}

type ResolveComponent<T> = (nameKey: string) => T | null

export function promptInputKind(input: PromptInputDefinition): PromptTemplateInputKind {
    if (input.type === 'checkbox') return 'checkbox'
    if (input.type === 'content_selection') return 'content'
    return 'text'
}

/** Whether a required input counts as not filled in. */
export function isEmptyPromptTemplateInput(value: PromptTemplateInputValue | null | undefined) {
    if (!value) return true
    if (value.kind === 'checkbox') return !value.checked
    if (value.kind === 'text') return !value.value.trim()
    return !value.all.trim()
}

/** Whether the prompt cannot be sent as it stands: its own errors, or a component's errors in an entry using it. */
export function hasPromptTemplateErrors(issues: PromptLibraryIssues) {
    return issues.errors.length > 0 || issues.inEntries.errors.length > 0
}

/**
 * The input definitions a prompt's template can read, by name key: the prompt's own first, then those of the
 * components it reaches, in include order.
 */
export function indexReachablePromptInputs<T extends CheckablePrompt>(params: {
    prompt: T
    resolveComponent: ResolveComponent<T>
}) {
    const { included } = collectIncludedComponentPrompts({
        rootMessages: params.prompt.messages,
        resolveComponentByNameKey: params.resolveComponent,
    })
    return indexPromptInputs([...params.prompt.inputs, ...included.flatMap((item) => item.prompt.inputs)])
}

const isMissingInput = (issue: { type: PromptTemplateIssue['type'] }) => issue.type === 'missing_input'
const inputKey = (name: string) => name.trim().toLowerCase()

function analyzePromptDefinition<T extends CheckablePrompt>(prompt: T, resolveComponent: ResolveComponent<T>) {
    const component = prompt.category === 'component'
    const inputs = indexReachablePromptInputs({ prompt, resolveComponent })
    return analyzePromptTemplate({
        texts: component ? [prompt.messages[0]?.content ?? ''] : prompt.messages.map((message) => message.content ?? ''),
        resolveInclude: (name) => {
            const found = resolveComponent(componentKey(name))
            return found ? found.messages[0]?.content ?? '' : null
        },
        resolveInputKind: (name) => {
            const input = inputs.get(inputKey(name))
            return input ? promptInputKind(input) : null
        },
        component,
    })
}

/**
 * Checks one prompt. An entry is checked as it is rendered, with the components it reaches. A component is checked
 * for what is wrong whatever includes it: whether the inputs it reads are defined is up to the entries that use it,
 * so it gets no `missing_input` here (see `validatePromptLibrary`).
 * `resolveComponent` is called with a trimmed, lower-cased name and must return component prompts only.
 */
export function validatePromptDefinition<T extends CheckablePrompt>(params: {
    prompt: T
    resolveComponent: ResolveComponent<T>
}): PromptTemplateIssues {
    const { errors, warnings } = analyzePromptDefinition(params.prompt, params.resolveComponent)
    return { errors, warnings: params.prompt.category === 'component' ? warnings.filter((issue) => !isMissingInput(issue)) : warnings }
}

const issueKey = (issue: { type: string; detail: string; line?: number }) => JSON.stringify([issue.type, issue.detail, issue.line ?? null])

/**
 * The inputs a component leaves to the prompts that include it (`unprovidedInputs`), for its own input list:
 * `missing` are those some entry using it does not define, with those entries; `rest` are the others.
 */
export function componentInputsFromUsers(issues: PromptLibraryIssues) {
    const missing = new Map<string, { name: string; entries: string[] }>()
    for (const issue of issues.inEntries.warnings) {
        if (!isMissingInput(issue)) continue
        const key = inputKey(issue.detail)
        const found = missing.get(key) ?? { name: issue.detail.trim(), entries: [] }
        for (const entry of issue.entries) if (!found.entries.includes(entry)) found.entries.push(entry)
        missing.set(key, found)
    }
    return { missing: [...missing.values()], rest: issues.unprovidedInputs.filter((name) => !missing.has(inputKey(name))) }
}

/**
 * Checks every prompt of a library, given by id. An entry gets its own check (`validatePromptDefinition`). A
 * component gets its own issues and, from each entry that reaches it, the issues that entry's check finds in the
 * component's source: those the entry names the component for, and the inputs the component reads that the entry
 * leaves undefined (the engine reports a missing input once, where it is first read, which may be elsewhere). An
 * issue is listed once per type, detail and line with every entry that finds it, and not at all when it is
 * already among the component's own.
 */
export function validatePromptLibrary<T extends CheckablePrompt>(params: {
    prompts: Map<string, T>
    resolveComponent: ResolveComponent<T>
}): Map<string, PromptLibraryIssues> {
    const analyses = new Map([...params.prompts].map(([id, prompt]) => [id, analyzePromptDefinition(prompt, params.resolveComponent)]))
    const entries = [...params.prompts].flatMap(([id, prompt]) => {
        const analysis = analyses.get(id)
        if (prompt.category === 'component' || !analysis) return []
        return [{ name: prompt.name, analysis, missingInputs: new Set(analysis.warnings.filter(isMissingInput).map((issue) => inputKey(issue.detail))) }]
    })

    const result = new Map<string, PromptLibraryIssues>()
    for (const [id, prompt] of params.prompts) {
        const analysis = analyses.get(id)
        if (!analysis) continue
        if (prompt.category !== 'component') {
            result.set(id, { ...NO_PROMPT_LIBRARY_ISSUES, errors: analysis.errors, warnings: analysis.warnings })
            continue
        }

        const key = componentKey(prompt.name)
        const own = { errors: analysis.errors, warnings: analysis.warnings.filter((issue) => !isMissingInput(issue)) }
        const unprovided = analysis.warnings.filter(isMissingInput)
        // A component's own source is its message; what lies in the components it includes is theirs.
        const ownSourceKeys = new Set([...own.errors, ...own.warnings].filter((issue) => issue.component === undefined).map(issueKey))
        const readHere = unprovided.filter((issue) => issue.component === undefined)
        const users = params.resolveComponent(key) === prompt ? entries.filter((entry) => entry.analysis.components.has(key)) : []

        const collect = (pick: (entry: (typeof entries)[number]) => PromptTemplateIssue[]) => {
            const merged = new Map<string, PromptIssueInEntries>()
            for (const entry of users) {
                for (const issue of pick(entry)) {
                    const item = { type: issue.type, detail: issue.detail, ...(issue.line === undefined ? {} : { line: issue.line }) }
                    const itemKey = issueKey(item)
                    if (ownSourceKeys.has(itemKey)) continue
                    const found = merged.get(itemKey)
                    if (!found) merged.set(itemKey, { ...item, entries: [entry.name] })
                    else if (!found.entries.includes(entry.name)) found.entries.push(entry.name)
                }
            }
            return [...merged.values()].sort((left, right) => (left.line ?? Infinity) - (right.line ?? Infinity))
        }
        const inSource = (issue: PromptTemplateIssue) => issue.component !== undefined && componentKey(issue.component) === key

        result.set(id, {
            ...own,
            inEntries: {
                errors: collect((entry) => entry.analysis.errors.filter(inSource)),
                warnings: collect((entry) => [
                    ...entry.analysis.warnings.filter(inSource),
                    ...readHere.filter((issue) => entry.missingInputs.has(inputKey(issue.detail))),
                ]),
            },
            users: users.map((entry) => entry.name),
            unprovidedInputs: unprovided
                .filter((issue, index) => unprovided.findIndex((other) => inputKey(other.detail) === inputKey(issue.detail)) === index)
                .map((issue) => issue.detail.trim()),
        })
    }
    return result
}
