'use client'

import { useEffect, useState } from 'react'
import { novelApi, petApi } from '@/lib/api'
import { NOVEL_SETTINGS_CHANGED_EVENT, type NovelSettingsChangedDetail } from '@/lib/novel-settings-events'
import { PETS_CHANGED_EVENT } from '@/lib/pet-events'
import type { PetSprite } from '@/lib/pets'

export function useAgentNovelSettings(novelId: string | undefined) {
    const [settings, setSettings] = useState<{
        novelId: string
        showReasoning: boolean
        petId: string | null
    } | null>(null)
    useEffect(() => {
        if (!novelId) return
        let revision = 0
        let disposed = false
        const refresh = async () => {
            const requestedRevision = ++revision
            try {
                const novel = await novelApi.get(novelId)
                if (!disposed && revision === requestedRevision) setSettings({
                    novelId,
                    showReasoning: novel.agentShowReasoning,
                    petId: novel.agentPetEnabled ? novel.agentPetId : null,
                })
            } catch (error) {
                console.error('Failed to load Agent novel settings:', error)
            }
        }
        const onSettingsChanged = (event: Event) => {
            if ((event as CustomEvent<NovelSettingsChangedDetail>).detail.novelId === novelId) void refresh()
        }
        void refresh()
        window.addEventListener(NOVEL_SETTINGS_CHANGED_EVENT, onSettingsChanged)
        return () => {
            disposed = true
            window.removeEventListener(NOVEL_SETTINGS_CHANGED_EVENT, onSettingsChanged)
        }
    }, [novelId])
    return {
        showReasoning: settings?.novelId === novelId && settings?.showReasoning === true,
        /** The novel's pet, when it keeps one. */
        petId: settings && settings.novelId === novelId ? settings.petId : null,
    }
}

/** The spritesheet of a pet, once the list of pets has loaded. */
export function useAgentPetSprite(petId: string | null): PetSprite | null {
    const [sprites, setSprites] = useState<Record<string, PetSprite>>({})
    useEffect(() => {
        if (!petId) return
        let active = true
        const load = () => {
            void petApi.list()
                .then((result) => {
                    if (active) setSprites(Object.fromEntries(result.pets.map((pet) => [pet.id, pet])))
                })
                .catch((error) => console.error('Failed to load Agent pet:', error))
        }
        load()
        // Agent can install or replace this pet while the panel is open.
        window.addEventListener(PETS_CHANGED_EVENT, load)
        return () => {
            active = false
            window.removeEventListener(PETS_CHANGED_EVENT, load)
        }
    }, [petId])
    return petId ? sprites[petId] ?? null : null
}
