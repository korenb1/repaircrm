-- ============================================================
-- Plugins: generic plugin registry + TurboSMS SMS integration.
--
--   plugins               one row per plugin, holds enabled flag and
--                         provider config (secret; admin-only RLS)
--   sms_templates         named message bodies ("name" + "message")
--   status_sms_templates  status -> template mapping; the mapped template
--                         is sent automatically when a ticket enters the
--                         status (handled by the app, not the DB)
--   sms_messages          per-recipient delivery log (provider id + status)
--
-- Timeline visibility: each SMS write also appends a ticket_events row of
-- kind 'sms', so sent / undelivered messages show up in the ticket history.
-- ============================================================

-- ------------------------------------------------------------
-- Plugin registry
-- ------------------------------------------------------------
create table plugins (
  key        text primary key,
  enabled    boolean not null default false,
  -- Provider config. For TurboSMS: { sender, api_key, show_balance }.
  -- Contains a secret, so the RLS policy below is admin-only; server code
  -- that talks to the provider uses the service-role client.
  config     jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger plugins_set_updated_at
  before update on plugins
  for each row execute function set_updated_at();

insert into plugins (key) values ('turbosms')
on conflict (key) do nothing;

alter table plugins enable row level security;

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

-- ------------------------------------------------------------
-- Message templates
-- ------------------------------------------------------------
create table sms_templates (
  id         bigint generated always as identity primary key,
  name       text not null,
  message    text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger sms_templates_set_updated_at
  before update on sms_templates
  for each row execute function set_updated_at();

alter table sms_templates enable row level security;

create policy sms_templates_authenticated_all on sms_templates
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on sms_templates
  to authenticated, service_role;
grant usage, select on sequence sms_templates_id_seq
  to authenticated, service_role;

-- ------------------------------------------------------------
-- Status -> template mapping (at most one template per status)
-- ------------------------------------------------------------
create table status_sms_templates (
  status_key  text primary key references ticket_statuses(key) on delete cascade,
  template_id bigint not null references sms_templates(id) on delete cascade,
  created_at  timestamptz not null default now()
);

alter table status_sms_templates enable row level security;

create policy status_sms_templates_authenticated_all on status_sms_templates
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on status_sms_templates
  to authenticated, service_role;

-- ------------------------------------------------------------
-- Per-recipient SMS delivery log
-- ------------------------------------------------------------
create table sms_messages (
  id                  bigint generated always as identity primary key,
  ticket_id           bigint references tickets on delete cascade,
  contact_id          bigint references contacts on delete set null,
  template_id         bigint references sms_templates(id) on delete set null,
  phone               text not null,           -- E.164 as stored on the contact
  body                text not null,
  provider_message_id text,                    -- TurboSMS message_id (UUID)
  -- pending -> sent -> delivered | undelivered; failed = never accepted.
  status              text not null default 'pending'
    check (status in ('pending','sent','delivered','undelivered','failed')),
  provider_status     text,                    -- last raw TurboSMS status label
  error               text,
  event_id            bigint references ticket_events(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index sms_messages_ticket_id_idx on sms_messages (ticket_id, created_at);
create index sms_messages_provider_id_idx on sms_messages (provider_message_id);

create trigger sms_messages_set_updated_at
  before update on sms_messages
  for each row execute function set_updated_at();

alter table sms_messages enable row level security;

create policy sms_messages_authenticated_all on sms_messages
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on sms_messages
  to authenticated, service_role;
grant usage, select on sequence sms_messages_id_seq
  to authenticated, service_role;

-- ------------------------------------------------------------
-- Timeline: allow the 'sms' event kind
-- ------------------------------------------------------------
alter table ticket_events drop constraint if exists ticket_events_kind_check;
alter table ticket_events add constraint ticket_events_kind_check
  check (kind in (
    'created','status_changed','item_added','item_removed',
    'invoice_added','payment_added','comment','attachment','sms'
  ));
