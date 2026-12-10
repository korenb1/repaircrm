-- ============================================================
-- Follow-up to 20261210120000_sms_timeline_backfill.sql.
--
-- Rows created by the old client stored the success label in `error`
-- (provider_status was set to the generic "Error"), so the first backfill
-- matched nothing. Normalize those accepted messages and their timeline
-- event meta here.
-- ============================================================

update sms_messages
set status = 'sent',
    error = null,
    provider_status = 'SUCCESS_MESSAGE_SENT'
where status = 'failed'
  and provider_message_id is null
  and error = 'SUCCESS_MESSAGE_SENT';

update sms_messages
set status = 'sent',
    error = null,
    provider_status = 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED'
where status = 'failed'
  and provider_message_id is null
  and error = 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED';

update ticket_events e
set meta = (e.meta - 'error') || jsonb_build_object('status', 'sent')
from sms_messages m
where e.id = m.event_id
  and e.kind = 'sms'
  and m.status = 'sent'
  and e.meta ->> 'error' is not null;
