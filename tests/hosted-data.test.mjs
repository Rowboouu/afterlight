import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import { PGlite } from "@electric-sql/pglite"

const db = new PGlite()
const alice = "00000000-0000-0000-0000-000000000001"
const bob = "00000000-0000-0000-0000-000000000002"

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean not null, file_size_limit bigint, allowed_mime_types text[]);
    create schema auth;
    create table auth.users (id uuid primary key, email text not null, raw_user_meta_data jsonb not null default '{}'::jsonb, raw_app_meta_data jsonb not null default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    grant usage on schema auth to service_role;
    grant select, insert, update on auth.users to service_role;
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${alice}', 'alice@example.test', '{"afterlight_profile":{"displayName":"LegacyAlice"}}'),
      ('${bob}', 'bob@example.test', '{"afterlight_profile":{"displayName":"Bob_2"}}'),
      ('00000000-0000-0000-0000-000000000003', 'carol@example.test', '{"afterlight_profile":{"displayName":" Shared "}}'),
      ('00000000-0000-0000-0000-000000000004', 'dave@example.test', '{"afterlight_profile":{"displayName":"shared"}}'),
      ('00000000-0000-0000-0000-000000000005', 'eve@example.test', '{"afterlight_profile":{"displayName":"a-b"}}'),
      ('00000000-0000-0000-0000-000000000006', 'frank@example.test', '{"afterlight_profile":{"displayName":"XY"}}'),
      ('00000000-0000-0000-0000-000000000007', 'grace@example.test', '{"afterlight_profile":{"displayName":"LegacyGrace"}}'),
      ('00000000-0000-0000-0000-000000000008', 'heidi@example.test', '{"afterlight_profile":{"displayName":" Valid_3 "}}'),
      ('00000000-0000-0000-0000-000000000009', 'ivan@example.test', '{"afterlight_profile":{"displayName":"Reserved_1"}}'),
      ('00000000-0000-0000-0000-000000000010', 'judy@example.test', '{"afterlight_profile":{"displayName":12345}}');
  `)
  for (const migration of ["202612090001_hosted_user_data.sql", "202612090002_replace_anikoto_summary.sql", "202612090003_hosted_anikoto_cron.sql", "202612090004_account_usernames.sql", "202612090006_auth_request_limits.sql", "202612090007_episode_previews.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"))
  }
  assert.equal((await db.query("select count(*)::int as n from storage.buckets where id = 'episode-previews'")).rows[0].n, 0)
  // Model a database where the original Storage-backed migration was applied.
  await db.exec(`
    alter table public.episode_preview_cache add column image_slot smallint unique;
    insert into public.episode_preview_cache(mal_id, previews, image_slot)
      values (900001, '{"1":{"url":"https://img.test/a.webp","stored":true,"title":"A"}}', 1);
    insert into storage.buckets values ('episode-previews', 'episode-previews', true, 32768, array['image/webp']);
  `)
  await db.exec(await readFile(new URL("../supabase/migrations/202612090008_episode_preview_catalog.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202612120001_on_demand_episode_previews.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202612120002_library_read_queries.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202612120003_validate_account_data.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202612130001_account_invitations.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202612140001_anikoto_background_slots.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202701010001_playback_provider_settings.sql", import.meta.url), "utf8"))
  await db.exec(await readFile(new URL("../supabase/migrations/202701010002_playback_provider_overrides.sql", import.meta.url), "utf8"))
  await db.exec("insert into public.account_usernames values ('00000000-0000-0000-0000-000000000007', 'already_set'), ('00000000-0000-0000-0000-000000000009', 'reserved_1')")
})

after(() => db.close())

async function asUser(id, exercise) {
  await db.exec("set role authenticated")
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
  try {
    await exercise()
  } finally {
    await db.exec("reset role")
  }
}

test("hosted playback provider settings are service only and the RPC guards the final eligible provider", async () => {
  await asUser(alice, async () => {
    await assert.rejects(db.query("select * from playback_provider_settings"), { code: "42501" })
    await assert.rejects(db.query("insert into playback_provider_settings values (1, true)"), { code: "42501" })
    await assert.rejects(db.query("select public.set_playback_provider_enabled('remote', false, array['remote','official'])"), { code: "42501" })
  })
  assert.equal((await db.query("select has_function_privilege('service_role', 'public.set_playback_provider_enabled(text,boolean,text[])', 'execute') as service_call, has_function_privilege('authenticated', 'public.set_playback_provider_enabled(text,boolean,text[])', 'execute') as user_call")).rows[0].service_call, true)
  assert.equal((await db.query("select has_function_privilege('authenticated', 'public.set_playback_provider_enabled(text,boolean,text[])', 'execute') as allowed")).rows[0].allowed, false)
  await db.exec("set role service_role")
  try {
    assert.deepEqual((await db.query("select * from playback_provider_settings")).rows, [])
    await assert.rejects(db.query("insert into playback_provider_settings values (1, true)"), { code: "42501" })
    const eligible = ["remote", "official", "consumet", "anivexa"]
    const disable = async id => db.query("select public.set_playback_provider_enabled($1, false, $2::text[]) as result", [id, eligible])
    const first = await disable("remote")
    assert.deepEqual(first.rows[0].result, { anivexa_enabled: false, disabled_providers: ["remote"] })
    const second = await disable("official")
    assert.deepEqual(second.rows[0].result, { anivexa_enabled: false, disabled_providers: ["remote", "official"] })
    const lastTwoDisabled = await db.query("select public.set_playback_provider_enabled('consumet', false, array['remote','official','consumet','anivexa']) as result")
    assert.equal(lastTwoDisabled.rows[0].result, null)
    const current = (await db.query("select anivexa_enabled, disabled_providers from playback_provider_settings where id = 1")).rows[0]
    assert.deepEqual(current, { anivexa_enabled: false, disabled_providers: ["remote", "official"] })
    assert.deepEqual((await db.query("select public.set_playback_provider_enabled('anivexa', true, $1::text[]) as result", [eligible])).rows[0].result,
      { anivexa_enabled: true, disabled_providers: ["remote", "official"] })
    assert.deepEqual((await db.query("select public.set_playback_provider_enabled('official', true, $1::text[]) as result", [eligible])).rows[0].result,
      { anivexa_enabled: true, disabled_providers: ["remote"] })
    await assert.rejects(db.query("select public.set_playback_provider_enabled('unknown', true, $1::text[])", [eligible]), { code: "22023" })
    await db.query("select public.set_playback_provider_enabled('remote', true, $1::text[])", [eligible])
    const racers = eligible
    const results = await Promise.all(racers.map(async id => ({ id, result: (await disable(id)).rows[0].result })))
    const accepted = results.filter(result => result.result !== null)
    const rejected = results.filter(result => result.result === null)
    assert.equal(accepted.length, racers.length - 1)
    assert.equal(rejected.length, 1)
    const racedState = (await db.query("select anivexa_enabled, disabled_providers from playback_provider_settings where id = 1")).rows[0]
    assert.equal(racers.filter(id => id === "anivexa" ? racedState.anivexa_enabled : !racedState.disabled_providers.includes(id)).length, 1)
  } finally {
    await db.exec("reset role")
  }
})

test("usernames are unique and scoped to the current account, with private email lookups", async () => {
  await asUser(alice, async () => {
    await db.query("insert into account_usernames values ($1, 'alice_1')", [alice])
    await assert.rejects(db.query("select resolve_login_email('alice_1')"), { code: "42501" })
  })
  await asUser(bob, async () => {
    assert.deepEqual((await db.query("select * from account_usernames")).rows, [])
    await assert.rejects(db.query("insert into account_usernames values ($1, 'alice_1')", [bob]), { code: "23505" })
    await assert.rejects(db.query("insert into account_usernames values ($1, 'Bob')", [bob]), { code: "23514" })
    await assert.rejects(db.query("insert into account_usernames values ($1, 'stolen') on conflict (user_id) do update set username = excluded.username", [alice]), { code: "42501" })
    await assert.rejects(db.query("delete from account_usernames where user_id = $1", [alice]), { code: "42501" })
  })
  await db.exec("set role service_role")
  try {
    assert.deepEqual((await db.query("select resolve_login_email('alice_1') as email, resolve_login_email('unknown') as missing")).rows,
      [{ email: "alice@example.test", missing: null }])
  } finally {
    await db.exec("reset role")
  }
})

test("authentication request limits are private, action-scoped, and enforce each cap", async () => {
  const hashA = "a".repeat(64)
  const hashB = "b".repeat(64)
  assert.deepEqual((await db.query("select has_table_privilege('anon', 'public.auth_request_limits', 'select') as anon_read, has_table_privilege('authenticated', 'public.auth_request_limits', 'select,insert,update,delete') as user_access, has_function_privilege('anon', 'public.take_auth_request_slot(text,text)', 'execute') as anon_call, has_function_privilege('authenticated', 'public.take_auth_request_slot(text,text)', 'execute') as user_call, has_function_privilege('service_role', 'public.take_auth_request_slot(text,text)', 'execute') as service_call")).rows[0], {
    anon_read: false, user_access: false, anon_call: false, user_call: false, service_call: true,
  })
  await db.exec("set role authenticated")
  try {
    await assert.rejects(db.query("select public.take_auth_request_slot('sign-in', $1)", [hashA]), { code: "42501" })
  } finally {
    await db.exec("reset role")
  }
  await db.exec("set role service_role")
  try {
    for (let index = 0; index < 20; index++) {
      assert.equal((await db.query("select public.take_auth_request_slot('sign-in', $1) as ok", [hashA])).rows[0].ok, true)
    }
    assert.equal((await db.query("select public.take_auth_request_slot('sign-in', $1) as ok", [hashA])).rows[0].ok, false)
    assert.equal((await db.query("select public.take_auth_request_slot('sign-in', $1) as ok", [hashB])).rows[0].ok, true)
    for (let index = 0; index < 5; index++) {
      assert.equal((await db.query("select public.take_auth_request_slot('password-reset', $1) as ok", [hashA])).rows[0].ok, true)
    }
    assert.equal((await db.query("select public.take_auth_request_slot('password-reset', $1) as ok", [hashA])).rows[0].ok, false)
    assert.equal((await db.query("select public.take_auth_request_slot('password-reset', $1) as ok", [hashB])).rows[0].ok, true)
    await assert.rejects(db.query("select public.take_auth_request_slot('other', $1)", [hashB]), { code: "22023" })
    await assert.rejects(db.query("select public.take_auth_request_slot('sign-in', $1)", ["A".repeat(64)]), { code: "22023" })
    await assert.rejects(db.query("select public.take_auth_request_slot('sign-in', 'not-a-hash')"), { code: "22023" })
  } finally {
    await db.exec("reset role")
  }
})

test("account invitations are service-only and signup consumption is atomic", async () => {
  assert.deepEqual((await db.query("select has_table_privilege('anon', 'public.account_invitations', 'select,insert,update,delete') as anon_access, has_table_privilege('authenticated', 'public.account_invitations', 'select,insert,update,delete') as user_access, has_table_privilege('service_role', 'public.account_invitations', 'select,insert,update,delete') as service_access, has_function_privilege('anon', 'public.issue_account_invitation(text,text,uuid)', 'execute') as anon_call, has_function_privilege('authenticated', 'public.issue_account_invitation(text,text,uuid)', 'execute') as user_call, has_function_privilege('service_role', 'public.issue_account_invitation(text,text,uuid)', 'execute') as service_call")).rows[0], {
    anon_access: false, user_access: false, service_access: true, anon_call: false, user_call: false, service_call: true,
  })

  const digest = "c".repeat(64)
  await db.exec("set role service_role")
  let invitationId
  try {
    invitationId = (await db.query("select public.issue_account_invitation(' New.User@Example.Test ', $1, $2) as id", [digest, alice])).rows[0].id
    assert.ok(invitationId)
    assert.equal((await db.query("select email from public.account_invitations where id = $1", [invitationId])).rows[0].email, "new.user@example.test")
    const resendId = (await db.query("select public.issue_account_invitation('new.user@example.test', $1, $2) as id", ["d".repeat(64), alice])).rows[0].id
    const newUserId = "00000000-0000-0000-0000-000000000011"
    await db.transaction(async tx => {
      await tx.query("insert into auth.users(id, email) values ($1, 'new.user@example.test')", [newUserId])
      await tx.query("update auth.users set raw_app_meta_data = $2 where id = $1", [newUserId, {
        afterlight_invitation_id: invitationId, afterlight_invitation_username: "new_user",
      }])
    })
    await db.exec("reset role")
    assert.deepEqual((await db.query("select username from public.account_usernames where user_id = $1", ["00000000-0000-0000-0000-000000000011"])).rows, [{ username: "new_user" }])
    const used = (await db.query("select used_at from public.account_invitations where id in ($1, $2)", [invitationId, resendId])).rows
    assert.equal(used.length, 2)
    assert.ok(used.every(row => row.used_at))
    await db.exec("set role service_role")
    assert.equal((await db.query("select public.issue_account_invitation('NEW.USER@example.test', $1, $2) as id", ["d".repeat(64), alice])).rows[0].id, null)
    await assert.rejects(db.query("insert into auth.users(id, email, raw_app_meta_data) values ($1, 'new.user@example.test', $2)", [
      "00000000-0000-0000-0000-000000000012",
      { afterlight_invitation_id: invitationId, afterlight_invitation_username: "new_user2" },
    ]), { code: "23514" })

    const expiredId = (await db.query("select public.issue_account_invitation('expired@example.test', $1, null) as id", ["e".repeat(64)])).rows[0].id
    await db.query("update public.account_invitations set expires_at = now() - interval '1 second' where id = $1", [expiredId])
    await assert.rejects(db.query("insert into auth.users(id, email, raw_app_meta_data) values ($1, 'expired@example.test', $2)", [
      "00000000-0000-0000-0000-000000000013",
      { afterlight_invitation_id: expiredId, afterlight_invitation_username: "expired_user" },
    ]), { code: "23514" })

    const collisionId = (await db.query("select public.issue_account_invitation('collision@example.test', $1, null) as id", ["f".repeat(64)])).rows[0].id
    await assert.rejects(db.query("insert into auth.users(id, email, raw_app_meta_data) values ($1, 'collision@example.test', $2)", [
      "00000000-0000-0000-0000-000000000014",
      { afterlight_invitation_id: collisionId, afterlight_invitation_username: "already_set" },
    ]), { code: "23505" })
    assert.equal((await db.query("select used_at from public.account_invitations where id = $1", [collisionId])).rows[0].used_at, null)
    assert.equal((await db.query("select count(*)::int as n from auth.users where id = '00000000-0000-0000-0000-000000000014'")).rows[0].n, 0)
  } finally {
    await db.exec("reset role")
  }
  await db.exec("delete from auth.users where id = '00000000-0000-0000-0000-000000000011'; delete from public.account_invitations where email in ('new.user@example.test', 'expired@example.test', 'collision@example.test')")
})

test("legacy profile names backfill only when canonical, available, and unambiguous", async () => {
  await db.exec(await readFile(new URL("../supabase/migrations/202612090005_unify_profile_names.sql", import.meta.url), "utf8"))
  assert.deepEqual((await db.query("select user_id, username from account_usernames order by user_id")).rows, [
    { user_id: alice, username: "alice_1" },
    { user_id: bob, username: "bob_2" },
    { user_id: "00000000-0000-0000-0000-000000000007", username: "already_set" },
    { user_id: "00000000-0000-0000-0000-000000000008", username: "valid_3" },
    { user_id: "00000000-0000-0000-0000-000000000009", username: "reserved_1" },
  ])
  await db.exec(await readFile(new URL("../supabase/migrations/202612090005_unify_profile_names.sql", import.meta.url), "utf8"))
  assert.deepEqual((await db.query("select user_id, username from account_usernames order by user_id")).rows, [
    { user_id: alice, username: "alice_1" },
    { user_id: bob, username: "bob_2" },
    { user_id: "00000000-0000-0000-0000-000000000007", username: "already_set" },
    { user_id: "00000000-0000-0000-0000-000000000008", username: "valid_3" },
    { user_id: "00000000-0000-0000-0000-000000000009", username: "reserved_1" },
  ])
  assert.deepEqual((await db.query("select raw_user_meta_data from auth.users where id = $1", [alice])).rows[0].raw_user_meta_data,
    { afterlight_profile: { displayName: "LegacyAlice" } })
})

test("each account can change only its own library, progress and settings", async () => {
  await asUser(alice, async () => {
    await db.exec(`
      select public.update_library_entry(1, '{"id":1,"title":"Alice","genres":[]}', 'watching', true, null, 1);
      select public.update_library_entry(1, '{"id":1,"title":"Alice","genres":[]}', null, false, true, 2);
      insert into progress values ('${alice}', 1, 1, '{"id":1,"title":"Alice","genres":[]}', 24, 300, 2);
      insert into settings values ('${alice}', '{"theme":"light"}');
    `)
    assert.deepEqual((await db.query("select status, favorite from library_entries")).rows, [{ status: "watching", favorite: true }])
  })
  await asUser(bob, async () => {
    for (const table of ["library_entries", "progress", "settings"]) {
      assert.deepEqual((await db.query(`select * from ${table}`)).rows, [])
      assert.deepEqual((await db.query(`delete from ${table} returning user_id`)).rows, [])
    }
    await assert.rejects(db.query("insert into settings values ($1, '{}')", [alice]), { code: "42501" })
    await assert.rejects(db.query("select * from anikoto_summary_snapshot"), { code: "42501" })
    await db.exec(`
      select public.update_library_entry(1, '{"id":1,"title":"Bob","genres":[]}', 'planned', true, false, 3);
      insert into progress values ('${bob}', 1, 1, '{"id":1,"title":"Bob","genres":[]}', 10, 300, 3);
      insert into settings values ('${bob}', '{"theme":"dark"}');
    `)
  })
  await asUser(alice, async () => {
    assert.deepEqual((await db.query("select status, favorite from library_entries")).rows, [{ status: "watching", favorite: true }])
    assert.deepEqual((await db.query("select position from progress")).rows, [{ position: 24 }])
    assert.deepEqual((await db.query("select value_json from settings")).rows, [{ value_json: { theme: "light" } }])
    await db.exec("select public.update_library_entry(1, '{\"title\":\"Alice\"}', null, true, false, 4)")
    assert.deepEqual((await db.query("select * from library_entries")).rows, [])
  })
  await asUser(bob, async () => {
    assert.deepEqual((await db.query("select status from library_entries")).rows, [{ status: "planned" }])
    assert.deepEqual((await db.query("select position from progress")).rows, [{ position: 10 }])
  })
})

test("hosted library queries scope and bound data and revisions preserve backward seeks", async () => {
  const item = JSON.stringify({ id: 222, title: "Playback fixture", genres: [] })
  await asUser(alice, async () => {
    const save = (episode, position, sequence) => db.query(
      "select public.save_playback_progress(222, $1, $2, $3, 300, $4, $5)",
      [item, episode, position, sequence + 100, `1770000000000:${"a".repeat(32)}:${String(sequence).padStart(10, "0")}`],
    )
    await save(1, 70, 1)
    await save(1, 20, 3)
    await save(1, 95, 2)
    await save(2, 25, 4)
    await assert.rejects(db.query("update progress set duration = 1 where anime_id = 222"), { code: "23514" })
    await assert.rejects(db.query("update progress set anime_json = '{}' where anime_id = 222"), { code: "23514" })
    await assert.rejects(db.query("update settings set value_json = '{\"speed\":\"fast\"}'"), { code: "23514" })
    const history = (await db.query("select * from public.get_recent_history(1)")).rows
    assert.deepEqual(history.map(row => [row.anime_json.id, row.episode]), [[222, 2]])
    const paged = (await db.query("select public.get_library_page('history', 'all', 2, 1) as page")).rows[0].page
    assert.equal(paged.total, 3)
    assert.deepEqual(paged.items.map(row => [row.episode, row.position]), [[1, 20]])
  })
  await asUser(bob, async () => {
    assert.ok((await db.query("select * from public.get_recent_history(100)")).rows.every(row => row.anime_json.id !== 222))
  })
})

test("shared count updates preserve verified checks and reject stale snapshots", async () => {
  await db.exec("set role service_role")
  try {
    await db.exec(`
      select public.replace_anikoto_summary('[{"mal_id":1,"sub_count":8,"dub_count":3},{"mal_id":2,"sub_count":4}]', 100);
      select public.save_anikoto_episode_check(1, 1, 'series', '[]', 12, 6, 150);
      select public.replace_anikoto_summary('[{"mal_id":1,"sub_count":8,"dub_count":3},{"mal_id":3,"sub_count":0}]', 200);
      select public.replace_anikoto_summary('[{"mal_id":1,"sub_count":1,"dub_count":1}]', 190);
      select public.save_anikoto_episode_check(1, 1, 'series', '[]', 11, 5, 140);
    `)
    assert.deepEqual((await db.query("select mal_id, sub_count, dub_count, changed_at from anikoto_summary_snapshot order by mal_id")).rows, [
      { mal_id: 1, sub_count: 8, dub_count: 3, changed_at: 100 },
      { mal_id: 3, sub_count: 0, dub_count: null, changed_at: 200 },
    ])
    assert.deepEqual((await db.query("select sub_count, dub_count from anikoto_verified_counts")).rows, [{ sub_count: 12, dub_count: 6 }])
    await assert.rejects(db.query("select public.replace_anikoto_summary('[]', 300)"), { code: "22023" })
  } finally {
    await db.exec("reset role")
  }
})

test("cloud cron lease is service-only, fences expired owners, and publishes once per UTC day", async () => {
  assert.equal((await db.query("select has_function_privilege('service_role', 'public.begin_anikoto_cron_sync(text,bigint)', 'execute') as allowed")).rows[0].allowed, true)
  assert.equal((await db.query("select has_function_privilege('authenticated', 'public.finish_anikoto_cron_sync(text,jsonb,bigint)', 'execute') as allowed")).rows[0].allowed, false)
  await db.exec("set role service_role")
  try {
    // An earlier SQLite/manual summary timestamp does not count as a cloud success.
    assert.equal((await db.query("select public.begin_anikoto_cron_sync('first', 1700000000000) as ok")).rows[0].ok, true)
    assert.equal((await db.query("select public.begin_anikoto_cron_sync('other', 1700000001000) as ok")).rows[0].ok, false)
    // The lease expires after 30 minutes; a new owner takes over and fences the old run.
    assert.equal((await db.query("select public.begin_anikoto_cron_sync('takeover', 1700001800001) as ok")).rows[0].ok, true)
    assert.equal((await db.query("select public.finish_anikoto_cron_sync('first', '[{\"mal_id\":11,\"sub_count\":2,\"dub_count\":1}]', 1700001800002) as ok")).rows[0].ok, false)
    assert.equal((await db.query("select public.finish_anikoto_cron_sync('takeover', '[{\"mal_id\":11,\"sub_count\":2,\"dub_count\":1}]', 1700001800003) as ok")).rows[0].ok, true)
    assert.equal((await db.query("select public.finish_anikoto_cron_sync('takeover', '[{\"mal_id\":22,\"sub_count\":9,\"dub_count\":0}]', 1700001800004) as ok")).rows[0].ok, true)
    assert.deepEqual((await db.query("select mal_id, sub_count, dub_count from anikoto_summary_snapshot")).rows, [
      { mal_id: 11, sub_count: 2, dub_count: 1 },
    ])
    assert.equal((await db.query("select public.begin_anikoto_cron_sync('duplicate-day', 1700001801000) as ok")).rows[0].ok, false)
    assert.deepEqual((await db.query("select updated_at from anikoto_sync_control where control_key = 'cloud_cron'")).rows, [{ updated_at: 1700001800003 }])

    assert.equal((await db.query("select public.begin_anikoto_cron_sync('tomorrow', 1700086400000) as ok")).rows[0].ok, true)
    await db.exec("select public.replace_anikoto_summary('[{\"mal_id\":30,\"sub_count\":2,\"dub_count\":0}]', 1700086400010)")
    assert.equal((await db.query("select public.finish_anikoto_cron_sync('tomorrow', '[{\"mal_id\":40,\"sub_count\":1,\"dub_count\":0}]', 1700086400020) as ok")).rows[0].ok, false)
    assert.deepEqual((await db.query("select mal_id from anikoto_summary_snapshot")).rows, [{ mal_id: 30 }])
  } finally {
    await db.exec("reset role")
  }
})

test("Anikoto background request slots yield capacity to foreground and refresh claims are global", async () => {
  assert.deepEqual((await db.query("select has_function_privilege('service_role', 'public.take_anikoto_background_request_slot(bigint)', 'execute') as service_slot, has_function_privilege('authenticated', 'public.take_anikoto_background_request_slot(bigint)', 'execute') as user_slot, has_function_privilege('service_role', 'public.claim_anikoto_recent_refresh(bigint)', 'execute') as service_refresh, has_function_privilege('anon', 'public.claim_anikoto_recent_refresh(bigint)', 'execute') as anon_refresh")).rows[0], {
    service_slot: true, user_slot: false, service_refresh: true, anon_refresh: false,
  })
  await db.exec("set role service_role")
  try {
    const now = 1900000000000
    assert.equal((await db.query("select public.claim_anikoto_recent_refresh($1) as ok", [now])).rows[0].ok, true)
    assert.equal((await db.query("select public.claim_anikoto_recent_refresh($1) as ok", [now + 1])).rows[0].ok, false)
    assert.equal((await db.query("select public.claim_anikoto_recent_refresh($1) as ok", [now + 120000])).rows[0].ok, true)
    await assert.rejects(db.query("select public.claim_anikoto_recent_refresh(0)"), { code: "22023" })

    for (let index = 0; index < 4; index++) {
      assert.equal((await db.query("select public.take_anikoto_background_request_slot($1) as ok", [now + index])).rows[0].ok, true)
    }
    assert.equal((await db.query("select public.take_anikoto_background_request_slot($1) as ok", [now + 4])).rows[0].ok, false)
    // When the background slots expire, foreground demand can still reserve the remaining capacity.
    const nextWindow = now + 120_004
    for (let index = 0; index < 36; index++) {
      assert.equal((await db.query("select public.take_anikoto_request_slot($1) as ok", [nextWindow])).rows[0].ok, true)
    }
    assert.equal((await db.query("select public.take_anikoto_background_request_slot($1) as ok", [nextWindow])).rows[0].ok, false)
    for (let index = 36; index < 54; index++) {
      assert.equal((await db.query("select public.take_anikoto_request_slot($1) as ok", [nextWindow])).rows[0].ok, true)
    }
    assert.equal((await db.query("select public.take_anikoto_request_slot($1) as ok", [nextWindow])).rows[0].ok, false)

    // Expired foreground and background slots are removed together after the rolling window.
    assert.equal((await db.query("select public.take_anikoto_background_request_slot($1) as ok", [nextWindow + 120_000])).rows[0].ok, true)
    assert.deepEqual((await db.query("select count(*)::int as total, count(*) filter (where is_background)::int as background from public.anikoto_request_slots")).rows[0], { total: 1, background: 1 })
  } finally {
    await db.exec("reset role")
  }
})

test("episode previews are service-only, seed a durable catalog, and claim bounded due work", async () => {
  assert.deepEqual((await db.query("select has_table_privilege('anon', 'public.episode_preview_cache', 'select') as anon_read, has_table_privilege('authenticated', 'public.episode_preview_cache', 'select,insert,update,delete') as user_access, has_table_privilege('service_role', 'public.episode_preview_cache', 'select,insert,update,delete') as service_access, has_function_privilege('service_role', 'public.queue_episode_preview(bigint)', 'execute') as queue_access, has_function_privilege('authenticated', 'public.claim_episode_preview_batch()', 'execute') as user_claim")).rows[0], {
    anon_read: false, user_access: false, service_access: true, queue_access: true, user_claim: false,
  })
  assert.equal((await db.query("select count(*)::int as n from storage.buckets where id = 'episode-previews'")).rows[0].n, 1)
  assert.deepEqual((await db.query("select previews from public.episode_preview_cache where mal_id = 900001")).rows[0].previews,
    { "1": { url: "https://img.test/a.webp", title: "A" } })
  assert.equal((await db.query("select count(*)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'episode_preview_cache' and column_name = 'image_slot'")).rows[0].n, 0)
  await db.exec("set role service_role")
  try {
    await assert.rejects(db.query("select public.queue_episode_preview(0)"), { code: "22023" })
    await db.query("select public.queue_episode_preview(101), public.queue_episode_preview(102)")
    await db.query("insert into public.anikoto_cache values (101, 103, 'x', '[]', 1, (extract(epoch from now()) * 1000)::bigint), (102, 104, 'y', '[]', 1, (extract(epoch from now()) * 1000)::bigint)")
    const first = await db.query("select * from public.claim_episode_preview_batch() order by mal_id")
    assert.equal(first.rows.length, 4)
    assert.deepEqual(first.rows.map(row => row.mal_id), [30, 101, 102, 900001])
    assert.ok(first.rows.every(row => row.claimed_until instanceof Date))
    const second = await db.query("select * from public.claim_episode_preview_batch()")
    assert.deepEqual(second.rows, [])
    await db.query("update public.episode_preview_cache set previews = '{\"1\":\"https://img.test/a.webp\"}', checked_at = now(), claimed_until = null where mal_id = 101")
    assert.deepEqual((await db.query("select previews from public.episode_preview_cache where mal_id = 101")).rows[0], {
      previews: { "1": "https://img.test/a.webp" },
    })
    await db.query("select public.queue_episode_preview(101)")
    assert.equal((await db.query("select count(*)::int as n from public.episode_preview_cache where mal_id = 101")).rows[0].n, 1)
    await db.query("select public.queue_episode_preview(105)")
    const metadataOnly = await db.query("select * from public.claim_episode_preview_batch()")
    assert.equal(metadataOnly.rows.length, 1)
    assert.equal(metadataOnly.rows[0].mal_id, 105)
    assert.ok(metadataOnly.rows[0].claimed_until instanceof Date)
    await db.query("insert into public.episode_preview_cache(mal_id) select 2000 + slot from generate_series(1, 251) slot")
    const bounded = await db.query("select * from public.claim_episode_preview_batch()")
    assert.equal(bounded.rows.length, 250)
    assert.equal(new Set(bounded.rows.map(row => row.claimed_until.getTime())).size, 1)
  } finally {
    await db.exec("reset role")
  }
})

test("on-demand preview claims are service-only, per-title, and honor missing or changed data", async () => {
  assert.equal((await db.query("select has_function_privilege('service_role', 'public.claim_episode_preview_title(bigint)', 'execute') as service_call, has_function_privilege('authenticated', 'public.claim_episode_preview_title(bigint)', 'execute') as user_call")).rows[0].service_call, true)
  assert.equal((await db.query("select has_function_privilege('authenticated', 'public.claim_episode_preview_title(bigint)', 'execute') as allowed")).rows[0].allowed, false)
  await db.exec("set role service_role")
  try {
    await assert.rejects(db.query("select * from public.claim_episode_preview_title(0)"), { code: "22023" })
    const missing = await db.query("select * from public.claim_episode_preview_title(700001)")
    assert.equal(missing.rows.length, 1)
    assert.equal(missing.rows[0].mal_id, 700001)
    assert.ok(missing.rows[0].claimed_until instanceof Date)
    assert.deepEqual((await db.query("select * from public.claim_episode_preview_title(700001)")).rows, [])

    // A completed check with a URL is quiet until source metadata changes.
    await db.query(`update public.episode_preview_cache set checked_at = now(), previews = '{"1":"https://img.test/one.webp"}', claimed_until = null, retry_after = now() - interval '1 second' where mal_id = 700001`)
    await db.query("select public.replace_anikoto_summary('[{\"mal_id\":700001,\"sub_count\":1,\"dub_count\":0}]', 2000000000000)")
    await db.query("update public.episode_preview_cache set checked_at = to_timestamp(2000000000) where mal_id = 700001")
    assert.deepEqual((await db.query("select * from public.claim_episode_preview_title(700001)")).rows, [])
    await db.query("insert into public.anikoto_verified_counts (mal_id, sub_count, dub_count, checked_at) values (700001, 1, 1, 2000000000500)")
    assert.deepEqual((await db.query("select * from public.claim_episode_preview_title(700001)")).rows, [])

    await db.query("select public.replace_anikoto_summary('[{\"mal_id\":700001,\"sub_count\":2,\"dub_count\":0}]', 2000000001000)")
    await db.query("update public.episode_preview_cache set retry_after = now() - interval '1 second' where mal_id = 700001")
    assert.equal((await db.query("select * from public.claim_episode_preview_title(700001)")).rows.length, 1)
    assert.deepEqual((await db.query("select * from public.claim_episode_preview_title(700001)")).rows, [])
  } finally {
    await db.exec("reset role")
  }
})
