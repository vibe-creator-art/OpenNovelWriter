-- Story State facts take one of a fixed set of categories instead of a free predicate, and a source only says
-- where a fact was read. The launcher backs up the database first, and scripts/export-story-fact-predicates.cjs
-- writes every fact with its old predicate into that backup, the facts deleted here included.
--
-- 1. A fact that an active source invalidates is deleted with its evidence: a fact that is wrong is now edited or
--    deleted directly, so no source invalidates anything any more. Then every INVALIDATES row goes.
-- 2. "predicateKey" becomes "category". A predicate that is exactly one of the twelve categories keeps it, except an
--    EVENT with an end (an event has none); every other fact is UNCATEGORIZED, for the repair skill to file. The
--    object may now carry an entity and a value together, so that CHECK goes; the category's own values are
--    checked by the server, so a category can be added without a migration. "closedByEpisodeId" records the source
--    whose closeFacts ended a state, so the state opens again when that source stops counting.
-- 3. Evidence loses its role, and aliases their source kind.
-- 4. Novels get the switch for embedding in the background.
-- StoryRetrievalIndex stays: the app rebuilds the rows whose text or fact is gone.

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

-- ---------------------------------------------------------------------------------------------------------
-- 1. Invalidated facts

DELETE FROM "StoryFact"
WHERE "id" IN (
    SELECT v."factId"
    FROM "StoryFactEvidence" v
    JOIN "StoryEpisode" e ON e."id" = v."episodeId"
    WHERE v."role" = 'INVALIDATES' AND e."inactiveAt" IS NULL
);
DELETE FROM "StoryFactEvidence"
WHERE "role" = 'INVALIDATES' OR "factId" NOT IN (SELECT "id" FROM "StoryFact");

-- ---------------------------------------------------------------------------------------------------------
-- 2. Facts

-- RedefineTables
CREATE TABLE "new_StoryFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "subjectEntityId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "objectEntityId" TEXT,
    "objectValue" TEXT,
    "factText" TEXT NOT NULL,
    "validFromMomentId" TEXT,
    "validToMomentId" TEXT,
    "closedByEpisodeId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoryFact_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryFact_subjectEntityId_fkey" FOREIGN KEY ("subjectEntityId") REFERENCES "StoryEntity" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryFact_objectEntityId_fkey" FOREIGN KEY ("objectEntityId") REFERENCES "StoryEntity" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryFact_validFromMomentId_fkey" FOREIGN KEY ("validFromMomentId") REFERENCES "StoryMoment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StoryFact_validToMomentId_fkey" FOREIGN KEY ("validToMomentId") REFERENCES "StoryMoment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StoryFact_closedByEpisodeId_fkey" FOREIGN KEY ("closedByEpisodeId") REFERENCES "StoryEpisode" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    -- Prisma does not model CHECK constraints. The text check is kept from 20260812120000_add_story_state.
    CONSTRAINT "StoryFact_category_check" CHECK (length(trim("category")) > 0),
    CONSTRAINT "StoryFact_text_check" CHECK (length(trim("factText")) > 0)
);
INSERT INTO "new_StoryFact" ("category", "closedByEpisodeId", "createdAt", "factText", "id", "novelId", "objectEntityId", "objectValue", "subjectEntityId", "validFromMomentId", "validToMomentId")
SELECT
    CASE
        WHEN "predicateKey" = 'EVENT' AND "validToMomentId" IS NOT NULL THEN 'UNCATEGORIZED'
        WHEN "predicateKey" IN ('LOCATION', 'POSSESSION', 'CONDITION', 'IDENTITY', 'RELATION', 'ABILITY', 'KNOWLEDGE', 'BELIEF', 'INTENT', 'TRAIT', 'EVENT', 'OTHER')
            THEN "predicateKey"
        ELSE 'UNCATEGORIZED'
    END,
    NULL, "createdAt", "factText", "id", "novelId", "objectEntityId", "objectValue", "subjectEntityId", "validFromMomentId", "validToMomentId"
FROM "StoryFact";
DROP TABLE "StoryFact";
ALTER TABLE "new_StoryFact" RENAME TO "StoryFact";
CREATE INDEX "StoryFact_novelId_subjectEntityId_category_idx" ON "StoryFact"("novelId", "subjectEntityId", "category");
CREATE INDEX "StoryFact_novelId_category_idx" ON "StoryFact"("novelId", "category");
CREATE INDEX "StoryFact_closedByEpisodeId_idx" ON "StoryFact"("closedByEpisodeId");
CREATE INDEX "StoryFact_novelId_objectEntityId_idx" ON "StoryFact"("novelId", "objectEntityId");
CREATE INDEX "StoryFact_novelId_validFromMomentId_validToMomentId_idx" ON "StoryFact"("novelId", "validFromMomentId", "validToMomentId");

-- ---------------------------------------------------------------------------------------------------------
-- 3. Evidence and aliases

CREATE TABLE "new_StoryFactEvidence" (
    "factId" TEXT NOT NULL,
    "episodeId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("factId", "episodeId"),
    CONSTRAINT "StoryFactEvidence_factId_fkey" FOREIGN KEY ("factId") REFERENCES "StoryFact" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryFactEvidence_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "StoryEpisode" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_StoryFactEvidence" ("createdAt", "episodeId", "factId")
SELECT "createdAt", "episodeId", "factId" FROM "StoryFactEvidence";
DROP TABLE "StoryFactEvidence";
ALTER TABLE "new_StoryFactEvidence" RENAME TO "StoryFactEvidence";
CREATE INDEX "StoryFactEvidence_episodeId_idx" ON "StoryFactEvidence"("episodeId");

CREATE TABLE "new_StoryEntityAlias" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "normalizedAlias" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoryEntityAlias_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryEntityAlias_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "StoryEntity" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Kept from 20260812120000_add_story_state (Prisma does not model CHECK constraints).
    CONSTRAINT "StoryEntityAlias_alias_check" CHECK (length(trim("alias")) > 0)
);
INSERT INTO "new_StoryEntityAlias" ("alias", "createdAt", "entityId", "id", "normalizedAlias", "novelId")
SELECT "alias", "createdAt", "entityId", "id", "normalizedAlias", "novelId" FROM "StoryEntityAlias";
DROP TABLE "StoryEntityAlias";
ALTER TABLE "new_StoryEntityAlias" RENAME TO "StoryEntityAlias";
CREATE UNIQUE INDEX "StoryEntityAlias_entityId_normalizedAlias_key" ON "StoryEntityAlias"("entityId", "normalizedAlias");
CREATE INDEX "StoryEntityAlias_novelId_normalizedAlias_idx" ON "StoryEntityAlias"("novelId", "normalizedAlias");
CREATE INDEX "StoryEntityAlias_novelId_entityId_idx" ON "StoryEntityAlias"("novelId", "entityId");

-- ---------------------------------------------------------------------------------------------------------
-- 4. Novel settings

ALTER TABLE "Novel" ADD COLUMN "retrievalAutoEmbedding" BOOLEAN NOT NULL DEFAULT true;

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
