import { forEachStatement, nodeChildren, nodeField, type NunjucksNode } from '@/lib/prompt-template-nunjucks'

/** One source as name visibility sees it: the entry's messages together, or one component. */
export type NameScopeSource = {
    roots: ReadonlyArray<NunjucksNode | null>
    /** Indices of the sources this one includes or imports. */
    includes: readonly number[]
}

export type TemplateNameScope = {
    /** Whether a `set` or `from … import` that this source can see defines the name. */
    defines: (name: string) => boolean
    /**
     * The inputs the name stands for when every definition of it that this source can see is
     * `{% set name = inputs.X %}` or a `set` to another such name; otherwise null.
     */
    aliasedInputs: (name: string) => readonly string[] | null
}

type Definition = {
    /** The source the definition is in, where the names it reads are looked up. */
    scope: number
    /** The assigned expression; null for a capture or an import. */
    value: NunjucksNode | null
}

type Definitions = Map<string, Set<Definition>>

/**
 * A source sees the names defined in it and in every source that includes or imports it, directly or through
 * other components; a component reached from several places sees them all. Statement order is not followed.
 */
export function createNameScopes(sources: readonly NameScopeSource[]): TemplateNameScope[] {
    const visible = sources.map((source, scope) => collectDefinitions(source.roots, scope))
    for (let changed = true; changed;) {
        changed = false
        sources.forEach((source, scope) => {
            for (const included of source.includes) {
                if (mergeDefinitions(visible[included], visible[scope])) changed = true
            }
        })
    }

    const aliases = sources.map(() => new Map<string, readonly string[] | null>())
    // A name that is reached again while it is being resolved defines itself in a loop: not an alias.
    const resolve = (scope: number, name: string, pending: Set<string>): readonly string[] | null => {
        const known = aliases[scope].get(name)
        if (known !== undefined) return known
        const key = `${scope}\u0000${name}`
        if (pending.has(key)) return null
        pending.add(key)
        const definitions = [...visible[scope].get(name) ?? []]
        const found = definitions.map((definition) => {
            const target = aliasTarget(definition.value)
            if (!target) return null
            return 'input' in target ? [target.input] : resolve(definition.scope, target.name, pending)
        })
        pending.delete(key)
        const inputs = definitions.length > 0 && found.every((names) => names !== null)
            ? [...new Set(found.flatMap((names) => names ?? []))]
            : null
        aliases[scope].set(name, inputs)
        return inputs
    }

    return visible.map((definitions, scope) => ({
        defines: (name) => definitions.has(name),
        aliasedInputs: (name) => resolve(scope, name, new Set()),
    }))
}

function collectDefinitions(roots: ReadonlyArray<NunjucksNode | null>, scope: number): Definitions {
    const definitions: Definitions = new Map()
    const define = (name: string, value: NunjucksNode | null) => {
        definitions.set(name, (definitions.get(name) ?? new Set()).add({ scope, value }))
    }
    for (const root of roots) {
        forEachStatement(root, (node) => {
            if (node.typename === 'Set') {
                for (const target of nodeChildren(node, 'targets')) {
                    if (target.typename === 'Symbol') define(String(target.value), nodeField(node, 'value'))
                }
            }
            if (node.typename === 'FromImport') {
                for (const name of nodeChildren(nodeField(node, 'names'))) {
                    const binding = name.typename === 'Pair' ? nodeField(name, 'value') : name
                    if (binding?.typename === 'Symbol') define(String(binding.value), null)
                }
            }
        })
    }
    return definitions
}

function mergeDefinitions(into: Definitions, from: Definitions) {
    let changed = false
    for (const [name, definitions] of from) {
        const existing = into.get(name) ?? new Set()
        into.set(name, existing)
        for (const definition of definitions) {
            if (existing.has(definition)) continue
            existing.add(definition)
            changed = true
        }
    }
    return changed
}

/** `inputs.X` / `inputs["X"]` gives the input, a bare name gives the name; anything else is no alias. */
function aliasTarget(value: NunjucksNode | null): { input: string } | { name: string } | null {
    if (value?.typename === 'Symbol') return { name: String(value.value) }
    if (value?.typename !== 'LookupVal') return null
    const target = nodeField(value, 'target')
    const key = nodeField(value, 'val')
    if (target?.typename !== 'Symbol' || target.value !== 'inputs') return null
    return key?.typename === 'Literal' && typeof key.value === 'string' ? { input: key.value } : null
}
