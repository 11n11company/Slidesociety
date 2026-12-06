-- Forward-only migration: drop unused Notification and ProductVariant tables
-- Idempotent (IF EXISTS) so it applies cleanly on both fresh migration replays and already-synced databases.

ALTER TABLE IF EXISTS "Notification" DROP CONSTRAINT IF EXISTS "Notification_userId_fkey";
ALTER TABLE IF EXISTS "ProductVariant" DROP CONSTRAINT IF EXISTS "ProductVariant_productId_fkey";

DROP TABLE IF EXISTS "Notification";
DROP TABLE IF EXISTS "ProductVariant";
