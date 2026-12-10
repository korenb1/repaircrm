-- ============================================================
-- SMS timeline repair.
--
-- Two bugs meant sent SMS never reached ticket_events:
--   1. ticket_events.summary was NOT NULL without a default on this
--      database, so the plugin's meta-only insert was rejected.
--   2. TurboSMS reports success in the 8xx range (800
--      SUCCESS_MESSAGE_SENT), which the client treated as an error, so
--      successfully accepted messages were logged as `failed`.
--
-- The app code now writes summary explicitly and accepts 8xx. This
-- migration restores the intended default and backfills events for SMS
-- rows created before the fix.
-- ============================================================

alter table ticket_events alter column summary set default '';

-- Accepted by the provider but recorded as failed: 800 is "message sent",
-- 802 is "partial accepted". No provider id was stored, so these stay in the
-- `sent` bucket and are not polled for delivery status.
update sms_messages
set status = 'sent',
    error = null
where status = 'failed'
  and provider_message_id is null
  and provider_status in ('SUCCESS_MESSAGE_SENT', 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED');

-- Link every SMS row that predates the fix to a timeline event (sent or
-- failed), preserving the row's current status.
do $$
declare
  m record;
  eid bigint;
begin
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
      m.ticket_id,
      'sms',
      '',
      jsonb_build_object(
        'sms_id', m.id,
        'phone', m.phone,
        'status', m.status,
        'template', m.template_name,
        'error', m.error
      ),
      m.created_at
    )
    returning id into eid;

    update sms_messages set event_id = eid where id = m.id;
  end loop;
end $$;
