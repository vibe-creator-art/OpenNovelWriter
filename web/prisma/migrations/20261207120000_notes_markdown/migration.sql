-- Snippets (Snippet.content) and chapter outlines (Outline.content), and the revisions in their historyJson,
-- hold Markdown from here on instead of Tiptap HTML. The schema does not change. The launcher backs up the
-- database first; afterwards `scripts/data-migration.cjs finish` (scripts/notes-to-markdown.cjs) converts the
-- notes that exist now.
-- A word count of -1 marks the notes the finish step still has to convert and recount: it converts the HTML
-- of each marked note and its history, then writes the note's real word count, which clears the mark. Notes
-- written after this migration never carry the mark, so the finish step never reads them.
UPDATE "Snippet" SET "wordCount" = -1;
UPDATE "Outline" SET "wordCount" = -1;
