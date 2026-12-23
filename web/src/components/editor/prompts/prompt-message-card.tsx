'use client'

import { GripVertical, Copy, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import type { PromptMessage } from '@/lib/prompts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { LibrarySegment } from '@/components/editor/library/library-frame'
import { PromptTemplateEditor } from '@/components/editor/prompts/prompt-template-editor'

export function SortableMessageCard({
    message,
    active = false,
    onRoleChange,
    onContentChange,
    onCopy,
    onDelete,
    t,
    insertText,
    onInserted,
    onEditorFocus,
}: {
    message: PromptMessage
    active?: boolean
    onRoleChange: (role: 'user' | 'assistant') => void
    onContentChange: (content: string) => void
    onCopy: () => void
    onDelete: () => void
    t: (key: string) => string
    insertText?: string | null
    onInserted?: () => void
    onEditorFocus?: () => void
}) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: message.id })

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    }

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={cn(
                // The editor inside brings no frame of its own: the card is the one box.
                'overflow-hidden rounded-lg border bg-card transition-shadow',
                active && 'border-ss-accent-border ring-2 ring-ss-accent/15',
                isDragging && 'opacity-70 ring-2 ring-ss-accent/30'
            )}
        >
            <div className="flex items-center justify-between gap-3 border-b py-1.5 pl-1.5 pr-2">
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        className="flex h-7 w-6 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing max-md:size-10"
                        {...attributes}
                        {...listeners}
                        aria-label={t('actions.reorder')}
                        title={t('actions.reorder')}
                    >
                        <GripVertical className="h-4 w-4" />
                    </button>

                    <LibrarySegment
                        options={[
                            { value: 'user', label: t('roles.user') },
                            { value: 'assistant', label: t('roles.ai') },
                        ]}
                        value={message.role === 'assistant' ? 'assistant' : 'user'}
                        onChange={onRoleChange}
                    />
                </div>

                <div className="flex items-center gap-0.5">
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground"
                        title={t('actions.copy')}
                        aria-label={t('actions.copy')}
                        onClick={onCopy}
                    >
                        <Copy className="size-3.5" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        title={t('actions.delete')}
                        aria-label={t('actions.delete')}
                        onClick={onDelete}
                    >
                        <Trash2 className="size-3.5" />
                    </Button>
                </div>
            </div>

            <PromptTemplateEditor
                value={message.content ?? ''}
                onChange={onContentChange}
                className="h-[270px] rounded-none border-0"
                placeholder={t('editor.instructionsPlaceholder')}
                insertText={insertText}
                onInserted={onInserted}
                onEditorFocus={onEditorFocus}
            />
        </div>
    )
}
