-- Renaming a catalog item now renames it in bundles too, like price and cost.
-- Only the fields that changed are copied, so the others keep values set by
-- hand in the bundle.
create or replace function sync_bundle_prices()
returns trigger language plpgsql set search_path = public as $$
declare
  changes jsonb := jsonb_build_object('cost_price', new.cost_price);
begin
  if new.price is distinct from old.price then
    changes := changes || jsonb_build_object('price', new.price);
  end if;
  if new.name is distinct from old.name then
    changes := changes || jsonb_build_object('name', new.name);
  end if;
  update bundles set items = (
    select jsonb_agg(
      case when (i->>'catalog_id')::bigint = new.id then i || changes else i end
      order by n
    )
    from jsonb_array_elements(items) with ordinality e(i, n)
  )
  where items @> jsonb_build_array(jsonb_build_object('catalog_id', new.id));
  return null;
end;
$$;

alter function sync_bundle_prices() rename to sync_bundle_items;

drop trigger service_catalog_sync_bundle_prices on service_catalog;
create trigger service_catalog_sync_bundle_items
  after update on service_catalog
  for each row when (
    old.price is distinct from new.price
    or old.cost_price is distinct from new.cost_price
    or old.name is distinct from new.name
  )
  execute function sync_bundle_items();
