import nunjucks from 'nunjucks'
import {
    checkTemplateValue,
    createTemplateEnvironment,
    limitedRange,
    limitTextLength,
    MAX_TEXT_LENGTH,
} from '@/lib/prompt-template-runtime'
import type {
    PromptTemplateContentInputValue,
    PromptTemplateInputValue,
    PromptTemplateRenderContext,
    PromptTemplateRenderOptions,
    PromptTemplateRenderResolvers,
    PromptTemplateRenderResult,
} from '@/lib/prompt-template-types'
import { analyzePromptTemplate, componentKey, type TemplateSourceLocation } from '@/lib/prompt-template-validate'
import {
    cleanCapturedText,
    finishRenderedMessage,
    normalizeTemplateValue,
    pickTemplateMarkers,
    prepareTemplateSource,
    type TemplateFunctionNames,
    type TemplateMarkers,
} from '@/lib/prompt-template-whitespace'

// The API of section 6 lives here; its types and the data-free check sit in modules of their own.
export type {
    PromptTemplateContentInputValue,
    PromptTemplateErrorType,
    PromptTemplateInputKind,
    PromptTemplateInputValue,
    PromptTemplateIssue,
    PromptTemplateRenderContext,
    PromptTemplateRenderOptions,
    PromptTemplateRenderResolvers,
    PromptTemplateRenderResult,
    PromptTemplateWarningType,
} from '@/lib/prompt-template-types'
export { validatePromptTemplate } from '@/lib/prompt-template-validate'

const FUNCTIONS: TemplateFunctionNames = { at: '__onw_at', check: '__onw_check', clean: '__onw_clean' }
const ENTER_COMPONENT = '__onw_enter'
const LEAVE_COMPONENT = '__onw_leave'
const MAIN_PATH = 'm'
const LOCATION_LINE_RE = /^\s*\([^()\n]*\)(?: \[Line \d+(?:, Column \d+)?\])?\s*$/

type ContentSelectionFields = Pick<PromptTemplateContentInputValue, 'all' | 'manuscript' | 'snippets' | 'actOutlines' | 'chapterOutlines'>

/**
 * A content-selection input as a template sees it. Validation only lets it be printed through a name it cannot
 * pin down (one also set to something else, or to an input of another kind); then it prints as `.all`.
 */
class ContentSelectionRecord {
    all: string
    manuscript: string
    snippets: string
    actOutlines: string
    chapterOutlines: string

    constructor(value: ContentSelectionFields) {
        this.all = value.all
        this.manuscript = value.manuscript
        this.snippets = value.snippets
        this.actOutlines = value.actOutlines
        this.chapterOutlines = value.chapterOutlines
    }

    toString() {
        return this.all
    }
}

export function renderPromptTemplateMessages(params: {
    texts: string[]
    context: PromptTemplateRenderContext
    resolvers: PromptTemplateRenderResolvers
    options?: PromptTemplateRenderOptions
}): PromptTemplateRenderResult {
    const inputs = new Map<string, PromptTemplateInputValue | null>()
    const readInput = (name: string) => {
        if (!inputs.has(name)) inputs.set(name, params.resolvers.resolveInput(name) ?? null)
        return inputs.get(name) ?? null
    }
    const analysis = analyzePromptTemplate({
        texts: params.texts,
        resolveInclude: params.resolvers.resolveInclude,
        resolveInputKind: (name) => readInput(name)?.kind,
        component: params.options?.component,
    })
    const { warnings } = analysis
    if (analysis.errors.length > 0) return { texts: [], errors: analysis.errors, warnings }
    if (params.texts.length === 0) return { texts: [], errors: [], warnings }

    const values = createTemplateValues(params.context, analysis.inputNames.map((name) => [name, readInput(name)] as const))
    const components = [...analysis.components.values()]
    const sources = [...analysis.messages, ...components]
    const markers = pickTemplateMarkers(sources.map((source) => source.source).concat(values.texts))
    const prepared = sources.map((source, index) => prepareTemplateSource(source.scan, markers, FUNCTIONS, index))
    const componentSources = new Map(components.map((component, index) => [componentKey(component.name), {
        path: `c${index}`,
        source: `${markers.componentStart}{{ ${ENTER_COMPONENT}() }}${prepared[analysis.messages.length + index]}{{ ${LEAVE_COMPONENT}() }}${markers.componentEnd}`,
    }]))

    // Nunjucks' own error positions are unreliable: the code after an include runs inside the component's
    // callback, so its errors carry the component's line. The prepared templates report where they are instead:
    // one entry per template being rendered, holding the statement it runs.
    const running: Array<(TemplateSourceLocation & { line: number }) | null> = [null]
    const environment = createTemplateEnvironment({
        getComponent: (name) => componentSources.get(componentKey(name)) ?? null,
        globals: {
            ...values.globals,
            terms: createTermsFunction(params.resolvers, values.termIds, markers),
            range: limitedRange,
            [FUNCTIONS.at]: (sourceIndex: number, line: number) => {
                running[running.length - 1] = { ...sources[sourceIndex].location, line }
                return ''
            },
            [FUNCTIONS.check]: checkTemplateValue,
            [FUNCTIONS.clean]: (value: unknown) => cleanCapturedText(limitTextLength(value), markers),
            [ENTER_COMPONENT]: () => {
                running.push(null)
                return ''
            },
            [LEAVE_COMPONENT]: () => {
                running.pop()
                return ''
            },
        },
    })

    const main = prepared.slice(0, analysis.messages.length).join(`${markers.message}\n`)
    let output: string
    try {
        output = new nunjucks.Template(main, environment, MAIN_PATH).render({})
    } catch (thrown) {
        const location = running.findLast((statement) => statement !== null)
        return { texts: [], errors: [{ type: 'render_error', detail: describeRenderError(thrown), ...location }], warnings }
    }
    if (output.length > MAX_TEXT_LENGTH) {
        return { texts: [], errors: [{ type: 'render_error', detail: `The prompt is longer than ${MAX_TEXT_LENGTH} characters` }], warnings }
    }
    return { texts: output.split(markers.message).map((text) => finishRenderedMessage(text, markers)), errors: [], warnings }
}

function createTemplateValues(context: PromptTemplateRenderContext, inputs: ReadonlyArray<readonly [string, PromptTemplateInputValue | null]>) {
    const texts: string[] = []
    const text = (value: string | null | undefined) => {
        const result = normalizeTemplateValue(value)
        texts.push(result)
        return result
    }
    const record = (fields: Record<string, string>): Record<string, string> => Object.assign(Object.create(null), fields)
    const termIds = new WeakMap<object, string[]>()
    const inputValues: Record<string, unknown> = Object.create(null)
    for (const [name, value] of inputs) {
        if (!value) inputValues[name] = ''
        else if (value.kind === 'text') inputValues[name] = text(value.value)
        else if (value.kind === 'checkbox') inputValues[name] = value.checked
        else {
            const content = new ContentSelectionRecord({
                all: text(value.all),
                manuscript: text(value.manuscript),
                snippets: text(value.snippets),
                actOutlines: text(value.actOutlines),
                chapterOutlines: text(value.chapterOutlines),
            })
            termIds.set(content, value.termIds)
            inputValues[name] = content
        }
    }
    return {
        texts,
        termIds,
        globals: {
            novel: record({
                language: text(context.novelLanguage),
                storySoFar: text(context.novelStorySoFar),
                fullSummary: text(context.novelFullSummary),
            }),
            chapter: record({
                textBefore: text(context.chapterTextBefore),
                textAfter: text(context.chapterTextAfter),
                outline: text(context.chapterOutline),
            }),
            act: record({ outline: text(context.actOutline) }),
            instruction: text(context.instruction),
            inputs: inputValues,
        },
    }
}

function createTermsFunction(resolvers: PromptTemplateRenderResolvers, recordTermIds: WeakMap<object, string[]>, markers: TemplateMarkers) {
    const markerPattern = new RegExp(`[${Object.values(markers).join('')}]`, 'g')
    return (...args: unknown[]) => {
        const ids: string[] = []
        const seen = new Set<string>()
        const add = (id: string) => {
            if (seen.has(id)) return
            seen.add(id)
            ids.push(id)
        }
        const visit = (value: unknown) => {
            if (Array.isArray(value)) value.forEach(visit)
            else if (typeof value === 'string' || value instanceof nunjucks.runtime.SafeString) {
                for (const id of resolvers.resolveTextTermIds?.(String(value)) ?? []) add(id)
            } else if (typeof value === 'object' && value !== null) {
                for (const id of recordTermIds.get(value) ?? []) add(id)
            }
        }
        args.forEach(visit)
        const included = resolvers.applyTermPolicy ? resolvers.applyTermPolicy(ids) : ids
        return included
            // A term's text could hold a marker character; it must not take part in the whitespace rules.
            .map((id) => normalizeTemplateValue((resolvers.resolveTermValue?.(id) ?? '').replace(markerPattern, '')))
            .filter(Boolean)
            .join('\n\n')
    }
}

/** The message of the error that started it all, without the template paths Nunjucks adds on the way out. */
function describeRenderError(thrown: unknown) {
    let error = thrown
    while (error instanceof Error && error.cause instanceof Error) error = error.cause
    const message = error instanceof Error ? error.message : String(error)
    return message.split('\n').filter((line) => !LOCATION_LINE_RE.test(line)).join('\n').trim()
}
