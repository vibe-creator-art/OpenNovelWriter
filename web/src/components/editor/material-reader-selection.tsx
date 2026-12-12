'use client'

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Copy, MessageSquareQuote } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Selected = { text: string; top: number; bottom: number; left: number; right: number }

interface MaterialSelectionToolbarProps {
    /** The page's text: only a selection inside it gets the toolbar. */
    contentRef: RefObject<HTMLElement | null>
    /** The element that scrolls the page. */
    scrollerRef: RefObject<HTMLElement | null>
    /** The positioned box the toolbar is placed in and kept inside. */
    areaRef: RefObject<HTMLElement | null>
    onQuote: (text: string) => void
}

/**
 * A small toolbar next to text selected in the page: quote it to the Agent, or copy it. It goes
 * away when the selection collapses or scrolls out of view; give it a new key when the page changes.
 */
export function MaterialSelectionToolbar({ contentRef, scrollerRef, areaRef, onQuote }: MaterialSelectionToolbarProps) {
    const t = useTranslations('editor')
    const [selected, setSelected] = useState<Selected | null>(null)
    const [copiedText, setCopiedText] = useState<string | null>(null)
    const toolbarRef = useRef<HTMLDivElement>(null)
    // Pressing a toolbar button can collapse the selection on touch screens before the click lands,
    // so the toolbar holds still from the press until the click or a moment after the release.
    const holdingRef = useRef(false)
    const refreshRef = useRef<(() => void) | null>(null)

    useEffect(() => {
        const content = contentRef.current
        const scroller = scrollerRef.current
        if (!content || !scroller) return
        let frame = 0
        let selecting = false
        const read = () => {
            frame = 0
            if (holdingRef.current) return
            const selection = window.getSelection()
            const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
            const text = range && content.contains(range.commonAncestorContainer) ? selection!.toString() : ''
            if (!range || !text.trim()) {
                setSelected(null)
                return
            }
            const rect = range.getBoundingClientRect()
            const view = scroller.getBoundingClientRect()
            if (rect.bottom < view.top || rect.top > view.bottom) {
                setSelected(null)
                return
            }
            setSelected({ text, top: Math.max(rect.top, view.top), bottom: Math.min(rect.bottom, view.bottom), left: rect.left, right: rect.right })
        }
        const schedule = () => {
            if (!selecting && !frame) frame = requestAnimationFrame(read)
        }
        // While a mouse drags out a selection the toolbar waits for the button to come up.
        const down = (event: PointerEvent) => {
            if (event.pointerType === 'mouse') selecting = true
        }
        const up = () => {
            if (!selecting) return
            selecting = false
            schedule()
        }
        refreshRef.current = schedule
        content.addEventListener('pointerdown', down)
        document.addEventListener('pointerup', up)
        document.addEventListener('pointercancel', up)
        document.addEventListener('selectionchange', schedule)
        scroller.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule)
        return () => {
            cancelAnimationFrame(frame)
            refreshRef.current = null
            content.removeEventListener('pointerdown', down)
            document.removeEventListener('pointerup', up)
            document.removeEventListener('pointercancel', up)
            document.removeEventListener('selectionchange', schedule)
            scroller.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', schedule)
        }
    }, [contentRef, scrollerRef])

    useEffect(() => {
        if (copiedText === null) return
        const timer = window.setTimeout(() => setCopiedText(null), 1500)
        return () => window.clearTimeout(timer)
    }, [copiedText])

    useLayoutEffect(() => {
        const toolbar = toolbarRef.current
        const area = areaRef.current
        if (!toolbar || !area || !selected) return
        const box = area.getBoundingClientRect()
        const width = toolbar.offsetWidth
        const height = toolbar.offsetHeight
        const gap = 8
        const above = selected.top - box.top - height - gap
        const below = selected.bottom - box.top + gap
        // Touch screens show their own menu above a selection, so this one goes below there.
        const preferBelow = window.matchMedia('(pointer: coarse)').matches
        let top = preferBelow
            ? (below + height <= box.height - 4 ? below : above)
            : (above >= 4 ? above : below)
        top = Math.max(4, Math.min(box.height - height - 4, top))
        const centre = (selected.left + selected.right) / 2 - box.left
        const left = Math.max(4, Math.min(box.width - width - 4, centre - width / 2))
        toolbar.style.top = `${top}px`
        toolbar.style.left = `${left}px`
        toolbar.style.visibility = 'visible'
    }, [selected, areaRef])

    if (!selected) return null

    const release = () => {
        holdingRef.current = false
        refreshRef.current?.()
    }
    const copy = async () => {
        release()
        const text = selected.text
        try {
            await navigator.clipboard.writeText(text)
        } catch {
            // No clipboard access (an insecure page): the selection is still there to copy.
            document.execCommand('copy')
        }
        setCopiedText(text)
    }
    const copied = copiedText === selected.text

    return (
        <div
            ref={toolbarRef}
            role="toolbar"
            className="absolute z-20 flex items-center gap-0.5 rounded-lg border bg-popover p-0.5 text-popover-foreground shadow-md"
            style={{ visibility: 'hidden' }}
            onPointerDown={(event) => {
                event.preventDefault()
                holdingRef.current = true
            }}
            onPointerUp={() => window.setTimeout(release, 400)}
            onPointerCancel={release}
            onMouseDown={(event) => event.preventDefault()}
        >
            <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={() => {
                    release()
                    onQuote(selected.text)
                }}
            >
                <MessageSquareQuote className="h-3.5 w-3.5" />
                {t('infoPanel.materials.reader.quoteToAgent')}
            </Button>
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => void copy()}>
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {t(copied ? 'infoPanel.materials.reader.copied' : 'infoPanel.materials.reader.copy')}
            </Button>
        </div>
    )
}
