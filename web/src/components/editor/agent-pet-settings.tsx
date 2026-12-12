'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { AgentPetSprite } from '@/components/editor/agent-pet-sprite'
import { SettingGroup, SettingRow, SettingSection } from '@/components/settings/settings-shell'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { petApi } from '@/lib/api'
import { PETS_CHANGED_EVENT } from '@/lib/pet-events'
import { DEFAULT_PET_ID, type PetSummary } from '@/lib/pets'
import { cn } from '@/lib/utils'

type AgentPetSettingsProps = {
    enabled: boolean
    selectedPetId: string
    onEnabledChange: (enabled: boolean) => void
    onSelectedPetChange: (petId: string) => void
    onPetDeleted: (petId: string) => void
}

export function AgentPetSettings({
    enabled,
    selectedPetId,
    onEnabledChange,
    onSelectedPetChange,
    onPetDeleted,
}: AgentPetSettingsProps) {
    const t = useTranslations('novelSettings.agent.pet')
    const [pets, setPets] = useState<PetSummary[]>([])
    const [loading, setLoading] = useState(true)
    const [deletingId, setDeletingId] = useState<string | null>(null)

    useEffect(() => {
        let active = true
        setLoading(true)
        const load = () => {
            void petApi.list()
                .then((result) => {
                    if (active) setPets(result.pets)
                })
                .catch((error) => console.error('Failed to load Agent pets:', error))
                .finally(() => {
                    if (active) setLoading(false)
                })
        }
        load()
        // Agent can install a pet while these settings are open.
        window.addEventListener(PETS_CHANGED_EVENT, load)
        return () => {
            active = false
            window.removeEventListener(PETS_CHANGED_EVENT, load)
        }
    }, [])

    const removePet = async (pet: PetSummary) => {
        if (pet.builtIn || deletingId) return
        if (!window.confirm(t('deleteConfirm', { name: pet.displayName }))) return
        setDeletingId(pet.id)
        try {
            await petApi.delete(pet.id)
            setPets((current) => current.filter((item) => item.id !== pet.id))
            onPetDeleted(pet.id)
            if (selectedPetId === pet.id) onSelectedPetChange(DEFAULT_PET_ID)
        } catch (error) {
            console.error('Failed to delete Agent pet:', error)
        } finally {
            setDeletingId(null)
        }
    }

    return (
        <SettingSection title={t('title')}>
            <SettingGroup>
                <SettingRow
                    label={t('enabledLabel')}
                    htmlFor="agent-pet-enabled"
                    description={t('enabledDescription')}
                    control={<Switch id="agent-pet-enabled" checked={enabled} onCheckedChange={onEnabledChange} />}
                />

                <SettingRow label={t('chooseLabel')} description={t('chooseDescription')} dimmed={!enabled}>
                    {loading ? (
                        <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            {t('loading')}
                        </div>
                    ) : (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {pets.map((pet) => {
                                const selected = pet.id === selectedPetId
                                return (
                                    <div
                                        key={pet.id}
                                        role="button"
                                        tabIndex={enabled ? 0 : -1}
                                        aria-pressed={selected}
                                        className={cn(
                                            'group relative flex min-w-0 items-center gap-3 rounded-lg border p-2.5 text-left transition-colors',
                                            enabled && 'cursor-pointer hover:bg-muted/50',
                                            selected ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-border'
                                        )}
                                        onClick={() => enabled && onSelectedPetChange(pet.id)}
                                        onKeyDown={(event) => {
                                            if (!enabled || (event.key !== 'Enter' && event.key !== ' ')) return
                                            event.preventDefault()
                                            onSelectedPetChange(pet.id)
                                        }}
                                    >
                                        <div className="flex h-[78px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/40">
                                            <AgentPetSprite
                                                sprite={pet}
                                                animation="idle"
                                                width={72}
                                                label={pet.displayName}
                                            />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <span className="truncate text-sm font-semibold">{pet.displayName}</span>
                                                {pet.builtIn && (
                                                    <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
                                                        {t('builtIn')}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">
                                                {pet.description}
                                            </p>
                                        </div>
                                        {selected && (
                                            <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                                                <Check className="h-3 w-3" />
                                            </span>
                                        )}
                                        {!pet.builtIn && (
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                className="absolute bottom-2 right-2 h-7 w-7 text-destructive opacity-0 hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                                                disabled={deletingId === pet.id}
                                                title={t('delete')}
                                                aria-label={t('delete')}
                                                onClick={(event) => {
                                                    event.stopPropagation()
                                                    void removePet(pet)
                                                }}
                                            >
                                                {deletingId === pet.id
                                                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    : <Trash2 className="h-3.5 w-3.5" />}
                                            </Button>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </SettingRow>
            </SettingGroup>
        </SettingSection>
    )
}
