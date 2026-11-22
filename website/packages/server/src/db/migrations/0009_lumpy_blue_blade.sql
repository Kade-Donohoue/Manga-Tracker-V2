ALTER TABLE `mangaData` ADD `authors` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `mangaData` ADD `titles` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
-- Backfill authors from the old free-text column: MangaDot stored a JSON array, the other
-- scrapers joined names with ", ". Placeholders become an empty list.
UPDATE `mangaData` SET `authors` = CASE
  WHEN json_valid(`author`) AND json_type(`author`) = 'array' THEN `author`
  WHEN LOWER(TRIM(`author`)) IN ('', 'unknown', 'unknown author') THEN '[]'
  ELSE (
    WITH RECURSIVE split(item, rest) AS (
      SELECT NULL, `author` || ','
      UNION ALL
      SELECT TRIM(substr(rest, 1, instr(rest, ',') - 1)), substr(rest, instr(rest, ',') + 1)
      FROM split WHERE rest <> ''
    )
    SELECT json_group_array(item) FROM split WHERE item IS NOT NULL AND item <> ''
  )
END;--> statement-breakpoint
UPDATE `mangaData` SET `titles` = json_array(`mangaName`);
