'use client'

import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
    Bold, Check, Code2, FileCode2, Heading, Italic, Link2, Link2Off, List, ListChecks, ListOrdered, Minus, Pilcrow, Quote, SquareCode, Strikethrough, Table2,
} from 'lucide-react'
import { useTranslations } from 'next-intl'

import { EditorCommandMenu, type EditorCommandMenuItem } from '@/components/editor/editor-command-menu'
import { createExternalNoteSync } from '@/components/editor/external-content-sync'
import { EMPTY_TERM_MENTION_MATCHER, type TermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { termMentionsPluginKey } from '@/components/editor/terms/term-mentions-extension'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useStartAtTop } from '@/hooks/use-start-at-top'
import { docToMarkdown, markdownToBlocks, markdownToDoc, type DocNode } from '@/lib/markdown/doc'
import { cn } from '@/lib/utils'
import { createNoteEditorExtensions } from './extensions'
import { keepAtTop } from './keep-at-top'
import { withoutHistory } from './without-history'

type NoteEditorProps = {
    id?: string
    /** The note, as Markdown. */
    value: string
    /**
     * It is one and the same note as long as the editor is there. A value from outside is then a
     * newer version of it: only what differs is replaced, and the cursor stays where it is.
     */
    sameNote?: boolean
    /** Where the editor is handed one note after another: changes with the note, and each starts at its top. */
    noteKey?: number
    onChange: (value: string) => void
    placeholder?: string
    /**
     * Without the box: for a panel that is itself the note's frame. The toolbar is a quiet row
     * and the text lines up with the panel's own padding.
     */
    bare?: boolean
    /**
     * For a note that fills a wide pane: the text keeps to a centred column this many pixels wide,
     * while the note itself, and so its scrollbar, runs the full width of the pane.
     */
    column?: number
    /** Shown, not edited: the formatting controls are left out and the source can only be read. */
    readOnly?: boolean
    /** At the right end of the toolbar, before the source switch. */
    toolbarEnd?: ReactNode
    className?: string
    toolbarClassName?: string
    contentClassName?: string
    termMentionMatcher?: TermMentionMatcher | null
    onTermMentionClick?: (termId: string, anchorEl: HTMLElement) => void
}

type CommandId =
    | 'paragraph' | 'heading1' | 'heading2' | 'heading3'
    | 'bullet' | 'ordered' | 'task' | 'quote' | 'codeBlock' | 'divider' | 'table'
    | 'addRowBefore' | 'addRowAfter' | 'addColumnBefore' | 'addColumnAfter' | 'deleteRow' | 'deleteColumn' | 'deleteTable'

function runCommand(editor: Editor, id: CommandId) {
    const chain = editor.chain().focus()
    switch (id) {
        case 'paragraph': return chain.setParagraph().run()
        case 'heading1': return chain.toggleHeading({ level: 1 }).run()
        case 'heading2': return chain.toggleHeading({ level: 2 }).run()
        case 'heading3': return chain.toggleHeading({ level: 3 }).run()
        case 'bullet': return chain.toggleBulletList().run()
        case 'ordered': return chain.toggleOrderedList().run()
        case 'task': return chain.toggleTaskList().run()
        case 'quote': return chain.toggleBlockquote().run()
        case 'codeBlock': return chain.toggleCodeBlock().run()
        case 'divider': return chain.setHorizontalRule().run()
        case 'table': return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        case 'addRowBefore': return chain.addRowBefore().run()
        case 'addRowAfter': return chain.addRowAfter().run()
        case 'addColumnBefore': return chain.addColumnBefore().run()
        case 'addColumnAfter': return chain.addColumnAfter().run()
        case 'deleteRow': return chain.deleteRow().run()
        case 'deleteColumn': return chain.deleteColumn().run()
        case 'deleteTable': return chain.deleteTable().run()
    }
}

/** Marks for the selected text, shown at the selection. */
function FormatMenu({ editor }: { editor: Editor }) {
    const t = useTranslations('editor.markdownToolbar')
    const [linkDraft, setLinkDraft] = useState<string | null>(null)
    const active = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            strike: current.isActive('strike'),
            code: current.isActive('code'),
            link: current.isActive('link'),
        }),
    })

    const applyLink = () => {
        const href = (linkDraft ?? '').trim()
        if (href) editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
        else editor.chain().focus().extendMarkRange('link').unsetLink().run()
        setLinkDraft(null)
    }

    const marks = [
        { id: 'bold', icon: Bold, active: active.bold, run: () => editor.chain().focus().toggleBold().run() },
        { id: 'italic', icon: Italic, active: active.italic, run: () => editor.chain().focus().toggleItalic().run() },
        { id: 'strike', icon: Strikethrough, active: active.strike, run: () => editor.chain().focus().toggleStrike().run() },
        { id: 'code', icon: Code2, active: active.code, run: () => editor.chain().focus().toggleCode().run() },
    ] as const

    return (
        <BubbleMenu
            editor={editor}
            pluginKey="noteFormatMenu"
            updateDelay={0}
            shouldShow={({ editor: current, element, state, from, to }) => (
                (current.isFocused || element.contains(document.activeElement))
                && state.selection instanceof TextSelection
                && !state.selection.empty
                && !current.isActive('codeBlock')
                && state.doc.textBetween(from, to, ' ').trim().length > 0
            )}
            options={{ placement: 'top', offset: 8, flip: { fallbackPlacements: ['bottom'] }, shift: { padding: 8 }, inline: true }}
        >
            <div className="relative z-[70] flex items-center gap-0.5 rounded-xl border border-border/70 bg-popover/95 p-1 text-popover-foreground shadow-[0_12px_32px_-12px_rgba(0,0,0,0.5)] backdrop-blur-xl">
                {linkDraft === null ? (
                    <>
                        {marks.map((mark) => {
                            const Icon = mark.icon
                            return (
                                <Button
                                    key={mark.id}
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    className={cn('size-8 rounded-lg', mark.active && 'bg-foreground text-background hover:bg-foreground/90 hover:text-background')}
                                    aria-label={t(mark.id)}
                                    aria-pressed={mark.active}
                                    title={t(mark.id)}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={mark.run}
                                >
                                    <Icon className="size-4" />
                                </Button>
                            )
                        })}
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className={cn('size-8 rounded-lg', active.link && 'bg-foreground text-background hover:bg-foreground/90 hover:text-background')}
                            aria-label={t('link')}
                            aria-pressed={active.link}
                            title={t('link')}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => setLinkDraft(String(editor.getAttributes('link').href ?? ''))}
                        >
                            <Link2 className="size-4" />
                        </Button>
                    </>
                ) : (
                    <>
                        <input
                            autoFocus
                            value={linkDraft}
                            placeholder={t('linkPlaceholder')}
                            aria-label={t('link')}
                            className="h-8 w-56 rounded-lg bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
                            onChange={(event) => setLinkDraft(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    applyLink()
                                } else if (event.key === 'Escape') {
                                    event.preventDefault()
                                    setLinkDraft(null)
                                    editor.commands.focus()
                                }
                            }}
                        />
                        <Button type="button" variant="ghost" size="icon-sm" className="size-8 rounded-lg" aria-label={t('applyLink')} title={t('applyLink')} onClick={applyLink}>
                            <Check className="size-4" />
                        </Button>
                        {active.link && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="size-8 rounded-lg"
                                aria-label={t('removeLink')}
                                title={t('removeLink')}
                                onClick={() => {
                                    editor.chain().focus().extendMarkRange('link').unsetLink().run()
                                    setLinkDraft(null)
                                }}
                            >
                                <Link2Off className="size-4" />
                            </Button>
                        )}
                    </>
                )}
            </div>
        </BubbleMenu>
    )
}

function ToolbarButton({ label, active = false, onClick, children, className }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
    return (
        <Button
            type="button"
            variant={active ? 'secondary' : 'ghost'}
            size="icon-sm"
            className={cn('h-8 w-8 shrink-0', className)}
            title={label}
            aria-label={label}
            aria-pressed={active}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onClick}
        >
            {children}
        </Button>
    )
}

// A note with a `column`. Its toolbar, text and source each run the full width, keep room for the
// scrollbar whether or not they scroll, and hold what is in them 1.5rem inside the column's edges
// (1rem on a phone).
const COLUMN_STRIP = 'onw-editor-scrollbar [scrollbar-gutter:stable]'
const COLUMN_TEXT = 'px-[max(1.5rem,calc((100%_-_var(--onw-note-column))_/_2_+_1.5rem))] pb-16 max-md:px-4'
// A toolbar button's icon sits half a rem inside the button, so the row starts that much further out.
// A phone's buttons are larger and stand side by side, to fit across the screen.
const COLUMN_TOOLBAR = 'px-[max(1rem,calc((100%_-_var(--onw-note-column))_/_2_+_1rem))] max-md:gap-0 max-md:px-1'
// The source is a text area that scrolls itself: its padding is measured across the scrollbar's
// room as well, so that room is taken off first.
const COLUMN_SOURCE = 'px-[max(1.5rem,calc((100%_-_var(--onw-scrollbar-size)_-_var(--onw-note-column))_/_2_+_1.5rem))] pb-16 max-md:px-4'

/**
 * The editor for notes kept as Markdown (snippets, outlines, term descriptions). What is typed
 * shows formatted right away; the Markdown itself can be edited in source mode. A note is only
 * rewritten once its content really changes, so opening one never alters what is stored.
 */
export function NoteEditor({
    id,
    value,
    sameNote = false,
    noteKey,
    onChange,
    placeholder = '',
    bare = false,
    column,
    readOnly = false,
    toolbarEnd,
    className,
    toolbarClassName,
    contentClassName,
    termMentionMatcher = null,
    onTermMentionClick,
}: NoteEditorProps) {
    const t = useTranslations('editor.markdownToolbar')
    const [sourceMode, setSourceMode] = useState(false)
    const [commandMenuAnchor, setCommandMenuAnchor] = useState<{ top: number; left: number } | null>(null)
    const textBoxRef = useStartAtTop<HTMLDivElement>(noteKey, sourceMode)
    const sourceRef = useStartAtTop<HTMLTextAreaElement>(noteKey)
    const editorRef = useRef<Editor | null>(null)
    /** The Markdown the editor's document stands for. */
    const documentValueRef = useRef(value)
    /** The note that Markdown is from. */
    const documentNoteKeyRef = useRef(noteKey)
    /** How the loaded document is written before any edit; while the document still reads like this, nothing is saved. */
    const untouchedMarkdownRef = useRef<string | null>(null)
    const onChangeRef = useRef(onChange)
    useEffect(() => {
        onChangeRef.current = onChange
    }, [onChange])

    const extensions = useMemo(() => createNoteEditorExtensions(placeholder), [placeholder])
    const editorAttributes = useMemo(
        () => ({
            ...(id ? { id } : {}),
            class: cn(
                'onw-md onw-note-editor min-w-0 py-2 focus:outline-none',
                column ? cn(COLUMN_TEXT, 'text-[15px]') : cn('text-sm', bare ? 'px-5 max-md:px-4' : 'px-3'),
                readOnly && 'text-foreground/80'
            ),
        }),
        [bare, column, id, readOnly]
    )

    const editor = useEditor({
        extensions,
        content: markdownToDoc(value),
        editable: !readOnly,
        immediatelyRender: false,
        autofocus: false,
        editorProps: {
            attributes: editorAttributes,
            // Plain text on the clipboard is Markdown: paste it as what it describes.
            handlePaste: (view, event) => {
                const current = editorRef.current
                const clipboard = event.clipboardData
                if (!current || !clipboard || clipboard.getData('text/html')) return false
                if (view.state.selection.$from.parent.type.spec.code) return false
                const blocks = markdownToBlocks(clipboard.getData('text/plain'))
                if (blocks.length === 0) return false
                event.preventDefault()
                const inline = blocks.length === 1 && blocks[0].type === 'paragraph'
                current.chain().focus().insertContent(inline ? blocks[0].content ?? [] : blocks).run()
                return true
            },
            // Copying several blocks gives Markdown; copying inside one line gives the text as it reads.
            clipboardTextSerializer: (slice) => {
                const nodes = slice.content.toJSON() as DocNode[] | null
                if (!nodes || nodes.length === 0) return ''
                const inlineOnly = nodes.every((node) => node.type === 'text' || node.type === 'hardBreak' || node.type === 'image')
                if (inlineOnly || (nodes.length === 1 && nodes[0].type === 'paragraph')) return slice.content.textBetween(0, slice.content.size, '\n', '\n')
                return docToMarkdown({ type: 'doc', content: nodes })
            },
        },
        onCreate: ({ editor: created }) => {
            untouchedMarkdownRef.current = docToMarkdown(created.getJSON() as DocNode)
        },
        onUpdate: ({ editor: updated }) => {
            const next = docToMarkdown(updated.getJSON() as DocNode)
            if (next === documentValueRef.current || next === untouchedMarkdownRef.current) return
            untouchedMarkdownRef.current = null
            documentValueRef.current = next
            onChangeRef.current(next)
        },
    })

    useEffect(() => {
        editorRef.current = editor
    }, [editor])

    useEffect(() => {
        if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly, false)
    }, [editor, readOnly])

    // `undoable`: whether Undo may take the load back. If not, it ends there as well.
    const loadIntoEditor = useCallback((markdown: string, undoable: boolean) => {
        if (!editor) return
        const doc = markdownToDoc(markdown)
        keepAtTop(editor.view.dom, () => {
            if (sameNote) {
                editor.view.dispatch(createExternalNoteSync(editor.state, editor.schema.nodeFromJSON(doc)).setMeta('addToHistory', undoable))
                return
            }
            editor.commands.setContent(doc, { emitUpdate: false })
            if (!undoable) editor.view.updateState(withoutHistory(editor.state))
        })
        documentValueRef.current = markdown
        untouchedMarkdownRef.current = docToMarkdown(editor.getJSON() as DocNode)
    }, [editor, sameNote])

    // A value that did not come from this editor (another note, a restored revision, an Agent edit) replaces the document.
    // Undo does not reach back past it: what was there before may be another note's text.
    useEffect(() => {
        if (!editor) return
        // Another note goes in at once, in the source view as well: the way back from there can be
        // undone, and Undo would bring up the note before.
        if (documentNoteKeyRef.current !== noteKey) {
            documentNoteKeyRef.current = noteKey
            loadIntoEditor(value, false)
            return
        }
        if (sourceMode || value === documentValueRef.current) return
        // The same note spelled another way, such as a saved file that came back ending in a
        // newline: there is nothing to load, and the caret and the undo history stay as they are.
        if (docToMarkdown(markdownToDoc(value)) === docToMarkdown(editor.getJSON() as DocNode)) {
            documentValueRef.current = value
            return
        }
        loadIntoEditor(value, false)
    }, [editor, loadIntoEditor, noteKey, sourceMode, value])

    useEffect(() => {
        if (!editor) return
        editor.view.dispatch(editor.state.tr.setMeta(termMentionsPluginKey, { matcher: termMentionMatcher ?? EMPTY_TERM_MENTION_MATCHER }))
    }, [editor, termMentionMatcher])

    const toolbar = useEditorState({
        editor,
        selector: ({ editor: current }) => (current ? {
            focused: current.isFocused,
            heading: current.isActive('heading'),
            bullet: current.isActive('bulletList'),
            ordered: current.isActive('orderedList'),
            task: current.isActive('taskList'),
            quote: current.isActive('blockquote'),
            table: current.isActive('table'),
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
        } : null),
    })

    // A button shows as pressed only while the note is being edited: a note that was just opened
    // has its selection somewhere too, and that says nothing about what the author is doing.
    const pressed = toolbar?.focused ? toolbar : null

    const commandItems = useMemo<EditorCommandMenuItem[]>(() => {
        const section = t('insertSection')
        const item = (itemId: CommandId, title: string, icon: React.ReactNode): EditorCommandMenuItem => ({ id: itemId, section, title, icon })
        return [
            item('heading1', t('heading1'), <Heading className="size-4" />),
            item('heading2', t('heading2'), <Heading className="size-4" />),
            item('heading3', t('heading3'), <Heading className="size-4" />),
            item('bullet', t('bullet'), <List className="size-4" />),
            item('ordered', t('ordered'), <ListOrdered className="size-4" />),
            item('task', t('task'), <ListChecks className="size-4" />),
            item('quote', t('quote'), <Quote className="size-4" />),
            item('table', t('table'), <Table2 className="size-4" />),
            item('codeBlock', t('codeBlock'), <SquareCode className="size-4" />),
            item('divider', t('divider'), <Minus className="size-4" />),
        ]
    }, [t])

    // `/` on an empty line opens the list of blocks; anywhere else it is just a slash.
    const handleKeyDownCapture = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!editor || readOnly || sourceMode || commandMenuAnchor) return
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
        if (!(event.target as HTMLElement).closest('.ProseMirror')) return
        const { selection } = editor.state
        const parent = selection.$from.parent
        if (!selection.empty || parent.type.name !== 'paragraph' || parent.content.size > 0) return
        event.preventDefault()
        event.stopPropagation()
        const coords = editor.view.coordsAtPos(selection.from)
        setCommandMenuAnchor({ top: coords.bottom + 8, left: coords.left })
    }, [commandMenuAnchor, editor, readOnly, sourceMode])

    const handleClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
        if (!onTermMentionClick || !editor || !editor.state.selection.empty) return
        const mention = (event.target as HTMLElement).closest<HTMLElement>('[data-term-mention="true"][data-term-id]')
        const termId = mention?.getAttribute('data-term-id')
        if (mention && termId) onTermMentionClick(termId, mention)
    }, [editor, onTermMentionClick])

    const toggleSourceMode = () => {
        // Back from the source: the document is rebuilt from whatever the Markdown now says.
        if (sourceMode) loadIntoEditor(value, true)
        setSourceMode((current) => !current)
    }

    const frame = cn('flex flex-col', !bare && 'rounded-md border bg-background')
    const frameStyle = column ? ({ '--onw-note-column': `${column}px` } as CSSProperties) : undefined

    if (!editor) {
        return (
            <div className={cn(frame, className)} style={frameStyle}>
                <div className={cn('h-11', !bare && 'border-b')} />
                <div className="min-h-56 px-3 py-2" />
            </div>
        )
    }

    const run = (commandId: CommandId) => runCommand(editor, commandId)

    return (
        <div className={cn(frame, className)} style={frameStyle} onClickCapture={handleClickCapture} onKeyDownCapture={handleKeyDownCapture}>
            {/* The outer box is what keeps the scrollbar's room, so the row's padding is measured inside it, as the text's is. */}
            <div className={cn('shrink-0', column && cn(COLUMN_STRIP, 'overflow-hidden'), toolbarClassName)}>
                <div
                    className={cn(
                        'flex items-center gap-0.5 overflow-x-auto py-1.5',
                        bare ? 'text-muted-foreground' : 'border-b px-2',
                        bare && (column ? COLUMN_TOOLBAR : 'px-3 max-md:px-2')
                    )}
                    role="toolbar"
                >
                    {!sourceMode && !readOnly && (
                        <>
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button type="button" variant={pressed?.heading ? 'secondary' : 'ghost'} size="icon-sm" className="h-8 w-8 shrink-0" title={t('heading')} aria-label={t('heading')}>
                                        <Heading className="h-4 w-4" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" data-note-editor-menu="true">
                                    <DropdownMenuItem onSelect={() => run('paragraph')}><Pilcrow className="h-4 w-4" />{t('paragraph')}</DropdownMenuItem>
                                    <DropdownMenuItem onSelect={() => run('heading1')} className="text-lg font-semibold">{t('heading1')}</DropdownMenuItem>
                                    <DropdownMenuItem onSelect={() => run('heading2')} className="text-base font-semibold">{t('heading2')}</DropdownMenuItem>
                                    <DropdownMenuItem onSelect={() => run('heading3')} className="font-semibold">{t('heading3')}</DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                            {/* On a phone there is no selection menu worth relying on, so the two common marks sit here. */}
                            <ToolbarButton label={t('bold')} active={pressed?.bold} onClick={() => editor.chain().focus().toggleBold().run()} className="md:hidden"><Bold className="h-4 w-4" /></ToolbarButton>
                            <ToolbarButton label={t('italic')} active={pressed?.italic} onClick={() => editor.chain().focus().toggleItalic().run()} className="md:hidden"><Italic className="h-4 w-4" /></ToolbarButton>
                            <ToolbarButton label={t('bullet')} active={pressed?.bullet} onClick={() => run('bullet')}><List className="h-4 w-4" /></ToolbarButton>
                            <ToolbarButton label={t('ordered')} active={pressed?.ordered} onClick={() => run('ordered')}><ListOrdered className="h-4 w-4" /></ToolbarButton>
                            <ToolbarButton label={t('task')} active={pressed?.task} onClick={() => run('task')}><ListChecks className="h-4 w-4" /></ToolbarButton>
                            <ToolbarButton label={t('quote')} active={pressed?.quote} onClick={() => run('quote')}><Quote className="h-4 w-4" /></ToolbarButton>
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button type="button" variant={pressed?.table ? 'secondary' : 'ghost'} size="icon-sm" className="h-8 w-8 shrink-0" title={t('table')} aria-label={t('table')}>
                                        <Table2 className="h-4 w-4" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" data-note-editor-menu="true">
                                    <DropdownMenuItem onSelect={() => run('table')}>{t('insertTable')}</DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('addRowBefore')}>{t('addRowBefore')}</DropdownMenuItem>
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('addRowAfter')}>{t('addRowAfter')}</DropdownMenuItem>
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('addColumnBefore')}>{t('addColumnBefore')}</DropdownMenuItem>
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('addColumnAfter')}>{t('addColumnAfter')}</DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('deleteRow')}>{t('deleteRow')}</DropdownMenuItem>
                                    <DropdownMenuItem disabled={!toolbar?.table} onSelect={() => run('deleteColumn')}>{t('deleteColumn')}</DropdownMenuItem>
                                    <DropdownMenuItem disabled={!toolbar?.table} variant="destructive" onSelect={() => run('deleteTable')}>{t('deleteTable')}</DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </>
                    )}
                    <div className={cn('ml-auto flex shrink-0 items-center gap-2 pl-2', column && 'max-md:pl-0')}>
                        {toolbarEnd}
                        <ToolbarButton label={t('sourceMode')} active={sourceMode} onClick={toggleSourceMode}><FileCode2 className="h-4 w-4" /></ToolbarButton>
                    </div>
                </div>
            </div>

            {sourceMode && (
                <textarea
                    ref={sourceRef}
                    value={value}
                    readOnly={readOnly}
                    spellCheck={false}
                    aria-label={t('sourceMode')}
                    className={cn(
                        'min-h-56 w-full min-w-0 flex-1 resize-none bg-transparent py-2 font-mono text-[13px] leading-6 outline-none',
                        column ? cn(COLUMN_STRIP, COLUMN_SOURCE) : bare ? 'px-5 max-md:px-4' : 'px-3',
                        readOnly && 'text-foreground/80',
                        contentClassName
                    )}
                    onChange={(event) => {
                        documentValueRef.current = event.target.value
                        untouchedMarkdownRef.current = null
                        onChange(event.target.value)
                    }}
                />
            )}
            <EditorContent ref={textBoxRef} editor={editor} className={cn('min-h-0 w-full min-w-0 flex-1 overflow-auto', column && cn(COLUMN_STRIP, 'overscroll-contain'), contentClassName, sourceMode && 'hidden')} />
            {!sourceMode && !readOnly && <FormatMenu editor={editor} />}
            <EditorCommandMenu
                open={commandMenuAnchor !== null}
                items={commandItems}
                anchor={commandMenuAnchor}
                onSelect={(commandId) => {
                    setCommandMenuAnchor(null)
                    run(commandId as CommandId)
                }}
                onClose={() => {
                    setCommandMenuAnchor(null)
                    editor.commands.focus()
                }}
            />
        </div>
    )
}
