-- New-session default model per session category (general, scene operation, scene continuation)
-- replaces the single default on User. The per-connection default model (AgentConnection.defaultModelId)
-- is dropped: a connection without a chosen model uses its type's fallback, else its first model.
-- CreateTable
CREATE TABLE "AgentDefaultModel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "thinkingLevel" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentDefaultModel_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AgentDefaultModel_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AgentConnection" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The single new-session default becomes the general category's default.
INSERT INTO "AgentDefaultModel" ("id", "ownerId", "category", "connectionId", "modelId", "thinkingLevel", "updatedAt")
SELECT lower(hex(randomblob(12))), "id", 'general', "agentDefaultConnectionId", "agentDefaultModelId", "agentDefaultThinkingLevel", CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "User"
WHERE "agentDefaultConnectionId" IS NOT NULL AND "agentDefaultModelId" IS NOT NULL;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AgentConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "upstreamFormat" TEXT,
    "baseUrl" TEXT,
    "encryptedApiKey" TEXT,
    "modelsJson" TEXT NOT NULL DEFAULT '{"models":[],"overrides":[]}',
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
DROP TABLE "AgentConnection";
ALTER TABLE "new_AgentConnection" RENAME TO "AgentConnection";
CREATE INDEX "AgentConnection_ownerId_idx" ON "AgentConnection"("ownerId");
CREATE INDEX "AgentConnection_ownerId_authStatus_idx" ON "AgentConnection"("ownerId", "authStatus");
CREATE UNIQUE INDEX "AgentConnection_ownerId_name_key" ON "AgentConnection"("ownerId", "name");
CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "agentOptionalSkillsJson" TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO "new_User" ("agentOptionalSkillsJson", "createdAt", "email", "id", "isActive", "password", "username") SELECT "agentOptionalSkillsJson", "createdAt", "email", "id", "isActive", "password", "username" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AgentDefaultModel_connectionId_idx" ON "AgentDefaultModel"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentDefaultModel_ownerId_category_key" ON "AgentDefaultModel"("ownerId", "category");

