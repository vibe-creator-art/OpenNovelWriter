// The pet atlas contract: 8 columns of cells, 192x208 pixels at 1x. A v1 atlas has the 9
// standard rows; a v2 atlas (`spriteVersionNumber: 2`) adds two look-direction rows. Pets the
// studio makes are drawn at 2x (384x416 cells): ONW shows them at the same size, sharper on
// high-DPI screens.

export const BASE_CELL_WIDTH = 192
export const BASE_CELL_HEIGHT = 208
export const COLUMNS = 8
export const STANDARD_ROW_COUNT = 9
export const EXTENDED_ROW_COUNT = 11

/** Pets the studio makes are 2x; upgrade mode keeps the scale of the atlas it starts from. */
export const NEW_PET_SCALE = 2

/**
 * Package rules, as src/lib/server/pet-storage.ts enforces them on install: the spritesheet is
 * (1536 * scale) x (208 * scale * rows) with scale 1 or 2, and rows come from
 * `spriteVersionNumber` (absent means 1). Any other version is an error.
 */
export const SCALES = [1, 2]
export const VERSION_ROWS = new Map([[1, STANDARD_ROW_COUNT], [2, EXTENDED_ROW_COUNT]])
export const DEFAULT_SPRITE_VERSION = 1
export const PET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
export const MAX_DISPLAY_NAME = 80
export const MAX_DESCRIPTION = 300
export const MAX_SPRITESHEET_PATH = 100
export const MAX_SPRITESHEET_BYTES = 20 * 1024 * 1024

/** Row 0 column 6 of a v2 atlas holds the neutral frame looks fall back to. */
export const NEUTRAL_CELL = { row: 0, column: 6 }

/** Row order, frame counts and durations follow references/animation-rows.md. */
export const ROWS = [
    { state: 'idle', row: 0, frames: 6, purpose: 'calm resting, breathing, and blinking loop', durations: [280, 110, 110, 140, 140, 320] },
    { state: 'running-right', row: 1, frames: 8, purpose: 'rightward drag movement loop', durations: [120, 120, 120, 120, 120, 120, 120, 220] },
    { state: 'running-left', row: 2, frames: 8, purpose: 'leftward drag movement loop', durations: [120, 120, 120, 120, 120, 120, 120, 220] },
    { state: 'waving', row: 3, frames: 4, purpose: 'greeting or attention gesture', durations: [140, 140, 140, 280] },
    { state: 'jumping', row: 4, frames: 5, purpose: 'hover or playful jump', durations: [140, 140, 140, 140, 280] },
    { state: 'failed', row: 5, frames: 8, purpose: 'blocked, failed, or cancelled reaction', durations: [140, 140, 140, 140, 140, 140, 140, 240] },
    { state: 'waiting', row: 6, frames: 6, purpose: 'waiting for approval, help, or user input', durations: [150, 150, 150, 150, 150, 260] },
    { state: 'running', row: 7, frames: 6, purpose: 'active task work or processing', durations: [120, 120, 120, 120, 120, 220] },
    { state: 'review', row: 8, frames: 6, purpose: 'ready or completed output review', durations: [150, 150, 150, 150, 150, 280] },
]

export const STATES = ROWS.map((row) => row.state)
export const ROW_BY_STATE = new Map(ROWS.map((row) => [row.state, row]))

/** The 16 clockwise look directions: 000 is up, not neutral. Rows 9 and 10 hold eight each. */
export const LOOK_DIRECTIONS = [
    { label: '000', expected: 'up' },
    { label: '022.5', expected: 'up-right' },
    { label: '045', expected: 'up-right' },
    { label: '067.5', expected: 'up-right' },
    { label: '090', expected: 'right' },
    { label: '112.5', expected: 'down-right' },
    { label: '135', expected: 'down-right' },
    { label: '157.5', expected: 'down-right' },
    { label: '180', expected: 'down' },
    { label: '202.5', expected: 'down-left' },
    { label: '225', expected: 'down-left' },
    { label: '247.5', expected: 'down-left' },
    { label: '270', expected: 'left' },
    { label: '292.5', expected: 'up-left' },
    { label: '315', expected: 'up-left' },
    { label: '337.5', expected: 'up-left' },
]
export const LOOK_LABELS = LOOK_DIRECTIONS.map((direction) => direction.label)

export const LOOK_ROWS = [
    { state: 'look-row-9', row: 9, directions: LOOK_LABELS.slice(0, 8), purpose: 'clockwise look directions from up through down-right' },
    { state: 'look-row-10', row: 10, directions: LOOK_LABELS.slice(8), purpose: 'clockwise look directions from down through up-left' },
]
export const LOOK_ROW_BY_NUMBER = new Map(LOOK_ROWS.map((row) => [row.row, row]))

/** The four-cardinal anchor strip, left to right. */
export const CARDINALS = [
    { label: '000', direction: 'up' },
    { label: '090', direction: 'right' },
    { label: '180', direction: 'down' },
    { label: '270', direction: 'left' },
]
export const CARDINAL_LABELS = CARDINALS.map((cardinal) => cardinal.label)

/** Row names in validation messages and contact sheets, by atlas row. */
export const ATLAS_ROW_NAMES = [...STATES, 'look-000-to-157.5', 'look-180-to-337.5']
export const CONTACT_ROW_NAMES = [...STATES, 'look 000-157.5', 'look 180-337.5']
export const ATLAS_ROW_FRAMES = [...ROWS.map((row) => row.frames), 8, 8]

/** Image files the image tool writes and the gallery shows. */
export const IMAGE_EXTENSIONS = ['.png', '.webp', '.jpeg', '.jpg']

/** Pixels with alpha above this belong to a sprite component (upstream's `> 16`). */
export const COMPONENT_ALPHA = 16

/**
 * Atlas geometry and the upstream thresholds measured in cell pixels, at `scale`: lengths scale
 * with the cell, pixel counts (areas) with its square. Thresholds measured on the generated
 * source images (component alpha, seed and noise areas, group padding, the cardinal strip's
 * source-slot checks) do not change with the atlas scale.
 */
export function petGeometry(scale) {
    if (!SCALES.includes(scale)) throw new Error(`unsupported atlas scale ${scale}`)
    const area = scale * scale
    const cellWidth = BASE_CELL_WIDTH * scale
    const cellHeight = BASE_CELL_HEIGHT * scale
    return {
        scale,
        cellWidth,
        cellHeight,
        atlasWidth: COLUMNS * cellWidth,
        atlasHeight: (rows) => rows * cellHeight,
        /**
         * Largest resize factor from a generated crop into a cell. Upstream never enlarges (1.0
         * at 1x). At 2x a cell pixel is half as large on screen, so the same rule allows 2.0: a
         * small source then looks exactly as large as in a 1x atlas instead of shrinking.
         * Cells that were already resampled (the idle frame used as neutral) are never enlarged.
         */
        maxSourceScale: scale,
        /** fit_to_cell keeps sprites inside (cell - 10) on each axis: 182x198 at 1x. */
        fitPadding: 10 * scale,
        /** assemble_extended_atlas normalization_scale: margin kept from the cell edges. */
        registrationMargin: 5 * scale,
        /** assemble_extended_atlas MIN_DETACHED_COMPONENT_PIXELS. */
        minDetachedComponentPixels: 128 * area,
        /** inspect_frames and the post-registration check: the band at the cell edge, and how much may be in it. */
        edgeMargin: 2 * scale,
        edgePixelThreshold: 24 * area,
        /** inspect_frames --min-used-pixels. */
        frameMinUsedPixels: 400 * area,
        /** validate_atlas --min-used-pixels. */
        atlasMinUsedPixels: 50 * area,
        /** measure_direction_continuity: hole rows, centre shift warning. */
        holeMinSpan: 64 * scale,
        holeMinTransparent: 32 * scale,
        centerDeltaWarning: 8 * scale,
        /** make_direction_qa_sheet FOCUS_PADDING around the zoomed head crop. */
        focusPadding: 18 * scale,
    }
}

/** inspect_frames defaults that do not depend on the cell size. */
export const INSPECT_RATIOS = {
    smallOutlierRatio: 0.35,
    largeOutlierRatio: 2.75,
}

/** validate_atlas --near-opaque-threshold: share of a used cell that may be non-transparent. */
export const NEAR_OPAQUE_THRESHOLD = 0.95

/** extract_cardinal_anchors defaults, measured on the generated strip's source slots. */
export const CARDINAL_SOURCE_CHECK = {
    edgeMargin: 2,
    edgePixelThreshold: 24,
    minUsedPixels: 400,
}

/** measure_direction_continuity ratio defaults. */
export const CONTINUITY_RATIOS = {
    diffOutlierRatio: 1.45,
    areaRatioWarning: 1.15,
}
