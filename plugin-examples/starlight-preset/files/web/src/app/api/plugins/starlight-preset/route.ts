import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { normalizePromptInputs } from '@/lib/prompt-inputs'
import { getPromptApiErrorDetail, toPromptDto } from '@/lib/server/prompt-helpers'
import { importPromptBundleForOwner } from '@/lib/server/prompt-preset-helpers'
import { importSkillPresetForOwner } from '@/lib/server/skill-preset-helpers'
import { listSkills } from '@/lib/server/skill-storage'
import { loadBuiltinPromptPresetRegistryEntry } from '@/presets'
import { loadBuiltinSkillPresetRegistryEntry } from '@/skill-presets'
import {
    applyStarlightDefaultsToInputs,
    buildStarlightControls,
    extractStarlightValues,
    isStarlightPrompt,
    STARLIGHT_PROMPT_PRESET_ID,
    STARLIGHT_SKILL_PRESETS,
    type StarlightPluginStateResponse,
    type StarlightPromptSummary,
    type StarlightSkillStatus,
    type StarlightValuesMap,
} from '@/plugins/starlight-preset/constants'
import { deleteCustomProfile, readCustomProfiles, saveCustomProfile } from '@/plugins/starlight-preset/profiles-store'

async function buildPluginState(userId: string): Promise<StarlightPluginStateResponse> {
    const [promptRecords, defaultContinuation, userSkills, customProfiles] = await Promise.all([
        prisma.prompt.findMany({
            where: { ownerId: userId, category: 'chapter_continuation' },
            orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
        }),
        prisma.promptDefault.findUnique({
            where: { ownerId_category: { ownerId: userId, category: 'chapter_continuation' } },
            select: { promptId: true },
        }),
        listSkills(userId),
        readCustomProfiles(userId),
    ])

    const presetEntry = loadBuiltinPromptPresetRegistryEntry(STARLIGHT_PROMPT_PRESET_ID)
    const defaultPromptId = defaultContinuation?.promptId ?? null

    const prompts: StarlightPromptSummary[] = promptRecords
        .map(toPromptDto)
        .filter(isStarlightPrompt)
        .sort((left, right) => {
            const leftOfficial = left.sourcePresetId === STARLIGHT_PROMPT_PRESET_ID ? 0 : 1
            const rightOfficial = right.sourcePresetId === STARLIGHT_PROMPT_PRESET_ID ? 0 : 1
            return leftOfficial - rightOfficial
        })
        .map((dto) => ({
            id: dto.id,
            name: dto.name,
            sourcePresetId: dto.sourcePresetId ?? null,
            sourcePresetRevision: dto.sourcePresetRevision ?? null,
            isDefaultContinuation: dto.id === defaultPromptId,
            boundModelCount: dto.modelRefs.length + dto.modelSetIds.length,
            controls: buildStarlightControls(dto.inputs),
            values: extractStarlightValues(dto.inputs),
        }))

    const skills: StarlightSkillStatus[] = STARLIGHT_SKILL_PRESETS.map(({ presetId, name }) => {
        const builtin = loadBuiltinSkillPresetRegistryEntry(presetId)
        const installed =
            userSkills.find((skill) => skill.sourcePresetId === presetId)
            ?? userSkills.find((skill) => skill.name.trim().toLowerCase() === name.toLowerCase())
            ?? null
        const needsUpdate = Boolean(
            installed
            && builtin
            && installed.sourcePresetId === presetId
            && (installed.sourcePresetRevision ?? 0) < builtin.preset.metadata.revision
        )
        return {
            presetId,
            name,
            installed: Boolean(installed),
            enabled: Boolean(installed?.enabled),
            skillId: installed?.id ?? null,
            needsUpdate,
        }
    })

    return {
        presetRevision: presetEntry?.summary.revision ?? null,
        prompts,
        skills,
        customProfiles,
    }
}

export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    try {
        return NextResponse.json(await buildPluginState(user.userId))
    } catch (error) {
        console.error('Starlight preset GET error:', error)
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}

/**
 * Update ONLY the default values (`defaultContent` / `defaultChecked`) of a Starlight prompt's
 * existing inputs. Intentionally permitted even when `sourcePresetId` is set (just like
 * `/api/prompts/[id]/model-bindings`), because template messages and option definitions stay intact.
 */
export async function PUT(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    const body = (await request.json().catch(() => null)) as {
        promptId?: unknown
        values?: unknown
    } | null
    const promptId = typeof body?.promptId === 'string' ? body.promptId.trim() : ''
    if (!promptId) return NextResponse.json({ detail: 'promptId is required' }, { status: 400 })
    if (!body?.values || typeof body.values !== 'object' || Array.isArray(body.values)) {
        return NextResponse.json({ detail: 'values object is required' }, { status: 400 })
    }

    try {
        const existing = await prisma.prompt.findFirst({
            where: { id: promptId, ownerId: user.userId },
        })
        if (!existing) return NextResponse.json({ detail: 'Prompt not found' }, { status: 404 })

        const dto = toPromptDto(existing)
        if (!isStarlightPrompt(dto)) {
            return NextResponse.json({ detail: 'Target prompt is not a Starlight prompt.' }, { status: 400 })
        }

        const nextInputs = normalizePromptInputs(
            applyStarlightDefaultsToInputs(dto.inputs, body.values as StarlightValuesMap)
        )

        await prisma.prompt.update({
            where: { id: existing.id },
            data: { inputsJson: JSON.stringify(nextInputs) },
        })

        return NextResponse.json(await buildPluginState(user.userId))
    } catch (error) {
        console.error('Starlight preset PUT error:', error)
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const action = typeof body?.action === 'string' ? body.action : ''

    try {
        if (action === 'install') {
            const installPrompt = body?.installPrompt !== false
            const installSkills = body?.installSkills !== false
            const setAsDefault = body?.setAsDefault === true
            const preserveDefaults = body?.preserveDefaults !== false

            let installedPromptId: string | null = null

            if (installPrompt) {
                const entry = loadBuiltinPromptPresetRegistryEntry(STARLIGHT_PROMPT_PRESET_ID)
                if (!entry) {
                    return NextResponse.json({ detail: 'Starlight prompt preset asset not found.' }, { status: 404 })
                }

                // Snapshot existing default choices so upgrading/reinstalling keeps the author's tuned defaults.
                const previousRecords = await prisma.prompt.findMany({
                    where: { ownerId: user.userId, category: 'chapter_continuation' },
                })
                const previousOfficial = previousRecords
                    .map(toPromptDto)
                    .find((dto) => dto.sourcePresetId === STARLIGHT_PROMPT_PRESET_ID || dto.name.trim() === entry.summary.entryPromptName)
                const savedValues = preserveDefaults && previousOfficial && isStarlightPrompt(previousOfficial)
                    ? extractStarlightValues(previousOfficial.inputs)
                    : null

                const imported = await importPromptBundleForOwner({
                    prisma,
                    userId: user.userId,
                    bundle: entry.preset.bundle,
                    overwriteExisting: true,
                    sourcePresetId: entry.preset.metadata.presetId,
                    sourcePresetRevision: entry.preset.metadata.revision,
                })
                if (!imported.ok) {
                    return NextResponse.json({ detail: imported.detail }, { status: imported.status })
                }

                const importedEntry = imported.prompts[0] ?? null
                installedPromptId = importedEntry?.id ?? null

                if (importedEntry && savedValues && Object.keys(savedValues).length > 0) {
                    const restoredInputs = normalizePromptInputs(
                        applyStarlightDefaultsToInputs(importedEntry.inputs, savedValues)
                    )
                    await prisma.prompt.update({
                        where: { id: importedEntry.id },
                        data: { inputsJson: JSON.stringify(restoredInputs) },
                    })
                }
            }

            if (setAsDefault && installedPromptId) {
                await prisma.promptDefault.upsert({
                    where: { ownerId_category: { ownerId: user.userId, category: 'chapter_continuation' } },
                    create: { ownerId: user.userId, category: 'chapter_continuation', promptId: installedPromptId },
                    update: { promptId: installedPromptId },
                })
            }

            if (installSkills) {
                for (const { presetId } of STARLIGHT_SKILL_PRESETS) {
                    const skillEntry = loadBuiltinSkillPresetRegistryEntry(presetId)
                    if (!skillEntry) continue
                    const importedSkill = await importSkillPresetForOwner({
                        ownerId: user.userId,
                        entry: skillEntry,
                        overwriteExisting: true,
                    })
                    if (!importedSkill.ok) {
                        return NextResponse.json({ detail: importedSkill.detail }, { status: importedSkill.status })
                    }
                }
            }

            return NextResponse.json(await buildPluginState(user.userId))
        }

        if (action === 'set_default_prompt') {
            const promptId = typeof body?.promptId === 'string' ? body.promptId.trim() : ''
            if (!promptId) return NextResponse.json({ detail: 'promptId is required' }, { status: 400 })
            const existing = await prisma.prompt.findFirst({ where: { id: promptId, ownerId: user.userId } })
            if (!existing) return NextResponse.json({ detail: 'Prompt not found' }, { status: 404 })
            if (!isStarlightPrompt(toPromptDto(existing))) {
                return NextResponse.json({ detail: 'Target prompt is not a Starlight prompt.' }, { status: 400 })
            }
            await prisma.promptDefault.upsert({
                where: { ownerId_category: { ownerId: user.userId, category: 'chapter_continuation' } },
                create: { ownerId: user.userId, category: 'chapter_continuation', promptId: existing.id },
                update: { promptId: existing.id },
            })
            return NextResponse.json(await buildPluginState(user.userId))
        }

        if (action === 'save_profile') {
            const label = typeof body?.label === 'string' ? body.label : ''
            const id = typeof body?.id === 'string' ? body.id : undefined
            const result = await saveCustomProfile(user.userId, { id, label, snapshot: body?.snapshot })
            if (!result.ok) return NextResponse.json({ detail: result.detail }, { status: 400 })
            return NextResponse.json(await buildPluginState(user.userId))
        }

        if (action === 'delete_profile') {
            const id = typeof body?.id === 'string' ? body.id.trim() : ''
            if (!id) return NextResponse.json({ detail: 'id is required' }, { status: 400 })
            await deleteCustomProfile(user.userId, id)
            return NextResponse.json(await buildPluginState(user.userId))
        }

        return NextResponse.json({ detail: 'Unknown action' }, { status: 400 })
    } catch (error) {
        console.error('Starlight preset POST error:', error)
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}
