'use client'

import { useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'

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
import { Button } from '@/components/ui/button'
import { LibraryNotice, LibrarySection, LibrarySectionEmpty } from '@/components/editor/library/library-frame'

type LibraryPreset = {
    id: string
    name: string
    description?: string | null
    /** After the name: the version, how much the preset holds. */
    meta: string
}

/**
 * The official presets a library can clone from, folded away at the foot of its list. Cloning one
 * whose names are already taken asks first, in a dialog this section owns.
 */
export function LibraryPresetSection({
    title,
    description,
    presets,
    loading,
    error,
    cloningId,
    cloningAll,
    labels,
    onClone,
    onCloneAll,
    overwrite,
}: {
    title: string
    description: string
    presets: LibraryPreset[]
    loading: boolean
    error: string | null
    cloningId: string | null
    cloningAll: boolean
    labels: { loading: string; empty: string; clone: string; cloneAll: string }
    onClone: (presetId: string) => void
    onCloneAll: () => void
    overwrite: {
        open: boolean
        names: string[]
        title: string
        description: string
        confirm: string
        confirming: string
        cancel: string
        onOpenChange: (open: boolean) => void
        onConfirm: () => void
    }
}) {
    const [expanded, setExpanded] = useState(false)

    if (!loading && !error && presets.length === 0) return null

    return (
        <>
            <LibrarySection
                icon={Sparkles}
                label={title}
                count={loading ? undefined : presets.length}
                expanded={expanded}
                onToggle={() => setExpanded((current) => !current)}
            >
                <p className="px-2 pb-1 text-xs leading-5 text-muted-foreground">{description}</p>

                {error && (
                    <LibraryNotice tone="danger" className="mx-2 mb-1 text-xs">
                        {error}
                    </LibraryNotice>
                )}

                {loading ? (
                    <LibrarySectionEmpty>{labels.loading}</LibrarySectionEmpty>
                ) : presets.length === 0 ? (
                    <LibrarySectionEmpty>{labels.empty}</LibrarySectionEmpty>
                ) : (
                    <>
                        <div className="px-2 pb-1">
                            <Button
                                variant="outline"
                                size="sm"
                                className="h-7 w-full gap-1.5 text-xs max-md:h-10"
                                onClick={onCloneAll}
                                disabled={cloningAll || cloningId !== null}
                            >
                                {cloningAll ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                                {labels.cloneAll}
                            </Button>
                        </div>
                        {presets.map((preset) => {
                            const presetDescription = preset.description?.trim()
                            return (
                                <div key={preset.id} className="flex items-center gap-2 rounded-md px-2 py-1.5">
                                    <div className="min-w-0 flex-1" title={presetDescription || undefined}>
                                        <div className="flex h-5 items-center gap-1.5">
                                            <span className="truncate text-sm">{preset.name}</span>
                                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground/70">{preset.meta}</span>
                                        </div>
                                        {presetDescription && (
                                            <div className="truncate text-xs leading-5 text-muted-foreground">{presetDescription}</div>
                                        )}
                                    </div>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground max-md:h-10 max-md:px-3"
                                        onClick={() => onClone(preset.id)}
                                        disabled={cloningId === preset.id}
                                    >
                                        {cloningId === preset.id && <Loader2 className="size-3 animate-spin" />}
                                        {labels.clone}
                                    </Button>
                                </div>
                            )
                        })}
                    </>
                )}
            </LibrarySection>

            <AlertDialog open={overwrite.open} onOpenChange={overwrite.onOpenChange}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{overwrite.title}</AlertDialogTitle>
                        <AlertDialogDescription>{overwrite.description}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                        {overwrite.names.join(', ')}
                    </div>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={cloningId !== null}>{overwrite.cancel}</AlertDialogCancel>
                        <AlertDialogAction disabled={cloningId !== null} onClick={overwrite.onConfirm}>
                            {cloningId !== null ? overwrite.confirming : overwrite.confirm}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
