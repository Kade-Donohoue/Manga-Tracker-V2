-- interactTime is ms since epoch, but manga saved by the scraper (POST /serverReq/data/saveManga)
-- were stored with CURRENT_TIMESTAMP text ('YYYY-MM-DD HH:MM:SS', UTC) until it was fixed.
-- Convert those rows; numbers are left alone.
UPDATE `userData`
SET `interactTime` = CAST(strftime('%s', `interactTime`) AS INTEGER) * 1000
WHERE typeof(`interactTime`) = 'text' AND strftime('%s', `interactTime`) IS NOT NULL;
