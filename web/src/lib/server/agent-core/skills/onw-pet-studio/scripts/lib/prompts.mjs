// Image prompts, copied from upstream hatch-pet v2 (prepare_pet_run.py). The wording was tuned
// upstream; only the Codex naming changed ("Codex pet" became "pet", and in the waiting row
// "the agent" needs approval instead of Codex). The brand-inspired preset and brand lines are
// left out, with the blank line the empty brand line leaves in the base prompt.
// Every request also passes background: transparent; the prompt wording alone does not set it.

export const STATE_PROMPTS = {
    idle: 'Calm low-distraction resting loop: subtle breathing, tiny blink, slight head/body bob, and only quiet persona-preserving motion.',
    'running-right': 'Dragging-right loop: show directional movement to the right through body and limb poses only.',
    'running-left': 'Dragging-left loop: show directional movement to the left through body and limb poses only.',
    waving: 'Greeting loop: paw or limb down, raised, tilted, and returning in a friendly attention gesture.',
    jumping: 'Hover jump loop: anticipation, lift, airborne peak, descent, and settle through body height.',
    failed: 'Blocked/failed loop: slumped or deflated reaction with sad or closed eyes.',
    waiting: 'Needs-input loop: expectant asking pose for approval, help, or user input.',
    running: 'Working loop: focused active-task processing, thinking, typing, scanning, or effortful concentration; not literal foot-running, jogging, sprinting, treadmill motion, raised knees, long steps, pumping arms, or directional travel.',
    review: 'Ready-review loop: focused inspection of completed output with lean, blink, narrowed eyes, head tilt, or paw pose.',
}

export const STATE_REQUIREMENTS = {
    idle: [
        'CRITICAL: idle is the low-distraction baseline state and the first frame is also used as the reduced-motion static pet.',
        'Use only subtle idle motion: gentle breathing, a tiny blink, a slight head or body bob, a very small material sway, or another quiet motion that fits the pet persona.',
        'Keep the pet essentially in the same pose, facing direction, silhouette, markings, palette, and prop state across all 6 frames.',
        'Idle variation must stay calm but still read as animation; do not repeat effectively identical copies across the loop.',
        'Do not show waving, walking, running, jumping, talking, working, reviewing, emotional reactions, large gestures, item interactions, or new props.',
        'Feet, base, body, or object anchor should remain planted or nearly planted.',
        'The first and last frames should be very close visually so the loop feels calm and does not pop.',
    ],
    waving: [
        'Show the greeting through paw, hand, wing, or limb pose only.',
        'Do not draw wave marks, motion arcs, lines, sparkles, symbols, or floating effects around the gesture.',
    ],
    jumping: [
        'Show the jump through pose and vertical body position only: anticipation, lift, airborne peak, descent, settle.',
        'Do not draw ground shadows, contact shadows, drop shadows, oval shadows, landing marks, dust, smears, bounce pads, or motion marks under the pet.',
        'Keep the background outside the pet fully transparent, with alpha 0 and no opaque patches.',
    ],
    failed: [
        'Show failure through slumped pose, drooping ears/limbs, closed or sad eyes, and lower body position.',
        'Tears, small smoke puffs, or tiny stars are allowed only if attached to or overlapping the pet silhouette and kept inside the same frame slot.',
        'Do not draw red X marks, floating symbols, detached stars, separated smoke clouds, falling tear drops, dust, or other loose effects.',
    ],
    waiting: [
        "Show that the agent needs approval, help, or user input through an expectant asking pose.",
        'Keep the motion patient and readable, without turning it into ordinary idle or review.',
    ],
    running: [
        'Show the pet actively working or processing, as if running a task: focused posture, busy hands or paws, purposeful bobbing, thinking motion, tool or prop motion only if already part of the pet identity, or other non-locomotion activity.',
        'Do not show literal foot-running, jogging, sprinting, treadmill motion, raised knees, long steps, pumping arms, directional travel, speed lines, dust clouds, floor shadows, motion trails, or detached motion effects.',
    ],
    review: [
        'Show review through lean, blink, narrowed eyes, head tilt, or paw/hand position.',
        'Do not add magnifying glasses, papers, code, UI, punctuation, symbols, or other new props unless they already exist in the base pet identity.',
    ],
    'running-right': [
        'Show directional drag movement to the right through body, limb, and prop movement only.',
        'The row must unmistakably face and travel right.',
        'The movement cadence must alternate visibly across the 8 frames instead of repeating one nearly static stride.',
        'Do not draw speed lines, dust clouds, floor shadows, motion trails, or detached motion effects.',
    ],
    'running-left': [
        'Show directional drag movement to the left through body, limb, and prop movement only.',
        'The row must unmistakably face and travel left.',
        'The movement cadence must alternate visibly across the 8 frames instead of repeating one nearly static stride.',
        'Do not draw speed lines, dust clouds, floor shadows, motion trails, or detached motion effects.',
    ],
}

export const PET_SAFE_STYLE =
    'Pet-safe sprite: compact full-body mascot, readable in a 192x208 cell, ' +
    'clear silhouette, simple face, stable palette/materials, and crisp edges ' +
    'for alpha-preserving sprite extraction.'

export const STYLE_PRESETS = {
    auto:
        'Infer the most appropriate pet-safe style from the user request and ' +
        'reference images, then keep that exact style consistent across every row.',
    pixel:
        'Pixel-art-adjacent digital mascot with a chunky silhouette, simple dark ' +
        'outline, limited palette, flat cel shading, and visible stepped edges.',
    plush:
        'Soft plush toy mascot with rounded stitched forms, fuzzy fabric feel, ' +
        'simple sewn details, and readable toy-like proportions.',
    clay:
        'Handmade clay or polymer-clay mascot with rounded sculpted forms, soft ' +
        'material texture, simple features, and clean readable edges.',
    sticker:
        'Polished sticker mascot with bold clean shapes, crisp outline, flat ' +
        'colors, and minimal highlight detail.',
    'flat-vector':
        'Flat vector-style mascot with simple geometric forms, crisp color areas, ' +
        'clean outline, and minimal shading.',
    '3d-toy':
        'Stylized 3D toy mascot with smooth rounded forms, simple materials, ' +
        'clear silhouette, and no photoreal complexity.',
    painterly:
        'Painterly mascot with simplified brush texture, readable forms, stable ' +
        'palette, and enough edge clarity for clean extraction.',
}

export const NATIVE_ALPHA_BACKGROUND = 'a transparent background with real alpha transparency'
export const NATIVE_ALPHA_BOUNDARY =
    'Keep every pixel outside the pet at alpha 0; preserve all foreground colors ' +
    'and genuine translucent sprite edges without a painted backdrop. '

export function styleContract(style, styleNotes) {
    const base = `${PET_SAFE_STYLE} Style \`${style}\`: ${STYLE_PRESETS[style]}`
    return styleNotes ? `${base} User style notes: ${styleNotes}.` : base
}

// Upstream writes each prompt with rstrip(), which drops the boundary sentence's trailing space.
const finish = (text) => text.trimEnd()

const requirementLines = (state, extra) => [...STATE_REQUIREMENTS[state], ...(extra ? [extra] : [])].map((line) => `- ${line}`).join('\n')

/** `pet` is the run.json record: name, id, notes, style, styleNotes. */
export function basePetPrompt(pet) {
    return finish(`Create one clean full-body reference sprite for pet ${pet.name}.

Pet identity: ${pet.notes}.
Style: ${styleContract(pet.style, pet.styleNotes)}

Place a single centered pose on ${NATIVE_ALPHA_BACKGROUND}. Keep the full pet visible, compact, readable at 192x208, and easy to animate. Preserve approved reference identity cues. No scenery, text, borders, checkerboard transparency, shadows, glows, detached effects, or extra props. ${NATIVE_ALPHA_BOUNDARY}`)
}

/** `note` becomes one more state requirement. */
export function rowPrompt(pet, { state, frames }, note = '') {
    return finish(`Create one horizontal animation strip for pet \`${pet.id}\`, state \`${state}\`.

Use the attached canonical base for identity. Use the attached layout guide only for slot count, spacing, centering, and padding; do not draw the guide.

Output exactly ${frames} full-body frames in one left-to-right row on ${NATIVE_ALPHA_BACKGROUND}. Treat the row as ${frames} invisible equal-width slots: one centered complete pose per slot, evenly spaced, with no overlap, clipping, empty slots, labels, or borders.

Identity: same pet in every frame: ${pet.notes}. Preserve silhouette, face, proportions, markings, palette, material, style, and props.
Style: ${styleContract(pet.style, pet.styleNotes)}
Animation continuity: keep apparent pet scale and baseline stable within the row unless the state itself intentionally changes vertical position, such as \`jumping\`. Move the pose within the slot instead of redrawing the pet larger or smaller frame to frame.

State action: ${STATE_PROMPTS[state]}

State requirements:
${requirementLines(state, note)}

Clean extraction: clean alpha-preserving edges, safe padding, no scenery, text, guide marks, checkerboard, shadows, glows, motion blur, speed lines, dust, detached effects, stray pixels, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}

/** Upstream's shorter retry prompt, for a row the image service returned no image for. */
export function retryRowPrompt(pet, { state, frames }, note = '') {
    return finish(`Create pet row \`${state}\` for \`${pet.id}\`: exactly ${frames} full-body frames in one horizontal strip on ${NATIVE_ALPHA_BACKGROUND}.

Use the attached canonical base for identity and the layout guide only for spacing. Same pet in every frame: ${pet.notes}. Preserve silhouette, face, palette, material, proportions, markings, and props.

Keep apparent pet scale and baseline stable within the row unless the state itself intentionally changes vertical position, such as \`jumping\`.

Action: ${STATE_PROMPTS[state]}

State requirements:
${requirementLines(state, note)}

One centered complete pose per invisible slot. No text, boxes, guide marks, scenery, shadows, glows, motion blur, speed lines, dust, detached effects, stray pixels, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}

function lookRowBoundaryContract(row) {
    if (row === 9) {
        return 'ROW-BOUNDARY LOCK: 157.5 must be one even 22.5-degree step before 180. ' +
            "Match the approved 180 pose's body size, baseline, planted anchor, " +
            'expression, and construction. Preserve the overall right-hand arc, but ' +
            'do not distort pupils, nose, or body geometry merely to exaggerate the subtle horizontal component.'
    }
    return "ROW-BOUNDARY LOCK: 180 must continue directly from row 9's 157.5, matching " +
        'its body size, baseline, planted anchor, expression, and construction. ' +
        '337.5 must be one even 22.5-degree step before 000: nearly up-facing while ' +
        'remaining on the overall left-hand arc. Do not distort pupils, nose, or body ' +
        'geometry merely to exaggerate the subtle horizontal component.'
}

const LOOK_ROW_LAYOUT_CONTRACT = `HARD LAYOUT AND CONTINUITY CONTRACT — DETERMINISTIC REGISTRATION: draw exactly eight separated pose groups in left-to-right direction order. Keep enough fully transparent space between neighboring poses that each complete pose can be detected without cutting through foreground. Approximate the guide's equal spacing, but do not distort a pose merely to hit an exact source-canvas coordinate; deterministic assembly will crop the eight ordered groups, then apply one shared scale and baseline.

Use the same body height, head size, baseline, and planted-body position across the generated family. Never overlap neighboring poses, merge two poses into one connected group, crop foreground at the outer canvas edge, or resize one pose independently.

Keep the feet, base, or lower torso planted at the same coordinates across all eight frames. Express direction through the eyes, face, head, upper body, and physically appropriate prop movement, not by moving, rotating, or rescaling the entire sprite.`

function lookRowScreenCoordinateContract(row) {
    if (row === 9) {
        return "SCREEN-COORDINATE LOCK: screen-right means the viewer's right image edge, " +
            "never the character's own right. The row should travel naturally through " +
            'the right half of the loop. Near-vertical 022.5 and 157.5 may have subtle ' +
            'horizontal cues; prioritize a coherent arc over exact pupil or nose placement.'
    }
    return "SCREEN-COORDINATE LOCK: screen-left means the viewer's left image edge, never " +
        "the character's own left. The row should travel naturally through the left half " +
        'of the loop. Near-vertical 202.5 and 337.5 may have subtle horizontal cues; ' +
        'prioritize a coherent arc over exact pupil or nose placement.'
}

function lookRowAxisContract(row) {
    const slots = row === 9
        ? [
            '1. `000`: vertical UP; no horizontal requirement.',
            '2. `022.5`: horizontal SCREEN-RIGHT and vertical UP.',
            '3. `045`: horizontal SCREEN-RIGHT and vertical UP.',
            '4. `067.5`: horizontal SCREEN-RIGHT and vertical UP.',
            '5. `090`: horizontal SCREEN-RIGHT; no vertical requirement.',
            '6. `112.5`: horizontal SCREEN-RIGHT and vertical DOWN.',
            '7. `135`: horizontal SCREEN-RIGHT and vertical DOWN.',
            '8. `157.5`: horizontal SCREEN-RIGHT and vertical DOWN.',
        ]
        : [
            '1. `180`: vertical DOWN; no horizontal requirement.',
            '2. `202.5`: horizontal SCREEN-LEFT and vertical DOWN.',
            '3. `225`: horizontal SCREEN-LEFT and vertical DOWN.',
            '4. `247.5`: horizontal SCREEN-LEFT and vertical DOWN.',
            '5. `270`: horizontal SCREEN-LEFT; no vertical requirement.',
            '6. `292.5`: horizontal SCREEN-LEFT and vertical UP.',
            '7. `315`: horizontal SCREEN-LEFT and vertical UP.',
            '8. `337.5`: horizontal SCREEN-LEFT and vertical UP.',
        ]
    return `DIRECTION TARGETS — use these to shape the coherent row, not as pixel-level landmark gates:

${slots.join('\n')}

Cardinals must be unmistakable. Intermediate poses should broadly occupy the intended quadrant and advance naturally through the ordered loop. Minor pupil, nose, eyelid, or aiming-feature deviations are acceptable when the overall direction, continuity, identity, and motion remain coherent. Do not deform the character merely to make every intermediate axis independently obvious.`
}

function lookRowPreReturnCheck(row) {
    const boundaryCheck = row === 9
        ? '157.5 does not flow evenly into 180'
        : '180 does not continue from 157.5 or 337.5 does not flow evenly into 000'
    return `PRE-RETURN CHECK: reject this result if it does not contain eight separated pose groups in the required order; neighboring poses overlap; foreground is cropped at the outer canvas edge; any frame changes sprite scale, body or head size, baseline, or planted-body position; the row visibly reverses into the wrong half of the loop; or ${boundaryCheck}. Minor intermediate pupil or nose deviations are not rejection reasons. Exact cell cropping, resizing, and recentering happen deterministically after generation.`
}

export function lookRowPrompt(pet, row, directions) {
    const referenceInstruction = row === 9
        ? 'The approved cardinal strip is authoritative for the up, screen-right, down, ' +
            'and screen-left pose families. Interpolate the intermediate directions as ' +
            'even 22.5-degree steps between those anchors.'
        : 'The approved cardinal strip and completed coherent row 9 are authoritative. ' +
            'Use the cardinals for direction meaning and row 9 for cross-row identity, scale, ' +
            'registration, and continuity.'
    return finish(`Create one horizontal look-direction strip for pet \`${pet.id}\`, atlas row ${row}.

Use the attached canonical base, completed standard contact sheet, layout guide, and approved four-cardinal strip for identity, scale, registration, spacing, direction semantics, and cross-row continuity. Read \`qa/look-mechanics.md\` and follow its pet-specific movement and eye/prop mechanics. ${referenceInstruction}

COHERENT SYNTHESIS LOCK: produce one unified eight-pose row. Do not paste, tile, or independently restyle individual cells. Every final cell must be drawn together with the same face construction, body proportions, line/render quality, lighting, materials, scale, baseline, and registration.

Output exactly 8 complete full-body frames in this exact left-to-right order: ${directions.join(', ')}. Degrees are clockwise: 000 is up, 090 right, 180 down, and 270 left. Neutral/front is not part of this row.

${lookRowAxisContract(row)}

${lookRowScreenCoordinateContract(row)}

${LOOK_ROW_LAYOUT_CONTRACT}

Place one centered pose in each invisible equal-width slot on ${NATIVE_ALPHA_BACKGROUND}. Change only the natural parts needed to express gaze: eyes, eyelids, head, face, neck, upper body, appendages, and constrained prop follow-through. Keep identity, silhouette, materials, palette, markings, and props consistent.

${lookRowBoundaryContract(row)}

${lookRowPreReturnCheck(row)}

Do not rotate, skew, or tilt the whole sprite to fake gaze. Do not add replacement/googly eyes, labels, degree text, arrows, clocks, grids, shadows, glows, scenery, detached effects, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}

/** Upstream's shorter retry prompt for a look row the image service returned no image for. */
export function retryLookRowPrompt(pet, row, directions) {
    return finish(`Create pet look row ${row} for \`${pet.id}\` as exactly 8 full-body frames in this order: ${directions.join(', ')}.

Use the canonical base, standard contact sheet, layout guide, approved four-cardinal strip, and \`qa/look-mechanics.md\`. Draw the complete eight-pose row as one coherent animation family, interpolating even 22.5-degree steps between the cardinal pose families. Keep the same pet identity, face construction, materials, palette, markings, and props. Each direction must read correctly at pet size and join continuously at the 000 and 180 boundaries.

${lookRowAxisContract(row)}

${LOOK_ROW_LAYOUT_CONTRACT}

${lookRowBoundaryContract(row)}

${lookRowPreReturnCheck(row)}

Use ${NATIVE_ALPHA_BACKGROUND}. One complete unclipped pose per invisible slot. No whole-sprite rotation, replacement eyes, labels, guide marks, shadows, glows, scenery, detached effects, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}

export function lookCardinalPrompt(pet) {
    return finish(`Create one horizontal four-cardinal anchor strip for pet \`${pet.id}\`.

Use the attached canonical base, completed standard contact sheet, and layout guide for exact identity, style, scale, baseline, face construction, materials, palette, markings, props, and spacing. Read \`qa/look-mechanics.md\` and use the pet's natural gaze mechanism.

Output exactly four centered complete full-body poses in this exact left-to-right order: \`000 up\`, \`090 screen-right\`, \`180 down\`, \`270 screen-left\`. Screen-left and screen-right always mean the viewer's image edges, never the character's own left or right.

For \`000\`, keep the face broadly frontal and point the eyes and natural head mechanism toward the TOP edge. For \`090\`, put the nose tip, pupils, face surface, or natural aiming feature on the screen-right side of the head center. For \`180\`, keep the face broadly frontal and point toward the BOTTOM edge. For \`270\`, apply the inverse screen-left landmark rule. Every cardinal must be unmistakable without labels.

Place one pose in each invisible equal-width slot on ${NATIVE_ALPHA_BACKGROUND} with generous padding. Keep scale, feet/base, lower body, and registration consistent across all four slots.

Do not rotate, skew, or tilt the whole sprite to fake gaze. Do not add replacement eyes, labels, degree text, arrows, boxes, guide marks, shadows, scenery, detached effects, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}

const CARDINAL_SCREEN_RULES = {
    '000': 'Keep the face broadly frontal and point the eyes and natural head mechanism toward the TOP edge.',
    '090': 'Put the nose tip, pupils, face surface, or natural aiming feature on the screen-right side of the head center.',
    180: 'Keep the face broadly frontal and point the eyes and natural head mechanism toward the BOTTOM edge.',
    270: 'Put the nose tip, pupils, face surface, or natural aiming feature on the screen-left side of the head center.',
}

export function lookCardinalRepairPrompt(pet, label, expectedDirection) {
    return finish(`Repair one cardinal anchor for pet \`${pet.id}\`: \`${label}\` means looking ${expectedDirection}.

Use the canonical base, completed standard contact sheet, approved cardinal-strip cells, and \`qa/look-mechanics.md\` for identity, scale, registration, and pet-specific gaze mechanics. ${CARDINAL_SCREEN_RULES[label]} Screen coordinates are viewer-relative.

Output one centered complete full-body pose on ${NATIVE_ALPHA_BACKGROUND} with generous padding. Keep the feet/base and lower body registered to the approved anchors. The requested cardinal must be unmistakable at final 192x208 display size.

Do not rotate, skew, or tilt the whole sprite to fake gaze. Do not add replacement eyes, labels, arrows, guide marks, shadows, scenery, detached effects, or painted background pixels. ${NATIVE_ALPHA_BOUNDARY}`)
}
