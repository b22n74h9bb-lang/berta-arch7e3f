-- Session revocation. The users row carries a generation that logout bumps; a
-- token minted before the bump stops verifying on the next request.
--
-- Preferred: `npm run db:push` from a checkout whose DATABASE_URL reaches the
-- database (drizzle reads db/schema.ts, so the column is created from the same
-- source of truth).
--
-- If this file must be applied by hand it is a ONE-TIME statement: MySQL 8 has
-- no ADD COLUMN IF NOT EXISTS, and running it twice fails with a duplicate
-- column error rather than a silent no-op. Do not put values in this file.
--
--   docker compose -f deploy/docker-compose.yml --env-file .env exec -T mysql \
--     sh -c 'mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < db/migrations/0004_session_revocation.sql

ALTER TABLE `users` ADD COLUMN `sessionGeneration` int NOT NULL DEFAULT 1;
