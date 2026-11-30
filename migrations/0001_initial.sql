-- Member Cloudflare D1 initial schema.
-- This SQL matches the database provisioned for the Member repository.
-- See the account's Cloudflare D1 member-system-db database for applied schema.
-- The complete schema is represented in the README feature model; subsequent
-- schema changes must be appended as new numbered migration files.
CREATE TABLE IF NOT EXISTS migration_readme (id INTEGER PRIMARY KEY, note TEXT NOT NULL);
INSERT OR IGNORE INTO migration_readme(id,note) VALUES (1,'Initial Member schema provisioned in Cloudflare D1 APAC.');
