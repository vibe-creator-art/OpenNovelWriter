'use client'

import { useTranslations } from 'next-intl'
import { useModelLabel } from '@/components/ai/use-model-label'
import { useAiRunUiStore } from '@/lib/ai-run-ui-store'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/** The dialog a failed single-turn model run opens (see runModel in ai-runner). */
export function AiRunUi() {
    const t = useTranslations('common.aiRunFailure')
    const modelLabel = useModelLabel()
    const failure = useAiRunUiStore((s) => s.failure)
    const hideFailure = useAiRunUiStore((s) => s.hideFailure)

    const description = failure
        ? [t('description', { model: modelLabel(failure.model) }), failure.message.trim() && t('error', { message: failure.message })]
            .filter(Boolean)
            .join('\n\n')
        : ''

    return (
        <AlertDialog
            open={!!failure}
            onOpenChange={(open) => {
                if (!open) hideFailure()
            }}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('title')}</AlertDialogTitle>
                    <AlertDialogDescription className="whitespace-pre-wrap break-words">{description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogAction onClick={hideFailure}>{t('dismiss')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
