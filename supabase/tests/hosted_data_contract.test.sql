-- Run with Supabase's pgTAP harness (supabase test db).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(30);

select has_table('public'::name, 'library_entries'::name);
select has_table('public'::name, 'progress'::name);
select has_table('public'::name, 'settings'::name);
select has_table('public'::name, 'account_usernames'::name);
select has_table('public'::name, 'anikoto_summary_snapshot'::name);
select has_table('public'::name, 'anikoto_verified_counts'::name);
select has_table('public'::name, 'anikoto_cache'::name);
select has_table('public'::name, 'anikoto_request_slots'::name);
select has_table('public'::name, 'anikoto_sync_control'::name);

select ok((select relrowsecurity from pg_class where oid = 'public.library_entries'::regclass), 'library RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.progress'::regclass), 'progress RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.settings'::regclass), 'settings RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.account_usernames'::regclass), 'account usernames RLS enabled');
select ok(has_table_privilege('authenticated', 'public.account_usernames', 'select,insert,update'), 'authenticated can select, insert, and update usernames');
select ok(not has_table_privilege('authenticated', 'public.account_usernames', 'delete'), 'authenticated cannot delete username mappings');
select ok(not has_table_privilege('anon', 'public.account_usernames', 'select'), 'anonymous cannot read username mappings');
select ok(has_function_privilege('service_role', 'public.resolve_login_email(text)', 'execute'), 'service role can resolve login email');
select ok(not has_function_privilege('authenticated', 'public.resolve_login_email(text)', 'execute'), 'authenticated cannot resolve login email');
select ok(not has_function_privilege('anon', 'public.resolve_login_email(text)', 'execute'), 'anonymous cannot resolve login email');
select ok((select relrowsecurity from pg_class where oid = 'public.anikoto_cache'::regclass), 'shared cache RLS enabled');
select ok(not has_table_privilege('authenticated', 'public.anikoto_cache', 'select'), 'authenticated cannot read shared cache directly');
select ok(has_function_privilege('authenticated', 'public.update_library_entry(bigint,jsonb,text,boolean,boolean,bigint)', 'execute'), 'authenticated can call user library RPC');
select ok(not has_function_privilege('anon', 'public.update_library_entry(bigint,jsonb,text,boolean,boolean,bigint)', 'execute'), 'anon cannot call user library RPC');
select ok(has_function_privilege('service_role', 'public.take_anikoto_request_slot(bigint)', 'execute'), 'service role can reserve request slots');
select ok(has_function_privilege('service_role', 'public.replace_anikoto_summary(jsonb,bigint)', 'execute'), 'service role can replace summary snapshot');
select ok(not has_function_privilege('authenticated', 'public.replace_anikoto_summary(jsonb,bigint)', 'execute'), 'authenticated cannot replace summary snapshot');

-- Exercise replacement, unchanged timestamp preservation, absent-row pruning,
-- and verified-count retention; the enclosing transaction rolls all fixture data back.
insert into public.anikoto_verified_counts(mal_id, sub_count, dub_count, checked_at)
values (9223372036854775000, 8, 3, 10)
on conflict (mal_id) do update set sub_count = excluded.sub_count, dub_count = excluded.dub_count, checked_at = excluded.checked_at;
select public.replace_anikoto_summary('[{"mal_id":9223372036854775000,"sub_count":8,"dub_count":3},{"mal_id":9223372036854775001,"sub_count":2,"dub_count":1}]'::jsonb, 100);
select is((select changed_at from public.anikoto_summary_snapshot where mal_id = 9223372036854775000), 100::bigint, 'initial snapshot timestamp recorded');
select public.replace_anikoto_summary('[{"mal_id":9223372036854775000,"sub_count":8,"dub_count":3}]'::jsonb, 200);
select is((select changed_at from public.anikoto_summary_snapshot where mal_id = 9223372036854775000), 100::bigint, 'unchanged row keeps its prior changed_at');
select ok(not exists (select 1 from public.anikoto_summary_snapshot where mal_id = 9223372036854775001), 'rows absent from replacement are removed');
select is((select checked_at from public.anikoto_verified_counts where mal_id = 9223372036854775000), 10::bigint, 'replacement leaves verified counts intact');
select * from finish();
rollback;
