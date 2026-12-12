// What the model needs of Story State records. The database rows carry evidence, hashes and
// whole chapter summaries; a result that returns them raw runs to tens of thousands of characters.

import type { StoryEpisodeSyncStatus } from '@/lib/server/story-state'

type MomentRef = { id: string; label: string } | null | undefined

/**
 * A fact's sources as far as these shapes need them. `syncStatus` is there when the episode was read with
 * its chapter's summary (attachEpisodeSyncStatus); without it no fact counts as stale.
 */
export type StoryFactEvidenceRecord = {
    episode: { id: string; inactiveAt: Date | string | null; syncStatus?: StoryEpisodeSyncStatus }
}

type FactRecord = {
    id: string
    category: string
    subjectEntityId: string
    subjectEntity: { name: string }
    objectEntityId: string | null
    objectEntity: { name: string } | null
    objectValue: string | null
    factText: string
    validFromMoment?: MomentRef
    validToMoment?: MomentRef
    evidence: StoryFactEvidenceRecord[]
}

type EntityRecord = {
    id: string
    name: string
    kind: string
    summary: string | null
    termId: string | null
    aliases: Array<{ alias: string }>
}

/**
 * Whether a fact still has a source, and whether every source it has was read from a summary that has
 * changed or been emptied since. Only sources that still count (no `inactiveAt`) are looked at.
 */
export function storyFactSourcing(fact: { evidence: StoryFactEvidenceRecord[] }) {
    const active = fact.evidence.filter((evidence) => !evidence.episode.inactiveAt)
    return {
        episodeIds: active.map((evidence) => evidence.episode.id),
        sourced: active.length > 0,
        stale: active.length > 0 && active.every((evidence) =>
            evidence.episode.syncStatus === 'outdated' || evidence.episode.syncStatus === 'source_empty'),
    }
}

function momentRef(moment: MomentRef) {
    return moment ? { id: moment.id, label: moment.label } : null
}

/** Who, what, since when and until when, and the sources that still count. */
export function slimStoryFact(fact: FactRecord) {
    const { episodeIds, sourced, stale } = storyFactSourcing(fact)
    return {
        id: fact.id,
        category: fact.category,
        subjectEntityId: fact.subjectEntityId,
        subject: fact.subjectEntity.name,
        ...(fact.objectEntityId ? { objectEntityId: fact.objectEntityId, object: fact.objectEntity?.name ?? '' } : {}),
        ...(fact.objectValue ? { value: fact.objectValue } : {}),
        factText: fact.factText,
        validFrom: momentRef(fact.validFromMoment),
        validTo: momentRef(fact.validToMoment),
        episodeIds,
        ...(sourced ? {} : { unsourced: true as const }),
        ...(stale ? { stale: true as const } : {}),
    }
}

export function slimStoryEntity(entity: EntityRecord) {
    return {
        id: entity.id,
        name: entity.name,
        kind: entity.kind,
        ...(entity.summary ? { summary: entity.summary } : {}),
        ...(entity.termId ? { termId: entity.termId } : {}),
        ...(entity.aliases.length > 0 ? { aliases: entity.aliases.map((alias) => alias.alias) } : {}),
    }
}
