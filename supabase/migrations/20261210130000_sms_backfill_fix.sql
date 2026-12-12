-- ============================================================
-- TurboSMS data repair, for databases that had the plugin before it moved
-- out of core. No-op where the plugin's tables do not exist.
-- ============================================================

do $$
begin
  if to_regclass('public.sms_messages') is null then
    return;
  end if;

  update sms_messages
  set status = 'sent', error = null, provider_status = error
  where status = 'failed'
    and provider_message_id is null
    and error in ('SUCCESS_MESSAGE_SENT', 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED');

  update ticket_events e
  set meta = (e.meta - 'error') || jsonb_build_object('status', 'sent')
  from sms_messages m
  where e.id = m.event_id
    and e.kind = 'sms'
    and m.status = 'sent'
    and e.meta ->> 'error' is not null;
end $$;
