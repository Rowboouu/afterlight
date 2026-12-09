import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:http"
import { createServer as createSocket } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { after, before, test } from "node:test"

const userId = "00000000-0000-0000-0000-000000000001"
const otherUserId = "00000000-0000-0000-0000-000000000002"
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url")
const expiresAt = Math.floor(Date.now() / 1_000) + 3_600
const makeToken = id => `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ exp: expiresAt, sub: id })}.fixture`
const makeCookie = access_token => `sb-127-auth-token=base64-${encode({ access_token, refresh_token: "fixture", expires_at: expiresAt })}`
const token = makeToken(userId)
const otherToken = makeToken(otherUserId)
const cookie = makeCookie(token)
const primaryUser = { id: userId, aud: "authenticated", email: "member@example.test", user_metadata: { retained: true } }
const otherUser = { id: otherUserId, aud: "authenticated", email: "friend@example.test", user_metadata: { afterlight_profile: { displayName: "Old name", avatarId: "frieren" } } }
const usersByAuthorization = new Map([[`Bearer ${token}`, primaryUser], [`Bearer ${otherToken}`, otherUser]])
const usernames = new Map([[userId, "member"]])
const calls = []
let app
let upstream
let base
let output = ""
let denyAuthRequests = false

before(async () => {
  upstream = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1")
    const { pathname } = url
    response.setHeader("Content-Type", "application/json")
    if (pathname === "/rest/v1/rpc/take_auth_request_slot") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      calls.push({ authRequestSlot: JSON.parse(Buffer.concat(chunks).toString()), authorization: request.headers.authorization })
      return response.end(JSON.stringify(!denyAuthRequests))
    }
    if (pathname === "/auth/v1/recover") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      calls.push({ recovery: JSON.parse(Buffer.concat(chunks).toString()), redirect: url.searchParams.get("redirect_to") })
      return response.end("{}")
    }
    if (pathname === "/rest/v1/rpc/resolve_login_email") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      calls.push({ loginResolution: body, authorization: request.headers.authorization })
      const user = [primaryUser, otherUser].find(candidate => usernames.get(candidate.id) === body.p_username)
      return response.end(JSON.stringify(user?.email ?? null))
    }
    if (pathname === "/rest/v1/rpc/queue_episode_preview") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      calls.push({ previewQueue: JSON.parse(Buffer.concat(chunks).toString()), authorization: request.headers.authorization })
      return response.end("null")
    }
    if (pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      calls.push({ passwordSignIn: body })
      if (body.email !== "member@example.test" || body.password !== "fixture-password") {
        response.statusCode = 400
        return response.end('{"message":"Invalid login credentials"}')
      }
      return response.end(JSON.stringify({ access_token: token, refresh_token: "fixture", expires_at: expiresAt,
        expires_in: 3_600, token_type: "bearer", user: primaryUser }))
    }
    if (pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      if (body.auth_code !== "fixture-code" || !body.code_verifier) {
        response.statusCode = 400
        return response.end('{"message":"Invalid code or verifier"}')
      }
      return response.end(JSON.stringify({
        access_token: token, refresh_token: "fixture", expires_at: expiresAt, expires_in: 3_600,
        token_type: "bearer", user: primaryUser,
      }))
    }
    if (request.headers.authorization === "Bearer fixture-service-key") {
      if (pathname === "/rest/v1/anikoto_cache") return response.end(JSON.stringify([{
        mal_id: 64340, series_id: "64340", episodes_json: [{ number: 1, sub: "https://megaplay.buzz/stream/s-2/64340/sub" }],
        checked_at: Date.now(),
      }]))
      if (pathname === "/rest/v1/anikoto_summary_snapshot") return response.end('[{"mal_id":64340,"sub_count":11,"dub_count":2}]')
      if (pathname === "/rest/v1/anikoto_verified_counts") return response.end("[]")
      if (pathname === "/rest/v1/episode_preview_cache") {
        calls.push({ previewCacheRead: url.searchParams.get("mal_id"), previewCacheSelect: url.searchParams.get("select") })
        return response.end(JSON.stringify([{
          previews: { 1: { thumbnail: "https://artworks.thetvdb.com/banners/episodes/64340/fixture.webp", title: "Cached episode", stored: true } },
          image_slot: 1,
        }]))
      }
    }
    const user = usersByAuthorization.get(request.headers.authorization)
    if (!user) {
      response.statusCode = 401
      return response.end('{"message":"Invalid token"}')
    }
    if (pathname === "/auth/v1/user") {
      if (request.method === "PUT") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const { data, password } = JSON.parse(Buffer.concat(chunks).toString())
        if (data) {
          calls.push({ updatedProfileMetadata: data })
          user.user_metadata = { ...user.user_metadata, ...data }
        }
        if (password) calls.push({ updatedPassword: password, userId: user.id })
      }
      return response.end(JSON.stringify(user))
    }
    if (pathname === "/auth/v1/logout") {
      response.statusCode = 204
      return response.end()
    }
    if (pathname === "/rest/v1/settings") return response.end('[{"value_json":{"theme":"light"}}]')
    if (pathname === "/rest/v1/account_usernames") {
      if (request.method === "GET") {
        const username = usernames.get(user.id)
        return response.end(JSON.stringify(username ? [{ username }] : []))
      }
      if (request.method === "POST" || request.method === "PATCH") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
        calls.push({ table: "account_usernames", method: request.method, filter: url.searchParams.get("user_id"), body })
        if (body?.user_id === user.id) usernames.set(user.id, body.username)
        return response.end(JSON.stringify(body ? [body] : []))
      }
    }
    if (pathname === "/rest/v1/library_entries" || pathname === "/rest/v1/progress") {
      let body = null
      if (request.method === "POST" || request.method === "PATCH") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString())
      }
      calls.push({ table: pathname.split("/").at(-1), method: request.method,
        filter: url.searchParams.get("user_id"), animeFilter: url.searchParams.get("anime_id"),
        episodeFilter: url.searchParams.get("episode"), body })
      return response.end("[]")
    }
    response.statusCode = 404
    response.end("{}")
  }).listen(0, "127.0.0.1")
  await once(upstream, "listening")
  const socket = createSocket().listen(0, "127.0.0.1")
  await once(socket, "listening")
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  base = `http://127.0.0.1:${port}`
  const fixtureImport = `data:text/javascript;base64,${Buffer.from(`
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "graphql.anilist.co") return new Response(JSON.stringify({ data: { Media: {
        id: 64340, idMal: 64340, title: { english: "Fixture Anime", romaji: "Fixture Anime", native: "Fixture" },
        coverImage: { extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg" },
        episodes: 1, genres: [], characters: { edges: [] }, relations: { nodes: [] }, recommendations: { nodes: [] }
      } } }), { headers: { "content-type": "application/json" } });
      if (url.hostname === "api.ani.zip" || url.hostname === "api.jikan.moe") {
        console.error("Hosted page attempted a live preview lookup");
        throw new Error("Unexpected provider request");
      }
      return originalFetch(input, init);
    };
  `).toString("base64")}`
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: {
      ...process.env, AFTERLIGHT_MODE: "hosted", VERCEL: "0", NEXT_TELEMETRY_DISABLED: "1",
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${fixtureImport}`].filter(Boolean).join(" "),
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${upstream.address().port}`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-key",
      SUPABASE_SECRET_KEY: "fixture-service-key",
    },
  })
  app.stdout.on("data", data => { output += data })
  app.stderr.on("data", data => { output += data })
  for (let attempt = 0; attempt < 80 && app.exitCode === null; attempt++) {
    try {
      if ((await fetch(base + "/sign-in")).ok) return
    } catch {
      // The listener may still be starting.
    }
    await delay(100)
  }
  assert.fail(`Hosted app did not start.\n${output}`)
})

after(async () => {
  if (app?.exitCode === null) {
    const exited = once(app, "exit")
    app.kill()
    await exited
  }
  if (upstream) await new Promise(resolve => upstream.close(resolve))
})

test("hosted pages and APIs require a session", async () => {
  const page = await fetch(base + "/library?tab=favorites", { redirect: "manual" })
  assert.equal(page.status, 307)
  const target = new URL(page.headers.get("location"), base)
  assert.equal(target.pathname, "/sign-in")
  assert.equal(target.searchParams.get("next"), "/library?tab=favorites")
  const signIn = await fetch(target)
  assert.match(signIn.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/)
  assert.equal((await fetch(base + "/api/store/library")).status, 401)
})

test("hosted password sign-in resolves usernames and preserves only safe redirects", async () => {
  const failed = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "unknown", password: "wrong", next: "/library" }),
  })
  assert.equal(failed.status, 303)
  const failedLocation = new URL(failed.headers.get("location"), base)
  assert.equal(failedLocation.pathname, "/sign-in")
  assert.equal(failedLocation.searchParams.get("error"), "credentials", output)
  assert.equal(failedLocation.searchParams.get("next"), "/library")
  const response = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "  MEMBER  ", password: "fixture-password", next: "/profile" }),
  })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get("location"), base + "/profile")
  assert.ok(calls.some(value => value.loginResolution?.p_username === "member"
    && value.authorization === "Bearer fixture-service-key"))
  assert.ok(calls.some(value => value.passwordSignIn?.email === "member@example.test"
    && value.passwordSignIn?.password === "fixture-password"))
  const session = response.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token=base64-"))
  assert.match(session ?? "", /; HttpOnly\b/)
  assert.match(session ?? "", /; SameSite=Lax\b/i)
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("theme=light;")))
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=")))
  const emailSignIn = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "MEMBER@example.test", password: "fixture-password", next: "/a/..//outside.example" }),
  })
  assert.equal(emailSignIn.status, 303)
  assert.equal(emailSignIn.headers.get("location"), base + "/")
})

test("oversized auth forms and throttled requests never reach password verification or recovery", async () => {
  const run = (path, fields, forwarded) => fetch(base + path, {
    method: "POST", redirect: "manual", headers: { Origin: base, "x-vercel-forwarded-for": forwarded },
    body: new URLSearchParams(fields),
  })
  const checkpoint = calls.length
  const oversized = await run("/auth/sign-in", { identifier: "member", password: "password", extra: "x".repeat(16_384) }, "192.0.2.1")
  assert.match(oversized.headers.get("location"), /[?&]error=credentials/)
  assert.equal(calls.length, checkpoint)
  denyAuthRequests = true
  try {
    const signIn = await run("/auth/sign-in", { identifier: "member", password: "password" }, "192.0.2.1")
    assert.equal(signIn.headers.get("location"), base + "/sign-in?error=rate")
    const reset = await run("/auth/password-reset", { email: "member@example.test" }, "192.0.2.2")
    assert.equal(reset.headers.get("location"), base + "/forgot-password?error=rate")
  } finally {
    denyAuthRequests = false
  }
  const throttled = calls.slice(checkpoint)
  assert.deepEqual(throttled.map(value => value.authRequestSlot?.p_action), ["sign-in", "password-reset"])
  assert.match(throttled[0].authRequestSlot.p_client_hash, /^[a-f0-9]{64}$/)
  assert.equal(throttled[0].authRequestSlot.p_client_hash, throttled[1].authRequestSlot.p_client_hash)
  assert.ok(throttled.every(value => value.authorization === "Bearer fixture-service-key"))
})

test("password recovery redirects to a generic sent state with a safe recovery destination", async () => {
  const response = await fetch(base + "/auth/password-reset", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ email: "member@example.test", next: "https://outside.example" }),
  })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get("location"), base + "/forgot-password?sent=1")
  const request = calls.find(value => value.recovery)
  assert.equal(request?.recovery.email, "member@example.test")
  const callback = new URL(request.redirect)
  assert.equal(callback.origin, base)
  assert.equal(callback.pathname, "/auth/callback")
  assert.equal(callback.searchParams.get("next"), "/account/security?recovery=1")
  const verifier = response.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token-code-verifier="))
  assert.match(verifier ?? "", /; HttpOnly\b/)
  const verifierCookie = verifier?.split(";")[0]
  assert.ok(verifierCookie)
  callback.searchParams.set("code", "fixture-code")
  const completed = await fetch(callback, {
    redirect: "manual", headers: { Cookie: verifierCookie },
  })
  assert.equal(completed.status, 307)
  assert.equal(completed.headers.get("location"), base + "/profile?recovery=1#password")
  const sessionCookie = completed.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token=base64-"))?.split(";")[0]
  assert.ok(sessionCookie)
  const page = await fetch(completed.headers.get("location"), { headers: { Cookie: sessionCookie } })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /id="password"/)
  const setPassword = async (confirmPassword, origin = base, password = "new-fixture-password") => fetch(base + "/auth/account", {
    method: "POST", redirect: "manual", headers: { Cookie: sessionCookie, Origin: origin },
    body: new URLSearchParams({ intent: "password", recovery: "1", password, confirmPassword }),
  })
  assert.equal((await setPassword("new-fixture-password", "https://outside.example")).status, 403)
  assert.equal((await setPassword("short-password", base, "short-password")).headers.get("location"), base + "/profile?error=length&recovery=1#password")
  assert.equal((await setPassword("different-password")).headers.get("location"), base + "/profile?error=mismatch&recovery=1#password")
  assert.equal((await setPassword("new-fixture-password")).headers.get("location"), base + "/profile?saved=password#password")
  assert.deepEqual(calls.filter(value => value.updatedPassword), [{ updatedPassword: "new-fixture-password", userId }])
})

test("hosted library queries use the verified account and block foreign-origin writes", async () => {
  const response = await fetch(base + "/api/store/library", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200, `Expected a hosted library response.\n${output}`)
  assert.deepEqual(await response.json(), { entries: [], history: [] })
  assert.match(response.headers.get("cache-control"), /\bno-store\b/)
  for (const table of ["library_entries", "progress"]) {
    assert.ok(calls.some(call => call.table === table && call.filter === `eq.${userId}`))
  }
  const foreign = await fetch(base + "/api/store/history", {
    method: "DELETE", headers: { Cookie: cookie, Origin: "https://outside.example" },
  })
  assert.equal(foreign.status, 403)
  assert.equal((await fetch(base + "/api/media/test", { headers: { Cookie: cookie } })).status, 403)
})

test("hosted anime details use cached episode artwork and queue a warmup", async () => {
  const response = await fetch(base + "/anime/64340", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200, `Expected hosted anime details.\n${output}`)
  const html = await response.text()
  assert.match(html, /Watch episodes/)
  assert.match(html, /href="\/watch\/64340\/11"/)
  assert.doesNotMatch(html, /href="\/watch\/64340\/12"/)
  const watch = await fetch(base + "/watch/64340/6", { headers: { Cookie: cookie } })
  assert.equal(watch.status, 200)
  const watchHtml = await watch.text()
  assert.match(watchHtml, /aria-label="Episode 11"/)
  assert.doesNotMatch(watchHtml, /aria-label="Episode 12"/)
  const originalImage = "https://artworks.thetvdb.com/banners/episodes/64340/fixture.webp"
  assert.ok(html.includes(`src="${originalImage}"`))
  assert.doesNotMatch(html, /\/storage\/v1\/object\/public\/episode-previews/)
  assert.doesNotMatch(output, /Hosted page attempted a live preview lookup/)
  assert.ok(calls.some(call => call.previewCacheRead === "eq.64340" && call.previewCacheSelect === "previews"))
  const queued = () => calls.some(call => call.previewQueue?.p_mal_id === 64340
    && call.authorization === "Bearer fixture-service-key")
  for (let attempt = 0; attempt < 50 && !queued(); attempt++) await delay(20)
  assert.ok(queued())
})

test("hosted started progress writes are scoped to the verified account", async () => {
  const anime = { id: -1, malId: null, title: "Big Buck Bunny", image: "https://images.example/bunny.jpg",
    episodes: 1, year: null, genres: [], synopsis: "A short film.", rating: null }
  const response = await fetch(base + "/api/store/progress", {
    method: "PUT", headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ anime, episode: 1, started: true }),
  })
  assert.equal(response.status, 200, await response.clone().text())
  const writes = calls.filter(call => call.table === "progress" && ["POST", "PATCH"].includes(call.method))
  assert.ok(writes.some(call => call.method === "POST" && call.body?.user_id === userId
    && call.body?.position === 0 && call.body?.duration === 0 && call.body?.episode === 1))
  assert.ok(writes.some(call => call.method === "PATCH" && call.filter === `eq.${userId}`
    && call.animeFilter === "eq.-1" && call.episodeFilter === "eq.1"))
})

test("the profile username is the login name", async () => {
  const change = await fetch(base + "/auth/account", {
    method: "POST", redirect: "manual", headers: { Origin: base, Cookie: cookie },
    body: new URLSearchParams({ intent: "username", username: "New_Member" }),
  })
  assert.equal(change.headers.get("location"), base + "/profile?saved=username#username")
  const page = await fetch(change.headers.get("location"), { headers: { Cookie: cookie } })
  const html = await page.text()
  assert.match(html, /id="profile-details"/)
  assert.match(html, /id="username"/)
  assert.match(html, /id="password"/)
  assert.match(html, /<input[^>]*(?=[^>]*name="username")(?=[^>]*value="new_member")/)
  assert.doesNotMatch(html, /Display name/)
  assert.match(html, /Sign out/)
  const signIn = identifier => fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier, password: "fixture-password", next: "/profile" }),
  })
  assert.equal((await signIn("new_member")).headers.get("location"), base + "/profile")
  assert.match((await signIn("member")).headers.get("location"), /[?&]error=credentials/)
})

test("hosted profile updates save only the allowed avatar to the signed-in account", async () => {
  const profileUrl = base + "/api/profile"
  const getProfile = async (cookies = cookie) => {
    const response = await fetch(profileUrl, { headers: { Cookie: cookies } })
    assert.equal(response.status, 200)
    assert.match(response.headers.get("cache-control"), /\bno-store\b/)
    return response.json()
  }
  assert.equal((await fetch(profileUrl)).status, 401)
  assert.deepEqual(await getProfile(), { profile: { avatarId: null }, email: "member@example.test" })
  const update = (data, origin = base) => fetch(profileUrl, {
    method: "PUT", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  assert.equal((await update({ avatarId: "hitagi" }, "https://outside.example")).status, 403)
  assert.equal((await update({ avatarId: "https://outside.example/image.png" })).status, 400)
  assert.equal((await update({ avatarId: "hitagi", displayName: "Afterlight" })).status, 400)
  assert.equal((await update({ avatarId: "hitagi", role: "admin" })).status, 400)
  assert.equal((await update({ avatarId: "x".repeat(2100) })).status, 413)
  const saved = await update({ avatarId: "hitagi" })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.ok(saved.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=hitagi;") && value.includes("HttpOnly")))
  assert.deepEqual(calls.filter(call => call.updatedProfileMetadata), [
    { updatedProfileMetadata: { afterlight_profile: { avatarId: "hitagi" } } },
  ])
  assert.equal(primaryUser.user_metadata.retained, true)
  assert.deepEqual(await getProfile(), { profile: { avatarId: "hitagi" }, email: "member@example.test" })
  assert.deepEqual(await getProfile(makeCookie(otherToken)), { profile: { avatarId: "frieren" }, email: "friend@example.test" })
  const page = await fetch(base + "/profile", { headers: { Cookie: cookie + "; afterlight-avatar=hitagi" } })
  const profilePage = await page.text()
  assert.match(profilePage, /<img[^>]+src="\/avatars\/hitagi\.webp"/)
  const reset = await update({ avatarId: null })
  assert.equal(reset.status, 200)
  const resetCookie = reset.headers.getSetCookie().find(value => value.startsWith("afterlight-avatar=;"))
  assert.match(resetCookie ?? "", /Expires=Thu, 01 Jan 1970/i)
  assert.deepEqual(await getProfile(), { profile: { avatarId: null }, email: "member@example.test" })
  const signOut = await fetch(base + "/auth/sign-out", {
    method: "POST", headers: { Cookie: cookie + "; afterlight-avatar=hitagi", Origin: base }, redirect: "manual",
  })
  assert.equal(signOut.status, 303)
  assert.ok(signOut.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=;")))
})
