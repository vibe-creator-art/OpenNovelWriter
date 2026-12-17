'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

type AnchorPosition = { top: number; left: number }

export type EditorCommandMenuItem = {
    id: string
    section: string
    title: string
    icon?: ReactNode
}

function groupItems(items: EditorCommandMenuItem[]) {
    const sections: Array<{ section: string; items: EditorCommandMenuItem[] }> = []
    const bySection = new Map<string, EditorCommandMenuItem[]>()
    for (const item of items) {
        const list = bySection.get(item.section) ?? []
        list.push(item)
        bySection.set(item.section, list)
    }
    for (const [section, sectionItems] of bySection.entries()) {
        sections.push({ section, items: sectionItems })
    }
    sections.sort((a, b) => a.section.localeCompare(b.section, undefined, { sensitivity: 'base' }))
    return sections
}

export function EditorCommandMenu({
    open,
    items,
    anchor,
    onSelect,
    onClose,
}: {
    open: boolean
    items: EditorCommandMenuItem[]
    anchor: AnchorPosition | null
    onSelect: (id: string) => void
    onClose: () => void
}) {
    const menuRef = useRef<HTMLDivElement | null>(null)
    const [position, setPosition] = useState<AnchorPosition | null>(null)
    const sections = useMemo(() => groupItems(items), [items])

    const updatePosition = useCallback(() => {
        if (!anchor || !menuRef.current) return
        const rect = menuRef.current.getBoundingClientRect()

        const margin = 8
        let left = anchor.left
        let top = anchor.top

        if (left + rect.width > window.innerWidth - margin) {
            left = window.innerWidth - margin - rect.width
        }
        left = Math.max(margin, left)

        if (top + rect.height > window.innerHeight - margin) {
            const aboveTop = anchor.top - 8 - rect.height
            if (aboveTop >= margin) {
                top = aboveTop
            } else {
                top = Math.max(margin, window.innerHeight - margin - rect.height)
            }
        }

        setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }, [anchor])

    useLayoutEffect(() => {
        if (!open) return
        if (!anchor) return
        updatePosition()
    }, [anchor, open, updatePosition])

    useEffect(() => {
        if (!open) return
        const onScrollOrResize = () => onClose()
        window.addEventListener('resize', onScrollOrResize)
        window.addEventListener('scroll', onScrollOrResize, true)
        return () => {
            window.removeEventListener('resize', onScrollOrResize)
            window.removeEventListener('scroll', onScrollOrResize, true)
        }
    }, [onClose, open])

    useEffect(() => {
        if (!open) return
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as Node | null
            if (!target) return
            if (menuRef.current && menuRef.current.contains(target)) return
            onClose()
        }
        document.addEventListener('mousedown', onPointerDown, true)
        return () => document.removeEventListener('mousedown', onPointerDown, true)
    }, [onClose, open])

    useEffect(() => {
        if (!open) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            onClose()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [onClose, open])

    if (!open || !anchor) return null

    const style = position ? { top: position.top, left: position.left } : { top: anchor.top, left: anchor.left }

    return createPortal(
        <div
            ref={menuRef}
            className={cn(
                'fixed z-50 flex w-[22rem] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] flex-col',
                'rounded-xl border bg-popover text-popover-foreground shadow-2xl overflow-hidden'
            )}
            style={style}
            role="dialog"
            aria-label="Editor commands"
            data-editor-command-menu="true"
        >
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="py-2">
                    {sections.map(({ section, items }, sectionIndex) => (
                        <div key={section}>
                            {sectionIndex > 0 && <div className="my-2 h-px bg-border" />}
                            <div className="px-3 pb-2 text-sm font-semibold text-muted-foreground">{section}</div>
                            <div className="space-y-1 px-2">
                                {items.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={cn(
                                            'w-full rounded-lg p-2 text-left transition-colors',
                                            'hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'
                                        )}
                                        onClick={() => onSelect(item.id)}
                                    >
                                        <div className="flex items-start gap-3">
                                            <div
                                                className={cn(
                                                    'mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-background'
                                                )}
                                                aria-hidden="true"
                                            >
                                                {item.icon}
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-sm font-semibold leading-5">{item.title}</div>
                                            </div>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>,
        document.body
    )
}
