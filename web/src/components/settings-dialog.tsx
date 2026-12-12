'use client'

import { useCallback, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plug, Settings, SlidersHorizontal } from 'lucide-react'

import { ConnectionsTab, type ConnectionsSnapshot } from '@/components/settings/connections-tab'
import { ModelUsageTab, type ModelUsageSnapshot } from '@/components/settings/model-usage-tab'
import {
    SettingGroup,
    SettingRow,
    SettingsBody,
    SettingsDialogShell,
    type SettingsTabItem,
} from '@/components/settings/settings-shell'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useSettingsStore, type Locale } from '@/lib/store'

type SettingsTab = 'connections' | 'model-usage' | 'general'

interface SettingsDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
}

const LANGUAGES: { value: Locale; label: string }[] = [
    { value: 'zh', label: '中文' },
    { value: 'en', label: 'English' },
]

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
    const [activeTab, setActiveTab] = useState<SettingsTab>('connections')
    const t = useTranslations('settings')
    // What each tab last showed. Only the open tab is mounted, so coming back to one paints this
    // at once and loads again behind it, rather than starting over from a spinner.
    const [connectionsSnapshot, setConnectionsSnapshot] = useState<ConnectionsSnapshot | null>(null)
    const [usageSnapshot, setUsageSnapshot] = useState<ModelUsageSnapshot | null>(null)
    // Whether the open tab holds edits that leaving it would drop.
    const dirtyRef = useRef(false)
    const setDirty = useCallback((dirty: boolean) => {
        dirtyRef.current = dirty
    }, [])
    const confirmLeave = () => !dirtyRef.current || window.confirm(t('confirmDiscard'))

    const switchTab = (tab: SettingsTab) => {
        if (tab !== activeTab && confirmLeave()) setActiveTab(tab)
    }

    const tabs: SettingsTabItem<SettingsTab>[] = [
        { id: 'connections', label: t('tabs.connections'), icon: <Plug /> },
        { id: 'model-usage', label: t('tabs.modelUsage'), icon: <SlidersHorizontal /> },
        { id: 'general', label: t('tabs.general'), icon: <Settings /> },
    ]

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen && !confirmLeave()) return
                onOpenChange(nextOpen)
            }}
        >
            <SettingsDialogShell
                title={t('title')}
                tabs={tabs}
                activeTab={activeTab}
                onTabChange={switchTab}
                className="sm:max-w-[980px] md:h-[min(85dvh,48rem)]"
            >
                <SettingsBody key={activeTab}>
                    {activeTab === 'connections' && (
                        <ConnectionsTab snapshot={connectionsSnapshot} onSnapshot={setConnectionsSnapshot} onDirtyChange={setDirty} />
                    )}
                    {activeTab === 'model-usage' && (
                        <ModelUsageTab snapshot={usageSnapshot} onSnapshot={setUsageSnapshot} onDirtyChange={setDirty} />
                    )}
                    {activeTab === 'general' && <GeneralTab />}
                </SettingsBody>
            </SettingsDialogShell>
        </Dialog>
    )
}

function GeneralTab() {
    const { locale, setLocale, fastNovelOpen, setFastNovelOpen } = useSettingsStore()
    const t = useTranslations('settings.general')

    return (
        <SettingGroup>
            <SettingRow
                label={t('language')}
                description={t('languageHint')}
                control={(
                    <div className="flex gap-1.5">
                        {LANGUAGES.map((language) => (
                            <Button
                                key={language.value}
                                size="sm"
                                variant={locale === language.value ? 'default' : 'outline'}
                                aria-pressed={locale === language.value}
                                onClick={() => setLocale(language.value)}
                            >
                                {language.label}
                            </Button>
                        ))}
                    </div>
                )}
            />
            <SettingRow
                label={t('fastNovelOpen')}
                htmlFor="fast-novel-open"
                description={t('fastNovelOpenHint')}
                control={<Switch id="fast-novel-open" checked={fastNovelOpen} onCheckedChange={setFastNovelOpen} />}
            />
        </SettingGroup>
    )
}
