'use client'

import { useLocale } from 'next-intl'

import { LibraryNotice } from '@/components/editor/library/library-frame'
import type { PromptTranslateFn } from '@/components/editor/prompts/middle-panel-prompts-shared'
import type { PromptTemplateIssue } from '@/lib/prompt-template-types'
import type { PromptIssueInEntries, PromptTemplateIssues } from '@/lib/prompt-validation'

function formatPlace(issue: PromptTemplateIssue, t: PromptTranslateFn, component: boolean) {
    const line = issue.line ?? 0
    if (issue.component !== undefined) {
        return t(issue.line !== undefined ? 'templateIssues.place.componentLine' : 'templateIssues.place.component', { name: issue.component, line })
    }
    if (issue.messageIndex !== undefined && !component) {
        const number = issue.messageIndex + 1
        return t(issue.line !== undefined ? 'templateIssues.place.messageLine' : 'templateIssues.place.message', { number, line })
    }
    return issue.line !== undefined ? t('templateIssues.place.line', { line }) : null
}

/**
 * The issue as a sentence for the author, led by where it is: the message counted from 1 as the prompt lists
 * them, or the component. In a component's own view (`component`) its one message goes unnamed. `t` reads the
 * `prompts` messages.
 */
export function formatPromptTemplateIssue(issue: PromptTemplateIssue, t: PromptTranslateFn, options?: { component?: boolean }) {
    const message = t(`templateIssues.types.${issue.type}`, { detail: issue.detail })
    const place = formatPlace(issue, t, options?.component ?? false)
    return place ? t('templateIssues.item', { place, message }) : message
}

function formatNames(names: string[], key: string, t: PromptTranslateFn, locale: string) {
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names.map((name) => t(key, { name })))
}

/** Entry names as one phrase: "“Writer” and “Planner”". */
export function formatPromptEntryNames(names: string[], t: PromptTranslateFn, locale: string) {
    return formatNames(names, 'templateIssues.entryName', t, locale)
}

/** An issue found in a component through the entries that use it, led by those entries and the line. */
export function formatPromptIssueInEntries(issue: PromptIssueInEntries, t: PromptTranslateFn, locale: string) {
    const entries = formatPromptEntryNames(issue.entries, t, locale)
    const place = issue.line !== undefined
        ? t('templateIssues.place.inEntriesLine', { entries, line: issue.line })
        : t('templateIssues.place.inEntries', { entries })
    // On the component's page "Advanced" would be the component's own; the input belongs on the entries named.
    const message = issue.type === 'missing_input'
        ? t('templateIssues.missingInputInEntries', { detail: issue.detail, count: issue.entries.length })
        : t(`templateIssues.types.${issue.type}`, { detail: issue.detail })
    return t('templateIssues.item', { place, message })
}

function IssueItems({ items }: { items: string[] }) {
    return (
        <ul className="min-w-0 list-disc space-y-1 pl-5 text-xs">
            {items.map((item, index) => (
                <li key={index} className="[overflow-wrap:anywhere]">
                    {item}
                </li>
            ))}
        </ul>
    )
}

/**
 * The errors (which keep the prompt from being sent) and the warnings of a template, each with its place. For a
 * component, `inEntries` adds what the entries using it find in it, and `component` drops the message number.
 */
export function PromptTemplateIssueList({ issues, inEntries, component = false, t, className }: {
    issues: PromptTemplateIssues
    inEntries?: { errors: PromptIssueInEntries[]; warnings: PromptIssueInEntries[] }
    component?: boolean
    t: PromptTranslateFn
    className?: string
}) {
    const locale = useLocale()
    const format = (own: PromptTemplateIssue[], found: PromptIssueInEntries[] = []) => [
        ...own.map((issue) => formatPromptTemplateIssue(issue, t, { component })),
        ...found.map((issue) => formatPromptIssueInEntries(issue, t, locale)),
    ]
    const errors = format(issues.errors, inEntries?.errors)
    const warnings = format(issues.warnings, inEntries?.warnings)
    if (errors.length === 0 && warnings.length === 0) return null
    return (
        <div className={className ?? 'space-y-2'}>
            {errors.length > 0 && (
                <LibraryNotice tone="danger" title={t('templateIssues.errorsTitle')}>
                    <IssueItems items={errors} />
                </LibraryNotice>
            )}
            {warnings.length > 0 && (
                <LibraryNotice tone="warning" title={t('templateIssues.warningsTitle')}>
                    <IssueItems items={warnings} />
                </LibraryNotice>
            )}
        </div>
    )
}

/**
 * The inputs a component reads but leaves to the prompts that include it, as a plain line. With no entry using it
 * (`used` false) nothing tells whether they will be defined, so the line says the includer must. Nothing when
 * there are none.
 */
export function ComponentInputsNote({ inputs, used, t }: { inputs: string[]; used: boolean; t: PromptTranslateFn }) {
    const locale = useLocale()
    if (inputs.length === 0) return null
    return (
        <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {t(used ? 'templateIssues.inputsFromUsers' : 'templateIssues.unusedComponent', {
                count: inputs.length,
                inputs: formatNames(inputs, 'templateIssues.inputName', t, locale),
            })}
        </p>
    )
}
