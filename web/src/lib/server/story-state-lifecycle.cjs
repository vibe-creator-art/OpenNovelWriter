/**
 * A deleted chapter's summary sources stop counting. The states they ended (closeFacts) hold again, since
 * nothing else says they ended; their facts keep their links, so a fact with no other source shows as
 * having none. Runs inside the transaction that deletes the chapter.
 */
async function deactivateStoryEpisodesForChapter(db, chapterId) {
    const episodes = await db.storyEpisode.findMany({
        where: { sourceChapterId: chapterId, sourceKind: 'CHAPTER_SUMMARY', inactiveAt: null },
        select: { id: true },
    })
    const episodeIds = episodes.map((episode) => episode.id)
    if (episodeIds.length === 0) return { episodeIds, reopenedFactIds: [] }
    await db.storyEpisode.updateMany({
        where: { id: { in: episodeIds } },
        data: { inactiveAt: new Date(), inactiveReason: 'SOURCE_DELETED' },
    })
    const reopenedFactIds = await reopenStoryFactsClosedBy(db, episodeIds)
    return { episodeIds, reopenedFactIds }
}

/** States ended by these sources hold again. Returns their ids. */
async function reopenStoryFactsClosedBy(db, episodeIds) {
    if (episodeIds.length === 0) return []
    const facts = await db.storyFact.findMany({
        where: { closedByEpisodeId: { in: episodeIds } },
        select: { id: true },
    })
    const factIds = facts.map((fact) => fact.id)
    if (factIds.length > 0) {
        await db.storyFact.updateMany({
            where: { id: { in: factIds } },
            data: { validToMomentId: null, closedByEpisodeId: null },
        })
    }
    return factIds
}

module.exports = { deactivateStoryEpisodesForChapter, reopenStoryFactsClosedBy }
