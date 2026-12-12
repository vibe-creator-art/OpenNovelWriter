/**
 * What the author picked from the composer's `@` menu, kept per session so the message carries
 * that item's id. The composer shows plain `@name` text, and a name can stop pointing at the item
 * it was picked for (chapter labels carry the chapter's number, which moves when a chapter is
 * added before it), so a pick is recorded here and wins over looking the name up again at send.
 * A name typed by hand has no record and is still looked up.
 */
export type MentionBinding = {
    /** The text after `@`, as inserted into the composer. */
    name: string
    /** The reference the message token carries, e.g. `chapter:<id>`, `term:<id>`, `act:3`. */
    target: string
}

const STORAGE_KEY = 'onw-agent-mention-bindings'
const BOUNDARY = '(?=$|\\s|[，。、,.!?;:；])'

type MentionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

let bindingsBySession: Map<string, MentionBinding[]> | null = null

function storage(): MentionStorage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
        return null
    }
}

function isBinding(value: unknown): value is MentionBinding {
    if (!value || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    return typeof record.name === 'string' && typeof record.target === 'string'
}

function load(): Map<string, MentionBinding[]> {
    if (bindingsBySession) return bindingsBySession
    bindingsBySession = new Map()
    try {
        const parsed = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '{}') as unknown
        if (parsed && typeof parsed === 'object') {
            for (const [sessionId, list] of Object.entries(parsed as Record<string, unknown>)) {
                if (Array.isArray(list)) bindingsBySession.set(sessionId, list.filter(isBinding))
            }
        }
    } catch {
        // Unreadable storage starts empty: the names are then looked up at send.
    }
    return bindingsBySession
}

function save() {
    const target = storage()
    if (!target || !bindingsBySession) return
    try {
        if (bindingsBySession.size === 0) target.removeItem(STORAGE_KEY)
        else target.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(bindingsBySession)))
    } catch {
        // Storage is full or blocked; the picks stay in memory for this page.
    }
}

function mentionPattern(name: string) {
    return new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${BOUNDARY}`, 'g')
}

export function getMentionBindings(sessionId: string): MentionBinding[] {
    return load().get(sessionId) ?? []
}

/** Replace a session's picks, e.g. when a sent message goes back into the composer. */
export function setMentionBindings(sessionId: string, bindings: MentionBinding[]) {
    const all = load()
    if (bindings.length === 0) all.delete(sessionId)
    else all.set(sessionId, bindings)
    save()
}

/**
 * Record a pick. `draft` is the composer text after the insertion: picks whose `@name` is no
 * longer in it are dropped, so the list follows what the author kept.
 */
export function recordMentionBinding(sessionId: string, binding: MentionBinding, draft: string) {
    const kept = getMentionBindings(sessionId).filter((item) => mentionPattern(item.name).test(draft))
    setMentionBindings(sessionId, [...kept, binding])
}

export function clearMentionBindings(sessionId: string) {
    setMentionBindings(sessionId, [])
}

/** Forget every pick held in memory, so the next read comes from storage. For tests. */
export function resetMentionBindingsCache() {
    bindingsBySession = null
}

/**
 * Turn each `@name` that was picked from the menu into its `[name](target)` token. A name picked
 * for more than one item takes them in the order they were picked; a name that occurs more often
 * than it was picked reuses its last pick. Longer names go first so one cannot clip another.
 */
export function applyMentionBindings(text: string, bindings: MentionBinding[]): string {
    if (!text.includes('@') || bindings.length === 0) return text
    const targetsByName = new Map<string, string[]>()
    for (const { name, target } of bindings) {
        if (!name) continue
        targetsByName.set(name, [...(targetsByName.get(name) ?? []), target])
    }
    let result = text
    for (const name of [...targetsByName.keys()].sort((a, b) => b.length - a.length)) {
        const targets = targetsByName.get(name) ?? []
        let occurrence = 0
        // A square bracket would end the link text early.
        const linkText = name.replace(/\[/g, '［').replace(/\]/g, '］')
        result = result.replace(mentionPattern(name), (_match, prefix: string) => {
            const target = targets[Math.min(occurrence, targets.length - 1)]
            occurrence += 1
            return `${prefix}[${linkText}](${target})`
        })
    }
    return result
}

const MENTION_TOKEN = /\[([^\]]+)\]\((model|term|snippet|material|outlineChapter|outlineAct|act|chapter):([^)]+)\)/g

/**
 * A sent message back as composer text: `[name](kind:id)` tokens become `@name` again, with the
 * picks that keep each one pointing at the same item. Skill tokens become `/name`.
 */
export function composerTextFromMessage(content: string): { text: string; bindings: MentionBinding[] } {
    const bindings: MentionBinding[] = []
    const text = content
        .replace(MENTION_TOKEN, (_match, name: string, kind: string, id: string) => {
            bindings.push({ name, target: `${kind}:${id}` })
            return `@${name}`
        })
        .replace(/\[([^\]]+)\]\(skill:[^)]+\)/g, (_match, name: string) => `/${name}`)
    return { text, bindings }
}
