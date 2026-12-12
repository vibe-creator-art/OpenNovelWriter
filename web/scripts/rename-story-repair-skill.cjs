/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Finish step of migration 20261213150000_story_fact_categories, run by `scripts/data-migration.cjs finish` after
 * the other steps. The built-in preset skill-duq4w8 now repairs everything the Story State lists as pending and
 * is renamed 预设-修复过期来源 -> 预设-修复剧情状态. Updating a preset finds the installed copy by name, so
 * preset-copy-names.cjs gives the installed copies the new name, with their folders, the two lists, unsent drafts
 * that name them and the copies of shipped presets that mention the old name. It finds its work from the skill
 * folders themselves and changes nothing once done; a copy that keeps the old name because another skill has the
 * new one is reported at every start until the author settles it.
 *
 * One-time, like data-migration.cjs: remove after March 2027.
 */

const { renamePresetCopies } = require('./preset-copy-names.cjs')

const FROM = '预设-修复过期来源'
const TO = '预设-修复剧情状态'
const RENAMES = { 'skill-duq4w8': { from: FROM, to: TO } }

/** Returns the summary lines (one string), or null when there was nothing to do. */
function finishStoryRepairSkillRename(db, dataDir) {
    const counts = renamePresetCopies(db, dataDir, RENAMES)
    const parts = []
    if (counts.renamed > 0) parts.push(`gave ${counts.renamed} installed cop${counts.renamed === 1 ? 'y' : 'ies'} of ${FROM} the preset's new name ${TO}`)
    if (counts.drafts > 0) parts.push(`pointed ${counts.drafts} unsent draft(s) at the renamed skill`)
    if (counts.mentions > 0) parts.push(`wrote the new name into ${counts.mentions} preset skill(s) that mention it`)
    const lines = []
    if (parts.length > 0) lines.push(`Story repair skill: ${parts.join(', ')}.`)
    if (counts.clashes.length > 0) {
        lines.push(`Story repair skill: these copies keep the name ${FROM} because another skill already has the name ${TO}, so updating the preset would replace that skill instead; rename one of them by hand: ${counts.clashes.join(', ')}.`)
    }
    if (counts.unnamed.length > 0) {
        lines.push(`Story repair skill: could not give these copies the name ${TO} (no plain name line in SKILL.md); rename them by hand: ${counts.unnamed.join(', ')}.`)
    }
    return lines.length > 0 ? lines.join('\n') : null
}

module.exports = { finishStoryRepairSkillRename }
