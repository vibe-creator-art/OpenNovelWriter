'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { BrushCleaning, Check, Loader2, type LucideIcon } from 'lucide-react'

import { libraryCleanupApi } from '@/lib/api'
import { LIBRARY_CLEANUP_REASONS, type LibraryCleanupReason, type LibraryKind } from '@/lib/library-cleanup'
import { cn } from '@/lib/utils'
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { LibraryChip, LibraryMark, LibraryNotice, type LibraryTone } from '@/components/editor/library/library-frame'
import { PANEL_HOVER } from '@/components/editor/panel-list'

/** What else deleting an item changes: it is the agent in use, a default prompt, a component a prompt that stays reads. */
type LibraryCleanupNote = 'inUse' | 'default' | 'included'

/** One item the clean-up would delete, as its library lists it. */
export type LibraryCleanupEntry = {
    id: string
    name: string
    reason: LibraryCleanupReason
    icon: LucideIcon
    tone?: LibraryTone
    /** Under the name: one line about the item. */
    detail?: string | null
    note?: LibraryCleanupNote
}

type Listing = {
    entries: LibraryCleanupEntry[]
    keptCount: number
}

/**
 * The clean-up of a library, at the foot of its list: a row that says how much there is to clear,
 * and the dialog it opens. The dialog lists everything that is not a clone of a current official
 * preset, ticked; what stays ticked is deleted on confirm.
 */
export function LibraryCleanup({ kind, entries, keptCount, onBeforeOpen, onCleaned }: {
    kind: LibraryKind
    /** What the clean-up would delete now. */
    entries: LibraryCleanupEntry[]
    /** How many items of the library stay whatever is ticked. */
    keptCount: number
    /** Runs before the list is shown: a library that holds unsaved edits saves them here, since a save can change an item's id. */
    onBeforeOpen?: () => unknown
    onCleaned: (deletedIds: string[]) => void
}) {
    const t = useTranslations('libraryCleanup')
    const [open, setOpen] = useState(false)
    const [keptIds, setKeptIds] = useState<ReadonlySet<string>>(new Set())
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // What the dialog showed when it was confirmed. It goes on showing that while it fades out,
    // instead of the library as it is after the clean-up.
    const [confirmed, setConfirmed] = useState<Listing | null>(null)

    const shown = confirmed ?? { entries, keptCount }
    const total = shown.entries.length
    const selected = shown.entries.filter((entry) => !keptIds.has(entry.id))
    const groups = LIBRARY_CLEANUP_REASONS
        .map((reason) => ({ reason, entries: shown.entries.filter((entry) => entry.reason === reason) }))
        .filter((group) => group.entries.length > 0)
    const hasLegacy = entries.some((entry) => entry.reason === 'legacy')

    const handleOpen = async () => {
        setKeptIds(new Set())
        setError(null)
        setConfirmed(null)
        try {
            await onBeforeOpen?.()
        } catch {
            // The library reports its own save errors; the list is still worth showing.
        }
        setOpen(true)
    }

    const handleToggle = (id: string, checked: boolean) => {
        setKeptIds((current) => {
            const next = new Set(current)
            if (checked) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const handleConfirm = async () => {
        const ids = selected.map((entry) => entry.id)
        if (ids.length === 0) return
        setBusy(true)
        setError(null)
        try {
            const { deletedIds } = await libraryCleanupApi.run(kind, ids)
            const missed = ids.length - deletedIds.length
            if (missed > 0) {
                // What could not be deleted is still in the library, so it is still in the list.
                onCleaned(deletedIds)
                setError(t('partial', { count: missed }))
                return
            }
            setConfirmed({ entries, keptCount })
            onCleaned(deletedIds)
            setOpen(false)
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : t('failed'))
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            <button
                type="button"
                title={t('rowHint', { count: entries.length })}
                className={cn(
                    'flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-10',
                    PANEL_HOVER
                )}
                onClick={() => void handleOpen()}
            >
                {/* Where the sections above have their chevron, so the marks line up. */}
                <span className="w-3.5 shrink-0" />
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <LibraryMark icon={BrushCleaning} />
                    <span className="truncate">{t('action')}</span>
                </span>
                {entries.length > 0 && (
                    <span
                        className={cn(
                            'shrink-0 font-normal tabular-nums',
                            hasLegacy
                                ? 'rounded-full bg-ss-episodes/14 px-1.5 leading-[18px] text-ss-episodes-text'
                                : 'text-muted-foreground/70'
                        )}
                    >
                        {entries.length}
                    </span>
                )}
            </button>

            <AlertDialog
                open={open}
                onOpenChange={(next) => {
                    if (!busy) setOpen(next)
                }}
            >
                {total === 0 ? (
                    <AlertDialogContent className="sm:max-w-sm">
                        <AlertDialogHeader className="items-center sm:text-center">
                            <span
                                aria-hidden
                                className="mb-1 flex h-10 w-10 items-center justify-center rounded-full bg-ss-starts/12 text-ss-starts"
                            >
                                <Check className="h-5 w-5" />
                            </span>
                            <AlertDialogTitle>{t('empty.title')}</AlertDialogTitle>
                            <AlertDialogDescription>
                                {shown.keptCount > 0 ? t('empty.description', { kind }) : t('empty.none')}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        {error && (
                            <LibraryNotice tone="danger" className="text-xs">
                                {error}
                            </LibraryNotice>
                        )}
                        <AlertDialogFooter className="sm:justify-center">
                            <AlertDialogCancel>{t('done')}</AlertDialogCancel>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                ) : (
                    <AlertDialogContent className="sm:max-w-[520px]">
                        <AlertDialogHeader>
                            <AlertDialogTitle className="flex items-center gap-2.5">
                                <span
                                    aria-hidden
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive"
                                >
                                    <BrushCleaning className="h-4 w-4" />
                                </span>
                                {t('title', { kind })}
                            </AlertDialogTitle>
                            <AlertDialogDescription>{t('description', { kind })}</AlertDialogDescription>
                        </AlertDialogHeader>

                        <div className="min-w-0 overflow-hidden rounded-lg border">
                            <label className="flex h-9 cursor-pointer items-center gap-2.5 border-b bg-muted/40 px-3 text-xs font-medium max-md:h-10">
                                <Checkbox
                                    checked={selected.length === total}
                                    indeterminate={selected.length > 0}
                                    disabled={busy}
                                    onCheckedChange={(checked) =>
                                        setKeptIds(checked ? new Set() : new Set(shown.entries.map((entry) => entry.id)))
                                    }
                                />
                                <span className="min-w-0 flex-1 truncate">{t('selectAll')}</span>
                                <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                                    {t('selected', { selected: selected.length, total })}
                                </span>
                            </label>

                            <div className="onw-editor-scrollbar max-h-[min(44vh,340px)] overflow-y-auto overscroll-contain px-1 pb-1">
                                {groups.map((group) => (
                                    <section key={group.reason}>
                                        <div className="sticky top-0 z-10 bg-background px-2 pb-1 pt-2.5">
                                            <div className="flex items-center gap-1.5 text-xs font-medium">
                                                <span
                                                    aria-hidden
                                                    className={cn(
                                                        'h-1.5 w-1.5 rounded-full',
                                                        group.reason === 'legacy' ? 'bg-ss-episodes' : 'bg-muted-foreground/50'
                                                    )}
                                                />
                                                {t(`groups.${group.reason}.title`)}
                                                <span className="font-normal tabular-nums text-muted-foreground/70">
                                                    {group.entries.length}
                                                </span>
                                            </div>
                                            <p className="text-xs leading-5 text-muted-foreground">
                                                {t(`groups.${group.reason}.hint`)}
                                            </p>
                                        </div>
                                        {group.entries.map((entry) => {
                                            const checked = !keptIds.has(entry.id)
                                            return (
                                                <label
                                                    key={entry.id}
                                                    className={cn(
                                                        'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors max-md:min-h-10',
                                                        PANEL_HOVER
                                                    )}
                                                >
                                                    <Checkbox
                                                        checked={checked}
                                                        disabled={busy}
                                                        onCheckedChange={(next) => handleToggle(entry.id, next)}
                                                    />
                                                    <span className={cn('flex min-w-0 flex-1 items-center gap-2', !checked && 'opacity-55')}>
                                                        <LibraryMark icon={entry.icon} tone={entry.tone} />
                                                        <span className="min-w-0 flex-1">
                                                            {/* What is about to be deleted is named in full. */}
                                                            <span className="block truncate text-sm leading-5 max-md:whitespace-normal max-md:break-words">{entry.name}</span>
                                                            {entry.detail && (
                                                                <span className="block truncate text-xs leading-5 text-muted-foreground">
                                                                    {entry.detail}
                                                                </span>
                                                            )}
                                                        </span>
                                                    </span>
                                                    {entry.note && (
                                                        <LibraryChip tone="amber" className="h-[18px] px-1.5 text-[11px]">
                                                            {t(`notes.${entry.note}`)}
                                                        </LibraryChip>
                                                    )}
                                                </label>
                                            )
                                        })}
                                    </section>
                                ))}
                            </div>
                        </div>

                        {error ? (
                            <LibraryNotice tone="danger" className="text-xs">
                                {error}
                            </LibraryNotice>
                        ) : shown.keptCount > 0 ? (
                            <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
                                <Check className="mt-[3px] h-3.5 w-3.5 shrink-0 text-ss-starts" />
                                {t('kept', { count: shown.keptCount })}
                            </p>
                        ) : (
                            <LibraryNotice tone="warning" className="text-xs">
                                {t('keptNone')}
                            </LibraryNotice>
                        )}

                        <AlertDialogFooter>
                            <AlertDialogCancel disabled={busy}>{t('cancel')}</AlertDialogCancel>
                            <Button
                                variant="destructive"
                                disabled={busy || selected.length === 0}
                                onClick={() => void handleConfirm()}
                            >
                                {busy && <Loader2 className="animate-spin" />}
                                {busy ? t('confirming') : t('confirm', { count: selected.length })}
                            </Button>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                )}
            </AlertDialog>
        </>
    )
}
