-- Contract-to-Cozy: Home Briefing duplicate-notification cleanup, for pgAdmin. Idempotent; safe to run more than once. Deletes nothing.
--
-- Browser run 2026-12-28 (NT-01): HOME_BRIEFING_DELIVERED notifications were keyed by item count ("<deliveryKey>:v<count>"), so one briefing produced a
-- new notification every time it gained a change. The code now keeps one notification per briefing window. This marks the older copies of each
-- briefing as read, keeping only the newest copy per briefing delivery unread. Run step 1 to preview, then step 2.

-- 1. PREVIEW: unread briefing copies that step 2 will mark as read, per user.
WITH ranked AS (
  SELECT n."id", n."userId", n."entityId",
         ROW_NUMBER() OVER (PARTITION BY n."userId", n."entityId" ORDER BY n."createdAt" DESC) AS rn
  FROM "Notification" n
  WHERE n."type" = 'HOME_BRIEFING_DELIVERED' AND n."isRead" = false AND n."dismissedAt" IS NULL
)
SELECT u."email", COUNT(*) AS copies_to_mark_read
FROM ranked r JOIN users u ON u."id" = r."userId"
WHERE r.rn > 1
GROUP BY u."email"
ORDER BY copies_to_mark_read DESC;

-- 2. CLEANUP: mark every copy but the newest per briefing delivery as read.
WITH ranked AS (
  SELECT n."id",
         ROW_NUMBER() OVER (PARTITION BY n."userId", n."entityId" ORDER BY n."createdAt" DESC) AS rn
  FROM "Notification" n
  WHERE n."type" = 'HOME_BRIEFING_DELIVERED' AND n."isRead" = false AND n."dismissedAt" IS NULL
)
UPDATE "Notification" n
SET "isRead" = true, "readAt" = now()
FROM ranked r
WHERE n."id" = r."id" AND r.rn > 1;

-- 3. CHECK: should return zero rows (no briefing delivery with more than one unread copy).
SELECT n."userId", n."entityId", COUNT(*) AS unread_copies
FROM "Notification" n
WHERE n."type" = 'HOME_BRIEFING_DELIVERED' AND n."isRead" = false AND n."dismissedAt" IS NULL
GROUP BY n."userId", n."entityId"
HAVING COUNT(*) > 1;
