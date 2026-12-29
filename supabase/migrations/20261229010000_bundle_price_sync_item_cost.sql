-- ============================================================
-- 1. Bundle lines link to their catalog item (catalog_id), so a
--    price or cost change there reaches every bundle using it.
-- 2. Ticket items keep the cost price they were added with, for
--    the ticket's estimated profit. 0 = unknown, as in the catalog.
-- Existing lines are matched by name, which is unique per kind.
-- ============================================================

update bundles b set items = (
  select jsonb_agg(
    i || jsonb_build_object('catalog_id', c.id, 'cost_price', coalesce(c.cost_price, 0))
    order by n
  )
  from jsonb_array_elements(b.items) with ordinality e(i, n)
  left join service_catalog c
    on lower(c.name) = lower(i->>'name')
   and (c.kind = 'product') = (i->>'kind' = 'product')
);

create function sync_bundle_prices()
returns trigger language plpgsql set search_path = public as $$
begin
  update bundles set items = (
    select jsonb_agg(
      case when (i->>'catalog_id')::bigint = new.id then
        i || jsonb_build_object('cost_price', new.cost_price)
          -- A cost-only change must not reset a price set by hand in the bundle.
          || case when new.price is distinct from old.price
               then jsonb_build_object('price', new.price) else '{}'::jsonb end
      else i end
      order by n
    )
    from jsonb_array_elements(items) with ordinality e(i, n)
  )
  where items @> jsonb_build_array(jsonb_build_object('catalog_id', new.id));
  return null;
end;
$$;

create trigger service_catalog_sync_bundle_prices
  after update on service_catalog
  for each row when (
    old.price is distinct from new.price or old.cost_price is distinct from new.cost_price
  )
  execute function sync_bundle_prices();

alter table ticket_items add column cost_price numeric not null default 0;

-- Not an edit by anyone: keep the backfill out of the ticket histories.
alter table ticket_items disable trigger ticket_items_log_changed;
update ticket_items t set cost_price = c.cost_price
  from service_catalog c
  where lower(c.name) = lower(t.name)
    and (c.kind = 'product') = (t.kind = 'product')
    and c.cost_price <> 0;
alter table ticket_items enable trigger ticket_items_log_changed;
