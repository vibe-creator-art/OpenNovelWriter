'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronDown, Pin, Search } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useModelLabel } from '@/components/ai/use-model-label'
import { ThinkingLevelSlider } from '@/components/editor/thinking-level-slider'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    clampThinkingLevel,
    type AgentConnectionModelGroup,
    type AgentModelChoice,
    type AgentModelOption,
    type AgentSessionCategory,
    type AgentThinkingLevel,
} from '@/lib/agent-models'
import { cn } from '@/lib/utils'

type AgentModelPickerProps = {
    /** The session's model. `connectionId` is null when the session has none yet. */
    value: { connectionId: string | null; modelId: string; thinkingLevel: AgentThinkingLevel }
    /** Every connection's models, hidden ones included; null while loading. */
    groups: AgentConnectionModelGroup[] | null
    /** The session's category; the set-default action applies to it. */
    category: AgentSessionCategory
    /** What new sessions of `category` start on (its own default, else general's). */
    defaultModel: AgentModelChoice | null
    disabled?: boolean
    /** Set by a parent that opens the list itself; without it the picker keeps its own state. */
    open?: boolean
    onOpenChange?: (open: boolean) => void
    onOpen?: () => void
    onChange: (choice: AgentModelChoice) => void
    onSetDefault: (choice: AgentModelChoice) => void
}

/** Cross-connection model picker: shown models grouped by connection, searchable, with a bar for the model's thinking levels. */
export function AgentModelPicker({ value, groups, category, defaultModel, disabled, open: openProp, onOpenChange, onOpen, onChange, onSetDefault }: AgentModelPickerProps) {
    const t = useTranslations('editor')
    const modelLabel = useModelLabel()
    const [ownOpen, setOwnOpen] = useState(false)
    const open = openProp ?? ownOpen
    const setOpen = (next: boolean) => {
        setOwnOpen(next)
        onOpenChange?.(next)
    }
    const [query, setQuery] = useState('')

    const selectedGroup = groups?.find((group) => group.connectionId === value.connectionId) ?? null
    const selectedModel = selectedGroup?.models.find((model) => model.id === value.modelId) ?? null
    const levels = selectedModel?.thinkingLevels ?? []
    const isDefault = Boolean(
        defaultModel
        && value.connectionId === defaultModel.connectionId
        && value.modelId === defaultModel.modelId
        && value.thinkingLevel === defaultModel.thinkingLevel
    )

    // Hidden models stay out, except the session's own so it still shows as selected. A ready
    // connection with nothing left is dropped; one that is not ready keeps its hint.
    const pickableGroups = useMemo(() => (groups ?? [])
        .map((group) => ({
            ...group,
            models: group.models.filter((model) => model.shown || (group.connectionId === value.connectionId && model.id === value.modelId)),
        }))
        .filter((group) => !group.ready || group.models.length > 0), [groups, value.connectionId, value.modelId])

    const visibleGroups = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase()
        return pickableGroups
            .map((group) => ({
                ...group,
                models: needle
                    ? group.models.filter((model) => `${model.name} ${model.id} ${group.name}`.toLocaleLowerCase().includes(needle))
                    : group.models,
            }))
            .filter((group) => !needle || group.models.length > 0)
    }, [pickableGroups, query])
    const hasReadyGroup = pickableGroups.some((group) => group.ready && group.models.length > 0)

    const selectModel = (group: AgentConnectionModelGroup, model: AgentModelOption) => {
        onChange({
            connectionId: group.connectionId,
            modelId: model.id,
            thinkingLevel: clampThinkingLevel(model.thinkingLevels, value.thinkingLevel),
        })
    }

    const label = !value.connectionId
        ? t('agent.chooseModel')
        : selectedGroup && selectedModel
            ? modelLabel({ name: selectedModel.name, connectionName: selectedGroup.name })
            : value.modelId

    return (
        <DropdownMenu
            open={open}
            onOpenChange={(nextOpen) => {
                setOpen(nextOpen)
                setQuery('')
                if (nextOpen) onOpen?.()
            }}
        >
            <DropdownMenuTrigger asChild>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="max-w-full min-w-0 gap-1 px-1.5 has-[>svg]:px-1.5 text-muted-foreground"
                >
                    <span className={cn('min-w-0 flex-1 truncate', value.connectionId ? 'text-foreground' : 'text-amber-600')}>{label}</span>
                    {value.connectionId && levels.length > 1 && (
                        <span className="shrink-0">{t(`agent.thinkingLevels.${value.thinkingLevel}`)}</span>
                    )}
                    <ChevronDown className="h-4 w-4 shrink-0" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                side="top"
                collisionPadding={8}
                className="flex w-80 max-w-[calc(100vw-1rem)] flex-col p-1"
            >
                <div className="flex items-center gap-2 border-b px-2 pb-1.5 pt-1">
                    <Search className="size-4 shrink-0 text-muted-foreground" />
                    <input
                        autoFocus
                        value={query}
                        placeholder={t('agent.modelSearch')}
                        aria-label={t('agent.modelSearch')}
                        className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                        onChange={(event) => setQuery(event.target.value)}
                        // Keep typed letters out of the menu's typeahead; Escape still closes the menu.
                        onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
                    />
                </div>
                <div className="max-h-72 overflow-y-auto py-1">
                    {groups === null && <div className="px-2 py-1.5 text-sm text-muted-foreground">{t('agent.modelsLoading')}</div>}
                    {groups !== null && !hasReadyGroup && <div className="px-2 py-1.5 text-sm text-muted-foreground">{t('agent.noShownModels')}</div>}
                    {groups !== null && hasReadyGroup && visibleGroups.length === 0 && (
                        <div className="px-2 py-1.5 text-sm text-muted-foreground">{t('agent.noMatchingModels')}</div>
                    )}
                    {visibleGroups.map((group) => (
                        <div key={group.connectionId} role="group" aria-label={group.name}>
                            <DropdownMenuLabel className="flex items-baseline gap-2 px-2 pb-0.5 pt-2 text-xs font-medium text-muted-foreground">
                                <span className="min-w-0 truncate">{group.name}</span>
                                {!group.ready && <span className="shrink-0 font-normal">{t('agent.connectionNotReady')}</span>}
                            </DropdownMenuLabel>
                            {group.models.map((model) => {
                                const selected = group.connectionId === value.connectionId && model.id === value.modelId
                                return (
                                    <DropdownMenuItem
                                        key={model.id}
                                        disabled={disabled}
                                        className="items-start"
                                        onSelect={(event) => {
                                            // Stay open so the thinking level can be picked next.
                                            event.preventDefault()
                                            if (!selected) selectModel(group, model)
                                        }}
                                    >
                                        <div className="min-w-0">
                                            <div className="break-words">{model.name}</div>
                                            {model.name !== model.id && (
                                                <div className="truncate text-xs text-muted-foreground">{model.id}</div>
                                            )}
                                        </div>
                                        {selected && <Check className="ml-auto mt-0.5" />}
                                    </DropdownMenuItem>
                                )
                            })}
                        </div>
                    ))}
                </div>
                {selectedModel && value.connectionId && levels.length > 1 && (
                    <>
                        <DropdownMenuSeparator />
                        <ThinkingLevelSlider
                            levels={levels}
                            value={value.thinkingLevel}
                            disabled={disabled}
                            onChange={(level) => {
                                if (value.connectionId) onChange({ connectionId: value.connectionId, modelId: value.modelId, thinkingLevel: level })
                            }}
                        />
                    </>
                )}
                {selectedModel && value.connectionId && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            disabled={isDefault}
                            className="text-muted-foreground"
                            onSelect={() => {
                                if (value.connectionId) onSetDefault({ connectionId: value.connectionId, modelId: value.modelId, thinkingLevel: value.thinkingLevel })
                            }}
                        >
                            <span>{t(isDefault ? 'agent.isDefaultModel' : 'agent.setDefaultModel', { category: t(`agent.categories.${category}`) })}</span>
                            {isDefault ? <Check className="ml-auto" /> : <Pin className="ml-auto" />}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
