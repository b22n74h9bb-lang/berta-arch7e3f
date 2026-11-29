-- Team membership for GitHub sign-in. Apply with npm run db:push or by piping
-- this file. The app no longer creates this table from a request path.
-- Idempotent. Do not put tokens, emails, or secrets in this file.

CREATE TABLE IF NOT EXISTS `members` (
  `id` serial AUTO_INCREMENT NOT NULL,
  `githubId` varchar(32) NOT NULL,
  `login` varchar(255) NOT NULL,
  `status` enum('pending','approved','rejected','revoked') NOT NULL DEFAULT 'pending',
  `role` enum('admin','member') NOT NULL DEFAULT 'member',
  `sessionGeneration` int NOT NULL DEFAULT 1,
  `userId` bigint unsigned,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()),
  `decidedAt` timestamp NULL,
  CONSTRAINT `members_id` PRIMARY KEY(`id`),
  CONSTRAINT `members_github_idx` UNIQUE(`githubId`)
);
