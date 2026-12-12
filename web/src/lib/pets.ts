export const DEFAULT_PET_ID = 'xixi' as const

/** Codex's atlas versions: 1 has the nine animation rows, 2 adds two rows of look directions. */
export type PetSpriteVersion = 1 | 2

export type PetManifest = {
    id: string
    displayName: string
    description: string
    spritesheetPath: string
    spriteVersionNumber: PetSpriteVersion
}

export type PetSummary = PetManifest & {
    builtIn: boolean
    spriteUrl: string
}

/** What drawing a pet needs. */
export type PetSprite = Pick<PetSummary, 'spriteUrl' | 'spriteVersionNumber'>

/**
 * The atlas grid: 8 columns of 192×208 cells, 9 or 11 rows by version. ONW's own pets are drawn at
 * 2× (384×416 cells) so they stay sharp on high-density screens; Codex community pets are 1×.
 */
export const PET_ATLAS_COLUMNS = 8
export const PET_CELL_WIDTH = 192
export const PET_CELL_HEIGHT = 208
export const PET_ATLAS_ROWS: Record<PetSpriteVersion, number> = { 1: 9, 2: 11 }
export const PET_ATLAS_SCALES = [1, 2] as const

export type PetAnimationName =
    | 'idle'
    | 'running-right'
    | 'running-left'
    | 'waving'
    | 'jumping'
    | 'failed'
    | 'waiting'
    | 'running'
    | 'review'

export const PET_ANIMATIONS: Record<PetAnimationName, { row: number; durations: readonly number[] }> = {
    idle: { row: 0, durations: [280, 110, 110, 140, 140, 320] },
    'running-right': { row: 1, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
    'running-left': { row: 2, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
    waving: { row: 3, durations: [140, 140, 140, 280] },
    jumping: { row: 4, durations: [140, 140, 140, 140, 280] },
    failed: { row: 5, durations: [140, 140, 140, 140, 140, 140, 140, 240] },
    waiting: { row: 6, durations: [150, 150, 150, 150, 150, 260] },
    running: { row: 7, durations: [120, 120, 120, 120, 120, 220] },
    review: { row: 8, durations: [150, 150, 150, 150, 150, 280] },
}

/**
 * A version 2 look direction: 0–15, clockwise from up (0) in 22.5° steps, so 4 looks screen-right
 * and 12 screen-left. Row 9 holds 0–7 and row 10 holds 8–15, one still frame each.
 */
export type PetLookDirection = number
export const PET_LOOK_DIRECTION_COUNT = 16

export function petLookCell(direction: PetLookDirection) {
    return { row: 9 + Math.floor(direction / PET_ATLAS_COLUMNS), column: direction % PET_ATLAS_COLUMNS }
}

export const BUILT_IN_PETS: PetSummary[] = [
    {
        id: DEFAULT_PET_ID,
        displayName: '西西',
        description: '蓝发金瞳的写作助手，陪你一起完成每一段故事。',
        spritesheetPath: 'spritesheet.webp',
        spriteVersionNumber: 2,
        builtIn: true,
        spriteUrl: '/pets/xixi/spritesheet.webp',
    },
    {
        id: 'luoluo',
        displayName: '洛洛',
        description: '仙侠助手洛洛，和你一起经历故事的悲欢离合',
        spritesheetPath: 'spritesheet.webp',
        spriteVersionNumber: 2,
        builtIn: true,
        spriteUrl: '/pets/luoluo/spritesheet.webp',
    },
]

export function isBuiltInPetId(petId: string) {
    return BUILT_IN_PETS.some((pet) => pet.id === petId)
}
