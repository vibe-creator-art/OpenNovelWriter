-- Default titles in Chinese: a chapter left unnamed used to be stored as "章 N" and is now stored as "第 N 章".
-- An act left unnamed is stored without a title, and a title stored as "卷 N" used to count as none. The app no
-- longer takes the old forms for default titles, so the ones already stored are rewritten here, once:
-- - a chapter titled "章" and digits, with or without space between them, becomes "第 <the same digits> 章";
-- - an act titled "卷" and digits loses its title.
-- "_DefaultTitleNovels" lists the novels that had such chapters, with how many. It is left behind for
-- `scripts/data-migration.cjs finish` (scripts/default-title-form.cjs), which removes those novels' chapter files
-- from the Agent's workspace, where the title is the heading, so that the app writes them again, and drops it.

-- The chapters to rename with the digits of their titles. The space after "章" may be made of spaces, tabs,
-- no-break spaces and ideographic spaces.
CREATE TABLE "_default_title_chapter" AS
SELECT "id", "novelId", ltrim(substr("title", 2), char(32, 9, 160, 12288)) AS "digits"
FROM "Chapter"
WHERE substr("title", 1, 1) = '章';

DELETE FROM "_default_title_chapter" WHERE "digits" = '' OR "digits" GLOB '*[^0-9]*';

CREATE TABLE "_DefaultTitleNovels" (
    "novelId" TEXT NOT NULL PRIMARY KEY,
    "chapters" INTEGER NOT NULL
);

INSERT INTO "_DefaultTitleNovels" ("novelId", "chapters")
SELECT "novelId", count(*) FROM "_default_title_chapter" GROUP BY "novelId";

UPDATE "Chapter"
SET "title" = '第 ' || (SELECT "digits" FROM "_default_title_chapter" WHERE "_default_title_chapter"."id" = "Chapter"."id") || ' 章'
WHERE "id" IN (SELECT "id" FROM "_default_title_chapter");

DROP TABLE "_default_title_chapter";

UPDATE "Act"
SET "title" = NULL
WHERE substr("title", 1, 1) = '卷'
  AND ltrim(substr("title", 2), char(32, 9, 160, 12288)) <> ''
  AND ltrim(substr("title", 2), char(32, 9, 160, 12288)) NOT GLOB '*[^0-9]*';
