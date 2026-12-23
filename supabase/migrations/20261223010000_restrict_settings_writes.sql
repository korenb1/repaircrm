-- ============================================================
-- Technicians don't get the company, statuses, finances and documents
-- settings tabs; enforce that here too, since the browser writes these
-- tables directly. Everyone still reads them (tickets, printing, finances).
-- 'manager' is shown as "Full access" in the UI.
-- ============================================================

create function has_full_access()
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin', 'manager')
  );
$$;

do $$
declare tbl text;
begin
  foreach tbl in array array[
    'company_settings','document_templates','ticket_statuses',
    'status_transitions','finance_categories'
  ]
  loop
    execute format('drop policy %I_authenticated_all on %I;', tbl, tbl);
    execute format(
      'create policy %I_authenticated_read on %I for select to authenticated using (true);',
      tbl, tbl
    );
    execute format(
      'create policy %I_full_access_write on %I for all to authenticated using ((select has_full_access())) with check ((select has_full_access()));',
      tbl, tbl
    );
  end loop;
end$$;

-- Company logo files
alter policy company_files_insert on storage.objects
  with check (bucket_id = 'company-files' and (select public.has_full_access()));
alter policy company_files_update on storage.objects
  using (bucket_id = 'company-files' and (select public.has_full_access()));
alter policy company_files_delete on storage.objects
  using (bucket_id = 'company-files' and (select public.has_full_access()));
