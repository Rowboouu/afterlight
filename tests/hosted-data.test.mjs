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
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${alice}'), ('${bob}');
  `)
  for (const migration of ["202612090001_hosted_user_data.sql", "202612090002_replace_anikoto_summary.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"))
  }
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

test("each account can change only its own library, progress and settings", async () => {
  await asUser(alice, async () => {
    await db.exec(`
      select public.update_library_entry(1, '{"title":"Alice"}', 'watching', true, null, 1);
      select public.update_library_entry(1, '{"title":"Alice"}', null, false, true, 2);
      insert into progress values ('${alice}', 1, 1, '{"title":"Alice"}', 24, 300, 2);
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
      select public.update_library_entry(1, '{"title":"Bob"}', 'planned', true, false, 3);
      insert into progress values ('${bob}', 1, 1, '{"title":"Bob"}', 10, 300, 3);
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
