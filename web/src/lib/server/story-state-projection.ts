// The Agent's read-only copy of Story State: the files of novel/story-state/. They are written from the same
// snapshot the editor views read, and decide "holds now" and "happens at" with the same functions, so the Agent
// and the author see one ledger. The Agent searches them with grep on books with thousands of facts: every fact
// is one line that names its subject, with its ids in a trailing HTML comment.

import type { StoryStatePendingDetail } from '@/lib/server/story-state'
import {
    STORED_STORY_FACT_CATEGORIES,
    isStoryEvent,
    storyFactHolds,
    storyFactPhase,
    type StoryStateChapterRef,
    type StoryStateFact,
    type StoryStateSnapshot,
} from '@/lib/story-state-model'

/** Every file of novel/story-state/. Anything else found in that folder is removed when it is written. */
export const STORY_STATE_PROJECTION_FILES = ['now.md', 'timeline.md', 'entities.md', 'pending.md'] as const
export type StoryStateProjectionFile = (typeof STORY_STATE_PROJECTION_FILES)[number]

/** pending.md lists this many unrecorded chapters, then only counts the rest. */
export const LISTED_UNRECORDED_CHAPTERS = 50

type Ledger = {
    names: Map<string, string>
    entityRank: Map<string, number>
    moments: Map<string, { label: string; storyOrder: number }>
}

/** Text that must stay on one line of the file. */
function oneLine(text: string) {
    return text.replace(/\s+/gu, ' ').trim()
}

function categoryRank(category: string) {
    const index = (STORED_STORY_FACT_CATEGORIES as readonly string[]).indexOf(category)
    return index < 0 ? STORED_STORY_FACT_CATEGORIES.length : index
}

function orderOf(ledger: Ledger, momentId: string | null) {
    return momentId ? ledger.moments.get(momentId)?.storyOrder ?? null : null
}

function phaseInput(ledger: Ledger, fact: StoryStateFact) {
    return { category: fact.category, fromOrder: orderOf(ledger, fact.validFromMomentId), toOrder: orderOf(ledger, fact.validToMomentId) }
}

function momentLabel(ledger: Ledger, momentId: string) {
    return oneLine(ledger.moments.get(momentId)?.label ?? momentId)
}

/** By the order the entities are listed in, then by category, then as recorded. */
function sortFacts(ledger: Ledger, facts: StoryStateFact[]) {
    const recorded = new Map(facts.map((fact, index) => [fact.id, index]))
    const rank = (fact: StoryStateFact) => ledger.entityRank.get(fact.subjectEntityId) ?? ledger.entityRank.size
    return [...facts].sort((left, right) =>
        rank(left) - rank(right)
        || categoryRank(left.category) - categoryRank(right.category)
        || (orderOf(ledger, left.validFromMomentId) ?? -1) - (orderOf(ledger, right.validFromMomentId) ?? -1)
        || recorded.get(left.id)! - recorded.get(right.id)!)
}

/** `林羽 — RELATION → 玄机子 (师徒): 林羽拜玄机子为师。` */
function factBody(ledger: Ledger, fact: StoryStateFact) {
    const subject = ledger.names.get(fact.subjectEntityId) ?? fact.subjectEntityId
    const object = fact.objectEntityId ? ledger.names.get(fact.objectEntityId) ?? fact.objectEntityId : null
    const what = [
        fact.category,
        object ? `→ ${oneLine(object)}` : '',
        fact.objectValue ? `(${oneLine(fact.objectValue)})` : '',
    ].filter(Boolean).join(' ')
    return `${oneLine(subject)} — ${what}: ${oneLine(fact.factText)}`
}

function factComment(fact: StoryStateFact) {
    return `<!-- fact_id: ${fact.id}; episode_ids: ${fact.sourceIds.join(',')}${fact.stale ? '; stale: true' : ''} -->`
}

function chapterName(chapter: StoryStateChapterRef | null) {
    if (!chapter) return 'No chapter'
    const title = oneLine(chapter.title)
    return title ? `Chapter ${chapter.number} · ${title}` : `Chapter ${chapter.number}`
}

function buildNow(snapshot: StoryStateSnapshot, ledger: Ledger) {
    const holding = sortFacts(ledger, snapshot.facts.filter((fact) =>
        fact.sourceIds.length > 0 && storyFactHolds(storyFactPhase(phaseInput(ledger, fact), null))))
    const groups = new Map<string, StoryStateFact[]>()
    for (const fact of holding) groups.set(fact.subjectEntityId, [...(groups.get(fact.subjectEntityId) ?? []), fact])

    const lines = [
        '# Story State Now',
        '',
        'The states that hold now, grouped by the person or thing they are about and ordered by category. Only facts that have a source; events and states that have ended are in timeline.md. "since" names the moment a state started; a state without it has held since before the story began. `stale: true`: every chapter summary it was read from has changed since it was recorded.',
        '',
    ]
    if (groups.size === 0) lines.push('No state holds now.', '')
    for (const [entityId, facts] of groups) {
        lines.push(`## ${oneLine(ledger.names.get(entityId) ?? entityId)} <!-- entity_id: ${entityId} -->`, '')
        for (const fact of facts) {
            const since = fact.validFromMomentId ? ` (since ${momentLabel(ledger, fact.validFromMomentId)})` : ''
            lines.push(`- ${factBody(ledger, fact)}${since} ${factComment(fact)}`)
        }
        lines.push('')
    }
    return lines.join('\n')
}

function buildTimeline(snapshot: StoryStateSnapshot, ledger: Ledger) {
    type AtMoment = { happens: StoryStateFact[]; starts: StoryStateFact[]; ends: StoryStateFact[] }
    const byMoment = new Map<string, AtMoment>()
    const at = (momentId: string) => {
        let entry = byMoment.get(momentId)
        if (!entry) byMoment.set(momentId, entry = { happens: [], starts: [], ends: [] })
        return entry
    }
    const unplaced: StoryStateFact[] = []
    for (const fact of sortFacts(ledger, snapshot.facts.filter((item) => item.sourceIds.length > 0))) {
        const input = phaseInput(ledger, fact)
        if (fact.validFromMomentId && input.fromOrder !== null) {
            const phase = storyFactPhase(input, input.fromOrder)
            if (phase === 'happens') at(fact.validFromMomentId).happens.push(fact)
            else if (phase === 'starts') at(fact.validFromMomentId).starts.push(fact)
        } else if (isStoryEvent(fact)) {
            unplaced.push(fact)
        }
        if (fact.validToMomentId && input.toOrder !== null && storyFactPhase(input, input.toOrder) === 'ends') {
            at(fact.validToMomentId).ends.push(fact)
        }
    }

    const lines = [
        '# Story Timeline',
        '',
        'Every moment in story order: the order things happen in the story, not the order of the chapters. Under each moment: the events that happen at it, the states that start at it, and the states that end at it (at its end moment a state no longer holds). Each line starts with its moment\'s label. Only facts that have a source.',
        '',
    ]
    if (snapshot.moments.length === 0) lines.push('No moments yet.', '')
    for (const [index, moment] of snapshot.moments.entries()) {
        const source = moment.sourceChapter ? `; source_chapter_id: ${moment.sourceChapter.id}` : ''
        lines.push(`## ${index + 1}. ${oneLine(moment.label)} <!-- moment_id: ${moment.id}${source} -->`, '')
        const entry = byMoment.get(moment.id)
        if (!entry) continue
        const label = oneLine(moment.label)
        for (const fact of entry.happens) lines.push(`- [${label}] happens: ${factBody(ledger, fact)} ${factComment(fact)}`)
        for (const fact of entry.starts) {
            const until = fact.validToMomentId ? ` (until ${momentLabel(ledger, fact.validToMomentId)})` : ''
            lines.push(`- [${label}] starts: ${factBody(ledger, fact)}${until} ${factComment(fact)}`)
        }
        for (const fact of entry.ends) {
            const since = fact.validFromMomentId ? ` (since ${momentLabel(ledger, fact.validFromMomentId)})` : ''
            lines.push(`- [${label}] ends: ${factBody(ledger, fact)}${since} ${factComment(fact)}`)
        }
        lines.push('')
    }
    if (unplaced.length > 0) {
        lines.push('## Events not placed in time', '')
        for (const fact of unplaced) lines.push(`- [no moment] happens: ${factBody(ledger, fact)} ${factComment(fact)}`)
        lines.push('')
    }
    return lines.join('\n')
}

function buildEntities(snapshot: StoryStateSnapshot) {
    const lines = [
        '# Story Entities',
        '',
        'The people and things of the ledger with their aliases. `kind` is what it is; `term_id` is the term it is bound to.',
        '',
    ]
    if (snapshot.entities.length === 0) lines.push('No entities yet.', '')
    for (const entity of snapshot.entities) {
        lines.push(`## ${oneLine(entity.name)} <!-- entity_id: ${entity.id}; kind: ${entity.kind}${entity.termId ? `; term_id: ${entity.termId}` : ''} -->`, '')
        if (entity.aliases.length > 0) lines.push(`Aliases: ${entity.aliases.map((alias) => oneLine(alias.alias)).join('、')}`, '')
        if (entity.summary?.trim()) lines.push(entity.summary.trim(), '')
    }
    return lines.join('\n')
}

function buildPending(pending: StoryStatePendingDetail) {
    const { chapters, outdatedSources, unsourcedFacts, uncategorizedFactCount, duplicateEntities, unrecordedChapters } = pending
    const lines = ['# Story State Pending', '']
    const repairs = outdatedSources.length + unsourcedFacts.length + uncategorizedFactCount + duplicateEntities.length
    if (repairs === 0 && unrecordedChapters.length === 0) {
        lines.push(chapters.withSummary > 0
            ? `Nothing is pending. All ${chapters.withSummary} chapters that have a summary are recorded.`
            : 'Nothing is pending.', '')
        return lines.join('\n')
    }
    lines.push(
        `Outdated sources: ${outdatedSources.length} · Unsourced facts: ${unsourcedFacts.length} · Uncategorized facts: ${uncategorizedFactCount} · Duplicate groups: ${duplicateEntities.length} · Chapters recorded: ${chapters.recorded} of the ${chapters.withSummary} that have a summary`,
        '',
    )
    if (outdatedSources.length > 0) {
        lines.push(
            `## Outdated sources (${outdatedSources.length})`,
            '',
            'Chapters whose summary changed (outdated) or was emptied (source_empty) after they were recorded. Their facts still count, marked stale, until the chapter is recorded again.',
            '',
            ...outdatedSources.map((source) => {
                const chapterId = source.chapter ? `; chapter_id: ${source.chapter.id}` : ''
                return `- ${chapterName(source.chapter)}: ${source.syncStatus}, ${source.factCount} fact${source.factCount === 1 ? '' : 's'} <!-- episode_id: ${source.sourceId}${chapterId}; sync_status: ${source.syncStatus} -->`
            }),
            '',
        )
    }
    if (unsourcedFacts.length > 0) {
        lines.push(
            `## Unsourced facts (${unsourcedFacts.length})`,
            '',
            'Facts none of whose sources counts any more. query_story_state with pendingOnly: true lists them, each with the sources it was read from.',
            '',
        )
    }
    if (uncategorizedFactCount > 0) {
        lines.push(
            `## Uncategorized facts (${uncategorizedFactCount})`,
            '',
            'Facts not filed under a category yet. query_story_state with category: "UNCATEGORIZED" lists them.',
            '',
        )
    }
    if (duplicateEntities.length > 0) {
        lines.push(
            `## Duplicate entities (${duplicateEntities.length})`,
            '',
            'People or things that share a name or an alias exactly, one group per line.',
            '',
            ...duplicateEntities.map((group) =>
                `- ${group.map((entity) => `${oneLine(entity.name)} (${entity.kind})`).join(', ')} <!-- entity_ids: ${group.map((entity) => entity.id).join(', ')} -->`),
            '',
        )
    }
    if (unrecordedChapters.length > 0) {
        const rest = unrecordedChapters.length - LISTED_UNRECORDED_CHAPTERS
        lines.push(
            `## Chapters not recorded yet (${unrecordedChapters.length})`,
            '',
            'Chapters that have a summary but are not in the ledger yet, in book order.',
            '',
            ...unrecordedChapters.slice(0, LISTED_UNRECORDED_CHAPTERS).map((chapter) => `- ${chapterName(chapter)} <!-- chapter_id: ${chapter.id} -->`),
            ...(rest > 0 ? [`- … and ${rest} more chapter${rest === 1 ? '' : 's'}.`] : []),
            '',
        )
    }
    return lines.join('\n')
}

/** The content of each file of novel/story-state/. */
export function buildStoryStateProjection(
    snapshot: StoryStateSnapshot,
    pending: StoryStatePendingDetail,
): Record<StoryStateProjectionFile, string> {
    const ledger: Ledger = {
        names: new Map(snapshot.entities.map((entity) => [entity.id, entity.name])),
        entityRank: new Map(snapshot.entities.map((entity, index) => [entity.id, index])),
        moments: new Map(snapshot.moments.map((moment) => [moment.id, { label: moment.label, storyOrder: moment.storyOrder }])),
    }
    return {
        'now.md': buildNow(snapshot, ledger),
        'timeline.md': buildTimeline(snapshot, ledger),
        'entities.md': buildEntities(snapshot),
        'pending.md': buildPending(pending),
    }
}
