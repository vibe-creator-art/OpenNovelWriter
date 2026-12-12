-- Materials are read a page at a time: the server splits a material along its headings and the reader keeps its
-- place as a character offset instead of a scroll ratio. A material's text from here on uses \n line breaks only,
-- so offsets mean the same on every device; the scroll ratio becomes the offset at that share of the text.
-- Materials imported before this were plain text.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Material" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "format" TEXT NOT NULL DEFAULT 'text',
    "readOffset" INTEGER NOT NULL DEFAULT 0,
    "order" INTEGER NOT NULL DEFAULT 0,
    "novelId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Material_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Material" ("content", "createdAt", "format", "id", "name", "novelId", "order", "readOffset", "updatedAt")
SELECT "content", "createdAt", 'text', "id", "name", "novelId", "order", CAST("readPosition" * length("content") AS INTEGER), "updatedAt"
FROM (
    SELECT "createdAt", "id", "name", "novelId", "order", "readPosition", "updatedAt",
        replace(replace("content", char(13, 10), char(10)), char(13), char(10)) AS "content"
    FROM "Material"
);
DROP TABLE "Material";
ALTER TABLE "new_Material" RENAME TO "Material";
CREATE INDEX "Material_novelId_idx" ON "Material"("novelId");
CREATE INDEX "Material_novelId_order_idx" ON "Material"("novelId", "order");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
