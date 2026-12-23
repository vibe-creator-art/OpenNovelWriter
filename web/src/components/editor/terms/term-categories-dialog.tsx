'use client'

import { useState, type KeyboardEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { TermIconPicker } from '@/components/editor/terms/term-icon-picker'
import { useCommitOnUnmount } from '@/components/editor/terms/use-commit-on-unmount'
import type { CustomCategoryIcon, CustomTermCategory, TermCategoryId } from '@/components/editor/terms/types'

const NEW_CATEGORY_ICON: CustomCategoryIcon = { type: 'lucide', name: 'shapes' }

export type CategoryNameError = 'reserved' | 'taken'

type TermCategoriesDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    categories: CustomTermCategory[]
    entryCounts: ReadonlyMap<TermCategoryId, number>
    /** Both take a trimmed name and say why they refuse it; null when it is done. */
    onAdd: (label: string, icon: CustomCategoryIcon) => CategoryNameError | null
    onRename: (id: string, label: string) => CategoryNameError | null
    onIconChange: (id: string, icon: CustomCategoryIcon) => void
    onDelete: (id: string) => void
}

/** The author's own term categories: make one, change its name or icon, delete one with no terms. */
export function TermCategoriesDialog({ open, onOpenChange, categories, entryCounts, onAdd, onRename, onIconChange, onDelete }: TermCategoriesDialogProps) {
    const t = useTranslations('editor.terms')
    const tCommon = useTranslations('common')
    const [name, setName] = useState('')
    const [icon, setIcon] = useState(NEW_CATEGORY_ICON)
    const [nameError, setNameError] = useState<CategoryNameError | null>(null)
    const [renaming, setRenaming] = useState<{ id: string; name: string; error: CategoryNameError | null } | null>(null)

    const errorText = (error: CategoryNameError) =>
        t(error === 'reserved' ? 'customCategories.reservedNameHint' : 'customCategories.alreadyExists')
    const onEnter = (run: () => void) => (event: KeyboardEvent) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) run()
    }

    const add = () => {
        const label = name.trim()
        if (!label) return
        const error = onAdd(label, icon)
        setNameError(error)
        if (error) return
        setName('')
        setIcon(NEW_CATEGORY_ICON)
    }
    const commitRename = () => {
        if (!renaming) return
        const label = renaming.name.trim()
        const error = label ? onRename(renaming.id, label) : null
        // Closing the dialog may have ended the rename already: an error must not bring it back.
        setRenaming((current) => (current && error ? { ...current, error } : null))
    }
    useCommitOnUnmount(commitRename)

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                onOpenChange(next)
                if (next) return
                commitRename()
                setNameError(null)
                setRenaming(null)
            }}
        >
            <DialogContent
                className="content-start"
                onEscapeKeyDown={(event) => {
                    if (!renaming) return
                    event.preventDefault()
                    setRenaming(null)
                }}
            >
                <DialogHeader>
                    <DialogTitle>{t('customCategories.title')}</DialogTitle>
                </DialogHeader>

                <div className="min-w-0 space-y-4">
                    <div className="flex gap-2">
                        <TermIconPicker icon={icon} onPick={setIcon} />
                        <Input
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                                setNameError(null)
                            }}
                            placeholder={t('customCategories.namePlaceholder')}
                            aria-label={t('customCategories.namePlaceholder')}
                            onKeyDown={onEnter(add)}
                        />
                        <Button onClick={add}>{tCommon('create')}</Button>
                    </div>
                    {nameError && <div className="text-sm text-destructive">{errorText(nameError)}</div>}

                    {categories.length === 0 ? (
                        <div className="text-sm text-muted-foreground">{t('customCategories.empty')}</div>
                    ) : (
                        <div className="space-y-2">
                            {categories.map((category) => {
                                const count = entryCounts.get(category.id) ?? 0
                                const editing = renaming?.id === category.id ? renaming : null
                                return (
                                    <div key={category.id} className="rounded-md border px-3 py-2">
                                        <div className="flex items-center gap-2">
                                            <TermIconPicker icon={category.icon} onPick={(next) => onIconChange(category.id, next)} />
                                            {editing ? (
                                                <Input
                                                    autoFocus
                                                    value={editing.name}
                                                    onChange={(event) => setRenaming({ ...editing, name: event.target.value, error: null })}
                                                    aria-label={t('customCategories.rename')}
                                                    onFocus={(event) => event.target.select()}
                                                    // Once the click that took the focus has put it somewhere: the dialog
                                                    // pulls it back when the focused field goes away before that.
                                                    onBlur={() => window.setTimeout(commitRename)}
                                                    onKeyDown={onEnter(commitRename)}
                                                />
                                            ) : (
                                                <>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="truncate font-medium">{category.label}</div>
                                                        <div className="text-xs text-muted-foreground">{t('entryCount', { count })}</div>
                                                    </div>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        className="shrink-0 text-muted-foreground"
                                                        title={t('customCategories.rename')}
                                                        aria-label={t('customCategories.rename')}
                                                        onClick={() => setRenaming({ id: category.id, name: category.label, error: null })}
                                                    >
                                                        <Pencil />
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        className="shrink-0 text-muted-foreground"
                                                        disabled={count > 0}
                                                        title={t(count > 0 ? 'customCategories.cannotDeleteNonEmpty' : 'customCategories.delete')}
                                                        aria-label={t('customCategories.delete')}
                                                        onClick={() => onDelete(category.id)}
                                                    >
                                                        <Trash2 />
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                        {editing?.error && <div className="mt-2 text-xs text-destructive">{errorText(editing.error)}</div>}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
