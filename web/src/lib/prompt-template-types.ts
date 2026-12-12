export type PromptTemplateErrorType =
    | 'syntax'
    | 'unsupported_syntax'
    | 'forbidden_call'
    | 'forbidden_member'
    | 'dynamic_member'
    | 'dynamic_include'
    | 'unknown_filter'
    | 'reserved_name'
    | 'unknown_variable'
    | 'invalid_member'
    | 'object_needs_field'
    | 'missing_include'
    | 'include_cycle'
    | 'include_depth_exceeded'
    | 'render_error'

export type PromptTemplateWarningType = 'missing_input'

export type PromptTemplateIssue = {
    type: PromptTemplateErrorType | PromptTemplateWarningType
    /** The offending name, path, construct or the engine's message. */
    detail: string
    /** The entry message (0-based) the issue is in. */
    messageIndex?: number
    /** The component the issue is in, spelled as the template that includes it spells it. */
    component?: string
    /** 1-based source line. */
    line?: number
}

export type PromptTemplateRenderResult = {
    /** Empty whenever `errors` is not. */
    texts: string[]
    errors: PromptTemplateIssue[]
    warnings: PromptTemplateIssue[]
}

export type PromptTemplateRenderContext = {
    novelLanguage?: string | null
    novelStorySoFar?: string | null
    novelFullSummary?: string | null
    chapterTextBefore?: string | null
    chapterTextAfter?: string | null
    chapterOutline?: string | null
    actOutline?: string | null
    instruction?: string | null
}

export type PromptTemplateContentInputValue = {
    kind: 'content'
    all: string
    manuscript: string
    snippets: string
    actOutlines: string
    chapterOutlines: string
    /** The terms the author picked, directly or by tag; `terms(input)` reads them. */
    termIds: string[]
}

export type PromptTemplateInputValue =
    | { kind: 'text'; value: string }
    | { kind: 'checkbox'; checked: boolean }
    | PromptTemplateContentInputValue

export type PromptTemplateInputKind = PromptTemplateInputValue['kind']

export type PromptTemplateRenderResolvers = {
    /** Called with the input name as the template spells it. */
    resolveInput: (name: string) => PromptTemplateInputValue | null | undefined
    /** Returns the component's template source; called with the name as written, trimmed. */
    resolveInclude: (name: string) => string | null | undefined
    resolveTextTermIds?: (text: string) => string[] | null | undefined
    /** Adds the always-included terms and drops the never-included and archived ones. */
    applyTermPolicy?: (termIds: string[]) => string[]
    resolveTermValue?: (termId: string) => string | null | undefined
}

export type PromptTemplateRenderOptions = {
    /** The texts are a component rendered on its own: names its includers may define are not errors. */
    component?: boolean
}
