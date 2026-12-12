-- Scene removal: the manuscript is Act -> Chapter and the
-- chapter holds the prose. The launcher backs up the database first; afterwards `scripts/data-migration.cjs finish`
-- (scripts/remove-scenes.cjs) does what SQL cannot: the content hash of the merged story sources, the prompt
-- templates, the user's skill folders and the Agent's workspace files. It works while "_SceneChapterMap" (scene id
-- -> chapter id), which this migration leaves behind, exists, and drops it last.
--
-- A chapter with one scene takes that scene's prose as it is. A chapter with several takes the prose of the
-- scenes that are not empty, in order, with an <hr> between them; an <hr> counts no words, so the chapter's word
-- count, the sum of its scenes', stays. Summaries are trimmed and joined in the same order with a blank line;
-- label and term ids are the union in the order first seen. Pending Agent edits in a chapter of several scenes
-- are accepted, as are those whose scene is gone; edits of chapters that no longer exist go. Retrieval rows stay
-- only where the prose did not change (one scene). Where a chapter had two or more active scene-summary story
-- sources, one merged chapter-summary source with all their evidence takes their place.

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

-- ---------------------------------------------------------------------------------------------------------
-- Working tables (dropped at the end, except "_SceneChapterMap")

-- Every scene of an existing chapter with its place there: "position" counts from 1 by order, then id; "scenes"
-- is how many the chapter has. A scene is empty when its prose is only whitespace and empty paragraphs, the way
-- the editor stores an empty page; anything else (an image, a continuation panel) keeps it. "summary" is the
-- scene's summary without the whitespace JavaScript's trim() removes, NULL when nothing is left.
CREATE TABLE "_remove_scenes_scene" (
    "sceneId" TEXT NOT NULL PRIMARY KEY,
    "chapterId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "scenes" INTEGER NOT NULL,
    "empty" INTEGER NOT NULL,
    "summary" TEXT
);
INSERT INTO "_remove_scenes_scene" ("sceneId", "chapterId", "position", "scenes", "empty", "summary")
SELECT s."id", s."chapterId",
    ROW_NUMBER() OVER (PARTITION BY s."chapterId" ORDER BY s."order", s."id"),
    count(*) OVER (PARTITION BY s."chapterId"),
    trim(replace(replace(replace(replace(s."content", '<p></p>', ''), '<p><br></p>', ''), '<p><br/></p>', ''), '<p><br /></p>', ''),
        char(9, 10, 11, 12, 13, 32)) = '',
    nullif(trim(s."summary", char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200,
        8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)), '')
FROM "Scene" s
JOIN "Chapter" c ON c."id" = s."chapterId";

-- The label and term ids of each chapter's scenes, each once, with the place it is first seen (scene, then index
-- in the scene's list). A list that is not a JSON array and an entry that is not a string are skipped.
CREATE TABLE "_remove_scenes_id" (
    "chapterId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "first" INTEGER NOT NULL,
    PRIMARY KEY ("chapterId", "kind", "value")
);
INSERT INTO "_remove_scenes_id" ("chapterId", "kind", "value", "first")
SELECT "chapterId", 'label', "value", min("rank")
FROM (
    SELECT x."chapterId", j."value", ROW_NUMBER() OVER (PARTITION BY x."chapterId" ORDER BY x."position", j."key") AS "rank"
    FROM "_remove_scenes_scene" x
    JOIN "Scene" s ON s."id" = x."sceneId",
        json_each(CASE WHEN json_valid(s."labelIdsJson") THEN CASE WHEN json_type(s."labelIdsJson") = 'array' THEN s."labelIdsJson" END END) j
    WHERE j."type" = 'text'
)
GROUP BY "chapterId", "value";
INSERT INTO "_remove_scenes_id" ("chapterId", "kind", "value", "first")
SELECT "chapterId", 'term', "value", min("rank")
FROM (
    SELECT x."chapterId", j."value", ROW_NUMBER() OVER (PARTITION BY x."chapterId" ORDER BY x."position", j."key") AS "rank"
    FROM "_remove_scenes_scene" x
    JOIN "Scene" s ON s."id" = x."sceneId",
        json_each(CASE WHEN json_valid(s."termIdsJson") THEN CASE WHEN json_type(s."termIdsJson") = 'array' THEN s."termIdsJson" END END) j
    WHERE j."type" = 'text'
)
GROUP BY "chapterId", "value";

-- The active scene-summary story sources of each chapter that has two or more of them: they give way to one
-- merged chapter-summary source.
CREATE TABLE "_remove_scenes_episode" (
    "episodeId" TEXT NOT NULL PRIMARY KEY,
    "chapterId" TEXT NOT NULL,
    "position" INTEGER NOT NULL
);
INSERT INTO "_remove_scenes_episode" ("episodeId", "chapterId", "position")
SELECT "episodeId", "chapterId", "position"
FROM (
    SELECT e."id" AS "episodeId", x."chapterId", x."position", count(*) OVER (PARTITION BY x."chapterId") AS "sources"
    FROM "StoryEpisode" e
    JOIN "_remove_scenes_scene" x ON x."sceneId" = e."sourceSceneId"
    WHERE e."sourceKind" = 'SCENE_SUMMARY' AND e."inactiveAt" IS NULL
)
WHERE "sources" > 1;

-- The merged source of each such chapter. Its content is theirs in scene order with a blank line between them;
-- its hash is left empty for the finish step, which hashes it the way story-state.ts does. Its reference moment
-- is the latest in story time among theirs, so a query as of an earlier moment never returns text about later
-- events. It revises the first of them that no other source revises yet (replacesEpisodeId is unique).
CREATE TABLE "_remove_scenes_merged" (
    "chapterId" TEXT NOT NULL PRIMARY KEY,
    "episodeId" TEXT NOT NULL,
    "novelId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "referenceMomentId" TEXT,
    "replacesEpisodeId" TEXT
);
INSERT INTO "_remove_scenes_merged" ("chapterId", "episodeId", "novelId", "content", "referenceMomentId", "replacesEpisodeId")
SELECT c."id", lower(hex(randomblob(12))), c."novelId",
    (SELECT group_concat(e."content", char(10, 10) ORDER BY o."position")
     FROM "_remove_scenes_episode" o JOIN "StoryEpisode" e ON e."id" = o."episodeId"
     WHERE o."chapterId" = c."id"),
    (SELECT m."id"
     FROM "_remove_scenes_episode" o
     JOIN "StoryEpisode" e ON e."id" = o."episodeId"
     JOIN "StoryMoment" m ON m."id" = e."referenceMomentId"
     WHERE o."chapterId" = c."id"
     ORDER BY m."storyOrder" DESC, o."position" DESC LIMIT 1),
    (SELECT o."episodeId"
     FROM "_remove_scenes_episode" o
     WHERE o."chapterId" = c."id"
        AND NOT EXISTS (SELECT 1 FROM "StoryEpisode" r WHERE r."replacesEpisodeId" = o."episodeId")
     ORDER BY o."position" LIMIT 1)
FROM "Chapter" c
WHERE c."id" IN (SELECT "chapterId" FROM "_remove_scenes_episode");

-- ---------------------------------------------------------------------------------------------------------
-- 1. Chapters take the prose, summary, labels and terms of their scenes

ALTER TABLE "Chapter" ADD COLUMN "content" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Chapter" ADD COLUMN "summary" TEXT;
ALTER TABLE "Chapter" ADD COLUMN "labelIdsJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Chapter" ADD COLUMN "termIdsJson" TEXT NOT NULL DEFAULT '[]';

UPDATE "Chapter" SET
    "content" = CASE
        WHEN (SELECT x."scenes" FROM "_remove_scenes_scene" x WHERE x."chapterId" = "Chapter"."id" LIMIT 1) = 1
            THEN (SELECT s."content" FROM "_remove_scenes_scene" x JOIN "Scene" s ON s."id" = x."sceneId" WHERE x."chapterId" = "Chapter"."id")
        ELSE coalesce((
            SELECT group_concat(s."content", '<hr>' ORDER BY x."position")
            FROM "_remove_scenes_scene" x JOIN "Scene" s ON s."id" = x."sceneId"
            WHERE x."chapterId" = "Chapter"."id" AND NOT x."empty"), '')
    END,
    "summary" = (
        SELECT group_concat(x."summary", char(10, 10) ORDER BY x."position")
        FROM "_remove_scenes_scene" x
        WHERE x."chapterId" = "Chapter"."id" AND x."summary" IS NOT NULL),
    "labelIdsJson" = (
        SELECT json_group_array(i."value" ORDER BY i."first")
        FROM "_remove_scenes_id" i
        WHERE i."chapterId" = "Chapter"."id" AND i."kind" = 'label'),
    "termIdsJson" = (
        SELECT json_group_array(i."value" ORDER BY i."first")
        FROM "_remove_scenes_id" i
        WHERE i."chapterId" = "Chapter"."id" AND i."kind" = 'term');

-- What the finish step and the prompt rewrite read scene ids through.
CREATE TABLE "_SceneChapterMap" ("sceneId" TEXT PRIMARY KEY, "chapterId" TEXT NOT NULL);
INSERT INTO "_SceneChapterMap" ("sceneId", "chapterId") SELECT "sceneId", "chapterId" FROM "_remove_scenes_scene";

-- ---------------------------------------------------------------------------------------------------------
-- 2. Agent edits, continuation drafts and retrieval rows, by chapter

-- CreateTable
CREATE TABLE "ManuscriptEdit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "sessionId" TEXT,
    "beforeHtml" TEXT NOT NULL DEFAULT '',
    "afterHtml" TEXT NOT NULL DEFAULT '',
    "beforeText" TEXT NOT NULL DEFAULT '',
    "afterText" TEXT NOT NULL DEFAULT '',
    "afterAnchorHtml" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ManuscriptEdit_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ManuscriptEdit_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "Chapter" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Rows keep their ids (conversations refer to them). An anchor is the blocks after the edit that tell its place
-- apart, and blocks that run to the end of the chapter tell it apart for certain. An empty anchor means the edit
-- ends its scene; when prose of later scenes follows in the chapter, the anchor becomes all of it, from the <hr>
-- after the edit's scene to the end, since one <hr> alone may stand in several places.
INSERT INTO "ManuscriptEdit" ("afterAnchorHtml", "afterHtml", "afterText", "beforeHtml", "beforeText", "chapterId", "createdAt", "id", "novelId", "sessionId", "status", "updatedAt")
SELECT
    CASE WHEN e."afterAnchorHtml" = '' AND x."empty" = 0 THEN coalesce((
            SELECT '<hr>' || group_concat(s."content", '<hr>' ORDER BY later."position")
            FROM "_remove_scenes_scene" later JOIN "Scene" s ON s."id" = later."sceneId"
            WHERE later."chapterId" = x."chapterId" AND later."position" > x."position" AND NOT later."empty"), '')
        ELSE e."afterAnchorHtml" END,
    e."afterHtml", e."afterText", e."beforeHtml", e."beforeText", c."id", e."createdAt", e."id", e."novelId", e."sessionId",
    CASE WHEN e."status" = 'pending' AND (x."sceneId" IS NULL OR x."scenes" > 1) THEN 'accepted' ELSE e."status" END,
    e."updatedAt"
FROM "SceneEdit" e
LEFT JOIN "_remove_scenes_scene" x ON x."sceneId" = e."sceneId"
JOIN "Chapter" c ON c."id" = coalesce(x."chapterId", e."chapterId");
DROP TABLE "SceneEdit";
CREATE INDEX "ManuscriptEdit_novelId_status_idx" ON "ManuscriptEdit"("novelId", "status");
CREATE INDEX "ManuscriptEdit_chapterId_status_idx" ON "ManuscriptEdit"("chapterId", "status");

-- CreateTable
CREATE TABLE "ContinuationDraft" (
    "panelId" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "agentSessionId" TEXT,
    "promptSnapshotJson" TEXT,
    "content" TEXT NOT NULL DEFAULT '',
    "planning" TEXT NOT NULL DEFAULT '',
    "reasoning" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ContinuationDraft_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "ContinuationDraft" ("agentSessionId", "chapterId", "content", "createdAt", "novelId", "panelId", "planning", "promptSnapshotJson", "reasoning", "updatedAt", "updatedBy")
SELECT d."agentSessionId", coalesce(x."chapterId", d."chapterId"), d."content", d."createdAt", d."novelId", d."panelId", d."planning",
    d."promptSnapshotJson", d."reasoning", d."updatedAt", d."updatedBy"
FROM "SceneContinuationDraft" d
LEFT JOIN "_remove_scenes_scene" x ON x."sceneId" = d."sceneId";
DROP TABLE "SceneContinuationDraft";
CREATE INDEX "ContinuationDraft_novelId_idx" ON "ContinuationDraft"("novelId");
CREATE INDEX "ContinuationDraft_chapterId_idx" ON "ContinuationDraft"("chapterId");
CREATE INDEX "ContinuationDraft_agentSessionId_idx" ON "ContinuationDraft"("agentSessionId");

-- CreateTable
CREATE TABLE "ChapterRetrievalIndex" (
    "chapterId" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',
    "contentHash" TEXT NOT NULL,
    "embeddingJson" TEXT,
    "embeddingHash" TEXT,
    "embeddingModelKey" TEXT,
    "embeddingDimensions" INTEGER,
    "embeddingError" TEXT,
    "embeddingUpdatedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ChapterRetrievalIndex_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "Chapter" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ChapterRetrievalIndex_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- A chapter of one scene has that scene's text, so its row (hash and vector) stays valid. The text rows of the
-- other chapters are rebuilt by the next search; their vectors by "Update all embeddings" in the novel settings.
INSERT INTO "ChapterRetrievalIndex" ("chapterId", "contentHash", "createdAt", "embeddingDimensions", "embeddingError", "embeddingHash", "embeddingJson", "embeddingModelKey", "embeddingUpdatedAt", "novelId", "searchText", "updatedAt")
SELECT x."chapterId", r."contentHash", r."createdAt", r."embeddingDimensions", r."embeddingError", r."embeddingHash", r."embeddingJson",
    r."embeddingModelKey", r."embeddingUpdatedAt", r."novelId", r."searchText", r."updatedAt"
FROM "SceneRetrievalIndex" r
JOIN "_remove_scenes_scene" x ON x."sceneId" = r."sceneId"
WHERE x."scenes" = 1;
DROP TABLE "SceneRetrievalIndex";
CREATE INDEX "ChapterRetrievalIndex_novelId_idx" ON "ChapterRetrievalIndex"("novelId");
CREATE INDEX "ChapterRetrievalIndex_novelId_embeddingModelKey_idx" ON "ChapterRetrievalIndex"("novelId", "embeddingModelKey");

-- ---------------------------------------------------------------------------------------------------------
-- 3. Story state: moments and sources point at chapters

-- RedefineTables
CREATE TABLE "new_StoryMoment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sourceChapterId" TEXT,
    "label" TEXT NOT NULL,
    "storyOrder" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoryMoment_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryMoment_sourceChapterId_fkey" FOREIGN KEY ("sourceChapterId") REFERENCES "Chapter" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    -- Kept from 20260812120000_add_story_state (Prisma does not model CHECK constraints).
    CONSTRAINT "StoryMoment_label_check" CHECK (length(trim("label")) > 0)
);
-- A moment whose scene is gone keeps no source, as deleting the scene left it.
INSERT INTO "new_StoryMoment" ("createdAt", "id", "label", "novelId", "sourceChapterId", "storyOrder")
SELECT m."createdAt", m."id", m."label", m."novelId", x."chapterId", m."storyOrder"
FROM "StoryMoment" m
LEFT JOIN "_remove_scenes_scene" x ON x."sceneId" = m."sourceSceneId";
DROP TABLE "StoryMoment";
ALTER TABLE "new_StoryMoment" RENAME TO "StoryMoment";
CREATE UNIQUE INDEX "StoryMoment_novelId_storyOrder_key" ON "StoryMoment"("novelId", "storyOrder");
CREATE INDEX "StoryMoment_novelId_idx" ON "StoryMoment"("novelId");
CREATE INDEX "StoryMoment_sourceChapterId_idx" ON "StoryMoment"("sourceChapterId");

CREATE TABLE "new_StoryEpisode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "sourceChapterId" TEXT,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "referenceMomentId" TEXT,
    "replacesEpisodeId" TEXT,
    "inactiveAt" DATETIME,
    "inactiveReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoryEpisode_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StoryEpisode_sourceChapterId_fkey" FOREIGN KEY ("sourceChapterId") REFERENCES "Chapter" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StoryEpisode_referenceMomentId_fkey" FOREIGN KEY ("referenceMomentId") REFERENCES "StoryMoment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StoryEpisode_replacesEpisodeId_fkey" FOREIGN KEY ("replacesEpisodeId") REFERENCES "StoryEpisode" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    -- Kept from 20260812120000_add_story_state (Prisma does not model CHECK constraints), with CHAPTER_SUMMARY
    -- for SCENE_SUMMARY.
    CONSTRAINT "StoryEpisode_sourceKind_check" CHECK ("sourceKind" IN ('CHAPTER_SUMMARY', 'MANUAL')),
    CONSTRAINT "StoryEpisode_inactiveReason_check" CHECK ("inactiveReason" IS NULL OR "inactiveReason" IN ('SUPERSEDED', 'SOURCE_DELETED', 'MANUAL_RETRACTED')),
    CONSTRAINT "StoryEpisode_inactive_pair_check" CHECK (("inactiveAt" IS NULL) = ("inactiveReason" IS NULL))
);
-- Every source moves to its scene's chapter, active or not; one whose scene is gone keeps no source. The sources a
-- merged source replaces are superseded by it.
INSERT INTO "new_StoryEpisode" ("content", "contentHash", "createdAt", "id", "inactiveAt", "inactiveReason", "novelId", "referenceMomentId", "replacesEpisodeId", "sourceChapterId", "sourceKind")
SELECT e."content", e."contentHash", e."createdAt", e."id",
    CASE WHEN o."episodeId" IS NULL THEN e."inactiveAt" ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END,
    CASE WHEN o."episodeId" IS NULL THEN e."inactiveReason" ELSE 'SUPERSEDED' END,
    e."novelId", e."referenceMomentId", e."replacesEpisodeId", x."chapterId",
    CASE e."sourceKind" WHEN 'SCENE_SUMMARY' THEN 'CHAPTER_SUMMARY' ELSE e."sourceKind" END
FROM "StoryEpisode" e
LEFT JOIN "_remove_scenes_scene" x ON x."sceneId" = e."sourceSceneId"
LEFT JOIN "_remove_scenes_episode" o ON o."episodeId" = e."id";
INSERT INTO "new_StoryEpisode" ("content", "contentHash", "createdAt", "id", "inactiveAt", "inactiveReason", "novelId", "referenceMomentId", "replacesEpisodeId", "sourceChapterId", "sourceKind")
SELECT "content", '', CAST(strftime('%s', 'now') AS INTEGER) * 1000, "episodeId", NULL, NULL, "novelId", "referenceMomentId", "replacesEpisodeId",
    "chapterId", 'CHAPTER_SUMMARY'
FROM "_remove_scenes_merged";
DROP TABLE "StoryEpisode";
ALTER TABLE "new_StoryEpisode" RENAME TO "StoryEpisode";
CREATE UNIQUE INDEX "StoryEpisode_replacesEpisodeId_key" ON "StoryEpisode"("replacesEpisodeId");
-- Kept from 20260812120000_add_story_state: one active summary source per chapter.
CREATE UNIQUE INDEX "StoryEpisode_current_chapter_unique"
ON "StoryEpisode"("sourceChapterId")
WHERE "sourceKind" = 'CHAPTER_SUMMARY' AND "inactiveAt" IS NULL AND "sourceChapterId" IS NOT NULL;
CREATE INDEX "StoryEpisode_novelId_sourceKind_inactiveAt_idx" ON "StoryEpisode"("novelId", "sourceKind", "inactiveAt");
CREATE INDEX "StoryEpisode_sourceChapterId_inactiveAt_idx" ON "StoryEpisode"("sourceChapterId", "inactiveAt");
CREATE INDEX "StoryEpisode_referenceMomentId_idx" ON "StoryEpisode"("referenceMomentId");

-- The merged source carries the evidence of the sources it replaces, which keep theirs. A fact one of them
-- invalidated is invalidated by it too, whatever the others said: a fact is credible when an active source
-- supports it and none invalidates it, so no fact changes whether it is credible.
INSERT INTO "StoryFactEvidence" ("factId", "episodeId", "role", "createdAt")
SELECT v."factId", g."episodeId", CASE WHEN max(v."role" = 'INVALIDATES') THEN 'INVALIDATES' ELSE 'SUPPORTS' END, min(v."createdAt")
FROM "StoryFactEvidence" v
JOIN "StoryFact" f ON f."id" = v."factId"
JOIN "_remove_scenes_episode" o ON o."episodeId" = v."episodeId"
JOIN "_remove_scenes_merged" g ON g."chapterId" = o."chapterId"
GROUP BY v."factId", g."episodeId";

-- ---------------------------------------------------------------------------------------------------------
-- 4. Names stored in data

UPDATE "Prompt" SET "category" = 'chapter_continuation' WHERE "category" = 'scene_continuation';
UPDATE "PromptDefault" SET "category" = 'chapter_continuation' WHERE "category" = 'scene_continuation';
UPDATE "AgentSession" SET "category" = CASE "category" WHEN 'scene_operation' THEN 'chapter_operation' ELSE 'chapter_continuation' END
WHERE "category" IN ('scene_operation', 'scene_continuation');
UPDATE "AgentDefaultModel" SET "category" = CASE "category" WHEN 'scene_operation' THEN 'chapter_operation' ELSE 'chapter_continuation' END
WHERE "category" IN ('scene_operation', 'scene_continuation');

-- The continuation panel's node in the prose, and in the edits placed among the prose's blocks.
UPDATE "Chapter" SET "content" = replace(replace("content", '<onw-scene-continuation', '<onw-continuation'), '</onw-scene-continuation>', '</onw-continuation>')
WHERE "content" LIKE '%<onw-scene-continuation%';
UPDATE "ManuscriptEdit" SET
    "beforeHtml" = replace(replace("beforeHtml", '<onw-scene-continuation', '<onw-continuation'), '</onw-scene-continuation>', '</onw-continuation>'),
    "afterHtml" = replace(replace("afterHtml", '<onw-scene-continuation', '<onw-continuation'), '</onw-scene-continuation>', '</onw-continuation>'),
    "afterAnchorHtml" = replace(replace("afterAnchorHtml", '<onw-scene-continuation', '<onw-continuation'), '</onw-scene-continuation>', '</onw-continuation>')
WHERE "beforeHtml" LIKE '%<onw-scene-continuation%' OR "afterHtml" LIKE '%<onw-scene-continuation%' OR "afterAnchorHtml" LIKE '%<onw-scene-continuation%';

-- Agent's daily tool counts under the renamed tools. The new names were never recorded before this migration.
UPDATE "AgentToolUsageDay" SET "toolName" = CASE "toolName"
    WHEN 'edit_scene_content' THEN 'edit_chapter_content'
    WHEN 'update_scene_summary' THEN 'update_chapter_summary'
    WHEN 'compose_scene_continuation' THEN 'compose_chapter_continuation'
    ELSE 'sync_chapter_story_episode'
END
WHERE "toolName" IN ('edit_scene_content', 'update_scene_summary', 'compose_scene_continuation', 'sync_scene_story_episode');

-- ---------------------------------------------------------------------------------------------------------
-- 5. Old tables

-- DropTable
DROP TABLE "Scene";
DROP TABLE "_remove_scenes_merged";
DROP TABLE "_remove_scenes_episode";
DROP TABLE "_remove_scenes_id";
DROP TABLE "_remove_scenes_scene";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
