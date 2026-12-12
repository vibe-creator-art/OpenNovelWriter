'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { Check, Copy, Maximize2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ImageViewerDialog } from '@/components/image/image-viewer-dialog'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { lexMarkdown, type MarkdownToken } from '@/lib/markdown/parser'
import { renderMarkdownBlock, type MarkdownRenderOptions, type MarkdownTableFrameProps } from '@/lib/markdown/render'
import { prepareStreamingMarkdown } from '@/lib/markdown/streaming'
import { collectWebReferences, createWebReferenceIndex, type WebReference } from '@/lib/markdown/web-references'
import { cn } from '@/lib/utils'

/** The box a table scrolls in: fades its right edge while more lies beyond it, and offers copy and a larger view. */
function MarkdownTableFrame({ source, children }: MarkdownTableFrameProps) {
    const t = useTranslations('editor.markdownTable')
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const [moreRight, setMoreRight] = useState(false)
    const [copied, setCopied] = useState(false)
    const [expanded, setExpanded] = useState(false)

    useEffect(() => {
        const element = scrollRef.current
        if (!element) return
        const update = () => setMoreRight(element.scrollWidth - element.clientWidth - element.scrollLeft > 1)
        update()
        element.addEventListener('scroll', update, { passive: true })
        const observer = new ResizeObserver(update)
        observer.observe(element)
        if (element.firstElementChild) observer.observe(element.firstElementChild)
        return () => {
            element.removeEventListener('scroll', update)
            observer.disconnect()
        }
    }, [])

    useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => setCopied(false), 1500)
        return () => window.clearTimeout(timer)
    }, [copied])

    const copy = () => {
        void navigator.clipboard.writeText(source.trim()).then(() => setCopied(true)).catch(() => undefined)
    }

    return (
        <div className="group/table relative">
            <div ref={scrollRef} className="onw-table-scroll" data-more-right={moreRight ? 'true' : undefined}>
                {children}
            </div>
            <div className="absolute right-1 top-1 flex gap-0.5 rounded-md border bg-background/95 p-0.5 opacity-0 shadow-sm transition-opacity focus-within:opacity-100 group-hover/table:opacity-100">
                <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title={copied ? t('copied') : t('copy')} aria-label={t('copy')} onClick={copy}>
                    {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </button>
                <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title={t('expand')} aria-label={t('expand')} onClick={() => setExpanded(true)}>
                    <Maximize2 className="size-3.5" />
                </button>
            </div>
            {expanded ? (
                <Dialog open onOpenChange={(open) => !open && setExpanded(false)}>
                    <DialogContent className="flex max-h-[85vh] w-[min(96vw,72rem)] max-w-none flex-col sm:max-w-none">
                        <DialogHeader>
                            <DialogTitle>{t('title')}</DialogTitle>
                        </DialogHeader>
                        <div className="onw-md onw-table-scroll min-h-0 flex-1 overflow-auto text-sm">{children}</div>
                    </DialogContent>
                </Dialog>
            ) : null}
        </div>
    )
}

const MarkdownBlock = memo(
    function MarkdownBlock({ token, options }: { token: MarkdownToken; options: MarkdownRenderOptions }) {
        return <>{renderMarkdownBlock(token, 'b', options)}</>
    },
    // A block shows the same thing as long as its source text does.
    (previous, next) => previous.options === next.options && previous.token.type === next.token.type && previous.token.raw === next.token.raw
)

export type MarkdownBlocksProps = Pick<MarkdownRenderOptions, 'renderAnnotationRef' | 'renderLlmRef' | 'renderModelRef'> & {
    content: string | null | undefined
    /** The text is still arriving: close marks left open and hold back half-written tables and links. */
    streaming?: boolean
    /** The pages of an AI reply. When given, web links show as numbered marks into this list. */
    references?: WebReference[]
}

/**
 * The blocks of a Markdown text, without a wrapper. Each block re-renders only when its own text
 * changes, so a long reply that is still streaming redraws just its last block.
 */
export function MarkdownBlocks({ content, streaming = false, references, renderAnnotationRef, renderLlmRef, renderModelRef }: MarkdownBlocksProps) {
    const tokens = useMemo(() => lexMarkdown(streaming ? prepareStreamingMarkdown(content) : content), [content, streaming])
    const referenceIndex = useMemo(() => (references ? createWebReferenceIndex(references) : undefined), [references])
    const options = useMemo<MarkdownRenderOptions>(
        () => ({ references: referenceIndex, renderAnnotationRef, renderLlmRef, renderModelRef, TableFrame: MarkdownTableFrame }),
        [referenceIndex, renderAnnotationRef, renderLlmRef, renderModelRef]
    )
    return <>{tokens.map((token, index) => <MarkdownBlock key={index} token={token} options={options} />)}</>
}

/** The pages of an AI reply. The list keeps its identity while the pages stay the same, so blocks need not redraw. */
export function useWebReferences(content: string): WebReference[] {
    const serialized = useMemo(() => JSON.stringify(collectWebReferences(content)), [content])
    return useMemo(() => JSON.parse(serialized) as WebReference[], [serialized])
}

export type MarkdownProps = Omit<MarkdownBlocksProps, 'references'> & {
    id?: string
    className?: string
    children?: ReactNode
}

/** Rendered Markdown. Images open in the viewer when clicked. */
export function Markdown({ id, content, className, streaming, children, ...renderers }: MarkdownProps) {
    const [imageSrc, setImageSrc] = useState<string | null>(null)

    const handleClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
        const url = (event.target as HTMLElement).closest<HTMLElement>('[data-onw-image]')?.getAttribute('data-onw-image')
        if (!url) return
        // Only the innermost Markdown opens the viewer when they nest.
        event.stopPropagation()
        setImageSrc(url)
    }, [])

    return (
        <div id={id} className={cn('onw-md', className)} onClick={handleClick}>
            <MarkdownBlocks content={content} streaming={streaming} {...renderers} />
            {children}
            <ImageViewerDialog src={imageSrc} open={imageSrc !== null} onOpenChange={(open) => !open && setImageSrc(null)} />
        </div>
    )
}
