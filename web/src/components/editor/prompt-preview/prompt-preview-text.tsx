'use client'

import { memo, useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react'

import type { PreviewMessage, PreviewSection } from '@/components/editor/prompt-preview/prompt-preview-document'
import { sectionText, type PromptTagKind } from '@/components/editor/prompt-preview/prompt-sections'
import { cn } from '@/lib/utils'

// The text of the preview: each message under a header that stays in view while it scrolls, its
// lines exactly as they are sent. Styling only: no line is added, dropped or reflowed.

export type PreviewLabels = {
    role: (role: string) => string
    count: (count: number) => string
    /** For a message that is not sent because it renders to nothing. */
    empty: string
    copyMessage: string
    copySection: string
    copied: string
    /** `count` is the section's count with its unit. */
    expandSection: (count: string) => string
    collapseSection: string
}

/** Where a search match lies in its line: [start, end). */
export type MatchRange = readonly [number, number]

/** The match the search is on, in the message that holds it. */
type CurrentMatch = { line: number; start: number }

const NO_RANGES: readonly MatchRange[] = []

/** How tall the message header is: what the text scrolls under. */
export const MESSAGE_HEADER_HEIGHT = 44

// Text and tag lines share one line height, so the rhythm holds wherever a tag line falls.
const TEXT_CLASS = 'text-[15px] leading-[27px] text-foreground'
const TAG_CLASS = 'font-mono text-[13px] text-muted-foreground'
// A folded section shows its first five lines, fading out.
const FOLDED_CLASS = 'max-h-[135px] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_40%,transparent)]'
const MARK_CLASS = 'rounded-[2px] bg-ss-episodes/25 text-inherit'
const MARK_CURRENT_CLASS = 'bg-ss-accent text-background'
// On a phone a tap just beside the button counts too: a larger button would push the lines apart.
const ICON_BUTTON_CLASS =
    'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:relative max-md:after:absolute max-md:after:-inset-2 [&_svg]:size-3.5'

/** Copies text, and says so for a moment. */
export function useCopyFeedback() {
    const [copied, setCopied] = useState(false)

    useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => setCopied(false), 1500)
        return () => window.clearTimeout(timer)
    }, [copied])

    const copy = useCallback((text: string) => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch((error) => console.error(error))
    }, [])

    return [copied, copy] as const
}

function CopyIconButton({ getText, label, copiedLabel, className }: {
    getText: () => string
    label: string
    copiedLabel: string
    className?: string
}) {
    const [copied, copy] = useCopyFeedback()
    return (
        <button
            type="button"
            title={copied ? copiedLabel : label}
            aria-label={label}
            className={cn(ICON_BUTTON_CLASS, className)}
            onClick={() => copy(getText())}
        >
            {copied ? <Check /> : <Copy />}
        </button>
    )
}

function highlight(text: string, ranges: readonly MatchRange[], currentStart: number): ReactNode {
    if (ranges.length === 0) return text
    const nodes: ReactNode[] = []
    let from = 0
    for (const [start, end] of ranges) {
        if (start > from) nodes.push(text.slice(from, start))
        const current = start === currentStart
        nodes.push(
            <mark key={start} data-current={current ? '' : undefined} className={cn(MARK_CLASS, current && MARK_CURRENT_CLASS)}>
                {text.slice(start, end)}
            </mark>
        )
        from = end
    }
    if (from < text.length) nodes.push(text.slice(from))
    return nodes
}

/** An empty line is a line break, so it keeps its height and copies as a line. */
function lineContent(text: string, ranges: readonly MatchRange[], currentStart: number) {
    return text === '' ? <br /> : highlight(text, ranges, currentStart)
}

const PromptLine = memo(function PromptLine({ text, tag, ranges, currentStart, spy }: {
    text: string
    tag: PromptTagKind | null
    ranges: readonly MatchRange[]
    currentStart: number
    /** The navigation entry this line marks as reached. */
    spy?: string
}) {
    return (
        <div data-line="" data-spy={spy} className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', tag && TAG_CLASS)}>
            {lineContent(text, ranges, currentStart)}
        </div>
    )
})

type LineSearch = {
    matchesByLine: ReadonlyMap<number, readonly MatchRange[]> | undefined
    current: CurrentMatch | null
}

function lineProps(line: number, { matchesByLine, current }: LineSearch) {
    return {
        ranges: matchesByLine?.get(line) ?? NO_RANGES,
        currentStart: current && current.line === line ? current.start : -1,
    }
}

function renderLines(message: PreviewMessage, from: number, to: number, search: LineSearch) {
    const lines: ReactNode[] = []
    for (let line = from; line < to; line += 1) {
        lines.push(
            <PromptLine
                key={line}
                text={message.parsed.lines[line]}
                tag={message.parsed.tags[line]}
                {...lineProps(line, search)}
            />
        )
    }
    return lines
}

function PromptSectionView({ message, section, folded, search, labels, onToggle }: {
    message: PreviewMessage
    section: PreviewSection
    folded: boolean
    search: LineSearch
    labels: PreviewLabels
    onToggle: (key: string, folded: boolean) => void
}) {
    const bodyId = `prompt-preview-${section.key}`
    const countLabel = labels.count(section.count)
    const open = lineProps(section.open, search)

    return (
        <div>
            <div data-line="" data-spy={section.key} data-nav-target={section.key} className="group/tag flex items-start gap-3">
                <div className={cn('min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]', TAG_CLASS)}>
                    {lineContent(message.parsed.lines[section.open], open.ranges, open.currentStart)}
                </div>
                <div className="flex h-[27px] shrink-0 select-none items-center gap-1 max-md:gap-3">
                    <CopyIconButton
                        getText={() => sectionText(message.parsed, section)}
                        label={labels.copySection}
                        copiedLabel={labels.copied}
                        className="opacity-0 focus-visible:opacity-100 group-hover/tag:opacity-100 [@media(hover:none)]:opacity-100"
                    />
                    {!folded && <span className="px-1 text-xs tabular-nums text-muted-foreground">{countLabel}</span>}
                    {/* One button in both states, so it keeps the keyboard focus when pressed. */}
                    {section.foldable && (
                        <button
                            type="button"
                            aria-expanded={!folded}
                            aria-controls={bodyId}
                            title={folded ? undefined : labels.collapseSection}
                            aria-label={folded ? undefined : labels.collapseSection}
                            className={cn(ICON_BUTTON_CLASS, folded && 'w-auto gap-1 px-1.5 text-xs tabular-nums')}
                            onClick={() => onToggle(section.key, !folded)}
                        >
                            {folded ? (
                                <>
                                    <ChevronDown />
                                    {labels.expandSection(countLabel)}
                                </>
                            ) : (
                                <ChevronUp />
                            )}
                        </button>
                    )}
                </div>
            </div>
            <div
                id={bodyId}
                data-section-body=""
                data-foldable={section.foldable ? '' : undefined}
                data-folded={folded ? '' : undefined}
                className={folded ? FOLDED_CLASS : undefined}
            >
                {renderLines(message, section.open + 1, section.close, search)}
            </div>
            {/* Past its closing tag, the reader is back in the message itself. */}
            <PromptLine
                text={message.parsed.lines[section.close]}
                tag={message.parsed.tags[section.close]}
                spy={message.key}
                {...lineProps(section.close, search)}
            />
        </div>
    )
}

export const PromptMessageView = memo(function PromptMessageView({ message, folded, matchesByLine, current, labels, onToggleSection }: {
    message: PreviewMessage
    /** The keys of the sections shown folded. */
    folded: ReadonlySet<string>
    matchesByLine: ReadonlyMap<number, readonly MatchRange[]> | undefined
    current: CurrentMatch | null
    labels: PreviewLabels
    onToggleSection: (key: string, folded: boolean) => void
}) {
    const search: LineSearch = { matchesByLine, current }
    const role = labels.role(message.role)

    return (
        <section data-spy={message.key} data-nav-target={message.key} aria-label={role} className="mt-8 first:mt-4">
            <header
                className="sticky top-0 z-10 flex items-center gap-2.5 border-b bg-background"
                style={{ height: MESSAGE_HEADER_HEIGHT }}
            >
                <h3 className={cn('text-sm font-semibold', message.empty && 'text-muted-foreground')}>{role}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">
                    {message.empty ? labels.empty : labels.count(message.count)}
                </span>
                {!message.empty && (
                    <CopyIconButton
                        getText={() => message.content}
                        label={labels.copyMessage}
                        copiedLabel={labels.copied}
                        className="ml-auto"
                    />
                )}
            </header>
            {!message.empty && (
                <div className={cn('pb-2 pt-4', TEXT_CLASS)}>
                    {message.parsed.parts.map((part) => {
                        if (part.kind === 'text') return renderLines(message, part.from, part.to, search)
                        const section = message.sections[part.section]
                        return (
                            <PromptSectionView
                                key={section.key}
                                message={message}
                                section={section}
                                folded={folded.has(section.key)}
                                search={search}
                                labels={labels}
                                onToggle={onToggleSection}
                            />
                        )
                    })}
                </div>
            )}
        </section>
    )
})
