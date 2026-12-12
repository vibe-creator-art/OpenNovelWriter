import { createElement, Fragment, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import type { Tokens } from 'marked'

import { UserImage } from '@/components/image/user-image'

import { classifyLink, decodeEntities, isAllowedImageSrc, lexInlineMarkdown, lexMarkdown, type AnnotationToken, type CitationToken, type MarkdownToken } from './parser'
import { imageAlt, inlineTokensToText } from './plain-text'
import { findShortColumns, tableCellClass } from './table-layout'
import { citationNumberOf, isHttpUrl, lookupWebReference, type WebReference, type WebReferenceIndex } from './web-references'

/** Markdown tokens as React elements. The look comes from the `.onw-md` rules in globals.css. */

export type MarkdownTableFrameProps = { source: string; children: ReactNode }

export type MarkdownRenderOptions = {
    /** Set for AI replies: links to web pages show as numbered marks that point into this list. */
    references?: WebReferenceIndex
    renderAnnotationRef?: (index: number, key: string) => ReactNode
    renderLlmRef?: (target: string, label: string, key: string) => ReactNode
    renderModelRef?: (token: string, label: string, key: string) => ReactNode
    /** What a table sits in. Gets the table's Markdown. Defaults to a plain scrolling box. */
    TableFrame?: ComponentType<MarkdownTableFrameProps>
}

const WEB_LINK_CLASS = 'text-primary underline underline-offset-2'
const WEB_CITE_CLASS = 'text-primary no-underline hover:underline'
const IMAGE_CLASS = 'my-1 max-h-64 w-auto max-w-full cursor-zoom-in rounded-lg border'
const MODEL_CHIP_CLASS = 'inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[0.85em] font-medium text-foreground'

function webLinkProps(href: string) {
    return { href, target: '_blank', rel: 'noreferrer noopener', title: href } as const
}

function renderCitationMark(key: string, number: string, href?: string): ReactNode {
    const external = href && isHttpUrl(href) ? href : null
    return (
        <sup key={key} className="ml-0.5 text-[0.7em] font-medium leading-none">
            <a {...(external ? webLinkProps(external) : {})} href={external ?? `#onw-ref-${number}`} className={WEB_CITE_CLASS} data-onw-ref={number}>
                {`[${number}]`}
            </a>
        </sup>
    )
}

/** The numbered list of pages shown under an AI reply. */
export function renderWebReferenceList(refs: WebReference[], key = 'onw-web-refs'): ReactNode | null {
    if (refs.length === 0) return null
    return (
        <div key={key} className="onw-md-references mt-3 border-t border-border/60 pt-2 text-xs text-muted-foreground">
            <div className="mb-1.5 font-medium text-foreground/80">参考链接</div>
            <ol>
                {refs.map((ref) => (
                    <li key={ref.number} id={`onw-ref-${ref.number}`}>
                        <span className="shrink-0 text-muted-foreground">{`[${ref.number}] `}</span>
                        <a {...webLinkProps(ref.href)} className={`${WEB_LINK_CLASS} min-w-0`}>{ref.title}</a>
                    </li>
                ))}
            </ol>
        </div>
    )
}

function renderLink(link: Tokens.Link, key: string, options: MarkdownRenderOptions): ReactNode {
    const target = classifyLink(decodeEntities(link.href))
    const label = renderInline(link.tokens, `${key}-l`, options)
    const labelText = inlineTokensToText(link.tokens)

    switch (target.kind) {
        case 'web': {
            if (!options.references) return <a key={key} {...webLinkProps(target.href)}>{label}</a>
            const number = citationNumberOf(labelText)
            const ref = lookupWebReference(options.references, target.href, number)
            const mark = renderCitationMark(`${key}-c`, ref?.number || number || '1', ref?.href || target.href)
            // A link that shows only a number or an address is the mark alone; a titled one keeps its title.
            if (number || !link.raw.startsWith('[') || isHttpUrl(labelText)) return mark
            return <Fragment key={key}>{label}{mark}</Fragment>
        }
        case 'mail':
            return <a key={key} href={target.href}>{label}</a>
        case 'nav':
            return (
                <a key={key} role="button" tabIndex={0} className="cursor-pointer" data-onw-nav={target.scope} data-onw-nav-id={target.id}>
                    {label}
                </a>
            )
        case 'llm':
            return options.renderLlmRef
                ? options.renderLlmRef(target.target, labelText, key)
                : <span key={key} className="text-muted-foreground">{labelText}</span>
        case 'model':
            return options.renderModelRef
                ? options.renderModelRef(target.token, labelText, key)
                : <span key={key} className={MODEL_CHIP_CLASS}>{`@${labelText}`}</span>
        default:
            return <Fragment key={key}>{label}</Fragment>
    }
}

function renderInline(tokens: MarkdownToken[] | undefined, keyPrefix: string, options: MarkdownRenderOptions): ReactNode[] {
    const nodes: ReactNode[] = []
    tokens?.forEach((token, index) => {
        const key = `${keyPrefix}-${index}`
        switch (token.type) {
            case 'br':
                nodes.push(<br key={key} />)
                break
            case 'escape':
                nodes.push((token as Tokens.Escape).text)
                break
            case 'strong':
                nodes.push(<strong key={key}>{renderInline((token as Tokens.Strong).tokens, key, options)}</strong>)
                break
            case 'em':
                nodes.push(<em key={key}>{renderInline((token as Tokens.Em).tokens, key, options)}</em>)
                break
            case 'del':
                nodes.push(<del key={key}>{renderInline((token as Tokens.Del).tokens, key, options)}</del>)
                break
            case 'codespan':
                nodes.push(<code key={key}>{(token as Tokens.Codespan).text}</code>)
                break
            case 'link':
                nodes.push(renderLink(token as Tokens.Link, key, options))
                break
            case 'image': {
                const image = token as Tokens.Image
                const src = decodeEntities(image.href).trim()
                if (!isAllowedImageSrc(src)) {
                    nodes.push(image.raw)
                    break
                }
                // Clicking opens the shared image viewer through ImageViewerBoundary.
                nodes.push(<UserImage key={key} src={src} alt={imageAlt(image)} loading="lazy" data-onw-image={src} className={IMAGE_CLASS} />)
                break
            }
            case 'checkbox':
                break
            case 'onwAnnotation': {
                const annotation = token as unknown as AnnotationToken
                nodes.push(options.renderAnnotationRef ? options.renderAnnotationRef(annotation.index, key) : annotation.raw)
                break
            }
            case 'onwCitation': {
                const citation = token as unknown as CitationToken
                if (!options.references) {
                    nodes.push(citation.raw)
                    break
                }
                const ref = lookupWebReference(options.references, undefined, citation.number)
                nodes.push(renderCitationMark(key, ref?.number || citation.number, ref?.href))
                break
            }
            default:
                if ('tokens' in token && Array.isArray(token.tokens)) nodes.push(...renderInline(token.tokens, key, options))
                else if ('text' in token && typeof token.text === 'string') nodes.push(decodeEntities(token.text))
        }
    })
    return nodes
}

function DefaultTableFrame({ children }: MarkdownTableFrameProps) {
    return <div className="onw-table-scroll">{children}</div>
}

function renderTable(table: Tokens.Table, key: string, options: MarkdownRenderOptions): ReactNode {
    const short = findShortColumns([table.header, ...table.rows].map((row) => row.map((item) => inlineTokensToText(item.tokens))))
    const cell = (item: Tokens.TableCell, column: number, cellKey: string) => {
        const style: CSSProperties | undefined = item.align ? { textAlign: item.align } : undefined
        return createElement(
            item.header ? 'th' : 'td',
            { key: cellKey, style, className: tableCellClass(short[column]) },
            renderInline(item.tokens, cellKey, options)
        )
    }
    const Frame = options.TableFrame ?? DefaultTableFrame
    return (
        <Frame key={key} source={table.raw}>
            <table>
                <thead>
                    <tr>{table.header.map((item, column) => cell(item, column, `${key}-h${column}`))}</tr>
                </thead>
                <tbody>
                    {table.rows.map((row, rowIndex) => (
                        <tr key={`${key}-r${rowIndex}`}>{row.map((item, column) => cell(item, column, `${key}-r${rowIndex}c${column}`))}</tr>
                    ))}
                </tbody>
            </table>
        </Frame>
    )
}

function renderList(list: Tokens.List, key: string, options: MarkdownRenderOptions): ReactNode {
    const items = list.items.map((item, index) => {
        const itemKey = `${key}-${index}`
        const content = renderBlocks(item.tokens, itemKey, options)
        if (!item.task) return <li key={itemKey}>{content}</li>
        return (
            <li key={itemKey} className="onw-md-task">
                <input type="checkbox" checked={Boolean(item.checked)} disabled readOnly />
                <div>{content}</div>
            </li>
        )
    })
    if (!list.ordered) return <ul key={key}>{items}</ul>
    const start = typeof list.start === 'number' && list.start !== 1 ? list.start : undefined
    return <ol key={key} start={start}>{items}</ol>
}

function renderBlocks(tokens: MarkdownToken[], keyPrefix: string, options: MarkdownRenderOptions): ReactNode[] {
    return tokens.map((token, index) => renderMarkdownBlock(token, `${keyPrefix}-${index}`, options))
}

/** One block token as an element, or null for tokens that show nothing. */
export function renderMarkdownBlock(token: MarkdownToken, key: string, options: MarkdownRenderOptions = {}): ReactNode {
    switch (token.type) {
        case 'space':
        case 'checkbox':
            return null
        case 'hr':
            return <hr key={key} />
        case 'heading': {
            const heading = token as Tokens.Heading
            return createElement(`h${Math.min(6, Math.max(1, heading.depth))}`, { key }, renderInline(heading.tokens, key, options))
        }
        case 'code': {
            const code = token as Tokens.Code
            const language = (code.lang ?? '').trim().split(/\s+/)[0]
            return <pre key={key}><code className={language ? `language-${language}` : undefined}>{code.text}</code></pre>
        }
        case 'blockquote':
            return <blockquote key={key}>{renderBlocks((token as Tokens.Blockquote).tokens, key, options)}</blockquote>
        case 'list':
            return renderList(token as Tokens.List, key, options)
        case 'table':
            return renderTable(token as Tokens.Table, key, options)
        case 'paragraph':
            return <p key={key}>{renderInline((token as Tokens.Paragraph).tokens, key, options)}</p>
        default:
            // The bare `text` block of a tight list item.
            if ('tokens' in token && Array.isArray(token.tokens)) return <Fragment key={key}>{renderInline(token.tokens, key, options)}</Fragment>
            return <Fragment key={key}>{token.raw}</Fragment>
    }
}

/** A whole Markdown text as elements, one per block. */
export function renderMarkdown(source: string | null | undefined, options: MarkdownRenderOptions = {}): ReactNode[] {
    return renderBlocks(lexMarkdown(source), 'md', options)
}

/** One line of Markdown as inline elements (bold, code, links), for labels that are not a whole document. */
export function renderInlineMarkdown(source: string | null | undefined, options: MarkdownRenderOptions = {}): ReactNode[] {
    const text = (source ?? '').replace(/\s*\n\s*/g, ' ').trim()
    return text ? renderInline(lexInlineMarkdown(text), 'in', options) : []
}
