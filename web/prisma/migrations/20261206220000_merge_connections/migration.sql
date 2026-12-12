-- Connection merge (WorkingPlan/connection-merge-2026-12-06.md §7.7): AI connections, model groups and the
-- GPT Image connection move into agent connections. The launcher backs up the database first; afterwards
-- `scripts/data-migration.cjs finish` (scripts/merge-connections.cjs) does what needs Pi's model catalog or
-- the decrypted API keys. It recognises its work by the shapes left here: model definitions without a
-- context window, objects in shownModelIdsJson, custom connections without a protocol.
--
-- A model group becomes "connection + model": its first model (D18). Empty groups are dropped. Embedding and
-- reranker groups are not chat models: they only feed the user's embedding / reranker model purpose.
-- On an update from the Codex era this runs in the same `migrate deploy` as the agent migrations, so
-- AgentConnection.modelsJson can still be the old array (codex-to-agent finish converts it later) and
-- connections on OpenCode Go can still be custom ones. Nothing below depends on that shape, and the
-- modelsJson of existing connections is not changed.

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

-- ---------------------------------------------------------------------------------------------------------
-- Working tables (dropped at the end)

CREATE TABLE "_merge_go_url" ("url" TEXT NOT NULL PRIMARY KEY);
INSERT INTO "_merge_go_url" ("url") VALUES
    ('https://opencode.ai/inference/go/openai/v1'),
    ('https://opencode.ai/inference/go/anthropic/v1'),
    ('https://opencode.ai/inference/go/google/v1beta');

-- Every AI connection as a custom connection: same id and key; openai-chat -> openai-completions,
-- gemini -> google-generative-ai; an empty endpoint becomes the official one.
CREATE TABLE "_merge_ai_connection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "api" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "encryptedApiKey" TEXT NOT NULL,
    "isGo" INTEGER NOT NULL,
    "targetId" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "_merge_ai_connection" ("id", "ownerId", "name", "api", "baseUrl", "encryptedApiKey", "isGo", "createdAt", "updatedAt")
SELECT "id", "ownerId", "name",
    CASE "providerType" WHEN 'gemini' THEN 'google-generative-ai' ELSE 'openai-completions' END,
    CASE
        WHEN rtrim(trim(coalesce("baseUrl", '')), '/') <> '' THEN rtrim(trim("baseUrl"), '/')
        WHEN "providerType" = 'gemini' THEN 'https://generativelanguage.googleapis.com/v1beta'
        ELSE 'https://api.openai.com/v1'
    END,
    "encryptedApiKey",
    rtrim(trim(coalesce("baseUrl", '')), '/') IN (SELECT "url" FROM "_merge_go_url"),
    "createdAt", "updatedAt"
FROM "AiConnection";

-- Where each AI connection's models go. Off OpenCode Go: its own new custom connection. On OpenCode Go: the
-- owner's earliest OpenCode Go connection (built-in, or a Codex-era custom one on a Go endpoint that
-- codex-to-agent finish turns into the built-in type); without one, a new built-in OpenCode Go connection
-- made from the owner's first Go AI connection.
UPDATE "_merge_ai_connection" SET "targetId" = "id" WHERE NOT "isGo";
UPDATE "_merge_ai_connection" SET "targetId" = coalesce(
    (SELECT a."id" FROM "AgentConnection" a
     WHERE a."ownerId" = "_merge_ai_connection"."ownerId"
       AND (a."providerType" = 'opencode-go'
            OR (a."providerType" = 'custom' AND ltrim(a."modelsJson") LIKE '[%'
                AND rtrim(trim(coalesce(a."baseUrl", '')), '/') IN (SELECT "url" FROM "_merge_go_url")))
     ORDER BY a."createdAt", a."id" LIMIT 1),
    (SELECT f."id" FROM "_merge_ai_connection" f
     WHERE f."ownerId" = "_merge_ai_connection"."ownerId" AND f."isGo"
     ORDER BY f."createdAt", f."id" LIMIT 1))
WHERE "isGo";

-- Each model group with its first model (D18) and its kind. A manual model type wins; else a group a novel
-- picked for retrieval is an embedding / reranker model; else the model id decides.
CREATE TABLE "_merge_group" (
    "groupId" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "api" TEXT NOT NULL,
    "isGo" INTEGER NOT NULL,
    "kind" TEXT NOT NULL
);
INSERT INTO "_merge_group" ("groupId", "ownerId", "name", "sortOrder", "createdAt", "connectionId", "modelId", "api", "isGo", "kind")
SELECT g."id", g."ownerId", g."name", g."sortOrder", g."createdAt", c."targetId", trim(a."modelId"), c."api", c."isGo",
    CASE
        WHEN CASE WHEN json_valid(g."modelTypesJson") THEN json_type(g."modelTypesJson") END = 'object' THEN
            CASE
                WHEN json_type(g."modelTypesJson", '$.reranker') = 'true' THEN 'reranker'
                WHEN json_type(g."modelTypesJson", '$.embedding') = 'true' THEN 'embedding'
                ELSE 'chat'
            END
        WHEN EXISTS (SELECT 1 FROM "Novel" n WHERE n."ownerId" = g."ownerId" AND n."retrievalEmbeddingGroupId" = g."id") THEN 'embedding'
        WHEN EXISTS (SELECT 1 FROM "Novel" n WHERE n."ownerId" = g."ownerId" AND n."retrievalRerankerGroupId" = g."id") THEN 'reranker'
        WHEN lower(a."modelId") LIKE '%rerank%' THEN 'reranker'
        WHEN lower(a."modelId") LIKE '%embed%' OR lower(a."modelId") LIKE '%bge-%'
            OR lower(a."modelId") LIKE '%gte-%' OR lower(a."modelId") LIKE '%/e5-%' THEN 'embedding'
        ELSE 'chat'
    END
FROM "AiModelGroup" g
JOIN "AiModelAssignment" a ON a."id" = (
    SELECT x."id" FROM "AiModelAssignment" x WHERE x."groupId" = g."id" ORDER BY x."sortOrder", x."createdAt", x."id" LIMIT 1)
JOIN "_merge_ai_connection" c ON c."id" = a."connectionId" AND c."ownerId" = g."ownerId"
WHERE trim(a."modelId") <> '';

-- The chat models each connection receives, once per model, in group order. The first group names the model.
CREATE TABLE "_merge_model" (
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "api" TEXT NOT NULL,
    "isGo" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    PRIMARY KEY ("connectionId", "modelId")
);
INSERT INTO "_merge_model" ("connectionId", "modelId", "name", "api", "isGo", "position")
SELECT "connectionId", "modelId", "name", "api", "isGo", "position" FROM (
    SELECT g."connectionId", g."modelId",
        CASE WHEN trim(g."name") <> '' THEN trim(g."name") ELSE g."modelId" END AS "name",
        g."api", g."isGo",
        ROW_NUMBER() OVER (PARTITION BY g."connectionId" ORDER BY g."sortOrder", g."createdAt", g."groupId") AS "position",
        ROW_NUMBER() OVER (PARTITION BY g."connectionId", g."modelId" ORDER BY g."sortOrder", g."createdAt", g."groupId") AS "duplicate"
    FROM "_merge_group" g
    WHERE g."kind" = 'chat'
) WHERE "duplicate" = 1;

-- ---------------------------------------------------------------------------------------------------------
-- 1. Connections

-- New connections: AI connections off OpenCode Go (custom, models {id, name} only: the finish step fills in
-- the limits), new OpenCode Go connections, and GPT Image connections (custom without a protocol: the finish
-- step merges each into an identical connection or makes it openai-responses).
CREATE TABLE "_merge_new_connection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "baseName" TEXT NOT NULL,
    "name" TEXT,
    "rank" INTEGER NOT NULL,
    "providerType" TEXT NOT NULL,
    "upstreamFormat" TEXT,
    "baseUrl" TEXT,
    "encryptedApiKey" TEXT NOT NULL,
    "modelsJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "_merge_new_connection" ("id", "ownerId", "baseName", "rank", "providerType", "upstreamFormat", "baseUrl", "encryptedApiKey", "modelsJson", "createdAt", "updatedAt")
SELECT "id", "ownerId", "baseName",
    ROW_NUMBER() OVER (PARTITION BY "ownerId" ORDER BY "priority", "createdAt", "id"),
    "providerType", "upstreamFormat", "baseUrl", "encryptedApiKey", "modelsJson", "createdAt", "updatedAt"
FROM (
    SELECT c."id", c."ownerId", c."name" AS "baseName", 0 AS "priority", 'custom' AS "providerType", c."api" AS "upstreamFormat", c."baseUrl",
        c."encryptedApiKey",
        json_object('models', json((
            SELECT json_group_array(json_object('id', m."modelId", 'name', m."name") ORDER BY m."position")
            FROM "_merge_model" m WHERE m."connectionId" = c."id")), 'overrides', json('[]')) AS "modelsJson",
        c."createdAt", c."updatedAt"
    FROM "_merge_ai_connection" c
    WHERE NOT c."isGo"
    UNION ALL
    SELECT c."id", c."ownerId", c."name", 0, 'opencode-go', NULL, NULL, c."encryptedApiKey", '{"models":[],"overrides":[]}', c."createdAt", c."updatedAt"
    FROM "_merge_ai_connection" c
    WHERE c."isGo" AND c."targetId" = c."id"
    UNION ALL
    SELECT i."id", i."ownerId", 'GPT Image', 1, 'custom', NULL, rtrim(trim(i."baseUrl"), '/'), i."encryptedApiKey", '{"models":[],"overrides":[]}', i."createdAt", i."updatedAt"
    FROM "GptImageConnection" i
);

-- Names are unique per user. A taken name gets " (AI)"; if that is taken too, also the id's last four characters.
UPDATE "_merge_new_connection" SET "name" = "baseName"
WHERE NOT EXISTS (
        SELECT 1 FROM "AgentConnection" a
        WHERE a."ownerId" = "_merge_new_connection"."ownerId" AND a."name" = "_merge_new_connection"."baseName")
    AND NOT EXISTS (
        SELECT 1 FROM "_merge_new_connection" o
        WHERE o."ownerId" = "_merge_new_connection"."ownerId" AND o."baseName" = "_merge_new_connection"."baseName"
            AND o."rank" < "_merge_new_connection"."rank");
UPDATE "_merge_new_connection" SET "name" = "baseName" || ' (AI)'
WHERE "name" IS NULL
    AND NOT EXISTS (
        SELECT 1 FROM "AgentConnection" a
        WHERE a."ownerId" = "_merge_new_connection"."ownerId" AND a."name" = "_merge_new_connection"."baseName" || ' (AI)')
    AND NOT EXISTS (
        SELECT 1 FROM "_merge_new_connection" o
        WHERE o."ownerId" = "_merge_new_connection"."ownerId" AND o."id" <> "_merge_new_connection"."id"
            AND (o."name" = "_merge_new_connection"."baseName" || ' (AI)'
                OR (o."name" IS NULL AND o."baseName" = "_merge_new_connection"."baseName" AND o."rank" < "_merge_new_connection"."rank")));
UPDATE "_merge_new_connection" SET "name" = "baseName" || ' (AI ' || substr("id", -4) || ')' WHERE "name" IS NULL;

-- Models shown in pickers (D26): on existing connections the models the user added (every entry of the old
-- array, or the entries of "models"), new-session defaults and the models sessions use; on every connection the
-- chat models moved over from the groups. A model merged into OpenCode Go is an object {id, api, name}: the
-- finish step adds a definition with that protocol and name when Pi's catalog lacks it, then keeps only the id.
CREATE TABLE "_merge_shown" (
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "api" TEXT,
    "name" TEXT,
    "source" INTEGER NOT NULL,
    "position" INTEGER
);
INSERT INTO "_merge_shown" ("connectionId", "modelId", "source", "position")
SELECT c."id", trim(json_extract(e."value", '$.id')), 0, e."key"
FROM "AgentConnection" c, json_each(
    CASE WHEN json_valid(c."modelsJson") THEN
        CASE json_type(c."modelsJson")
            WHEN 'array' THEN c."modelsJson"
            WHEN 'object' THEN CASE WHEN json_type(c."modelsJson", '$.models') = 'array' THEN json_extract(c."modelsJson", '$.models') END
        END
    END) e
WHERE CASE WHEN e."type" = 'object' THEN
        CASE WHEN json_type(e."value", '$.id') = 'text' THEN trim(json_extract(e."value", '$.id')) END
    END <> '';
INSERT INTO "_merge_shown" ("connectionId", "modelId", "source", "position")
SELECT "connectionId", "modelId", 1, CASE "category" WHEN 'general' THEN 0 WHEN 'scene_operation' THEN 1 ELSE 2 END
FROM "AgentDefaultModel"
WHERE "modelId" <> '';
INSERT INTO "_merge_shown" ("connectionId", "modelId", "source", "position")
SELECT "connectionId", "modelId", 2, "createdAt"
FROM "AgentSession"
WHERE "connectionId" IS NOT NULL AND "modelId" <> '';
INSERT INTO "_merge_shown" ("connectionId", "modelId", "api", "name", "source", "position")
SELECT "connectionId", "modelId", CASE WHEN "isGo" THEN "api" END, CASE WHEN "isGo" THEN "name" END, 3, "position"
FROM "_merge_model";

CREATE TABLE "_merge_shown_entry" (
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "api" TEXT,
    "name" TEXT,
    "first" INTEGER NOT NULL,
    PRIMARY KEY ("connectionId", "modelId")
);
INSERT INTO "_merge_shown_entry" ("connectionId", "modelId", "api", "name", "first")
SELECT "connectionId", "modelId", max("api"), max("name"), min("sequence") FROM (
    SELECT s."connectionId", s."modelId", s."api", s."name",
        ROW_NUMBER() OVER (PARTITION BY s."connectionId" ORDER BY s."source", s."position", s."modelId") AS "sequence"
    FROM "_merge_shown" s
) GROUP BY "connectionId", "modelId";

-- RedefineTables
CREATE TABLE "new_AgentConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "upstreamFormat" TEXT,
    "baseUrl" TEXT,
    "encryptedApiKey" TEXT,
    "modelsJson" TEXT NOT NULL DEFAULT '{"models":[],"overrides":[]}',
    "shownModelIdsJson" TEXT NOT NULL DEFAULT '[]',
    "note" TEXT,
    "authStatus" TEXT NOT NULL DEFAULT 'unauthenticated',
    "accountEmail" TEXT,
    "accountPlan" TEXT,
    "lastAuthError" TEXT,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentConnection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_AgentConnection" ("accountEmail", "accountPlan", "authStatus", "baseUrl", "createdAt", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat") SELECT "accountEmail", "accountPlan", "authStatus", "baseUrl", "createdAt", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat" FROM "AgentConnection";
INSERT INTO "new_AgentConnection" ("authStatus", "baseUrl", "createdAt", "encryptedApiKey", "id", "modelsJson", "name", "ownerId", "providerType", "updatedAt", "upstreamFormat")
SELECT 'authenticated', "baseUrl", "createdAt", "encryptedApiKey", "id", "modelsJson", "name", "ownerId", "providerType", "updatedAt", "upstreamFormat"
FROM "_merge_new_connection";
UPDATE "new_AgentConnection" SET "shownModelIdsJson" = (
    SELECT json_group_array(json(CASE
        WHEN e."api" IS NULL THEN json_quote(e."modelId")
        ELSE json_object('id', e."modelId", 'api', e."api", 'name', e."name")
    END) ORDER BY e."first")
    FROM "_merge_shown_entry" e
    WHERE e."connectionId" = "new_AgentConnection"."id")
WHERE "id" IN (SELECT "connectionId" FROM "_merge_shown_entry");
DROP TABLE "AgentConnection";
ALTER TABLE "new_AgentConnection" RENAME TO "AgentConnection";
CREATE INDEX "AgentConnection_ownerId_idx" ON "AgentConnection"("ownerId");
CREATE INDEX "AgentConnection_ownerId_authStatus_idx" ON "AgentConnection"("ownerId", "authStatus");
CREATE UNIQUE INDEX "AgentConnection_ownerId_name_key" ON "AgentConnection"("ownerId", "name");

-- ---------------------------------------------------------------------------------------------------------
-- 2. Model purposes

-- CreateTable
CREATE TABLE "ModelPurpose" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "maxInputTokens" INTEGER,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ModelPurpose_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ModelPurpose_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AgentConnection" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Embedding and reranker become one model per user (D22): the group used by most of the user's novels that have
-- that retrieval switched on (a tie goes to the novel updated last), among groups whose connection can serve it
-- (embedding: any custom connection; reranker: OpenAI protocol). The old 32,000-character cap becomes the
-- default limit of 32,000 tokens (D23).
INSERT INTO "ModelPurpose" ("id", "ownerId", "purpose", "connectionId", "modelId", "maxInputTokens", "updatedAt")
SELECT lower(hex(randomblob(12))), "ownerId", 'embedding', "connectionId", "modelId", 32000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM (
    SELECT n."ownerId", g."connectionId", g."modelId",
        ROW_NUMBER() OVER (PARTITION BY n."ownerId" ORDER BY count(*) DESC, max(n."updatedAt") DESC, g."groupId") AS "rank"
    FROM "Novel" n
    JOIN "_merge_group" g ON g."groupId" = n."retrievalEmbeddingGroupId" AND g."ownerId" = n."ownerId"
    WHERE n."retrievalEmbeddingEnabled" = 1 AND NOT g."isGo"
    GROUP BY n."ownerId", g."groupId"
) WHERE "rank" = 1;
INSERT INTO "ModelPurpose" ("id", "ownerId", "purpose", "connectionId", "modelId", "maxInputTokens", "updatedAt")
SELECT lower(hex(randomblob(12))), "ownerId", 'reranker', "connectionId", "modelId", 32000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM (
    SELECT n."ownerId", g."connectionId", g."modelId",
        ROW_NUMBER() OVER (PARTITION BY n."ownerId" ORDER BY count(*) DESC, max(n."updatedAt") DESC, g."groupId") AS "rank"
    FROM "Novel" n
    JOIN "_merge_group" g ON g."groupId" = n."retrievalRerankerGroupId" AND g."ownerId" = n."ownerId"
    WHERE n."retrievalRerankerEnabled" = 1 AND NOT g."isGo" AND g."api" = 'openai-completions'
    GROUP BY n."ownerId", g."groupId"
) WHERE "rank" = 1;

-- Image generation: the GPT Image connection (now a connection of its own) and its model (D24).
INSERT INTO "ModelPurpose" ("id", "ownerId", "purpose", "connectionId", "modelId", "maxInputTokens", "updatedAt")
SELECT lower(hex(randomblob(12))), "ownerId", 'image', "id", trim("modelId"), NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "GptImageConnection"
WHERE trim("modelId") <> '';

-- ---------------------------------------------------------------------------------------------------------
-- 3. References to groups become "connection + model" (D27). Only chat models stay; order is kept and a
-- model listed twice stays at its first place.

-- Chat prompt snapshots (the prompt a chat started with, and its component prompts) and continuation
-- snapshots: modelGroupIds -> modelRefs [{connectionId, modelId}].
UPDATE "EditorChatConversation" SET "promptSnapshotJson" = json_set(
    json_remove("promptSnapshotJson", '$.modelGroupIds'),
    '$.modelRefs',
    json((
        SELECT json_group_array(json_object('connectionId', r."connectionId", 'modelId', r."modelId") ORDER BY r."position")
        FROM (
            SELECT g."connectionId", g."modelId", min(i."key") AS "position"
            FROM json_each("EditorChatConversation"."promptSnapshotJson", '$.modelGroupIds') i
            JOIN "_merge_group" g ON g."groupId" = i."value" AND g."ownerId" = "EditorChatConversation"."ownerId" AND g."kind" = 'chat'
            WHERE i."type" = 'text'
            GROUP BY g."connectionId", g."modelId"
        ) r)))
WHERE CASE WHEN json_valid("promptSnapshotJson") THEN json_type("promptSnapshotJson", '$.modelGroupIds') END IS NOT NULL;

UPDATE "EditorChatConversation" SET "promptSnapshotJson" = json_set(
    "promptSnapshotJson",
    '$.chatContext.components',
    json((
        SELECT json_group_array(json(CASE c."type"
            WHEN 'object' THEN CASE
                WHEN json_type(c."value", '$.modelGroupIds') IS NULL THEN c."value"
                ELSE json_set(
                    json_remove(c."value", '$.modelGroupIds'),
                    '$.modelRefs',
                    json((
                        SELECT json_group_array(json_object('connectionId', r."connectionId", 'modelId', r."modelId") ORDER BY r."position")
                        FROM (
                            SELECT g."connectionId", g."modelId", min(i."key") AS "position"
                            FROM json_each(c."value", '$.modelGroupIds') i
                            JOIN "_merge_group" g ON g."groupId" = i."value" AND g."ownerId" = "EditorChatConversation"."ownerId" AND g."kind" = 'chat'
                            WHERE i."type" = 'text'
                            GROUP BY g."connectionId", g."modelId"
                        ) r)))
            END
            WHEN 'array' THEN c."value"
            WHEN 'text' THEN json_quote(c."value")
            WHEN 'true' THEN 'true'
            WHEN 'false' THEN 'false'
            WHEN 'null' THEN 'null'
            ELSE c."value"
        END) ORDER BY c."key")
        FROM json_each("EditorChatConversation"."promptSnapshotJson", '$.chatContext.components') c)))
WHERE CASE WHEN json_valid("promptSnapshotJson") THEN json_type("promptSnapshotJson", '$.chatContext.components') END = 'array'
    AND EXISTS (
        SELECT 1 FROM json_each("EditorChatConversation"."promptSnapshotJson", '$.chatContext.components') c
        WHERE CASE WHEN c."type" = 'object' THEN json_type(c."value", '$.modelGroupIds') END IS NOT NULL);

UPDATE "SceneContinuationDraft" SET "promptSnapshotJson" = json_set(
    json_remove("promptSnapshotJson", '$.modelGroupIds'),
    '$.modelRefs',
    json((
        SELECT json_group_array(json_object('connectionId', r."connectionId", 'modelId', r."modelId") ORDER BY r."position")
        FROM (
            SELECT g."connectionId", g."modelId", min(i."key") AS "position"
            FROM json_each("SceneContinuationDraft"."promptSnapshotJson", '$.modelGroupIds') i
            JOIN "Novel" n ON n."id" = "SceneContinuationDraft"."novelId"
            JOIN "_merge_group" g ON g."groupId" = i."value" AND g."ownerId" = n."ownerId" AND g."kind" = 'chat'
            WHERE i."type" = 'text'
            GROUP BY g."connectionId", g."modelId"
        ) r)))
WHERE CASE WHEN json_valid("promptSnapshotJson") THEN json_type("promptSnapshotJson", '$.modelGroupIds') END IS NOT NULL;

-- RedefineTables
CREATE TABLE "new_AiModelSet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AiModelSet_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_AiModelSet" ("createdAt", "id", "name", "ownerId", "sortOrder", "updatedAt") SELECT "createdAt", "id", "name", "ownerId", "sortOrder", "updatedAt" FROM "AiModelSet";
DROP TABLE "AiModelSet";
ALTER TABLE "new_AiModelSet" RENAME TO "AiModelSet";
CREATE INDEX "AiModelSet_ownerId_idx" ON "AiModelSet"("ownerId");
CREATE INDEX "AiModelSet_ownerId_sortOrder_idx" ON "AiModelSet"("ownerId", "sortOrder");
CREATE TABLE "new_AiModelSetMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "setId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AiModelSetMember_setId_fkey" FOREIGN KEY ("setId") REFERENCES "AiModelSet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AiModelSetMember_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AgentConnection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AiModelSetMember_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Set members: the chat model of their group, renumbered in order.
INSERT INTO "new_AiModelSetMember" ("id", "setId", "connectionId", "modelId", "sortOrder", "ownerId", "createdAt", "updatedAt")
SELECT "id", "setId", "connectionId", "modelId",
    ROW_NUMBER() OVER (PARTITION BY "setId" ORDER BY "sortOrder", "createdAt", "id") - 1,
    "ownerId", "createdAt", "updatedAt"
FROM (
    SELECT m."id", m."setId", g."connectionId", g."modelId", m."sortOrder", m."ownerId", m."createdAt", m."updatedAt",
        ROW_NUMBER() OVER (PARTITION BY m."setId", g."connectionId", g."modelId" ORDER BY m."sortOrder", m."createdAt", m."id") AS "duplicate"
    FROM "AiModelSetMember" m
    JOIN "_merge_group" g ON g."groupId" = m."groupId" AND g."ownerId" = m."ownerId" AND g."kind" = 'chat'
) WHERE "duplicate" = 1;
DROP TABLE "AiModelSetMember";
ALTER TABLE "new_AiModelSetMember" RENAME TO "AiModelSetMember";
CREATE INDEX "AiModelSetMember_ownerId_idx" ON "AiModelSetMember"("ownerId");
CREATE INDEX "AiModelSetMember_setId_sortOrder_idx" ON "AiModelSetMember"("setId", "sortOrder");
CREATE INDEX "AiModelSetMember_connectionId_idx" ON "AiModelSetMember"("connectionId");
CREATE UNIQUE INDEX "AiModelSetMember_setId_connectionId_modelId_key" ON "AiModelSetMember"("setId", "connectionId", "modelId");
CREATE TABLE "new_EditorChatConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT,
    "titleManuallyEdited" BOOLEAN NOT NULL DEFAULT false,
    "promptId" TEXT,
    "selectedConnectionId" TEXT,
    "selectedModelId" TEXT,
    "draftContent" TEXT NOT NULL DEFAULT '',
    "promptSnapshotJson" TEXT,
    "inputStateJson" TEXT,
    "novelId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EditorChatConversation_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EditorChatConversation_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- A chat's selected group becomes its chat model.
INSERT INTO "new_EditorChatConversation" ("createdAt", "draftContent", "id", "inputStateJson", "novelId", "ownerId", "promptId", "promptSnapshotJson", "selectedConnectionId", "selectedModelId", "title", "titleManuallyEdited", "updatedAt")
SELECT e."createdAt", e."draftContent", e."id", e."inputStateJson", e."novelId", e."ownerId", e."promptId", e."promptSnapshotJson", g."connectionId", g."modelId", e."title", e."titleManuallyEdited", e."updatedAt"
FROM "EditorChatConversation" e
LEFT JOIN "_merge_group" g ON g."groupId" = e."selectedGroupId" AND g."ownerId" = e."ownerId" AND g."kind" = 'chat';
DROP TABLE "EditorChatConversation";
ALTER TABLE "new_EditorChatConversation" RENAME TO "EditorChatConversation";
CREATE INDEX "EditorChatConversation_novelId_updatedAt_idx" ON "EditorChatConversation"("novelId", "updatedAt");
CREATE INDEX "EditorChatConversation_ownerId_idx" ON "EditorChatConversation"("ownerId");
CREATE TABLE "new_Prompt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "messagesJson" TEXT NOT NULL DEFAULT '[]',
    "inputsJson" TEXT NOT NULL DEFAULT '[]',
    "modelRefsJson" TEXT NOT NULL DEFAULT '[]',
    "modelSetIdsJson" TEXT NOT NULL DEFAULT '[]',
    "agentCallMode" TEXT NOT NULL DEFAULT 'generate_then_agent',
    "description" TEXT,
    "historyJson" TEXT NOT NULL DEFAULT '[]',
    "isNsfw" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "sourcePresetId" TEXT,
    "sourcePresetRevision" REAL,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Prompt_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Prompt bindings: modelGroupIdsJson -> modelRefsJson.
INSERT INTO "new_Prompt" ("agentCallMode", "category", "createdAt", "description", "historyJson", "id", "inputsJson", "isNsfw", "messagesJson", "modelRefsJson", "modelSetIdsJson", "name", "ownerId", "sortOrder", "sourcePresetId", "sourcePresetRevision", "updatedAt")
SELECT p."agentCallMode", p."category", p."createdAt", p."description", p."historyJson", p."id", p."inputsJson", p."isNsfw", p."messagesJson",
    CASE WHEN json_valid(p."modelGroupIdsJson") THEN (
        SELECT json_group_array(json_object('connectionId', r."connectionId", 'modelId', r."modelId") ORDER BY r."position")
        FROM (
            SELECT g."connectionId", g."modelId", min(i."key") AS "position"
            FROM json_each(p."modelGroupIdsJson") i
            JOIN "_merge_group" g ON g."groupId" = i."value" AND g."ownerId" = p."ownerId" AND g."kind" = 'chat'
            WHERE i."type" = 'text'
            GROUP BY g."connectionId", g."modelId"
        ) r)
    ELSE '[]' END,
    p."modelSetIdsJson", p."name", p."ownerId", p."sortOrder", p."sourcePresetId", p."sourcePresetRevision", p."updatedAt"
FROM "Prompt" p;
DROP TABLE "Prompt";
ALTER TABLE "new_Prompt" RENAME TO "Prompt";
CREATE INDEX "Prompt_ownerId_idx" ON "Prompt"("ownerId");
CREATE INDEX "Prompt_ownerId_category_idx" ON "Prompt"("ownerId", "category");

-- ---------------------------------------------------------------------------------------------------------
-- 4. Retrieval indexes: the embedding's group becomes the model key "connectionId:modelId", so existing
-- vectors stay fresh. A vector a group's later fallback model made gets no key and is rebuilt.

CREATE TABLE "new_SceneRetrievalIndex" (
    "sceneId" TEXT NOT NULL PRIMARY KEY,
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
    CONSTRAINT "SceneRetrievalIndex_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SceneRetrievalIndex_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SceneRetrievalIndex" ("contentHash", "createdAt", "embeddingDimensions", "embeddingError", "embeddingHash", "embeddingJson", "embeddingModelKey", "embeddingUpdatedAt", "novelId", "sceneId", "searchText", "updatedAt")
SELECT x."contentHash", x."createdAt", x."embeddingDimensions", x."embeddingError", x."embeddingHash", x."embeddingJson",
    (SELECT g."connectionId" || ':' || g."modelId"
     FROM "_merge_group" g JOIN "Novel" n ON n."id" = x."novelId"
     WHERE g."groupId" = x."embeddingGroupId" AND g."ownerId" = n."ownerId"
        AND (x."embeddingModelId" IS NULL OR trim(x."embeddingModelId") = g."modelId")),
    x."embeddingUpdatedAt", x."novelId", x."sceneId", x."searchText", x."updatedAt"
FROM "SceneRetrievalIndex" x;
DROP TABLE "SceneRetrievalIndex";
ALTER TABLE "new_SceneRetrievalIndex" RENAME TO "SceneRetrievalIndex";
CREATE INDEX "SceneRetrievalIndex_novelId_idx" ON "SceneRetrievalIndex"("novelId");
CREATE INDEX "SceneRetrievalIndex_novelId_embeddingModelKey_idx" ON "SceneRetrievalIndex"("novelId", "embeddingModelKey");
CREATE TABLE "new_StoryRetrievalIndex" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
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
    CONSTRAINT "StoryRetrievalIndex_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Kept from 20260812120000_add_story_state (Prisma does not model CHECK constraints).
    CONSTRAINT "StoryRetrievalIndex_sourceKind_check" CHECK ("sourceKind" IN ('ENTITY', 'FACT', 'EPISODE'))
);
INSERT INTO "new_StoryRetrievalIndex" ("contentHash", "createdAt", "embeddingDimensions", "embeddingError", "embeddingHash", "embeddingJson", "embeddingModelKey", "embeddingUpdatedAt", "id", "novelId", "searchText", "sourceId", "sourceKind", "updatedAt")
SELECT x."contentHash", x."createdAt", x."embeddingDimensions", x."embeddingError", x."embeddingHash", x."embeddingJson",
    (SELECT g."connectionId" || ':' || g."modelId"
     FROM "_merge_group" g JOIN "Novel" n ON n."id" = x."novelId"
     WHERE g."groupId" = x."embeddingGroupId" AND g."ownerId" = n."ownerId"
        AND (x."embeddingModelId" IS NULL OR trim(x."embeddingModelId") = g."modelId")),
    x."embeddingUpdatedAt", x."id", x."novelId", x."searchText", x."sourceId", x."sourceKind", x."updatedAt"
FROM "StoryRetrievalIndex" x;
DROP TABLE "StoryRetrievalIndex";
ALTER TABLE "new_StoryRetrievalIndex" RENAME TO "StoryRetrievalIndex";
CREATE INDEX "StoryRetrievalIndex_novelId_sourceKind_idx" ON "StoryRetrievalIndex"("novelId", "sourceKind");
CREATE INDEX "StoryRetrievalIndex_novelId_embeddingModelKey_idx" ON "StoryRetrievalIndex"("novelId", "embeddingModelKey");
CREATE UNIQUE INDEX "StoryRetrievalIndex_novelId_sourceKind_sourceId_key" ON "StoryRetrievalIndex"("novelId", "sourceKind", "sourceId");

-- ---------------------------------------------------------------------------------------------------------
-- 5. Old tables and columns

-- Novels keep their retrieval switches and Top K; the models are the user's purposes now.
CREATE TABLE "new_Novel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "coverImage" TEXT,
    "coverCrop" TEXT,
    "authorName" TEXT,
    "series" TEXT,
    "seriesIndex" INTEGER,
    "language" TEXT DEFAULT 'en',
    "outlineActSummaryCollapsesChapters" BOOLEAN NOT NULL DEFAULT true,
    "termContextIncludesRelations" BOOLEAN NOT NULL DEFAULT true,
    "termContextIncludesExperiences" BOOLEAN NOT NULL DEFAULT true,
    "retrievalEmbeddingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "retrievalRerankerEnabled" BOOLEAN NOT NULL DEFAULT false,
    "retrievalTopK" INTEGER NOT NULL DEFAULT 10,
    "agentSessionAutoCleanup" BOOLEAN NOT NULL DEFAULT false,
    "agentSessionRetentionLimit" INTEGER NOT NULL DEFAULT 10,
    "agentUserInputEnabled" BOOLEAN NOT NULL DEFAULT true,
    "agentShowReasoning" BOOLEAN NOT NULL DEFAULT false,
    "agentPetEnabled" BOOLEAN NOT NULL DEFAULT false,
    "agentPetId" TEXT NOT NULL DEFAULT 'xixi',
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Novel_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Novel" ("agentPetEnabled", "agentPetId", "agentSessionAutoCleanup", "agentSessionRetentionLimit", "agentShowReasoning", "agentUserInputEnabled", "authorName", "category", "coverCrop", "coverImage", "createdAt", "description", "id", "language", "outlineActSummaryCollapsesChapters", "ownerId", "retrievalEmbeddingEnabled", "retrievalRerankerEnabled", "retrievalTopK", "series", "seriesIndex", "termContextIncludesExperiences", "termContextIncludesRelations", "title", "updatedAt") SELECT "agentPetEnabled", "agentPetId", "agentSessionAutoCleanup", "agentSessionRetentionLimit", "agentShowReasoning", "agentUserInputEnabled", "authorName", "category", "coverCrop", "coverImage", "createdAt", "description", "id", "language", "outlineActSummaryCollapsesChapters", "ownerId", "retrievalEmbeddingEnabled", "retrievalRerankerEnabled", "retrievalTopK", "series", "seriesIndex", "termContextIncludesExperiences", "termContextIncludesRelations", "title", "updatedAt" FROM "Novel";
DROP TABLE "Novel";
ALTER TABLE "new_Novel" RENAME TO "Novel";

-- DropTable
DROP TABLE "AiModelAssignment";
DROP TABLE "AiModelGroup";
DROP TABLE "AiConnection";
DROP TABLE "GptImageConnection";
DROP TABLE "_merge_shown_entry";
DROP TABLE "_merge_shown";
DROP TABLE "_merge_new_connection";
DROP TABLE "_merge_model";
DROP TABLE "_merge_group";
DROP TABLE "_merge_ai_connection";
DROP TABLE "_merge_go_url";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "ModelPurpose_connectionId_idx" ON "ModelPurpose"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "ModelPurpose_ownerId_purpose_key" ON "ModelPurpose"("ownerId", "purpose");
