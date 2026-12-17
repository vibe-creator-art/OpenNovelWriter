import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { fetchNaiAccount, NaiError } from '@/plugins/novelai/client'
import { loadNaiKey, removeNaiKey, saveNaiKey } from '@/plugins/novelai/key'

/** The NovelAI account of the saved key: null without a key, an error text when NovelAI does not answer for it. */
export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    try {
        const apiKey = await loadNaiKey(user.userId)
        if (!apiKey) return NextResponse.json({ saved: false, account: null })
        const account = await fetchNaiAccount({ apiKey, signal: request.signal }).catch(() => null)
        return NextResponse.json({ saved: true, account })
    } catch (error) {
        console.error('Load NovelAI key error:', error)
        return NextResponse.json({ detail: 'Failed to load the NovelAI key' }, { status: 500 })
    }
}

/** Check a key with NovelAI and save it. */
export async function PUT(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const body = await request.json().catch(() => null) as { apiKey?: unknown } | null
    const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : ''
    if (!/^[\x21-\x7e]{1,500}$/.test(apiKey)) {
        return NextResponse.json({ detail: 'Invalid NovelAI key', code: 'invalid_key' }, { status: 400 })
    }
    try {
        return NextResponse.json({ saved: true, account: await saveNaiKey(user.userId, apiKey) })
    } catch (error) {
        // Never 401: the page would take it for the end of the author's own sign-in.
        if (error instanceof NaiError && error.status === 401) {
            return NextResponse.json({ detail: error.message, code: 'invalid_key' }, { status: 400 })
        }
        console.error('Save NovelAI key error:', error)
        return NextResponse.json({ detail: error instanceof Error ? error.message : 'Failed to save the NovelAI key' }, { status: 502 })
    }
}

export async function DELETE(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    try {
        await removeNaiKey(user.userId)
        return NextResponse.json({ saved: false, account: null })
    } catch (error) {
        console.error('Remove NovelAI key error:', error)
        return NextResponse.json({ detail: 'Failed to remove the NovelAI key' }, { status: 500 })
    }
}
