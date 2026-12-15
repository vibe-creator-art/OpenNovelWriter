-- The preset term categories (skills, talents, realms) are gone: a novel has the four default categories and the
-- author's own. A preset category that a novel had turned on, or that one of its terms still names, becomes one of
-- the author's own, under the same id, so no term changes. It keeps its icon and takes its name in the novel's
-- language. It comes before the author's other categories, where the panel showed it. The list of the preset
-- categories that were turned on then goes from every novel.

UPDATE "NovelTermState"
SET "stateJson" = json_set("stateJson", '$.customCategories', (
    SELECT json_group_array(json("category"))
    FROM (
        SELECT 0 AS "part", p."rank" AS "rank", json_object(
            'id', p."id",
            'label', CASE WHEN lower((SELECT n."language" FROM "Novel" n WHERE n."id" = "NovelTermState"."novelId")) LIKE 'zh%'
                THEN p."zh" ELSE p."en" END,
            'icon', json_object('type', 'lucide', 'name', p."icon")
        ) AS "category"
        FROM (
            SELECT 1 AS "rank", 'preset_skills' AS "id", '技能' AS "zh", 'Skills' AS "en", 'sword' AS "icon"
            UNION ALL SELECT 2, 'preset_talents', '天赋', 'Talents', 'sparkles'
            UNION ALL SELECT 3, 'preset_realms', '境界', 'Realms', 'milestone'
        ) p
        WHERE p."id" IN (SELECT e."value" FROM json_each("NovelTermState"."stateJson", '$.enabledPresetCategoryIds') e)
            OR p."id" IN (
                SELECT json_extract(t."value", '$.categoryId')
                FROM json_each("NovelTermState"."stateJson", '$.entries') t
                WHERE t."type" = 'object'
            )
        UNION ALL
        SELECT 1, c."key", c."value"
        FROM json_each("NovelTermState"."stateJson", '$.customCategories') c
        WHERE c."type" = 'object'
        ORDER BY 1, 2
    )
))
WHERE json_valid("stateJson") AND (
    EXISTS (
        SELECT 1 FROM json_each("stateJson", '$.enabledPresetCategoryIds') e
        WHERE e."value" IN ('preset_skills', 'preset_talents', 'preset_realms')
    )
    OR EXISTS (
        SELECT 1 FROM json_each("stateJson", '$.entries') t
        WHERE t."type" = 'object' AND json_extract(t."value", '$.categoryId') IN ('preset_skills', 'preset_talents', 'preset_realms')
    )
);

UPDATE "NovelTermState"
SET "stateJson" = json_remove("stateJson", '$.enabledPresetCategoryIds')
WHERE json_valid("stateJson") AND json_type("stateJson", '$.enabledPresetCategoryIds') IS NOT NULL;
