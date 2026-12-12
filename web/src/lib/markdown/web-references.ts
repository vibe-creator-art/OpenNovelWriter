import type { Tokens } from 'marked'

import { collapseRepeatedAssistantText } from '@/lib/collapse-repeated-text'
import { classifyLink, lexMarkdown, walkTokens } from './parser'

/** A web page an AI reply links to. Replies show links as numbered marks plus one list at the end. */
export type WebReference = {
    number: string
    href: string
    title: string
}

export type WebReferenceIndex = {
    refs: WebReference[]
    byHref: Map<string, WebReference>
    byNumber: Map<string, WebReference>
}

export function citationNumberOf(label: string): string | null {
    const match = /^\[?(\d{1,2})\]?$/.exec(label.trim())
    return match ? match[1] : null
}

export function isHttpUrl(value: string) {
    return /^https?:\/\/\S+$/i.test(value.trim())
}

export function shortenUrlLabel(url: string) {
    try {
        const parsed = new URL(url)
        const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')
        const shown = `${parsed.host}${path}`
        return shown.length > 42 ? `${shown.slice(0, 39)}…` : shown
    } catch {
        return url.length > 42 ? `${url.slice(0, 39)}…` : url
    }
}

function webLinkLabel(label: string, href: string) {
    const trimmed = label.trim()
    if (!trimmed || isHttpUrl(trimmed) || trimmed === href) return shortenUrlLabel(href)
    return trimmed
}

function normalizeWebHref(href: string) {
    return href.replace(/[)#]+$/g, '').replace(/\/+$/, '')
}

type FoundLink = { href: string; label: string; number: string | null; kind: 'numbered' | 'titled' | 'angle' | 'bare' }

function findWebLinks(source: string): FoundLink[] {
    const found: FoundLink[] = []
    walkTokens(lexMarkdown(source), (token) => {
        if (token.type !== 'link') return
        const link = token as Tokens.Link
        if (classifyLink(link.href).kind !== 'web') return
        if (link.raw.startsWith('[')) {
            const number = citationNumberOf(link.text)
            found.push({ href: link.href, label: link.text, number, kind: number ? 'numbered' : 'titled' })
        } else {
            found.push({ href: link.href, label: link.href, number: null, kind: link.raw.startsWith('<') ? 'angle' : 'bare' })
        }
    })
    return found
}

/**
 * The pages a reply links to, numbered. A number the reply wrote itself (`[[3]](url)`) is kept;
 * the other pages take the free numbers in order: titled links, then `<url>`, then bare URLs.
 */
export function collectWebReferences(source: string | null | undefined): WebReference[] {
    const collapsed = collapseRepeatedAssistantText(typeof source === 'string' ? source : '')
    if (!collapsed.trim()) return []

    const byHref = new Map<string, WebReference>()
    const byNumber = new Map<string, WebReference>()

    const add = (href: string, title: string, number: string | null) => {
        const normalizedHref = normalizeWebHref(href)
        const existing = byHref.get(normalizedHref) ?? byHref.get(href)
        if (existing) {
            if (number && existing.number !== number && !byNumber.has(number)) {
                if (existing.number) byNumber.delete(existing.number)
                existing.number = number
                byNumber.set(number, existing)
            }
            const placeholder = citationNumberOf(existing.title) !== null
                || isHttpUrl(existing.title)
                || existing.title === shortenUrlLabel(existing.href)
            if (title && citationNumberOf(title) === null && !isHttpUrl(title) && placeholder) existing.title = title
            return
        }
        const ref: WebReference = {
            number: number && !byNumber.has(number) ? number : '',
            href: normalizedHref || href,
            title: webLinkLabel(title || shortenUrlLabel(href), href),
        }
        byHref.set(ref.href, ref)
        if (ref.number) byNumber.set(ref.number, ref)
    }

    const links = findWebLinks(collapsed)
    for (const kind of ['numbered', 'titled', 'angle', 'bare'] as const) {
        for (const link of links) {
            if (link.kind === kind) add(link.href, link.label, link.number)
        }
    }

    let next = 1
    for (const ref of byHref.values()) {
        if (ref.number) continue
        while (byNumber.has(String(next))) next += 1
        ref.number = String(next)
        byNumber.set(ref.number, ref)
        next += 1
    }

    return [...byHref.values()].sort((left, right) => Number(left.number) - Number(right.number))
}

export function createWebReferenceIndex(refs: WebReference[]): WebReferenceIndex {
    return {
        refs,
        byHref: new Map(refs.map((ref) => [ref.href, ref])),
        byNumber: new Map(refs.map((ref) => [ref.number, ref])),
    }
}

export function lookupWebReference(index: WebReferenceIndex, href?: string, number?: string | null) {
    if (href) {
        const ref = index.byHref.get(href) ?? index.byHref.get(normalizeWebHref(href))
        if (ref) return ref
    }
    return number ? index.byNumber.get(number) : undefined
}
