-- ============================================================
-- Bundles: named sets of labor, services and products, kept in
-- their own category tree next to the services and products ones.
-- items holds [{kind, name, price, qty}] copied from the catalog,
-- the same way ticket_items copies them.
-- ============================================================

alter table service_categories drop constraint service_categories_kind_check;
alter table service_categories add constraint service_categories_kind_check
  check (kind in ('service', 'product', 'bundle'));

insert into service_categories (kind, name, is_default, sort_order) values
  ('bundle', 'All bundles', true, 0);

create table bundles (
  id          bigint generated always as identity primary key,
  name        text not null,
  -- Null only after its category is deleted; the UI then shows it in the root.
  category_id int references service_categories(id) on delete set null,
  items       jsonb not null
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  created_at  timestamptz not null default now()
);

create unique index bundles_name_uniq on bundles (lower(name));

-- RLS + grants (match service_categories; new tables are not auto-granted)
alter table bundles enable row level security;

create policy bundles_authenticated_all on bundles
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on bundles to authenticated, service_role;
