-- ============================================================
-- profiles.role decides what a user may do, but profiles_update_own only
-- limits the row, so anyone could PATCH their own role to 'admin'. Limit
-- users to the columns the profile page edits; role goes through the
-- admin-checked server action (service role).
-- ============================================================

revoke update on profiles from authenticated;
grant update (full_name, phone, telegram_username, avatar_path, language, currency)
  on profiles to authenticated;

do $$
begin
  assert not has_column_privilege('authenticated', 'public.profiles', 'role', 'update'),
    'authenticated can still update profiles.role';
end$$;
