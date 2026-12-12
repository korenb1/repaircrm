-- ============================================================
-- Core: ticket_events.summary default.
--
-- Plugin-written events carry structured meta and no prose summary, so the
-- column needs a default. (The SMS backfill that originally lived here now
-- only runs where the TurboSMS tables exist, i.e. on databases that had the
-- plugin before it moved out of core.)
-- ============================================================

alter table ticket_events alter column summary set default '';

do $$
declare
  m record;
  eid bigint;
begin
  if to_regclass('public.sms_messages') is null then
    return;
  end if;

  update sms_messages
  set status = 'sent', error = null
  where status = 'failed'
    and provider_message_id is null
    and provider_status in ('SUCCESS_MESSAGE_SENT', 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED');

  for m in
    select sm.id, sm.ticket_id, sm.phone, sm.status, sm.error, sm.created_at,
           t.name as template_name
    from sms_messages sm
    left join sms_templates t on t.id = sm.template_id
    where sm.ticket_id is not null
      and sm.event_id is null
  loop
    insert into ticket_events (ticket_id, kind, summary, meta, created_at)
    values (
      m.ticket_id, 'sms', '',
      jsonb_build_object(
        'sms_id', m.id, 'phone', m.phone, 'status', m.status,
        'template', m.template_name, 'error', m.error
      ),
      m.created_at
    )
    returning id into eid;

    update sms_messages set event_id = eid where id = m.id;
  end loop;
end $$;
