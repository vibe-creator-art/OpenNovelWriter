'use client'

import { useCallback, useMemo, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ModelIcon } from '@/components/ai/model-icon'
import { useModelLabel } from '@/components/ai/use-model-label'
import { errorMessage, parsePositive, useReportDirty } from '@/components/settings/settings-utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { AgentConnectionSummary, AgentConnectionType } from '@/lib/agent-models'
import { modelPurposeApi } from '@/lib/api'
import {
    DEFAULT_PURPOSE_MAX_INPUT_TOKENS,
    canConnectionServePurpose,
    purposeHasMaxInputTokens,
    purposeOfModelId,
    type ModelPurposeName,
    type ModelPurposeSetting,
} from '@/lib/model-purposes'
import { modelRefKey } from '@/lib/model-refs'
import { cn } from '@/lib/utils'

type PurposeModelOption = {
    key: string
    connectionId: string
    modelId: string
    providerType: AgentConnectionType | undefined
    name: string
    label: string
}

/**
 * The one model a job outside chat uses for every novel: embedding, reranker or image. Picked from
 * the models added to the connections that can serve the job, those whose id says they are for it;
 * saved with the card's own button.
 */
export function ModelPurposeCard({ purpose, connections, setting, onChange, onDirtyChange }: {
    purpose: ModelPurposeName
    connections: AgentConnectionSummary[]
    setting: ModelPurposeSetting | null
    /** After a save or a clear. */
    onChange: (setting: ModelPurposeSetting | null) => void
    onDirtyChange: (purpose: ModelPurposeName, dirty: boolean) => void
}) {
    const t = useTranslations('settings.usage.purposes')
    const tSettings = useTranslations('settings')
    const tCommon = useTranslations('common')
    const modelLabel = useModelLabel()
    const savedKey = setting ? modelRefKey(setting) : ''
    const [modelKey, setModelKey] = useState(savedKey)
    const [maxTokens, setMaxTokens] = useState(String(setting?.maxInputTokens ?? DEFAULT_PURPOSE_MAX_INPUT_TOKENS))
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    const options = useMemo(() => {
        const list: PurposeModelOption[] = connections
            .filter((connection) => canConnectionServePurpose(purpose, connection))
            .flatMap((connection) => connection.models.models
                .filter((model) => purposeOfModelId(model.id) === purpose)
                .map((model) => ({
                    key: modelRefKey({ connectionId: connection.id, modelId: model.id }),
                    connectionId: connection.id,
                    modelId: model.id,
                    providerType: connection.providerType,
                    name: model.name,
                    label: modelLabel({ name: model.name, connectionName: connection.name }),
                })))
        // The saved model stays in the list when its connection no longer offers it for this job.
        if (setting && !list.some((option) => option.key === savedKey)) {
            const connection = connections.find((item) => item.id === setting.connectionId)
            list.unshift({
                key: savedKey,
                connectionId: setting.connectionId,
                modelId: setting.modelId,
                providerType: connection?.providerType,
                name: setting.modelId,
                label: connection ? modelLabel({ name: setting.modelId, connectionName: connection.name }) : setting.modelId,
            })
        }
        return list
    }, [connections, modelLabel, purpose, savedKey, setting])

    const selected = options.find((option) => option.key === modelKey) ?? null
    const hasMax = purposeHasMaxInputTokens(purpose)
    const typedMax = parsePositive(maxTokens)
    const dirty = modelKey !== savedKey
        || (hasMax && typedMax !== (setting?.maxInputTokens ?? DEFAULT_PURPOSE_MAX_INPUT_TOKENS))
    // An empty limit saves the default; anything else must be a positive number.
    const canSave = dirty && Boolean(selected) && (!hasMax || !maxTokens.trim() || typedMax !== null)
    const reportDirty = useCallback((next: boolean) => onDirtyChange(purpose, next), [onDirtyChange, purpose])
    useReportDirty(dirty, reportDirty)

    const showSetting = (next: ModelPurposeSetting | null) => {
        setModelKey(next ? modelRefKey(next) : '')
        setMaxTokens(String(next?.maxInputTokens ?? DEFAULT_PURPOSE_MAX_INPUT_TOKENS))
        onChange(next)
    }

    const edit = (apply: () => void) => {
        apply()
        setNotice(null)
    }

    const save = async () => {
        if (!selected) return
        setBusy(true)
        try {
            const { purpose: saved } = await modelPurposeApi.set(purpose, {
                connectionId: selected.connectionId,
                modelId: selected.modelId,
                ...(hasMax && typedMax ? { maxInputTokens: typedMax } : {}),
            })
            showSetting(saved)
            setError(null)
            setNotice(tCommon('saved'))
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.saveFailed')))
        } finally {
            setBusy(false)
        }
    }

    const clear = async () => {
        setBusy(true)
        try {
            await modelPurposeApi.remove(purpose)
            showSetting(null)
            setError(null)
            setNotice(t('cleared'))
        } catch (nextError) {
            setError(errorMessage(nextError, t('errors.clearFailed')))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Card className="min-w-0 gap-3">
            <CardHeader className="pb-1.5">
                <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>{t(`${purpose}.title`)}</CardTitle>
                    {!setting && <Badge variant="outline" className="px-1.5 py-0 text-[11px]">{t('notSet')}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">{t(`${purpose}.description`)}</p>
            </CardHeader>
            <CardContent className="space-y-3">
                {options.length === 0 ? (
                    <div className="text-sm text-muted-foreground">{t('noModels')}</div>
                ) : (
                    <div className={cn('grid gap-3', hasMax && 'md:grid-cols-[minmax(0,1fr)_9rem]')}>
                        <div className="min-w-0 space-y-1.5">
                            <Label className="text-xs text-muted-foreground">{t('model')}</Label>
                            <Select value={modelKey} onValueChange={(next) => edit(() => setModelKey(next))}>
                                <SelectTrigger className="w-full" aria-label={t('model')}><SelectValue placeholder={t('chooseModel')} /></SelectTrigger>
                                <SelectContent>
                                    {options.map((option) => (
                                        <SelectItem key={option.key} value={option.key}>
                                            <ModelIcon modelId={option.modelId} providerType={option.providerType} label={option.name} />
                                            <span className="min-w-0 truncate">{option.label}</span>
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        {hasMax && (
                            <div className="min-w-0 space-y-1.5">
                                <Label htmlFor={`purpose-${purpose}-max`} className="text-xs text-muted-foreground">{t('maxInputTokens')}</Label>
                                <Input
                                    id={`purpose-${purpose}-max`}
                                    type="number"
                                    min={1}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    value={maxTokens}
                                    placeholder={String(DEFAULT_PURPOSE_MAX_INPUT_TOKENS)}
                                    onChange={(event) => edit(() => setMaxTokens(event.target.value))}
                                />
                            </div>
                        )}
                    </div>
                )}
                {error && <div className="text-sm text-destructive">{error}</div>}
                {notice && !error && <div className="text-sm text-muted-foreground">{notice}</div>}
                {options.length > 0 && (
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        {dirty && <span className="mr-auto text-sm text-amber-600">{tSettings('unsavedChanges')}</span>}
                        {setting && (
                            <Button variant="outline" onClick={() => void clear()} disabled={busy}>
                                <X className="h-4 w-4" />{t('clear')}
                            </Button>
                        )}
                        <Button onClick={() => void save()} disabled={busy || !canSave}>
                            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                            {tCommon('save')}
                        </Button>
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
