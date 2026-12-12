import nunjucks, { type ILoader } from 'nunjucks'

const MAX_RANGE_LENGTH = 1000
/** No filter may take or make a text longer than this, and no prompt may render to one. */
export const MAX_TEXT_LENGTH = 10_000_000

type TemplateFunction = (this: unknown, ...args: unknown[]) => unknown

type EnvironmentInternals = {
    filters: Record<string, TemplateFunction>
    tests: Record<string, TemplateFunction>
    globals: Record<string, unknown>
    loaders: Array<{ cache: Record<string, unknown> }>
    getTemplate: TemplateFunction
}

type TemplateFrame = {
    push: (isolateWrites?: boolean) => TemplateFrame
}

type ExportingTemplate = {
    getExported: (context: unknown, parentFrame: TemplateFrame | null, callback: unknown) => void
}

/**
 * A fresh environment for one render. Its globals hold the template's data and functions, and its filters,
 * tests, globals and template cache are objects without a prototype, so a name looked up in them never reaches
 * `Object.prototype`.
 */
export function createTemplateEnvironment(params: {
    getComponent: (name: string) => { source: string; path: string } | null
    globals: Record<string, unknown>
}) {
    const loader: ILoader = {
        getSource: (name) => {
            const component = params.getComponent(name)
            if (!component) throw new Error(`template not found: ${name}`)
            return { src: component.source, path: component.path, noCache: false }
        },
    }
    // `dev` keeps the original error, with its line, instead of a copy holding only the message.
    const environment = new nunjucks.Environment(loader, {
        autoescape: false,
        throwOnUndefined: false,
        trimBlocks: false,
        lstripBlocks: false,
        dev: true,
    })
    const internals = environment as unknown as EnvironmentInternals
    internals.filters = guardFilters(internals.filters)
    internals.tests = Object.assign(Object.create(null), internals.tests)
    internals.globals = Object.assign(Object.create(null), params.globals)
    for (const registered of internals.loaders) registered.cache = Object.create(null)
    isolateImports(internals)
    return environment
}

/**
 * An include runs its component on a frame that keeps the component's `set`s to itself. An import with context
 * runs it on one whose `set`s reach a variable its importer already has; give imports the include's frame.
 */
function isolateImports(internals: EnvironmentInternals) {
    const patched = new WeakSet<object>()
    const isolate = (template: unknown) => {
        if (typeof template !== 'object' || template === null || patched.has(template)) return template
        patched.add(template)
        const exporting = template as ExportingTemplate
        const getExported = exporting.getExported
        exporting.getExported = (context, parentFrame, callback) =>
            getExported.call(exporting, context, parentFrame && { push: () => parentFrame.push(true) }, callback)
        return template
    }
    const getTemplate = internals.getTemplate
    internals.getTemplate = function getIsolatedTemplate(this: unknown, ...args: unknown[]) {
        const callback = args[4]
        if (typeof callback === 'function') args[4] = (error: unknown, template: unknown) => callback(error, isolate(template))
        return isolate(getTemplate.apply(this, args))
    }
}

/** Nunjucks' `range`, refusing to make more than MAX_RANGE_LENGTH numbers. */
export function limitedRange(start: unknown, stop?: unknown, step?: unknown) {
    let from = Number(start)
    let to = Number(stop)
    let by = Number(step)
    if (stop === undefined) {
        to = from
        from = 0
        by = 1
    } else if (!by) {
        by = 1
    }
    const values: number[] = []
    const push = (value: number) => {
        if (values.length >= MAX_RANGE_LENGTH) throw new Error(`range() makes at most ${MAX_RANGE_LENGTH} numbers`)
        values.push(value)
    }
    if (by > 0) for (let value = from; value < to; value += by) push(value)
    else for (let value = from; value > to; value += by) push(value)
    return values
}

/** Returns the value, or throws when it holds too much text. */
export function limitTextLength<T>(value: T): T {
    if (textLength(value) > MAX_TEXT_LENGTH) throw new Error(`A value is longer than ${MAX_TEXT_LENGTH} characters`)
    return value
}

/**
 * Returns the value of an expression, or throws when it holds too much text or a function. A member read can
 * give a method (`"".big`); no template value may be one, so a method is never printed, kept or tested.
 */
export function checkTemplateValue<T>(value: T): T {
    if (holdsFunction(value)) throw new Error('A template value cannot be a function')
    return limitTextLength(value)
}

function holdsFunction(value: unknown): boolean {
    return typeof value === 'function' || (Array.isArray(value) && value.some(holdsFunction))
}

function textLength(value: unknown): number {
    if (typeof value === 'string') return value.length
    if (value instanceof nunjucks.runtime.SafeString) return String(value).length
    if (!Array.isArray(value)) return 0
    let total = value.length
    for (const item of value) {
        total += textLength(item)
        if (total > MAX_TEXT_LENGTH) break
    }
    return total
}

function guardFilters(filters: Record<string, TemplateFunction>) {
    const guarded: Record<string, TemplateFunction> = Object.create(null)
    for (const [name, filter] of Object.entries(filters)) {
        guarded[name] = function guardedFilter(this: unknown, ...args: unknown[]) {
            // No filter needs a function, and some (`groupby`) would call one.
            if (args.some((arg) => typeof arg === 'function')) throw new Error(`The ${name} filter cannot take a function`)
            if ((name === 'batch' || name === 'slice') && Number(args[1]) > MAX_RANGE_LENGTH) {
                throw new Error(`The ${name} filter makes at most ${MAX_RANGE_LENGTH} groups`)
            }
            if (args.some((arg) => textLength(arg) > MAX_TEXT_LENGTH) || estimateOutputLength(name, args) > MAX_TEXT_LENGTH) {
                throw textTooLong(name)
            }
            const result = filter.apply(this, args)
            if (textLength(result) > MAX_TEXT_LENGTH) throw textTooLong(name)
            return result
        }
    }
    return guarded
}

function textTooLong(name: string) {
    return new Error(`The ${name} filter would make a text longer than ${MAX_TEXT_LENGTH} characters`)
}

/** For the filters whose output can be far larger than their input. */
function estimateOutputLength(name: string, args: unknown[]) {
    const [value, first] = args
    switch (name) {
        case 'center':
            return Number(first) || 0
        case 'indent': {
            const text = String(value ?? '')
            return text.length + text.split('\n').length * (Number(first) || 4)
        }
        case 'replace':
            return estimateReplacedLength(args)
        case 'join':
            return Array.isArray(value) ? textLength(value) + String(first ?? '').length * value.length : 0
        default:
            return 0
    }
}

function estimateReplacedLength([value, old, replacement, maxCount]: unknown[]) {
    if (typeof old !== 'string' && typeof old !== 'number') return 0
    const text = typeof value === 'string' || typeof value === 'number' || value instanceof nunjucks.runtime.SafeString ? String(value) : ''
    const target = String(old)
    const inserted = String(replacement).length
    if (!target) return text.length + (text.length + 1) * inserted
    const limit = typeof maxCount === 'number' && maxCount >= 0 ? maxCount : Infinity
    let count = 0
    for (let at = text.indexOf(target); at !== -1 && count < limit; at = text.indexOf(target, at + target.length)) count += 1
    return text.length + count * inserted
}
