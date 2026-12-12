'use client'

import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { useCallback, useEffect, useMemo } from 'react'
import { ContinuationPanel } from '@/components/editor/continuation-panel'
import { useContinuationChapters, useContinuationContext } from '@/components/editor/continuation-context'
import { plainTextToTiptapHtml } from '@/lib/plain-text-to-tiptap-html'

export function createContinuationPanelId() {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID()
    }

    return `cp_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`
}

function ContinuationNodeView({ editor, node, getPos, updateAttributes }: ReactNodeViewProps) {
    const ctx = useContinuationContext()
    const chapters = useContinuationChapters()
    const panelId = useMemo(() => String(node.attrs.panelId ?? '').trim(), [node.attrs.panelId])

    useEffect(() => {
        if (panelId) return
        updateAttributes({ panelId: createContinuationPanelId() })
    }, [panelId, updateAttributes])

    const handleApplyContinuation = useCallback(
        (continuation: string) => {
            const continuationHtml = plainTextToTiptapHtml(continuation)
            if (!continuationHtml) return

            const pos = typeof getPos === 'function' ? getPos() : null
            if (typeof pos === 'number') {
                editor.commands.insertContentAt(pos + node.nodeSize, continuationHtml)
                return
            }

            editor.commands.insertContent(continuationHtml)
        },
        [editor.commands, getPos, node.nodeSize]
    )

    const removeNode = useCallback(() => {
        const pos = typeof getPos === 'function' ? getPos() : null
        if (typeof pos !== 'number') return
        editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize })
    }, [editor.commands, getPos, node.nodeSize])

    return (
        <NodeViewWrapper className="my-4 font-sans text-base leading-normal" contentEditable={false} data-panel-id={panelId || undefined}>
            <ContinuationPanel
                novelId={ctx.novelId}
                chapterId={ctx.chapterId}
                chapterTitle={ctx.chapterTitle}
                panelId={panelId || undefined}
                content={ctx.content}
                chapters={chapters}
                ensureComponentPrompts={ctx.ensureComponentPrompts}
                termMentionMatcher={ctx.termMentionMatcher}
                termEntries={ctx.termEntries}
                onApplyContinuation={handleApplyContinuation}
                onOpenRightSidebar={ctx.onOpenRightSidebar}
                onClose={removeNode}
            />
        </NodeViewWrapper>
    )
}

export const ContinuationNode = Node.create({
    name: 'continuation',

    group: 'block',

    atom: true,
    selectable: true,
    draggable: true,
    isolating: true,
    defining: true,
    allowGapCursor: true,

    addAttributes() {
        return {
            panelId: {
                default: '',
                parseHTML: (element) => element.getAttribute('data-panel-id') ?? '',
                renderHTML: (attributes) => {
                    const value = String(attributes.panelId ?? '').trim()
                    if (!value) return {}
                    return { 'data-panel-id': value }
                },
            },

        }
    },

    parseHTML() {
        return [
            {
                tag: 'onw-continuation',
            },
        ]
    },

    renderHTML({ HTMLAttributes }) {
        return ['onw-continuation', mergeAttributes(HTMLAttributes)]
    },

    addNodeView() {
        return ReactNodeViewRenderer(ContinuationNodeView)
    },
})
