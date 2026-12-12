'use client'

import { useMemo, useState, type FormEvent } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ModelChecklist } from '@/components/ai/model-checklist'
import { ModelIcon } from '@/components/ai/model-icon'
import { useModelLabel } from '@/components/ai/use-model-label'
import { errorMessage } from '@/components/settings/settings-utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { AgentConnectionModelGroup, AgentConnectionType } from '@/lib/agent-models'
import { ApiError, aiApi, type ModelSet } from '@/lib/api'
import { toModelOptions } from '@/lib/model-catalog'
import { modelRefKey, sameModelRef, type ModelOption, type ModelRef } from '@/lib/model-refs'
import { dispatchModelSetsChangedEvent } from '@/lib/model-set-events'
import { cn } from '@/lib/utils'

/** Why a member is greyed: pickers leave it out, but the set keeps it. */
type MemberStatus = 'ok' | 'hidden' | 'notReady' | 'missing'

type MemberView = {
    ref: ModelRef
    /** modelRefKey; also the member's sortable id, never parsed back. */
    key: string
    label: string
    name: string | undefined
    providerType: AgentConnectionType | undefined
    status: MemberStatus
}

const normalizeName = (value: string) => value.trim().toLocaleLowerCase()

/** Named lists of models that prompts bind as a whole. Each change is saved at once. */
export function ModelSetsCard({ groups, sets, onSetsChange }: {
    /** Every connection's models, hidden ones included (flagged). */
    groups: AgentConnectionModelGroup[]
    sets: ModelSet[]
    /** The sets after a change made here. */
    onSetsChange: (update: (sets: ModelSet[]) => ModelSet[]) => void
}) {
    const t = useTranslations('settings.usage.sets')
    const modelLabel = useModelLabel()
    const [newName, setNewName] = useState('')
    const [creating, setCreating] = useState(false)
    const [adding, setAdding] = useState<ModelSet | null>(null)
    const [error, setError] = useState<string | null>(null)

    const options = useMemo(() => toModelOptions(groups), [groups])

    const viewMember = useMemo(() => {
        const optionsByKey = new Map(options.map((option) => [option.key, option]))
        const groupsById = new Map(groups.map((group) => [group.connectionId, group]))
        return (ref: ModelRef): MemberView => {
            const key = modelRefKey(ref)
            const option = optionsByKey.get(key)
            const group = groupsById.get(ref.connectionId)
            // The model lists leave out a not-ready connection's models.
            const status: MemberStatus = option ? (option.shown ? 'ok' : 'hidden')
                : group && !group.ready ? 'notReady'
                    : 'missing'
            return {
                ref,
                key,
                label: option ? modelLabel(option) : group ? modelLabel({ name: ref.modelId, connectionName: group.name }) : ref.modelId,
                name: option?.name,
                providerType: group?.providerType,
                status,
            }
        }
    }, [groups, modelLabel, options])

    const nameTaken = (name: string, exceptId?: string) =>
        sets.some((set) => set.id !== exceptId && normalizeName(set.name) === normalizeName(name))

    const saveError = (nextError: unknown) => nextError instanceof ApiError && nextError.status === 409
        ? t('errors.nameExists')
        : errorMessage(nextError, t('errors.saveFailed'))

    const createSet = async (event: FormEvent) => {
        event.preventDefault()
        const name = newName.trim()
        if (!name) return
        if (nameTaken(name)) return setError(t('errors.nameExists'))
        setCreating(true)
        try {
            const { set } = await aiApi.createModelSet({ name })
            onSetsChange((current) => [...current, set])
            setNewName('')
            setError(null)
            dispatchModelSetsChangedEvent()
        } catch (nextError) {
            setError(saveError(nextError))
        } finally {
            setCreating(false)
        }
    }

    /** Resolves to the name the set has afterwards. */
    const renameSet = async (set: ModelSet, nextName: string) => {
        const name = nextName.trim()
        if (name === set.name) return set.name
        if (!name) {
            setError(t('errors.missingName'))
            return set.name
        }
        if (nameTaken(name, set.id)) {
            setError(t('errors.nameExists'))
            return set.name
        }
        try {
            await aiApi.renameModelSet(set.id, name)
            onSetsChange((current) => current.map((item) => item.id === set.id ? { ...item, name } : item))
            setError(null)
            dispatchModelSetsChangedEvent()
            return name
        } catch (nextError) {
            setError(saveError(nextError))
            return set.name
        }
    }

    const deleteSet = async (set: ModelSet) => {
        if (!window.confirm(t('confirmDelete', { name: set.name }))) return
        try {
            await aiApi.deleteModelSet(set.id)
            onSetsChange((current) => current.filter((item) => item.id !== set.id))
            setError(null)
            dispatchModelSetsChangedEvent()
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.saveFailed')))
        }
    }

    /** Shown at once; put back if the server refuses. */
    const saveMembers = async (setId: string, members: ModelRef[]) => {
        const previous = sets.find((set) => set.id === setId)?.members
        const replace = (next: ModelRef[]) => onSetsChange((current) => current.map((set) => set.id === setId ? { ...set, members: next } : set))
        replace(members)
        try {
            await aiApi.setModelSetMembers(setId, members)
            setError(null)
            dispatchModelSetsChangedEvent()
        } catch (nextError) {
            if (previous) replace(previous)
            setError(errorMessage(nextError, t('errors.saveFailed')))
        }
    }

    return (
        <Card className="min-w-0 gap-3">
            <CardHeader className="pb-1.5">
                <CardTitle>{t('title')}</CardTitle>
                <p className="text-sm text-muted-foreground">{t('description')}</p>
            </CardHeader>
            <CardContent className="space-y-4">
                <form className="flex flex-wrap gap-2" onSubmit={(event) => void createSet(event)}>
                    <Input
                        value={newName}
                        autoComplete="off"
                        placeholder={t('namePlaceholder')}
                        aria-label={t('namePlaceholder')}
                        className="min-w-[11rem] flex-1 sm:max-w-xs"
                        onChange={(event) => setNewName(event.target.value)}
                    />
                    <Button type="submit" variant="outline" disabled={creating || !newName.trim()}>
                        {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                        {t('create')}
                    </Button>
                </form>
                {error && <div className="text-sm text-destructive">{error}</div>}

                {sets.length === 0 ? (
                    <div className="text-sm text-muted-foreground">{t('empty')}</div>
                ) : (
                    <div className="space-y-3">
                        {sets.map((set) => (
                            <ModelSetItem
                                key={set.id}
                                set={set}
                                members={set.members.map(viewMember)}
                                onRename={(name) => renameSet(set, name)}
                                onDelete={() => void deleteSet(set)}
                                onMembersChange={(members) => void saveMembers(set.id, members)}
                                onAddModels={() => setAdding(set)}
                            />
                        ))}
                    </div>
                )}
            </CardContent>
            {adding && (
                <AddModelsDialog
                    key={adding.id}
                    set={adding}
                    options={options}
                    onClose={() => setAdding(null)}
                    onAdd={(refs) => {
                        const members = sets.find((set) => set.id === adding.id)?.members ?? adding.members
                        setAdding(null)
                        void saveMembers(adding.id, [...members, ...refs])
                    }}
                />
            )}
        </Card>
    )
}

function ModelSetItem({ set, members, onRename, onDelete, onMembersChange, onAddModels }: {
    set: ModelSet
    /** The set's members in order, one view per member. */
    members: MemberView[]
    onRename: (name: string) => Promise<string>
    onDelete: () => void
    onMembersChange: (members: ModelRef[]) => void
    onAddModels: () => void
}) {
    const t = useTranslations('settings.usage.sets')
    // The typed name while the field has focus; null shows the saved name.
    const [draftName, setDraftName] = useState<string | null>(null)
    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    )
    const keys = members.map((member) => member.key)

    const commitName = async () => {
        if (draftName === null) return
        await onRename(draftName)
        setDraftName(null)
    }

    const reorder = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return
        const from = keys.indexOf(String(active.id))
        const to = keys.indexOf(String(over.id))
        if (from < 0 || to < 0) return
        onMembersChange(arrayMove(set.members, from, to))
    }

    return (
        <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
                <Input
                    value={draftName ?? set.name}
                    autoComplete="off"
                    aria-label={t('name')}
                    className="h-8 min-w-0 flex-1 font-medium sm:max-w-xs"
                    onFocus={() => setDraftName(set.name)}
                    onChange={(event) => setDraftName(event.target.value)}
                    onBlur={() => void commitName()}
                    onKeyDown={(event) => {
                        if (event.key !== 'Enter') return
                        event.preventDefault()
                        event.currentTarget.blur()
                    }}
                />
                <span className="text-xs text-muted-foreground">{t('memberCount', { count: set.members.length })}</span>
                <div className="ml-auto flex items-center gap-1">
                    <Button type="button" size="sm" variant="outline" onClick={onAddModels}>
                        <Plus className="h-4 w-4" />{t('addModels')}
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label={t('delete')} title={t('delete')} onClick={onDelete}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>
            {members.length === 0 ? (
                <div className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">{t('noMembers')}</div>
            ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorder}>
                    <SortableContext items={keys} strategy={verticalListSortingStrategy}>
                        <div className="space-y-1.5">
                            {members.map((member) => (
                                <SetMemberRow
                                    key={member.key}
                                    member={member}
                                    onRemove={() => onMembersChange(set.members.filter((ref) => !sameModelRef(ref, member.ref)))}
                                />
                            ))}
                        </div>
                    </SortableContext>
                </DndContext>
            )}
        </div>
    )
}

function SetMemberRow({ member, onRemove }: { member: MemberView; onRemove: () => void }) {
    const t = useTranslations('settings.usage.sets')
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
        id: member.key,
        data: { ref: member.ref },
    })

    return (
        <div
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={cn(
                'flex min-h-9 items-center gap-2 rounded-md border bg-background px-1.5 py-1 text-sm max-md:min-h-11',
                isDragging && 'relative z-10 shadow-md'
            )}
        >
            <button
                type="button"
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                className="flex h-7 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                aria-label={t('dragHandle', { model: member.label })}
            >
                <GripVertical className="h-4 w-4" />
            </button>
            <span className={cn('flex min-w-0 flex-1 items-center gap-2', member.status !== 'ok' && 'opacity-60')}>
                <ModelIcon modelId={member.ref.modelId} providerType={member.providerType} label={member.name} />
                <span className="min-w-0 break-words md:truncate">{member.label}</span>
            </span>
            {member.status !== 'ok' && <span className="shrink-0 text-xs text-muted-foreground">{t(`reasons.${member.status}`)}</span>}
            <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="shrink-0 text-muted-foreground"
                aria-label={t('removeMember', { model: member.label })}
                title={t('removeMember', { model: member.label })}
                onClick={onRemove}
            >
                <X className="h-4 w-4" />
            </Button>
        </div>
    )
}

/** Tick models to append to a set; the set's own members are listed ticked and locked. */
function AddModelsDialog({ set, options, onClose, onAdd }: {
    set: ModelSet
    options: ModelOption[]
    onClose: () => void
    onAdd: (refs: ModelRef[]) => void
}) {
    const t = useTranslations('settings.usage.sets')
    const tCommon = useTranslations('common')
    const [picked, setPicked] = useState<string[]>([])
    const memberKeys = useMemo(() => set.members.map(modelRefKey), [set])
    const selectedKeys = useMemo(() => [...memberKeys, ...picked], [memberKeys, picked])

    const add = () => {
        const byKey = new Map(options.map((option) => [option.key, option]))
        onAdd(picked.flatMap((key) => {
            const option = byKey.get(key)
            return option ? [{ connectionId: option.connectionId, modelId: option.modelId }] : []
        }))
    }

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t('addModelsTitle', { name: set.name })}</DialogTitle>
                    <DialogDescription>{t('addModelsHint')}</DialogDescription>
                </DialogHeader>
                <ModelChecklist
                    options={options}
                    selectedKeys={selectedKeys}
                    disabledKeys={memberKeys}
                    onChange={(keys) => {
                        const members = new Set(memberKeys)
                        setPicked(keys.filter((key) => !members.has(key)))
                    }}
                    emptyText={t('noModels')}
                />
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>{tCommon('cancel')}</Button>
                    <Button type="button" onClick={add} disabled={picked.length === 0}>
                        <Plus className="h-4 w-4" />{t('addPicked', { count: picked.length })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
