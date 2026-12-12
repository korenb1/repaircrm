-- ============================================================
-- Plugin desired state.
--
-- The Plugins page records what *should* be installed here; deploys make the
-- build match (scripts/plugins-pin.ts, plugins-fetch.ts). What *is* installed
-- is whatever the running build contains -- the generated registry -- so a
-- row with desired = false and kept config just means "removed, data kept".
--
--   desired           include this plugin in the next build
--   pinned_ref        tag to install (prod); null on staging, which tracks a
--                     branch of the plugins repo instead
--   pinned_commit     commit that tag resolved to when it was pinned
--   pinned_integrity  sha256 over the plugin's files at that commit; the
--                     fetcher refuses a download that does not match
-- ============================================================

alter table plugins
  add column if not exists desired          boolean not null default false,
  add column if not exists pinned_ref       text,
  add column if not exists pinned_commit    text,
  add column if not exists pinned_integrity text,
  add column if not exists requested_by     text,
  add column if not exists requested_at     timestamptz;
