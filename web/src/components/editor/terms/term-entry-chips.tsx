'use client'

import { useMemo, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useCommitOnUnmount } from '@/components/editor/terms/use-commit-on-unmount'

type TermEntryChipsProps = {
    values: string[]
    onChange: (next: string[]) => void
    /** Splits what was typed into values: several can be typed at once, with commas between. */
    parse: (raw: string) => string[]
    /** Two values with the same key are one value. */
    keyOf: (value: string) => string
    /** Outlined chips are names the term goes by; filled ones are labels put on it. */
    tone: 'outline' | 'fill'
    addLabel: string
    /** Said by the add chip's tooltip: what these values do. */
    addHint?: string
    placeholder: string
    removeLabel: string
    /** Values in use elsewhere, offered while typing. */
    suggestions?: string[]
}

/** A row of short values of a term that are added and removed in place: its aliases, its labels. */
export function TermEntryChips({
    values,
    onChange,
    parse,
    keyOf,
    tone,
    addLabel,
    addHint,
    placeholder,
    removeLabel,
    suggestions,
}: TermEntryChipsProps) {
    const [draft, setDraft] = useState<string | null>(null)
    const [highlighted, setHighlighted] = useState(-1)
    const adding = draft !== null

    const offered = useMemo(() => {
        if (draft === null || !suggestions?.length) return []
        const taken = new Set(values.map(keyOf))
        const typed = keyOf(draft)
        return suggestions.filter((value) => !taken.has(keyOf(value)) && keyOf(value).includes(typed))
    }, [draft, keyOf, suggestions, values])

    const add = (added: string[]) => {
        const seen = new Set(values.map(keyOf))
        const next = [...values]
        for (const value of added) {
            const key = keyOf(value)
            if (!key || seen.has(key)) continue
            seen.add(key)
            next.push(value)
        }
        if (next.length !== values.length) onChange(next)
    }
    useCommitOnUnmount(() => {
        if (draft !== null) add(parse(draft))
    })

    const remove = (value: string) => {
        const key = keyOf(value)
        onChange(values.filter((current) => keyOf(current) !== key))
    }

    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {values.map((value) => (
                <span
                    key={keyOf(value)}
                    className={cn(
                        'inline-flex h-6 max-w-full items-center gap-0.5 rounded-full pl-2.5 pr-1 text-xs max-md:h-8 max-md:pl-3',
                        tone === 'outline' ? 'border text-foreground/80' : 'bg-foreground/[0.06] text-foreground/80'
                    )}
                >
                    <span className="truncate">{value}</span>
                    <button
                        type="button"
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/60 outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-6 max-md:w-6"
                        aria-label={`${removeLabel}: ${value}`}
                        title={removeLabel}
                        onClick={() => remove(value)}
                    >
                        <X className="h-3 w-3" />
                    </button>
                </span>
            ))}

            {adding ? (
                <span className="relative">
                    <input
                        autoFocus
                        value={draft}
                        placeholder={placeholder}
                        aria-label={addLabel}
                        className="h-6 w-40 rounded-full border border-foreground/25 bg-transparent px-2.5 text-xs outline-none placeholder:text-muted-foreground/60 focus-visible:border-foreground/50 max-md:h-8 max-md:text-base"
                        onChange={(event) => {
                            setDraft(event.target.value)
                            setHighlighted(-1)
                        }}
                        onBlur={() => {
                            add(parse(draft))
                            setDraft(null)
                            setHighlighted(-1)
                        }}
                        onKeyDown={(event) => {
                            // While a character is being composed, the keys belong to the input method.
                            if (event.nativeEvent.isComposing) return
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                add(highlighted >= 0 && offered[highlighted] ? [offered[highlighted]] : parse(draft))
                                setDraft('')
                                setHighlighted(-1)
                            } else if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                setDraft(null)
                                setHighlighted(-1)
                            } else if (event.key === 'ArrowDown' && offered.length > 0) {
                                event.preventDefault()
                                setHighlighted((current) => (current + 1) % offered.length)
                            } else if (event.key === 'ArrowUp' && offered.length > 0) {
                                event.preventDefault()
                                setHighlighted((current) => (current <= 0 ? offered.length - 1 : current - 1))
                            }
                        }}
                    />
                    {offered.length > 0 && (
                        <ul
                            role="listbox"
                            aria-label={addLabel}
                            className="absolute left-0 top-full z-10 mt-1 max-h-48 w-48 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
                        >
                            {offered.map((value, index) => (
                                <li
                                    key={keyOf(value)}
                                    role="option"
                                    aria-selected={index === highlighted}
                                    className={cn(
                                        'cursor-pointer truncate rounded-md px-2 py-1 text-xs',
                                        index === highlighted ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
                                    )}
                                    // The field keeps the focus, so picking one does not end the adding.
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => {
                                        add([value])
                                        setDraft('')
                                        setHighlighted(-1)
                                    }}
                                >
                                    {value}
                                </li>
                            ))}
                        </ul>
                    )}
                </span>
            ) : (
                <button
                    type="button"
                    className="inline-flex h-6 items-center gap-0.5 rounded-full border border-dashed border-foreground/20 pl-1.5 pr-2.5 text-xs text-muted-foreground outline-none transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-8 max-md:px-3"
                    title={addHint}
                    onClick={() => setDraft('')}
                >
                    <Plus className="h-3 w-3" />
                    {addLabel}
                </button>
            )}
        </div>
    )
}
