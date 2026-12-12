-- ============================================================
-- Let plugins write their own ticket_events kinds.
--
-- Before this, a plugin had to alter this constraint itself to log anything
-- custom (the SMS plugin added 'sms'). Core now accepts any
-- `plugin:<key>:<kind>` value, so new plugins touch no core object.
-- 'sms' stays listed for rows written by the first plugin release.
-- ============================================================

alter table ticket_events drop constraint if exists ticket_events_kind_check;

alter table ticket_events add constraint ticket_events_kind_check
  check (
    kind in (
      'created','status_changed','item_added','item_removed',
      'invoice_added','payment_added','comment','attachment','sms'
    )
    or kind like 'plugin:%'
  );
