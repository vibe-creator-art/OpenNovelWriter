-- Automatic compaction is always on; drop the per-connection switch.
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
    "defaultModelId" TEXT,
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
INSERT INTO "new_AgentConnection" ("accountEmail", "accountPlan", "authStatus", "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat") SELECT "accountEmail", "accountPlan", "authStatus", "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat" FROM "AgentConnection";
DROP TABLE "AgentConnection";
ALTER TABLE "new_AgentConnection" RENAME TO "AgentConnection";
CREATE INDEX "AgentConnection_ownerId_idx" ON "AgentConnection"("ownerId");
CREATE INDEX "AgentConnection_ownerId_authStatus_idx" ON "AgentConnection"("ownerId", "authStatus");
CREATE UNIQUE INDEX "AgentConnection_ownerId_name_key" ON "AgentConnection"("ownerId", "name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

