-- Plugin approval table and the token rows minted on approval.
-- Apply with `npm run db:push`, or pipe this file into MySQL. The app no longer
-- creates either table from a request path.
-- Idempotent. Never store a plugin token here: only its hash is kept.
--
--   docker compose -f deploy/docker-compose.yml --env-file .env exec -T mysql \
--     sh -c 'mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
--     < db/migrations/0003_plugins.sql

CREATE TABLE IF NOT EXISTS `plugins` (
  `id` serial AUTO_INCREMENT NOT NULL,
  `name` varchar(120) NOT NULL,
  `version` varchar(64) NOT NULL,
  `scopes` text NOT NULL,
  `status` enum('pending','approved','revoked') NOT NULL DEFAULT 'pending',
  `tokenGeneration` int NOT NULL DEFAULT 1,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()),
  `decidedAt` timestamp NULL,
  CONSTRAINT `plugins_id` PRIMARY KEY(`id`),
  CONSTRAINT `plugins_name_version_idx` UNIQUE(`name`, `version`)
);

CREATE TABLE IF NOT EXISTS `plugin_tokens` (
  `id` serial AUTO_INCREMENT NOT NULL,
  `pluginId` bigint unsigned NOT NULL,
  `tokenHash` varchar(64) NOT NULL,
  `generation` int NOT NULL DEFAULT 1,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `revokedAt` timestamp NULL,
  CONSTRAINT `plugin_tokens_id` PRIMARY KEY(`id`),
  CONSTRAINT `plugin_tokens_hash_idx` UNIQUE(`tokenHash`)
);
