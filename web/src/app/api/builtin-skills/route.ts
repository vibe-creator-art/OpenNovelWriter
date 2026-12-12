import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { isOptionalBuiltinSkill } from '@/lib/skills'
import { getEnabledOptionalSkills, setOptionalSkillEnabled } from '@/lib/server/agent/optional-skills'

/** The optional built-in skills the user turned on. */
export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    try {
        return NextResponse.json({ enabled: await getEnabledOptionalSkills(user.userId) })
    } catch (error) {
        console.error('List built-in skills error:', error)
        return NextResponse.json({ detail: 'Failed to load built-in skills' }, { status: 500 })
    }
}

/** Turn one optional built-in skill on or off; new turns pick up the change. */
export async function PATCH(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const body = await request.json().catch(() => null) as { name?: unknown; enabled?: unknown } | null
    if (!isOptionalBuiltinSkill(body?.name) || typeof body?.enabled !== 'boolean') {
        return NextResponse.json({ detail: 'Invalid built-in skill change' }, { status: 400 })
    }
    try {
        return NextResponse.json({ enabled: await setOptionalSkillEnabled(user.userId, body.name, body.enabled) })
    } catch (error) {
        console.error('Update built-in skill error:', error)
        return NextResponse.json({ detail: 'Failed to update built-in skills' }, { status: 500 })
    }
}
