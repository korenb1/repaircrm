-- ============================================================
-- Plugin registry (core).
--
-- This migration originally also created the TurboSMS tables
-- (sms_templates, status_sms_templates, sms_messages) and widened
-- ticket_events.kind. Those now belong to the plugin itself
-- (korenb1/repaircrm-plugins: turbosms/migrations/001_init.sql) and are
-- created only when the plugin is installed. Databases that already ran the
-- original version keep their tables; the plugin's migration is idempotent
-- and adopts them on install.
-- ============================================================

create table if not exists plugins (
  key        text primary key,
  enabled    boolean not null default false,
  -- Plugin-defined config. May contain a provider secret, so the RLS policy
  -- below is admin-only; server code reads it with the service-role client.
  config     jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists plugins_set_updated_at on plugins;
create trigger plugins_set_updated_at
  before update on plugins
  for each row execute function set_updated_at();

alter table plugins enable row level security;

drop policy if exists plugins_admin_all on plugins;
create policy plugins_admin_all on plugins
  for all to authenticated
  using (
    exists (
      select 1 from profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

grant select, insert, update, delete on plugins
  to authenticated, service_role;
