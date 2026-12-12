-- ============================================================
-- Plugin installer bookkeeping.
--
-- Plugin SQL does not live in this directory: plugin migrations are numbered
-- (001_, 002_, ...) and applied by src/lib/plugins/installer.ts, which records
-- them here. This table is what makes re-running an install idempotent and
-- what lets the installer refuse a migration that was edited after being
-- applied.
-- ============================================================

create table if not exists app_plugin_migrations (
  plugin_key text not null,
  file       text not null,
  checksum   text not null,           -- sha256 of the file as applied
  applied_at timestamptz not null default now(),
  primary key (plugin_key, file)
);

-- Only the service role (and direct connections, which bypass RLS) reads this.
alter table app_plugin_migrations enable row level security;
grant select on app_plugin_migrations to service_role;

-- ------------------------------------------------------------
-- Distribution metadata on the plugin registry.
-- `config` and `enabled` stay owned by the settings UI.
-- ------------------------------------------------------------
alter table plugins
  add column if not exists version      text,
  add column if not exists source       text,   -- e.g. "owner/repo"
  add column if not exists source_ref   text,   -- tag or commit sha that was installed
  add column if not exists checksum     text,   -- sha256 of the installed archive
  add column if not exists manifest     jsonb not null default '{}'::jsonb,
  add column if not exists installed_at timestamptz;

-- Plugins that predate the installer were installed by core migrations.
update plugins set installed_at = updated_at where installed_at is null;
