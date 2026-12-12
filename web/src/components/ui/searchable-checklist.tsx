"use client"

import * as React from "react"
import { Search, X } from "lucide-react"
import { useTranslations } from "next-intl"

import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export type ChecklistItem = {
    key: string
    label: string
    /** Second line in muted text, e.g. a model id. Searched like the label. */
    description?: string
    icon?: React.ReactNode
    disabled?: boolean
    /** Items with the same group are listed under one header; groups keep the order they first appear in. */
    group?: string
}

export type SearchableChecklistProps = {
    items: readonly ChecklistItem[]
    selectedKeys: readonly string[]
    /** The new selection: kept keys in their order, then newly checked keys in list order. */
    onChange: (selectedKeys: string[]) => void
    /** Accessible name of the list. */
    label?: string
    /** Show the search box. Default: when there are more than 8 items, like the connection page's model list. */
    searchable?: boolean
    searchPlaceholder?: string
    /** Shown when there are no items at all. */
    emptyText?: string
    /** Shown when the search matches nothing. */
    noMatchText?: string
    autoFocus?: boolean
    className?: string
    /** Classes of the scrolling box, e.g. another max height. */
    listClassName?: string
}

type Section = { group: string | null; items: ChecklistItem[] }

/** Split the query into words; an item matches when its label, description or group holds every word. */
export function filterChecklistItems<T extends ChecklistItem>(items: readonly T[], query: string): readonly T[] {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length === 0) return items
    return items.filter((item) => {
        const text = `${item.label}\n${item.description ?? ""}\n${item.group ?? ""}`.toLowerCase()
        return words.every((word) => text.includes(word))
    })
}

function toSections(items: readonly ChecklistItem[]) {
    const sections: Section[] = []
    const byGroup = new Map<string | null, Section>()
    for (const item of items) {
        const group = item.group ?? null
        let section = byGroup.get(group)
        if (!section) {
            section = { group, items: [] }
            byGroup.set(group, section)
            // Ungrouped items go first, above every group header.
            if (group === null) sections.unshift(section)
            else sections.push(section)
        }
        section.items.push(item)
    }
    return sections
}

/** Check or uncheck `keys`: kept keys stay in their order, newly checked ones are appended. */
export function nextChecklistSelection(selected: readonly string[], keys: readonly string[], checked: boolean) {
    if (!checked) {
        const removed = new Set(keys)
        return selected.filter((key) => !removed.has(key))
    }
    const present = new Set(selected)
    return [...selected, ...keys.filter((key) => !present.has(key))]
}

/**
 * A list of real checkboxes with a search box and optional group headers that select the group.
 * Rows are plain DOM (no virtual list): a few hundred rows render fast, and rows off screen skip
 * layout and paint through `content-visibility`.
 */
function SearchableChecklist({
    items,
    selectedKeys,
    onChange,
    label,
    searchable,
    searchPlaceholder,
    emptyText,
    noMatchText,
    autoFocus,
    className,
    listClassName,
}: SearchableChecklistProps) {
    const t = useTranslations("common.checklist")
    const baseId = React.useId()
    const listRef = React.useRef<HTMLDivElement>(null)
    const [query, setQuery] = React.useState("")
    // Typing stays responsive while a long list filters.
    const deferredQuery = React.useDeferredValue(query)

    // Rows get a callback that never changes, so a click re-renders only the rows whose state changed.
    const latest = React.useRef({ selectedKeys, onChange })
    React.useLayoutEffect(() => {
        latest.current = { selectedKeys, onChange }
    })
    const setChecked = React.useCallback((keys: readonly string[], checked: boolean) => {
        const { selectedKeys: current, onChange: emit } = latest.current
        emit(nextChecklistSelection(current, keys, checked))
    }, [])

    const selected = React.useMemo(() => new Set(selectedKeys), [selectedKeys])
    const visible = React.useMemo(() => filterChecklistItems(items, deferredQuery), [items, deferredQuery])
    const sections = React.useMemo(() => toSections(visible), [visible])
    const showSearch = searchable ?? items.length > 8
    const indexOf = React.useMemo(() => new Map(items.map((item, index) => [item.key, index])), [items])

    // Arrow keys move between checkboxes, as in a listbox; Tab still visits each one.
    const moveFocus = (event: React.KeyboardEvent, to: "next" | "previous" | "first" | "last") => {
        const boxes = Array.from(listRef.current?.querySelectorAll<HTMLInputElement>("input[type=checkbox]:not(:disabled)") ?? [])
        if (boxes.length === 0) return
        event.preventDefault()
        const index = boxes.indexOf(document.activeElement as HTMLInputElement)
        const target =
            to === "first" ? 0
                : to === "last" ? boxes.length - 1
                    : to === "next" ? Math.min(index + 1, boxes.length - 1)
                        : Math.max(index - 1, 0)
        boxes[target].focus()
    }

    const onListKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === "ArrowDown") moveFocus(event, "next")
        else if (event.key === "ArrowUp") moveFocus(event, "previous")
        else if (event.key === "Home") moveFocus(event, "first")
        else if (event.key === "End") moveFocus(event, "last")
    }

    const onSearchKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === "ArrowDown") moveFocus(event, "first")
        // Enter would submit a surrounding form.
        else if (event.key === "Enter") event.preventDefault()
    }

    return (
        <div className={cn("space-y-2", className)}>
            {showSearch && (
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        type="search"
                        value={query}
                        autoFocus={autoFocus}
                        autoComplete="off"
                        aria-label={searchPlaceholder ?? t("search")}
                        aria-controls={`${baseId}-list`}
                        placeholder={searchPlaceholder ?? t("search")}
                        className="pl-8 pr-8 [&::-webkit-search-cancel-button]:hidden"
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={onSearchKeyDown}
                    />
                    {query && (
                        <button
                            type="button"
                            className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            aria-label={t("clearSearch")}
                            title={t("clearSearch")}
                            onClick={() => setQuery("")}
                        >
                            <X className="h-4 w-4" />
                        </button>
                    )}
                    <p className="sr-only" aria-live="polite">
                        {deferredQuery.trim() ? t("results", { count: visible.length }) : ""}
                    </p>
                </div>
            )}

            {items.length === 0 || visible.length === 0 ? (
                <div className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                    {items.length === 0 ? emptyText ?? t("empty") : noMatchText ?? t("noMatch")}
                </div>
            ) : (
                <div
                    ref={listRef}
                    id={`${baseId}-list`}
                    role="group"
                    aria-label={label}
                    className={cn(
                        "max-h-[360px] overflow-y-auto overscroll-contain rounded-lg border max-md:max-h-[50dvh]",
                        listClassName
                    )}
                    onKeyDown={onListKeyDown}
                >
                    {sections.map((section, sectionIndex) => {
                        const rows = section.items.map((item) => (
                            <ChecklistRow
                                key={item.key}
                                id={`${baseId}-${indexOf.get(item.key)}`}
                                item={item}
                                checked={selected.has(item.key)}
                                onCheckedChange={setChecked}
                            />
                        ))
                        if (section.group === null) return <div key={"\u0000"} className="p-1">{rows}</div>
                        return (
                            <ChecklistGroup
                                key={section.group}
                                id={`${baseId}-g${sectionIndex}`}
                                name={section.group}
                                items={section.items}
                                selected={selected}
                                selectAllLabel={t("selectAllInGroup", { group: section.group })}
                                onCheckedChange={setChecked}
                            >
                                {rows}
                            </ChecklistGroup>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

function ChecklistGroup({ id, name, items, selected, selectAllLabel, onCheckedChange, children }: {
    id: string
    name: string
    /** The group's items left by the search; "select all" acts on these only. */
    items: ChecklistItem[]
    selected: ReadonlySet<string>
    selectAllLabel: string
    onCheckedChange: (keys: readonly string[], checked: boolean) => void
    children: React.ReactNode
}) {
    const enabled = items.filter((item) => !item.disabled).map((item) => item.key)
    const checkedCount = enabled.filter((key) => selected.has(key)).length
    const allChecked = enabled.length > 0 && checkedCount === enabled.length
    const selectedCount = items.filter((item) => selected.has(item.key)).length

    return (
        <div role="group" aria-labelledby={`${id}-name`}>
            <label className="sticky top-0 z-10 flex cursor-pointer items-center gap-2 border-b bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground has-[:disabled]:cursor-default max-md:min-h-10">
                <Checkbox
                    checked={allChecked}
                    indeterminate={checkedCount > 0}
                    disabled={enabled.length === 0}
                    aria-label={selectAllLabel}
                    onCheckedChange={(checked) => onCheckedChange(enabled, checked)}
                />
                <span id={`${id}-name`} className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 tabular-nums">{selectedCount}/{items.length}</span>
            </label>
            <div className="p-1">{children}</div>
        </div>
    )
}

const ChecklistRow = React.memo(function ChecklistRow({ id, item, checked, onCheckedChange }: {
    id: string
    item: ChecklistItem
    checked: boolean
    onCheckedChange: (keys: readonly string[], checked: boolean) => void
}) {
    return (
        <label
            className={cn(
                "flex min-h-9 items-center gap-2 rounded-md px-2 py-1.5 [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto] max-md:min-h-11",
                item.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-muted/60"
            )}
        >
            <Checkbox
                checked={checked}
                disabled={item.disabled}
                aria-labelledby={`${id}-label`}
                aria-describedby={item.description ? `${id}-description` : undefined}
                onCheckedChange={(next) => onCheckedChange([item.key], next)}
            />
            {item.icon}
            <span className="min-w-0 flex-1">
                <span id={`${id}-label`} className="block truncate text-sm">{item.label}</span>
                {item.description && (
                    <span id={`${id}-description`} className="block truncate text-xs text-muted-foreground">{item.description}</span>
                )}
            </span>
        </label>
    )
})

export { SearchableChecklist }
