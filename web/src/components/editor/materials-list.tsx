'use client'

import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { FileText, MoreHorizontal, Pencil, StickyNote, Trash2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PANEL_HOVER } from '@/components/editor/panel-list'
import { materialReadPercent, materialWordsValues } from '@/components/editor/materials-list-facts'
import { MATERIAL_NOTE_MAX_LENGTH, type MaterialListItem } from '@/lib/materials'
import { cn } from '@/lib/utils'

type Field = 'name' | 'note'

interface MaterialListHandlers {
    onOpen: (material: MaterialListItem) => void
    /** Called with the name trimmed, only when it is not empty and has changed. */
    onRename: (material: MaterialListItem, name: string) => void
    /** Called with the note trimmed, only when it has changed; an emptied note comes as ''. */
    onNoteChange: (material: MaterialListItem, note: string) => void
    onDelete: (material: MaterialListItem) => void
}

/** A novel's materials, one row each, and after them a word on how to add more and use them. */
export function MaterialList({ materials, ...handlers }: { materials: MaterialListItem[] } & MaterialListHandlers) {
    const t = useTranslations('editor.infoPanel.materials')
    return (
        <>
            <ul className="divide-y divide-border/70">
                {materials.map((material) => (
                    <MaterialListRow key={material.id} material={material} {...handlers} />
                ))}
            </ul>
            {/* The whole tab takes dropped files: this box only says so. */}
            <div className="mt-3 rounded-lg border border-dashed px-4 py-3 text-center">
                <p className="text-xs leading-5 text-muted-foreground [@media(pointer:coarse)]:hidden">{t('hint.drop')}</p>
                <p className="text-[11px] leading-5 text-muted-foreground/70">{t('hint.mention')}</p>
            </div>
        </>
    )
}

function MaterialListRow({
    material,
    onOpen,
    onRename,
    onNoteChange,
    onDelete,
}: { material: MaterialListItem } & MaterialListHandlers) {
    const t = useTranslations('editor.infoPanel.materials')
    const locale = useLocale()
    const factsId = useId()

    const [editing, setEditing] = useState<Field | null>(null)
    const [draft, setDraft] = useState('')
    // Enter and the blur that follows when the field goes away would both save; only the first may.
    const editingRef = useRef<Field | null>(null)
    // An edit picked from the menu starts once the menu has closed: the menu hands the focus back
    // on its way out, which would blur a field opened earlier and end the edit at once.
    const menuChoiceRef = useRef<Field | null>(null)
    // Set when Enter or Escape ends an edit, so the keyboard carries on from the line it edited.
    const refocusRef = useRef<Field | null>(null)
    const nameRef = useRef<HTMLButtonElement>(null)
    const noteRef = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        if (editing !== null || refocusRef.current === null) return
        const target = refocusRef.current === 'name' ? nameRef.current : noteRef.current
        refocusRef.current = null
        target?.focus()
    }, [editing])

    const startEditing = (field: Field) => {
        editingRef.current = field
        setEditing(field)
        setDraft(field === 'name' ? material.name : material.note)
    }

    const finishEditing = (save: boolean) => {
        const field = editingRef.current
        if (field === null) return
        editingRef.current = null
        setEditing(null)
        if (!save) return
        const value = draft.trim()
        if (field === 'name') {
            if (value !== '' && value !== material.name) onRename(material, value)
        } else if (value !== material.note) {
            onNoteChange(material, value)
        }
    }

    const handleEditorKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing) return
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        refocusRef.current = editingRef.current
        finishEditing(event.key === 'Enter')
    }

    const renderEditor = (field: Field) => (
        <Input
            autoFocus
            value={draft}
            maxLength={field === 'note' ? MATERIAL_NOTE_MAX_LENGTH : undefined}
            placeholder={field === 'note' ? t('note.placeholder') : undefined}
            aria-label={t(field === 'name' ? 'rename' : 'note.label')}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => finishEditing(true)}
            onKeyDown={handleEditorKeyDown}
            // The margins keep the row as tall as it was and the text where the line's text was.
            className={cn(
                'col-start-2 -my-0.5 -ml-2 block h-6 w-[calc(100%+0.5rem)] px-2 py-0',
                field === 'name' ? 'row-start-1 text-sm font-medium' : 'row-start-2 text-[13px] md:text-[13px]'
            )}
        />
    )

    const readPercent = materialReadPercent(material.readOffset, material.charCount)
    const facts = [
        t('facts.words', materialWordsValues(material.wordCount, locale)),
        material.chapterCount > 0
            ? t('facts.chapters', { count: material.chapterCount })
            : t('facts.pages', { count: material.pageCount }),
        readPercent === null ? t('facts.unread') : t('facts.read', { percent: readPercent }),
    ]

    return (
        <li
            className={cn(
                'relative isolate grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 px-2 py-2.5 transition-colors has-[[data-state=open]]:bg-foreground/[0.04]',
                editing === null && PANEL_HOVER
            )}
        >
            <span className="col-start-1 row-start-1 flex h-5 items-center">
                <FileText className="h-4 w-4 text-muted-foreground" />
            </span>
            {editing === 'name' ? (
                renderEditor('name')
            ) : (
                // Out of an edit this button is stretched over the whole row, so a click anywhere
                // the note and the menu are not opens the material. During one, such a click
                // only ends the edit.
                <button
                    ref={nameRef}
                    type="button"
                    title={material.name || undefined}
                    aria-describedby={factsId}
                    className={cn(
                        'col-start-2 row-start-1 block w-full cursor-pointer truncate text-left text-sm font-medium leading-5 outline-none',
                        editing === null
                            ? 'after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring/50'
                            : 'rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50'
                    )}
                    onClick={() => onOpen(material)}
                >
                    {material.name || t('untitled')}
                </button>
            )}
            {editing === 'note' ? (
                renderEditor('note')
            ) : (
                <button
                    ref={noteRef}
                    type="button"
                    title={material.note || undefined}
                    className={cn(
                        'relative z-10 col-start-2 col-end-4 row-start-2 block w-fit max-w-full cursor-text truncate rounded-sm text-left text-[13px] leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                        material.note
                            ? 'text-muted-foreground hover:text-foreground'
                            : 'text-muted-foreground/60 hover:text-muted-foreground'
                    )}
                    onClick={() => startEditing('note')}
                >
                    {material.note || t('note.add')}
                </button>
            )}
            <div id={factsId} className="col-start-2 col-end-4 row-start-3 text-xs leading-5 tabular-nums text-muted-foreground">
                {facts.map((fact, index) => (
                    // The facts wrap only between each other, and a separator stays with the fact before it.
                    <Fragment key={index}>
                        {index > 0 && '\u00a0· '}
                        <span className="whitespace-nowrap">{fact}</span>
                    </Fragment>
                ))}
            </div>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    {/* Level with the name; the margins keep the first line as tall as the name's. */}
                    <button
                        type="button"
                        title={t('more')}
                        aria-label={t('more')}
                        className="relative z-10 col-start-3 row-start-1 -my-1 -mr-1 flex h-7 w-7 items-center justify-center self-start rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.08] data-[state=open]:text-foreground max-md:-my-2 max-md:h-9 max-md:w-9"
                    >
                        <MoreHorizontal className="h-4 w-4" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                    align="end"
                    collisionPadding={8}
                    onCloseAutoFocus={(event) => {
                        const field = menuChoiceRef.current
                        if (field === null) return
                        menuChoiceRef.current = null
                        // The field about to open takes the focus, not the menu's button.
                        event.preventDefault()
                        startEditing(field)
                    }}
                >
                    <DropdownMenuItem
                        className="max-md:min-h-11"
                        onSelect={() => {
                            menuChoiceRef.current = 'name'
                        }}
                    >
                        <Pencil />
                        {t('rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        className="max-md:min-h-11"
                        onSelect={() => {
                            menuChoiceRef.current = 'note'
                        }}
                    >
                        <StickyNote />
                        {t(material.note ? 'note.edit' : 'note.add')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        variant="destructive"
                        className="max-md:min-h-11"
                        onSelect={() => onDelete(material)}
                    >
                        <Trash2 />
                        {t('delete')}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </li>
    )
}
