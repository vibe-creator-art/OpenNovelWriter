'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import { BookOpen, Check, ChevronDown, Copy, Ellipsis, FileText, FolderInput, FolderOpen, Loader2, RefreshCw, Sparkles, Trash2 } from 'lucide-react'

import { ClientIcon, ClientSteps, WORKSPACE_CLIENTS } from '@/components/external-workspace-clients'
import { focusDialog, FolderPath, useWorkspaceError, WorkspaceLocationDialog } from '@/components/external-workspace-location'
import { NovelCover } from '@/components/novel-cover'
import { SettingsSkeleton } from '@/components/settings/settings-shell'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { externalWorkspaceApi, type Novel } from '@/lib/api'
import type { ExternalWorkspaceState, ExternalWorkspaceStatus, WorkspaceLocation } from '@/lib/external-workspace'
import { cn } from '@/lib/utils'

type NovelRef = Pick<Novel, 'id' | 'title' | 'category' | 'coverImage' | 'coverCrop'>

/** Copies text. A page that is served over plain http from another machine has no clipboard; there the copy event carries the text. */
async function copyText(text: string) {
    if (navigator.clipboard) return navigator.clipboard.writeText(text)
    const put = (event: ClipboardEvent) => {
        event.clipboardData?.setData('text/plain', text)
        event.preventDefault()
    }
    document.addEventListener('copy', put)
    const copied = document.execCommand('copy')
    document.removeEventListener('copy', put)
    if (!copied) throw new Error('The browser did not copy the text.')
}

function CopyPathButton({ path, onFailure }: { path: string; onFailure: () => void }) {
    const t = useTranslations('externalWorkspace')
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => setCopied(false), 1500)
        return () => window.clearTimeout(timer)
    }, [copied])
    return (
        <Button type="button" size="sm" className="max-md:h-10" onClick={() => void copyText(path).then(() => setCopied(true), onFailure)}>
            {copied ? <Check /> : <Copy />}
            {copied ? t('copied') : t('copy')}
        </Button>
    )
}

function FolderCard({ label, path, action, children }: { label: string; path: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={label} className="flex min-w-0 gap-3 rounded-xl border bg-muted/40 p-4">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
                <FolderOpen className="size-5" />
            </span>
            <div className="min-w-0 flex-1 space-y-3">
                <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                        <h3 className="mb-1 text-xs leading-4 text-muted-foreground">{label}</h3>
                        <FolderPath path={path} />
                    </div>
                    {action}
                </div>
                <div className="flex flex-wrap items-center gap-2">{children}</div>
            </div>
        </section>
    )
}

/** How the three belong together, for an author who has no workspace yet. */
function WorkspaceMap() {
    const t = useTranslations('externalWorkspace.intro')
    const tile = 'flex size-16 items-center justify-center rounded-2xl border bg-background shadow-xs'
    const line = <span aria-hidden className="mt-8 h-px flex-1 border-t border-dashed border-foreground/25" />
    const node = (label: string, content: ReactNode) => (
        <div className="flex w-20 flex-col items-center gap-2 text-center text-xs text-muted-foreground sm:w-24">
            {content}
            {label}
        </div>
    )
    return (
        <div className="flex justify-center rounded-xl border bg-muted/40 px-2 py-6">
            {node(t('clients'), (
                <div className={cn(tile, 'grid grid-cols-2 place-items-center gap-2 p-3')}>
                    {WORKSPACE_CLIENTS.map((client) => <ClientIcon key={client.id} client={client} />)}
                </div>
            ))}
            {line}
            {node(t('folder'), <div className={tile}><FolderOpen aria-hidden className="size-6" /></div>)}
            {line}
            {node(t('novel'), <div className={tile}><BookOpen aria-hidden className="size-6" /></div>)}
        </div>
    )
}

const formatSize = (bytes: number) =>
    bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** The folder in which an agent outside ONW (Claude Code, ChatGPT, Grok Build, Antigravity) works on this novel: make it, move it, take it away. */
export function ExternalWorkspaceDialog({ novel, open, onOpenChange }: { novel: NovelRef; open: boolean; onOpenChange: (open: boolean) => void }) {
    const t = useTranslations('externalWorkspace')
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="grid-cols-1 content-start gap-5 md:max-h-[85vh] sm:max-w-xl" onOpenAutoFocus={focusDialog}>
                <DialogHeader className="flex-row items-center gap-3.5 pr-8 text-left">
                    <NovelCover category={novel.category} coverImage={novel.coverImage} coverCrop={novel.coverCrop} className="w-10 shrink-0 rounded-md shadow-sm [&_svg]:w-2/5" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                        <DialogTitle className="leading-snug text-balance">{t('title', { novel: novel.title })}</DialogTitle>
                        <DialogDescription>{t('description')}</DialogDescription>
                    </div>
                </DialogHeader>
                <Workspace novel={novel} />
            </DialogContent>
        </Dialog>
    )
}

const ROW = 'flex min-h-12 items-center gap-2.5 px-4 py-2.5'

/** Which of the author's skills the workspace has; the names, and why some are left out, open below. */
function Skills({ workspace: { skills, skippedSkills } }: { workspace: ExternalWorkspaceStatus }) {
    const t = useTranslations('externalWorkspace.skills')
    const format = useFormatter()
    const heading = (
        <>
            <Sparkles aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <h3 className="shrink-0 text-sm font-medium">{t('title')}</h3>
        </>
    )
    if (skills.length + skippedSkills.length === 0) {
        return (
            <div className={ROW}>
                {heading}
                <p className="min-w-0 text-xs leading-5 text-muted-foreground">{t('none')}</p>
            </div>
        )
    }

    const reasons = new Map<string, string[]>()
    for (const { name, tools } of skippedSkills) {
        const reason = format.list(tools)
        reasons.set(reason, [...reasons.get(reason) ?? [], name])
    }
    const chips = (names: string[], className?: string) => (
        <ul className="flex flex-wrap gap-1.5">
            {names.map((name) => <li key={name} className={cn('max-w-full rounded-md bg-muted px-2 py-1 text-xs leading-4 wrap-anywhere', className)}>{name}</li>)}
        </ul>
    )
    return (
        <details className="group">
            <summary className={cn(ROW, 'cursor-pointer list-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden')}>
                {heading}
                <span className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
                    {[t('included', { count: skills.length }), skippedSkills.length > 0 && t('skippedCount', { count: skippedSkills.length })].filter(Boolean).join(' · ')}
                </span>
                <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-4 px-4 pt-1 pb-4">
                {skills.length > 0 && chips(skills)}
                {[...reasons].map(([tools, names]) => (
                    <div key={tools} className="space-y-1.5">
                        <p className="text-xs leading-5 wrap-anywhere text-muted-foreground">
                            <span className="font-medium text-foreground">{t('skipped')}</span>
                            {' · '}
                            {tools ? t('closedTools', { tools }) : t('needsPanel')}
                        </p>
                        {chips(names, 'border border-dashed bg-transparent text-muted-foreground')}
                    </div>
                ))}
                <p className="text-xs leading-5 text-muted-foreground">{t('follows')}</p>
            </div>
        </details>
    )
}

type Job = 'load' | 'make' | 'move' | 'remove' | 'clean'

/** Mounted while the dialog is open, so it asks for the state of the workspace each time. */
function Workspace({ novel }: { novel: NovelRef }) {
    const t = useTranslations('externalWorkspace')
    const tCommon = useTranslations('common')
    const locale = useLocale()
    const [workspace, setWorkspace] = useState<ExternalWorkspaceState | null>(null)
    /** Where the author wants a workspace that is not made yet; until they choose, it goes to the place ONW suggests. */
    const [chosen, setChosen] = useState<WorkspaceLocation | null>(null)
    const [choosing, setChoosing] = useState(false)
    const [job, setJob] = useState<Job | null>('load')
    const describeError = useWorkspaceError()
    const [error, setError] = useState<string | null>(null)
    const [remade, setRemade] = useState(false)
    const [confirming, setConfirming] = useState<'remove' | 'clean' | null>(null)

    useEffect(() => {
        let closed = false
        externalWorkspaceApi.get(novel.id)
            .then((state) => { if (!closed) setWorkspace(state) }, (reason) => { if (!closed) setError(describeError(reason)) })
            .finally(() => { if (!closed) setJob(null) })
        return () => { closed = true }
    }, [novel.id, describeError])

    const run = async (name: Job, work: () => Promise<ExternalWorkspaceState>) => {
        setJob(name)
        setError(null)
        setRemade(false)
        try {
            setWorkspace(await work())
            setChosen(null)
            setRemade(name === 'make' && workspace?.made === true)
        } catch (reason) {
            setError(describeError(reason))
        } finally {
            setJob(null)
        }
    }

    const errorNote = error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm break-words text-red-600 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {error}
        </p>
    )

    if (job === 'load') return <SettingsSkeleton label={tCommon('loading')} blocks={['h-32', 'h-56']} />

    const locationDialog = (
        <WorkspaceLocationDialog
            novelId={novel.id}
            moving={workspace?.made === true && !workspace.missing}
            open={choosing}
            onClose={() => setChoosing(false)}
            onChoose={(location) => {
                setChoosing(false)
                if (workspace?.made) void run('move', () => externalWorkspaceApi.move(novel.id, location.path))
                else setChosen(location)
            }}
        />
    )
    const chooseButton = (variant: 'default' | 'outline') => (
        <Button type="button" variant={variant} size="sm" className="max-md:h-10" disabled={job !== null} onClick={() => setChoosing(true)}>
            {job === 'move' ? <Loader2 className="animate-spin" /> : <FolderInput />}
            {job === 'move' ? t('folder.moving') : t('folder.choose')}
        </Button>
    )

    if (!workspace) return errorNote

    if (!workspace.made) {
        return (
            <>
                <WorkspaceMap />
                <div className="space-y-1 text-sm leading-6">
                    <p>{t('intro.text')}</p>
                    <p className="text-muted-foreground">{t('intro.machine')}</p>
                </div>
                <FolderCard label={t('folder.location')} path={chosen?.target ?? workspace.path}>
                    {chooseButton('outline')}
                </FolderCard>
                {errorNote}
                <DialogFooter>
                    <Button onClick={() => run('make', () => externalWorkspaceApi.make(novel.id, chosen?.path))} disabled={job !== null}>
                        {job === 'make' && <Loader2 className="animate-spin" />}
                        {job === 'make' ? t('creating') : tCommon('create')}
                    </Button>
                </DialogFooter>
                {locationDialog}
            </>
        )
    }

    const warnings = [workspace.missing && t('missing'), workspace.rulesTooLong && t('rulesTooLong')].filter(Boolean)
    const { oldDrafts } = workspace
    const remaking = job === 'make' || job === 'remove'

    return (
        <>
            {warnings.map((warning) => (
                <p key={String(warning)} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                    {warning}
                </p>
            ))}

            <FolderCard
                label={t('intro.folder')}
                path={workspace.path}
                action={(
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button type="button" variant="ghost" size="icon-sm" className="-mt-1 -mr-1 max-md:size-10" aria-label={t('folder.more')} title={t('folder.more')} disabled={job !== null}>
                                {remaking ? <Loader2 className="animate-spin" /> : <Ellipsis />}
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
                            <DropdownMenuItem className="items-start" onSelect={() => void run('make', () => externalWorkspaceApi.make(novel.id))}>
                                <RefreshCw className="mt-0.5" />
                                <span className="min-w-0">
                                    {t('remake.action')}
                                    <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{t('remake.hint')}</span>
                                </span>
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" className="max-md:min-h-11" onSelect={() => setConfirming('remove')}>
                                <Trash2 />
                                {t('remove.action')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            >
                {!workspace.missing && <CopyPathButton path={workspace.path} onFailure={() => setError(t('copyFailed'))} />}
                {chooseButton(workspace.missing ? 'default' : 'outline')}
                {remade && (
                    <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Check aria-hidden className="size-3.5" />
                        {t('remake.done')}
                    </span>
                )}
            </FolderCard>

            {errorNote}

            {!workspace.missing && <ClientSteps />}

            <div className="min-w-0 divide-y rounded-xl border">
                <Skills workspace={workspace} />
                <div className={ROW}>
                    <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <h3 className="shrink-0 text-sm font-medium">{t('drafts.title')}</h3>
                    <p className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
                        {workspace.draftBytes === 0 && oldDrafts.length === 0 ? t('drafts.empty') : (
                            [t('drafts.size', { size: formatSize(workspace.draftBytes) }), oldDrafts.length > 0 && t('drafts.old', { count: oldDrafts.length })].filter(Boolean).join(' · ')
                        )}
                    </p>
                    {oldDrafts.length > 0 && (
                        <Button variant="outline" size="sm" className="-my-1.5 max-md:h-10" disabled={job !== null} onClick={() => setConfirming('clean')}>
                            {job === 'clean' && <Loader2 className="animate-spin" />}
                            {t('drafts.clean')}
                        </Button>
                    )}
                </div>
            </div>

            {locationDialog}

            <AlertDialog open={confirming !== null} onOpenChange={(next) => { if (!next) setConfirming(null) }}>
                {confirming === 'clean' ? (
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t('drafts.confirmTitle', { count: oldDrafts.length })}</AlertDialogTitle>
                            <AlertDialogDescription>{t('drafts.confirmDescription')}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <ul className="max-h-60 space-y-1 overflow-y-auto rounded-md border px-3 py-2 text-sm">
                            {oldDrafts.map((draft) => (
                                <li key={draft.name} className="flex justify-between gap-3">
                                    <span className="min-w-0 truncate" title={draft.name}>{draft.name}</span>
                                    <span className="shrink-0 text-muted-foreground">
                                        {new Date(draft.modifiedAt).toLocaleDateString(locale)} · {formatSize(draft.bytes)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                            <AlertDialogAction
                                className={buttonVariants({ variant: 'destructive' })}
                                onClick={() => run('clean', () => externalWorkspaceApi.deleteDrafts(novel.id, oldDrafts.map((draft) => draft.name)))}
                            >
                                {tCommon('delete')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                ) : (
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t('remove.confirmTitle')}</AlertDialogTitle>
                            <AlertDialogDescription>{t('remove.confirmDescription')}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                            <AlertDialogAction
                                className={buttonVariants({ variant: 'destructive' })}
                                onClick={() => run('remove', () => externalWorkspaceApi.remove(novel.id))}
                            >
                                {tCommon('delete')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                )}
            </AlertDialog>
        </>
    )
}
