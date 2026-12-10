-- Migration 001: data-layer performance indexes
--
-- For databases created from an older src/database/schema.sql.
-- New databases already get these indexes from schema.sql; running this again is harmless.
--
-- Idempotent: safe to run any number of times. No table or data changes.
-- Run manually in the Supabase SQL Editor (it is NOT run automatically by the app).
--
-- Large tables: plain CREATE INDEX blocks writes to the table while it builds.
-- On a busy database, run each statement on its own with CONCURRENTLY instead
-- (CONCURRENTLY cannot run inside a transaction block):
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_group_members_user_id ON group_members(user_id);
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_expenses_group_date ON expenses(group_id, date DESC);

CREATE INDEX IF NOT EXISTS idx_group_members_user_id ON group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_group_date ON expenses(group_id, date DESC);

-- Verify:
--   SELECT indexname, indexdef FROM pg_indexes
--   WHERE indexname IN ('idx_group_members_user_id', 'idx_expenses_group_date');
--
-- Rollback (only if needed):
--   DROP INDEX IF EXISTS idx_group_members_user_id;
--   DROP INDEX IF EXISTS idx_expenses_group_date;
