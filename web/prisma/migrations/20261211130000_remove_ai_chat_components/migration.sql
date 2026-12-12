-- Removes DetailedOutlineChat, TermKnowledgeChat and OutlineFull, the components only AI chat used, from every library, unless another prompt of the same library still mentions them.
DELETE FROM "Prompt"
WHERE "category" = 'component'
  AND "name" IN ('DetailedOutlineChat', 'TermKnowledgeChat', 'OutlineFull')
  AND NOT EXISTS (
    SELECT 1 FROM "Prompt" AS "other"
    WHERE "other"."ownerId" = "Prompt"."ownerId"
      AND "other"."id" <> "Prompt"."id"
      AND "other"."messagesJson" LIKE '%' || "Prompt"."name" || '%'
  );
