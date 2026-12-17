'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useFormatter } from 'next-intl'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ApiError, fetchApi } from '@/lib/api'
import type { NaiAccount } from '@/plugins/novelai/client'
import { useText } from '@/plugins/novelai/text'

/** account is null when NovelAI could not be asked about the key. */
type KeyStatus = { saved: boolean; account: NaiAccount | null }

const ROUTE = '/plugins/novelai'

/** Settings > Model usage: the NovelAI key, entered and checked once, then shown as the account behind it. */
export function NovelAiSettingsCard() {
    const text = useText()
    const format = useFormatter()
    const [status, setStatus] = useState<KeyStatus | null>(null)
    const [replacing, setReplacing] = useState(false)
    const [apiKey, setApiKey] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<'loadFailed' | 'saveFailed' | 'removeFailed' | 'invalidKey' | null>(null)

    useEffect(() => {
        let active = true
        void fetchApi<KeyStatus>(ROUTE)
            .then((result) => { if (active) setStatus(result) })
            .catch(() => { if (active) setError('loadFailed') })
        return () => { active = false }
    }, [])

    const run = async (request: RequestInit, failed: 'saveFailed' | 'removeFailed') => {
        setBusy(true)
        setError(null)
        try {
            setStatus(await fetchApi<KeyStatus>(ROUTE, request))
            setApiKey('')
            setReplacing(false)
        } catch (err) {
            const rejected = err instanceof ApiError && (err.data as { code?: unknown } | undefined)?.code === 'invalid_key'
            setError(rejected ? 'invalidKey' : failed)
        } finally {
            setBusy(false)
        }
    }

    const save = (event: FormEvent) => {
        event.preventDefault()
        if (apiKey.trim() && !busy) void run({ method: 'PUT', body: JSON.stringify({ apiKey: apiKey.trim() }) }, 'saveFailed')
    }

    const account = status?.account
    const summary = !account ? text.unchecked : [
        account.plan === 'free' ? text.planFree : account.plan,
        `${format.number(account.anlas)} Anlas`,
        ...(account.opusUsageLeft === null ? [] : [text.opusUsage(account.opusUsageLeft)]),
        ...(account.active && account.expiresAt ? [text.until(format.dateTime(new Date(account.expiresAt), { dateStyle: 'medium' }))] : []),
    ].join(' · ')

    return (
        <Card className="min-w-0 gap-3">
            <CardHeader className="pb-1.5">
                <CardTitle>NovelAI</CardTitle>
                <p className="text-sm text-muted-foreground">{text.description}</p>
            </CardHeader>
            <CardContent className="space-y-3">
                {!status && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label={text.loading} />}
                {status?.saved && !replacing && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 text-sm">
                            <div>{text.saved}</div>
                            <div className="text-muted-foreground">{summary}</div>
                            {account && !account.active && account.anlas === 0 && <div className="text-ss-episodes-text">{text.trialOnly}</div>}
                        </div>
                        <div className="flex gap-2">
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setReplacing(true); setError(null) }}>{text.replace}</Button>
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run({ method: 'DELETE' }, 'removeFailed')}>{text.remove}</Button>
                        </div>
                    </div>
                )}
                {status && (!status.saved || replacing) && (
                    <form onSubmit={save} className="space-y-2">
                        <div className="flex flex-wrap gap-2">
                            <Input
                                type="password"
                                autoComplete="new-password"
                                aria-label={text.label}
                                placeholder="pst-…"
                                value={apiKey}
                                disabled={busy}
                                onChange={(event) => setApiKey(event.target.value)}
                                className="min-w-[11rem] flex-1"
                            />
                            <Button type="submit" variant="outline" disabled={busy || !apiKey.trim()}>
                                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-label={text.checking} /> : text.save}
                            </Button>
                            {replacing && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setReplacing(false); setApiKey(''); setError(null) }}>{text.cancel}</Button>}
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">{text.help}</p>
                    </form>
                )}
                {error && <div role="alert" className="text-sm text-destructive">{text[error]}</div>}
            </CardContent>
        </Card>
    )
}
