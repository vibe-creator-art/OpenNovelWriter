'use client'

import { useMemo, useState } from 'react'
import { Check, Layers, Loader2, Plus, X } from 'lucide-react'

import type { ModelSet } from '@/lib/api'
import { modelRefKey, type ModelOption, type ModelRef } from '@/lib/model-refs'
import { cn } from '@/lib/utils'
import { ModelChecklist } from '@/components/ai/model-checklist'
import { ModelIcon } from '@/components/ai/model-icon'
import { useModelLabel } from '@/components/ai/use-model-label'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { LIBRARY_MENU, LibraryChip, LibraryEmptyBox, LibraryNotice } from '@/components/editor/library/library-frame'
import type { PromptTranslateFn } from '@/components/editor/prompts/middle-panel-prompts-shared'
import { SettingGroup, SettingSection } from '@/components/settings/settings-shell'

/** ready: offered by pickers. hidden: switched off in its connection. unavailable: not among the options at all. */
type BoundModelStatus = 'ready' | 'hidden' | 'unavailable'

export type PromptModelBindingsProps = {
    t: PromptTranslateFn
    modelRefs: readonly ModelRef[]
    modelSetIds: readonly string[]
    /** Every model of the ready connections, hidden ones flagged; null until the first load. */
    modelOptions: readonly ModelOption[] | null
    modelSets: readonly ModelSet[]
    modelOptionsLoading: boolean
    modelSetsLoading: boolean
    modelOptionsError: string | null
    modelSetsError: string | null
    onAttachModelRefs: (refs: ModelRef[]) => void
    onDetachModelRefs: (refs: ModelRef[]) => void
    onSetPrimaryModelRef: (ref: ModelRef) => void
    onAttachModelSet: (setId: string) => void
    onDetachModelSet: (setId: string) => void
}

/** The models and model sets a prompt is bound to, on the prompt editor's General tab. */
export function PromptModelBindings({
    t,
    modelRefs,
    modelSetIds,
    modelOptions,
    modelSets,
    modelOptionsLoading,
    modelSetsLoading,
    modelOptionsError,
    modelSetsError,
    onAttachModelRefs,
    onDetachModelRefs,
    onSetPrimaryModelRef,
    onAttachModelSet,
    onDetachModelSet,
}: PromptModelBindingsProps) {
    const modelLabel = useModelLabel()
    const [pickerOpen, setPickerOpen] = useState(false)

    const optionByKey = useMemo(() => new Map((modelOptions ?? []).map((option) => [option.key, option])), [modelOptions])
    const boundKeys = useMemo(() => modelRefs.map(modelRefKey), [modelRefs])
    const boundModels = useMemo(() => {
        const models = modelRefs.map((ref) => {
            const key = modelRefKey(ref)
            const option = optionByKey.get(key) ?? null
            const status: BoundModelStatus = modelOptions === null || option?.shown
                ? 'ready'
                : option ? 'hidden' : 'unavailable'
            return { ref, key, option, status }
        })
        // Pickers skip hidden and unavailable models, so the first ready one is what runs.
        const primaryIndex = models.findIndex((model) => model.status === 'ready')
        return models.map((model, index) => ({ ...model, isPrimary: index === primaryIndex }))
    }, [modelOptions, modelRefs, optionByKey])

    const availableModelSets = useMemo(
        () => modelSets.filter((setItem) => !modelSetIds.includes(setItem.id)),
        [modelSetIds, modelSets]
    )
    const attachedModelSets = useMemo(
        () => modelSetIds.map((setId) => modelSets.find((setItem) => setItem.id === setId) ?? { id: setId, name: setId, members: [] }),
        [modelSetIds, modelSets]
    )

    const handleChecklistChange = (nextKeys: string[]) => {
        const bound = new Set(boundKeys)
        const next = new Set(nextKeys)
        const added = nextKeys.flatMap((key) => {
            const option = bound.has(key) ? null : optionByKey.get(key)
            return option ? [{ connectionId: option.connectionId, modelId: option.modelId }] : []
        })
        const removed = modelRefs.filter((ref) => !next.has(modelRefKey(ref)))
        if (removed.length > 0) onDetachModelRefs(removed)
        if (added.length > 0) onAttachModelRefs(added)
    }

    return (
        <div className="space-y-8">
            <SettingSection
                title={t('general.models.title')}
                description={t('general.models.hint')}
                action={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5"
                        disabled={modelOptions === null}
                        onClick={() => setPickerOpen(true)}
                    >
                        <Plus className="h-4 w-4" />
                        {t('general.models.add')}
                    </Button>
                }
            >
                {modelOptionsError && <LibraryNotice tone="danger">{modelOptionsError}</LibraryNotice>}

                {modelOptionsLoading && (
                    <div role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {t('general.models.loading')}
                    </div>
                )}

                {boundModels.length === 0 ? (
                    <LibraryEmptyBox>{t('general.models.empty')}</LibraryEmptyBox>
                ) : (
                    <SettingGroup>
                        {boundModels.map(({ ref, key, option, status, isPrimary }) => {
                            const label = option ? modelLabel(option) : ref.modelId
                            return (
                                <div key={key} className="group/model flex min-h-11 items-center gap-2 py-1.5 pl-3 pr-1.5">
                                    <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', status !== 'ready' && 'opacity-60')}>
                                        <ModelIcon
                                            modelId={ref.modelId}
                                            providerType={option?.providerType}
                                            label={option?.name}
                                            className="h-5 w-5"
                                        />
                                        <div className="truncate text-sm max-md:whitespace-normal max-md:[overflow-wrap:anywhere]" title={label}>
                                            {label}
                                        </div>
                                    </div>
                                    {status === 'hidden' && (
                                        <LibraryChip title={t('general.models.hiddenHint')}>{t('general.models.hidden')}</LibraryChip>
                                    )}
                                    {status === 'unavailable' && (
                                        <LibraryChip title={t('general.models.unavailableHint')}>{t('general.models.unavailable')}</LibraryChip>
                                    )}
                                    {status === 'ready' && (isPrimary ? (
                                        <LibraryChip tone="indigo">
                                            <Check />
                                            {t('general.models.primary')}
                                        </LibraryChip>
                                    ) : (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            // Out of the way until the row is pointed at; always there for the keyboard and for touch.
                                            className="h-7 px-2 text-xs text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/model:opacity-100 [@media(hover:none)]:opacity-100"
                                            onClick={() => onSetPrimaryModelRef(ref)}
                                        >
                                            {t('general.models.setPrimary')}
                                        </Button>
                                    ))}
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 shrink-0 text-muted-foreground"
                                        onClick={() => onDetachModelRefs([ref])}
                                        aria-label={t('general.models.detach')}
                                        title={t('general.models.detach')}
                                    >
                                        <X className="h-4 w-4" />
                                    </Button>
                                </div>
                            )
                        })}
                    </SettingGroup>
                )}
            </SettingSection>

            <SettingSection
                title={t('general.models.setsTitle')}
                description={t('general.models.setsHint')}
                action={
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1.5"
                                disabled={modelSetsLoading || availableModelSets.length === 0}
                            >
                                <Plus className="h-4 w-4" />
                                {t('general.models.attachSet')}
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className={cn('min-w-[260px]', LIBRARY_MENU)}>
                            {availableModelSets.map((setItem) => (
                                <DropdownMenuItem key={setItem.id} onClick={() => onAttachModelSet(setItem.id)}>
                                    <Layers />
                                    <span className="min-w-0 flex-1 truncate">{setItem.name}</span>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                        {t('general.models.setMemberCount', { count: setItem.members.length })}
                                    </span>
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                }
            >
                {modelSetsError && <LibraryNotice tone="danger">{modelSetsError}</LibraryNotice>}

                {attachedModelSets.length === 0 ? (
                    <LibraryEmptyBox>{t('general.models.setsEmpty')}</LibraryEmptyBox>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        {attachedModelSets.map((setItem) => (
                            <span
                                key={setItem.id}
                                className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md bg-foreground/[0.06] pl-2 pr-0.5 text-xs max-md:h-10 max-md:pl-3 max-md:pr-0"
                            >
                                <Layers className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="max-w-[220px] truncate max-md:max-w-none">{setItem.name}</span>
                                <span className="shrink-0 tabular-nums text-muted-foreground">{setItem.members.length}</span>
                                <button
                                    type="button"
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:size-10"
                                    onClick={() => onDetachModelSet(setItem.id)}
                                    aria-label={t('general.models.detach')}
                                    title={t('general.models.detach')}
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            </span>
                        ))}
                    </div>
                )}
            </SettingSection>

            <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('general.models.add')}</DialogTitle>
                        <DialogDescription>{t('general.models.addDescription')}</DialogDescription>
                    </DialogHeader>
                    <ModelChecklist
                        options={modelOptions ?? []}
                        selectedKeys={boundKeys}
                        onChange={handleChecklistChange}
                        emptyText={t('general.models.noOptions')}
                    />
                    <DialogFooter>
                        <Button type="button" onClick={() => setPickerOpen(false)}>
                            {t('general.models.done')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    )
}
