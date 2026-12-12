'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'

import { errorMessage } from '@/components/settings/settings-utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { agentConnectionApi } from '@/lib/api'
import {
    AGENT_SESSION_CATEGORIES,
    clampThinkingLevel,
    getConnectionFallbackModel,
    type AgentConnectionModelGroup,
    type AgentDefaultModels,
    type AgentModelChoice,
    type AgentSessionCategory,
    type AgentThinkingLevel,
} from '@/lib/agent-models'
import { cn } from '@/lib/utils'

/** Picked in a chapter row's connection select to drop its own default and follow general. */
const FOLLOW_GENERAL = '__general__'

const DEFAULT_MODEL_GRID = 'grid gap-2 md:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.7fr)] md:items-center'

/** The model each kind of Agent session starts on. Every change is saved at once. */
export function DefaultModelCard({ groups, defaultModels, onDefaultModelsChange }: {
    groups: AgentConnectionModelGroup[]
    defaultModels: AgentDefaultModels
    onDefaultModelsChange: (defaultModels: AgentDefaultModels) => void
}) {
    const t = useTranslations('settings.agent')
    const [error, setError] = useState<string | null>(null)
    // Only shown models: the server refuses a hidden one as a default.
    const readyGroups = useMemo(() => groups.flatMap((group) => {
        const models = group.ready ? group.models.filter((model) => model.shown) : []
        return models.length > 0 ? [{ ...group, models }] : []
    }), [groups])

    const change = async (category: AgentSessionCategory, choice: AgentModelChoice | null) => {
        try {
            const result = await agentConnectionApi.setDefaultModel(category, choice)
            onDefaultModelsChange(result.defaultModels)
            setError(null)
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.defaultModelFailed')))
        }
    }

    return (
        <Card className="min-w-0 gap-3">
            <CardHeader className="pb-1.5">
                <CardTitle>{t('defaultModel.title')}</CardTitle>
                <p className="text-sm text-muted-foreground">{t('defaultModel.hint')}</p>
            </CardHeader>
            <CardContent className="space-y-3">
                {readyGroups.length === 0 ? (
                    <div className="text-sm text-muted-foreground">{t('defaultModel.noShownModels')}</div>
                ) : (
                    <>
                        <div className={cn(DEFAULT_MODEL_GRID, 'hidden text-xs text-muted-foreground md:grid')}>
                            <span />
                            <span>{t('defaultModel.connection')}</span>
                            <span>{t('defaultModel.model')}</span>
                            <span>{t('defaultModel.thinking')}</span>
                        </div>
                        {AGENT_SESSION_CATEGORIES.map((category) => (
                            <DefaultModelRow
                                key={category}
                                category={category}
                                groups={readyGroups}
                                own={defaultModels[category]}
                                general={defaultModels.general}
                                onChange={(choice) => void change(category, choice)}
                            />
                        ))}
                    </>
                )}
                {error && <div className="text-sm text-destructive">{error}</div>}
            </CardContent>
        </Card>
    )
}

/** One category's default. A chapter category without its own shows general's, greyed out. */
function DefaultModelRow({ category, groups, own, general, onChange }: {
    category: AgentSessionCategory
    /** Ready connections with their shown models only. */
    groups: AgentConnectionModelGroup[]
    own: AgentModelChoice | null
    general: AgentModelChoice | null
    onChange: (choice: AgentModelChoice | null) => void
}) {
    const t = useTranslations('settings.agent')
    const follows = category !== 'general' && !own
    const shown = own ?? (follows ? general : null)
    const group = groups.find((item) => item.connectionId === shown?.connectionId) ?? null
    const model = group?.models.find((item) => item.id === shown?.modelId) ?? null
    const thinking = shown?.thinkingLevel ?? 'medium'

    return (
        <div className={DEFAULT_MODEL_GRID}>
            <span className="text-sm font-medium">{t(`defaultModel.categories.${category}`)}</span>
            <Select
                value={follows ? FOLLOW_GENERAL : group?.connectionId ?? ''}
                onValueChange={(connectionId) => {
                    if (connectionId === FOLLOW_GENERAL) return onChange(null)
                    const next = groups.find((item) => item.connectionId === connectionId)
                    const nextModel = next && getConnectionFallbackModel(next.providerType, next.models)
                    if (!next || !nextModel) return
                    onChange({ connectionId, modelId: nextModel.id, thinkingLevel: clampThinkingLevel(nextModel.thinkingLevels, thinking) })
                }}
            >
                <SelectTrigger className="w-full" aria-label={t('defaultModel.connection')}><SelectValue /></SelectTrigger>
                <SelectContent>
                    {category !== 'general' && <SelectItem value={FOLLOW_GENERAL}>{t('defaultModel.followGeneral')}</SelectItem>}
                    {groups.map((item) => <SelectItem key={item.connectionId} value={item.connectionId}>{item.name}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select
                value={model?.id ?? ''}
                disabled={follows || !group}
                onValueChange={(modelId) => {
                    const nextModel = group?.models.find((item) => item.id === modelId)
                    if (!group || !nextModel) return
                    onChange({ connectionId: group.connectionId, modelId, thinkingLevel: clampThinkingLevel(nextModel.thinkingLevels, thinking) })
                }}
            >
                {/* The saved model may have been hidden since; the placeholder then asks for another. */}
                <SelectTrigger className="w-full" aria-label={t('defaultModel.model')}><SelectValue placeholder={group ? t('defaultModel.chooseModel') : undefined} /></SelectTrigger>
                <SelectContent>
                    {(group?.models ?? []).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select
                value={model ? thinking : ''}
                disabled={follows || !model || model.thinkingLevels.length < 2}
                onValueChange={(level) => {
                    if (group && model) onChange({ connectionId: group.connectionId, modelId: model.id, thinkingLevel: level as AgentThinkingLevel })
                }}
            >
                <SelectTrigger className="w-full" aria-label={t('defaultModel.thinking')}><SelectValue /></SelectTrigger>
                <SelectContent>
                    {(model?.thinkingLevels ?? []).map((level) => <SelectItem key={level} value={level}>{t(`thinkingLevels.${level}`)}</SelectItem>)}
                </SelectContent>
            </Select>
        </div>
    )
}
