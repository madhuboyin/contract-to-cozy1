-- Contract-to-Cozy: notification volume diagnosis, for pgAdmin. READ-ONLY (SELECT only); safe to run any time.
--
-- Browser run 2026-12-28 (NT-01): one home's owner had 1,266 unread notifications. These queries show which producer made them and whether the
-- same notification was sent again and again, so the producer can be fixed. Replace the email below with the account to check.

-- 1. Unread (not dismissed) notifications by type, largest first. One type with hundreds of rows is the producer to look at.
SELECT n."type", COUNT(*) AS unread, MIN(n."createdAt") AS first_sent, MAX(n."createdAt") AS last_sent,
       COUNT(*) FILTER (WHERE n."deduplicationKey" IS NULL) AS without_dedup_key
FROM "Notification" n
JOIN users u ON u."id" = n."userId"
WHERE u."email" = 'owner@example.com' AND n."isRead" = false AND n."dismissedAt" IS NULL
GROUP BY n."type"
ORDER BY unread DESC;

-- 2. Repeats: the same type, title and entity sent more than once. Many rows here means a job re-sends instead of checking what it already sent.
SELECT n."type", n."title", n."entityType", n."entityId", COUNT(*) AS copies, MIN(n."createdAt") AS first_sent, MAX(n."createdAt") AS last_sent
FROM "Notification" n
JOIN users u ON u."id" = n."userId"
WHERE u."email" = 'owner@example.com'
GROUP BY n."type", n."title", n."entityType", n."entityId"
HAVING COUNT(*) > 1
ORDER BY copies DESC
LIMIT 50;

-- 3. Notifications per day over the last 60 days, by type. A steady daily count from one type points at a cron job.
SELECT date_trunc('day', n."createdAt")::date AS day, n."type", COUNT(*) AS sent
FROM "Notification" n
JOIN users u ON u."id" = n."userId"
WHERE u."email" = 'owner@example.com' AND n."createdAt" > now() - interval '60 days'
GROUP BY 1, 2
ORDER BY 1 DESC, 3 DESC;
