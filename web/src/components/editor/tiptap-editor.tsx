'use client'

import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { createDocument, type AnyExtension, type Editor } from '@tiptap/core'
import { TextSelection } from 'prosemirror-state'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { Baseline, Bold, Italic } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { TermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { EMPTY_TERM_MENTION_MATCHER } from '@/components/editor/terms/term-mentions-utils'
import { TermMentionsExtension, termMentionsPluginKey } from '@/components/editor/terms/term-mentions-extension'
import { EditorCommandMenu, type EditorCommandMenuItem } from '@/components/editor/editor-command-menu'
import { createExternalContentSync } from '@/components/editor/external-content-sync'
import {
    ManuscriptRevisionsExtension,
    setManuscriptRevisionHandlers,
    setManuscriptRevisions,
    type ManuscriptRevisionLabels,
    type ManuscriptRevisionsHandlers,
} from '@/components/editor/manuscript-revisions/manuscript-revisions-extension'
import type { ManuscriptEdit } from '@/lib/api'
import { MobileEditorCommands } from '@/components/editor/mobile-editor-commands'
import { TEXT_COLOR_MARK, TextColor } from '@/components/editor/text-color'
import { TextColorPalette } from '@/components/editor/text-color-palette'

interface TipTapEditorProps {
    content: string
    onChange: (content: string) => void
    placeholder?: string
    termMentionMatcher?: TermMentionMatcher | null
    onTermMentionClick?: (termId: string, anchorEl: HTMLElement) => void
    extraExtensions?: AnyExtension[]
    /**
     * Agent edits to this text that wait for review. They are marked in place, each with its
     * accept and undo. Pass it from the first render on (with no edits when there are none):
     * an editor is built with or without the marks and stays that way.
     */
    revisions?: {
        edits: ManuscriptEdit[]
        labels: ManuscriptRevisionLabels
        handlers: ManuscriptRevisionsHandlers
    }
    onEditorReady?: (editor: Editor | null) => void
    onSelectionUpdate?: (editor: Editor) => void
    showSelectionFormatMenu?: boolean
    typewriter?: {
        enabled: boolean
        smooth?: boolean
    }
    commandMenu?: {
        items: EditorCommandMenuItem[]
        onSelect: (id: string, editor: Editor) => void
    }
}

function SelectionFormatMenu({ editor }: { editor: Editor }) {
    const t = useTranslations('editor.markdownToolbar')
    const colorT = useTranslations('editor.textColor')
    const activeMarks = useEditorState({
        editor,
        selector: ({ editor: currentEditor }) => ({
            bold: currentEditor.isActive('bold'),
            italic: currentEditor.isActive('italic'),
            color: (currentEditor.getAttributes(TEXT_COLOR_MARK).color ?? null) as string | null,
            selection: `${currentEditor.state.selection.from}:${currentEditor.state.selection.to}`,
        }),
    })
    // The colors stay open for the text they were opened for.
    const [paletteSelection, setPaletteSelection] = useState<string | null>(null)
    const paletteOpen = paletteSelection === activeMarks.selection
    const customColorRef = useRef<HTMLInputElement | null>(null)

    // The menu gets wider with the colors, and narrower without them: it is placed under the selection again.
    useLayoutEffect(() => {
        if (!paletteOpen) return
        const place = () => {
            if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('bubbleMenu', 'updatePosition'))
        }
        place()
        return place
    }, [editor, paletteOpen])

    // The browser's color picker takes the focus from the editor, and the menu closes with that. So its
    // field stands outside the menu, and is moved to the button that opens it.
    const openCustomColor = (button: HTMLElement) => {
        const field = customColorRef.current
        if (!field) return
        const { left, bottom } = button.getBoundingClientRect()
        field.style.left = `${left}px`
        field.style.top = `${bottom}px`
        field.click()
    }

    const controls = [
        {
            id: 'bold',
            label: t('bold'),
            icon: Bold,
            active: activeMarks.bold,
            toggle: () => editor.chain().focus().toggleBold().run(),
        },
        {
            id: 'italic',
            label: t('italic'),
            icon: Italic,
            active: activeMarks.italic,
            toggle: () => editor.chain().focus().toggleItalic().run(),
        },
    ] as const

    return (
        <>
            <BubbleMenu
                editor={editor}
                pluginKey="selectionFormatMenu"
                updateDelay={0}
                shouldShow={({ editor: currentEditor, state, from, to }) => (
                    currentEditor.isFocused
                    && state.selection instanceof TextSelection
                    && !state.selection.empty
                    && state.doc.textBetween(from, to, ' ').trim().length > 0
                )}
                options={{
                    placement: 'bottom',
                    offset: 9,
                    flip: { fallbackPlacements: ['top'] },
                    shift: { padding: 12 },
                    inline: true,
                }}
            >
                <div
                    data-selection-format-menu="true"
                    className="relative z-50 flex flex-col gap-1 rounded-xl border border-border/70 bg-popover/95 p-1 text-popover-foreground shadow-[0_12px_32px_-12px_rgba(0,0,0,0.5)] backdrop-blur-xl"
                    // The editor keeps its selection and focus.
                    onMouseDown={(event) => event.preventDefault()}
                >
                    <div className="flex items-center gap-0.5">
                        {controls.map((control) => {
                            const Icon = control.icon
                            return (
                                <Button
                                    key={control.id}
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    className={cn(
                                        'size-8 rounded-lg transition-colors',
                                        control.active && 'bg-foreground text-background hover:bg-foreground/90 hover:text-background'
                                    )}
                                    aria-label={control.label}
                                    aria-pressed={control.active}
                                    title={control.label}
                                    onClick={control.toggle}
                                >
                                    <Icon className="size-4" />
                                </Button>
                            )
                        })}
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className={cn('size-8 rounded-lg transition-colors', paletteOpen && 'bg-foreground/10')}
                            aria-label={colorT('label')}
                            aria-expanded={paletteOpen}
                            title={colorT('label')}
                            onClick={() => setPaletteSelection(paletteOpen ? null : activeMarks.selection)}
                        >
                            <Baseline className="size-4" style={{ color: activeMarks.color ?? undefined }} />
                        </Button>
                    </div>
                    {paletteOpen && (
                        <TextColorPalette
                            color={activeMarks.color}
                            onSelect={(color) => {
                                const chain = editor.chain().focus()
                                if (color) chain.setTextColor(color).run()
                                else chain.unsetTextColor().run()
                            }}
                            onCustom={openCustomColor}
                        />
                    )}
                </div>
            </BubbleMenu>
            <input
                ref={customColorRef}
                type="color"
                tabIndex={-1}
                aria-hidden="true"
                className="pointer-events-none fixed size-px opacity-0"
                value={activeMarks.color ?? '#e5484d'}
                onChange={(event) => editor.commands.setTextColor(event.target.value)}
            />
        </>
    )
}

export function TipTapEditor({
    content,
    onChange,
    placeholder = '开始写作...',
    termMentionMatcher = null,
    onTermMentionClick,
    extraExtensions,
    revisions,
    onEditorReady,
    onSelectionUpdate,
    showSelectionFormatMenu = false,
    typewriter,
    commandMenu,
}: TipTapEditorProps) {
    const isInitializing = useRef(true)
    const [commandMenuOpen, setCommandMenuOpen] = useState(false)
    const [commandMenuAnchor, setCommandMenuAnchor] = useState<{ top: number; left: number } | null>(null)
    const typewriterScrollRafRef = useRef<number | null>(null)
    const typewriterRef = useRef<TipTapEditorProps['typewriter']>(typewriter)

    useEffect(() => {
        typewriterRef.current = typewriter
    }, [typewriter])

    // Whether Agent edits are marked in this editor is fixed when it is made.
    const [marksRevisions] = useState(revisions !== undefined)

    const extensions = useMemo(
        () => [
            StarterKit,
            Placeholder.configure({
                placeholder,
            }),
            TextColor,
            TermMentionsExtension,
            ...(marksRevisions ? [ManuscriptRevisionsExtension] : []),
            ...(extraExtensions ?? []),
        ],
        [extraExtensions, marksRevisions, placeholder]
    )

    const editor = useEditor({
        extensions,
        content,
        parseOptions: {
            preserveWhitespace: 'full',
        },
        immediatelyRender: false, // Fix SSR hydration mismatch
        editorProps: {
            attributes: {
                class: 'max-w-none focus:outline-none min-h-[200px]',
            },
        },
        onUpdate: ({ editor }) => {
            if (!isInitializing.current) {
                onChange(editor.getHTML())
            }

            if (!isInitializing.current) scheduleTypewriterScroll(editor)
        },
        onSelectionUpdate: ({ editor }) => {
            onSelectionUpdate?.(editor)
            if (!isInitializing.current) scheduleTypewriterScroll(editor)
        },
    })

    const scheduleTypewriterScroll = useCallback(
        (currentEditor: Editor) => {
            const config = typewriterRef.current
            if (!config?.enabled) return
            if (!currentEditor.isFocused) return

            if (typewriterScrollRafRef.current !== null) {
                cancelAnimationFrame(typewriterScrollRafRef.current)
            }

            typewriterScrollRafRef.current = requestAnimationFrame(() => {
                typewriterScrollRafRef.current = null
                try {
                    const scrollContainer = currentEditor.view.dom.closest?.('.onw-editor-scrollbar') as HTMLElement | null
                    if (!scrollContainer) return

                    const selectionPos = currentEditor.state.selection.from
                    const coords = currentEditor.view.coordsAtPos(selectionPos)
                    const cursorY = (coords.top + coords.bottom) / 2

                    const containerRect = scrollContainer.getBoundingClientRect()
                    const cursorRelY = cursorY - containerRect.top
                    const targetRelY = containerRect.height / 2
                    const delta = cursorRelY - targetRelY

                    if (Math.abs(delta) < 24) return

                    const nextTop = scrollContainer.scrollTop + delta
                    scrollContainer.scrollTo({
                        top: nextTop,
                        behavior: config.smooth ? 'smooth' : 'auto',
                    })
                } catch (error) {
                    console.error('Typewriter scroll failed:', error)
                }
            })
        },
        []
    )

    useEffect(() => {
        onEditorReady?.(editor ?? null)
        return () => onEditorReady?.(null)
    }, [editor, onEditorReady])

    useEffect(() => {
        return () => {
            if (typewriterScrollRafRef.current !== null) {
                cancelAnimationFrame(typewriterScrollRafRef.current)
            }
        }
    }, [])

    // Sync content when it changes externally (Agent wrote to the chapter, or a save was merged).
    // Typing is not paused for it, and it does not enter the undo history.
    useEffect(() => {
        if (!editor || content === editor.getHTML()) return
        const nextDoc = createDocument(content, editor.schema, { preserveWhitespace: 'full' })
        const sync = createExternalContentSync(editor.state, nextDoc)
        if (sync) editor.view.dispatch(sync)
    }, [editor, content])

    // The marks call the handlers as they are at that moment, so the editor is not rebuilt when they change.
    const revisionHandlers = revisions?.handlers ?? null
    useEffect(() => {
        if (editor && marksRevisions) setManuscriptRevisionHandlers(editor, revisionHandlers)
    }, [editor, marksRevisions, revisionHandlers])

    // After the text is in step: the edits that wait for review are found in it and marked.
    const revisionEdits = revisions?.edits
    const revisionLabels = revisions?.labels
    useEffect(() => {
        if (!editor || !marksRevisions || !revisionEdits || !revisionLabels) return
        setManuscriptRevisions(editor, revisionEdits, revisionLabels)
    }, [editor, marksRevisions, revisionEdits, revisionLabels])

    // Mark initialization as done after first render
    useEffect(() => {
        if (editor) {
            const timer = setTimeout(() => {
                isInitializing.current = false
            }, 100)
            return () => clearTimeout(timer)
        }
    }, [editor])

    // Refresh mention decorations when the matcher changes (e.g., alias/color updates).
    useEffect(() => {
        if (!editor) return
        const matcher = termMentionMatcher ?? EMPTY_TERM_MENTION_MATCHER
        editor.view.dispatch(editor.state.tr.setMeta(termMentionsPluginKey, { matcher }))
    }, [editor, termMentionMatcher])

    const openCommandMenu = useCallback(() => {
        if (!commandMenu || !editor) return
        try {
            const selectionPos = editor.state.selection.from
            const coords = editor.view.coordsAtPos(selectionPos)
            setCommandMenuAnchor({ top: coords.bottom + 8, left: coords.left })
            setCommandMenuOpen(true)
        } catch (error) {
            console.error('Failed to open editor command menu:', error)
        }
    }, [commandMenu, editor])

    const handleKeyDownCapture = useCallback(
        (event: React.KeyboardEvent<HTMLDivElement>) => {
            if (!commandMenu || commandMenu.items.length === 0) return
            const target = event.target as HTMLElement | null
            if (target) {
                const tag = target.tagName
                if (
                    tag === 'INPUT' ||
                    tag === 'TEXTAREA' ||
                    tag === 'SELECT' ||
                    tag === 'BUTTON' ||
                    target.closest?.('[contenteditable="false"]')
                ) {
                    return
                }
            }

            if (commandMenuOpen) {
                if (event.key === 'Escape') {
                    event.preventDefault()
                    setCommandMenuOpen(false)
                }
                return
            }

            if (event.key !== 'Tab') return

            event.preventDefault()
            event.stopPropagation()
            openCommandMenu()
        },
        [commandMenu, commandMenuOpen, openCommandMenu]
    )

    const handleClickCapture = useCallback(
        (event: ReactMouseEvent<HTMLDivElement>) => {
            if (!onTermMentionClick) return
            if (!editor || !editor.state.selection.empty) return
            const target = event.target as HTMLElement | null
            if (!target) return
            const mentionEl = target.closest?.('[data-term-mention="true"][data-term-id]') as HTMLElement | null
            if (!mentionEl) return
            const termId = mentionEl.getAttribute('data-term-id')
            if (!termId) return
            onTermMentionClick(termId, mentionEl)
        },
        [editor, onTermMentionClick]
    )

    return (
        <div className="w-full" onClickCapture={handleClickCapture} onKeyDownCapture={handleKeyDownCapture}>
            <EditorContent editor={editor} className={cn('w-full', commandMenu && 'onw-manuscript-editor')} />
            {showSelectionFormatMenu && editor && <SelectionFormatMenu editor={editor} />}
            {commandMenu && editor && (
                <MobileEditorCommands editor={editor} items={commandMenu.items} onSelect={commandMenu.onSelect} />
            )}
            {commandMenu && (
                <EditorCommandMenu
                    open={commandMenuOpen}
                    items={commandMenu.items}
                    anchor={commandMenuAnchor}
                    onSelect={(id) => {
                        setCommandMenuOpen(false)
                        if (!editor) return
                        editor.commands.focus()
                        commandMenu.onSelect(id, editor)
                    }}
                    onClose={() => setCommandMenuOpen(false)}
                />
            )}
        </div>
    )
}
