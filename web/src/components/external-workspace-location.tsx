'use client'

import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowUp, ChevronRight, Folder, FolderInput, House, Loader2, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError, externalWorkspaceApi } from '@/lib/api'
import type { WorkspaceLocation, WorkspacePathProblem } from '@/lib/external-workspace'
import { cn } from '@/lib/utils'

/** Says what went wrong with a workspace. */
export function useWorkspaceError() {
    const t = useTranslations('externalWorkspace')
    const tCommon = useTranslations('common')
    return useCallback((reason: unknown) => {
        const { blockedPath, pathProblem, folder } = (reason instanceof ApiError ? reason.data ?? {} : {}) as { blockedPath?: string; pathProblem?: WorkspacePathProblem; folder?: string }
        if (blockedPath) return t('blocked', { path: blockedPath })
        if (pathProblem) return t(`location.problem.${pathProblem}`, { folder: folder ?? '' })
        return t('failed', { message: reason instanceof Error ? reason.message : tCommon('operationFailed') })
    }, [t, tCommon])
}

/** Focuses the dialog itself when it opens, not its close button, which would show a ring. */
export function focusDialog(event: Event) {
    event.preventDefault()
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
}

/** A path whose last part stands out. It breaks after a separator, and one click selects all of it. */
export function FolderPath({ path }: { path: string }) {
    const parts = path.split(/(?<=[/\\])/)
    return (
        <code className="block min-w-0 text-[13px] leading-5 break-keep wrap-anywhere text-muted-foreground select-all">
            {parts.map((part, index) => (
                <Fragment key={index}>
                    {index === parts.length - 1 ? <span className="font-medium text-foreground">{part}</span> : part}
                    <wbr />
                </Fragment>
            ))}
        </code>
    )
}

type LocationProps = {
    novelId: string
    /** Whether there is a folder that would be moved. */
    moving: boolean
    onClose: () => void
    onChoose: (location: WorkspaceLocation) => void
}

/** Where a workspace goes: the author walks through the folders of the machine ONW runs on, which the browser may not be on. */
export function WorkspaceLocationDialog({ open, ...props }: LocationProps & { open: boolean }) {
    const t = useTranslations('externalWorkspace.location')
    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) props.onClose() }}>
            <DialogContent className="grid-cols-1 content-start gap-5 sm:max-w-lg" onOpenAutoFocus={focusDialog}>
                <DialogHeader className="pr-8 text-left">
                    <DialogTitle>{t('title')}</DialogTitle>
                    <DialogDescription>{t(props.moving ? 'describeMove' : 'describeNew')}</DialogDescription>
                </DialogHeader>
                <FolderBrowser {...props} />
            </DialogContent>
        </Dialog>
    )
}

function FolderBrowser({ novelId, moving, onClose, onChoose }: LocationProps) {
    const t = useTranslations('externalWorkspace.location')
    const tCommon = useTranslations('common')
    const describeError = useWorkspaceError()
    const [location, setLocation] = useState<WorkspaceLocation | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const listRef = useRef<HTMLUListElement>(null)
    /** Counts the folders asked for: an answer that comes after a later question is left aside. */
    const asked = useRef(0)

    const load = useCallback((at?: string) => {
        const turn = ++asked.current
        externalWorkspaceApi.locate(novelId, at).then((next) => {
            if (turn !== asked.current) return
            setLocation(next)
            setLoading(false)
            if (listRef.current) listRef.current.scrollTop = 0
        }, (reason) => {
            if (turn !== asked.current) return
            setError(describeError(reason))
            setLoading(false)
        })
    }, [describeError, novelId])

    useEffect(() => {
        load()
        return () => { asked.current += 1 }
    }, [load])

    const go = (event: MouseEvent, at: string) => {
        // One click opens a folder. The second of a double click would open whatever is under the pointer by then.
        if (event.detail > 1) return
        setLoading(true)
        setError(null)
        load(at)
    }

    if (!location) {
        return error
            ? <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>
            : <Loader2 role="status" aria-label={tCommon('loading')} className="h-4 w-4 animate-spin text-muted-foreground" />
    }

    const { parent, home, folders } = location
    const isHere = location.target === null && location.problem === 'here'
    const problem = error ?? (location.target === null && location.problem ? t(`problem.${location.problem}`, { folder: location.folder }) : null)

    return (
        <>
            <div className="min-w-0 overflow-hidden rounded-xl border">
                <div className="flex items-center gap-1 border-b bg-muted/40 px-2 py-1.5">
                    <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10" title={t('up')} aria-label={t('up')} disabled={parent === null} onClick={(event) => go(event, parent ?? '')}>
                        <ArrowUp />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10" title={t('home')} aria-label={t('home')} onClick={(event) => go(event, home)}>
                        <House />
                    </Button>
                    <div className="min-w-0 flex-1 px-1.5" aria-live="polite"><FolderPath path={location.path || t('computer')} /></div>
                    {loading && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
                </div>
                <ul ref={listRef} className="h-64 overflow-y-auto p-1.5" aria-label={t('folders')}>
                    {folders.length === 0 && <li className="px-2.5 py-2 text-sm text-muted-foreground">{t('empty')}</li>}
                    {folders.map((folder) => (
                        <li key={folder.path}>
                            <button
                                type="button"
                                className="group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent max-md:py-2.5"
                                onClick={(event) => go(event, folder.path)}
                            >
                                <Folder className="size-4 shrink-0 fill-muted-foreground/20 text-muted-foreground" />
                                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                                <ChevronRight className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 max-md:opacity-100" />
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
            {/* As high as two lines, so that the buttons stay where they are. */}
            <p
                role="status"
                className={cn('flex min-h-10 gap-2 text-[13px] leading-5 wrap-anywhere', problem && (error || !isHere) ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}
            >
                {problem && (error || !isHere) ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> : <FolderInput aria-hidden className="mt-0.5 size-4 shrink-0" />}
                <span className="min-w-0">{problem ?? (location.target !== null && t(location.found ? 'found' : moving ? 'targetMove' : 'targetNew', { path: location.target }))}</span>
            </p>
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>{tCommon('cancel')}</Button>
                <Button type="button" disabled={loading || error !== null || location.target === null} onClick={() => onChoose(location)}>
                    {t(moving ? 'move' : 'choose')}
                </Button>
            </DialogFooter>
        </>
    )
}
