-- Ticket items can now be edited; log it like adding and removing them, so a
-- changed price or quantity shows in the ticket history.
alter table ticket_events drop constraint if exists ticket_events_kind_check;

alter table ticket_events add constraint ticket_events_kind_check
  check (
    kind in (
      'created','status_changed','item_added','item_changed','item_removed',
      'invoice_added','payment_added','comment','attachment','sms'
    )
    or kind like 'plugin:%'
  );

create function log_ticket_item_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into ticket_events (ticket_id, actor_id, kind, meta)
  values (
    new.ticket_id, auth.uid(), 'item_changed',
    jsonb_build_object('name', new.name, 'qty', new.qty, 'price', new.price)
  );
  return new;
end;
$$;

create trigger ticket_items_log_changed
  after update on ticket_items
  for each row when (old.* is distinct from new.*)
  execute function log_ticket_item_changed();
