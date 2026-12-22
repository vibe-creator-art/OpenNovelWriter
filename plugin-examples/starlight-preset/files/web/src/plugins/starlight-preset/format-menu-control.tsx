'use client'

import { Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useStarlightText } from '@/plugins/starlight-preset/text'
import { useStarlightUiStore } from '@/plugins/starlight-preset/ui-store'

/** Entry in the Write Format menu to restore/toggle the Starlight floating button or open the panel directly. */
export function StarlightFormatMenuControl() {
    const text = useStarlightText()
    const fabVisible = useStarlightUiStore((state) => state.fabVisible)
    const setFabVisible = useStarlightUiStore((state) => state.setFabVisible)
    const openPanel = useStarlightUiStore((state) => state.openPanel)

    return (
        <div className="pt-3 border-t flex items-center justify-between gap-2">
            <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-input accent-foreground"
                    checked={fabVisible}
                    onChange={(event) => setFabVisible(event.target.checked)}
                />
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                <span className="truncate">{text.formatMenuTitle}</span>
            </label>
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 shrink-0 px-2.5 text-xs"
                onClick={() => {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
                    window.setTimeout(() => openPanel(), 0)
                }}
            >
                {text.formatMenuOpen}
            </Button>
        </div>
    )
}
