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
const otherUser = { id: otherUserId, aud: "authenticated", email: "friend@example.test", user_metadata: {} }
const usersByAuthorization = new Map([[`Bearer ${token}`, primaryUser], [`Bearer ${otherToken}`, otherUser]])
const calls = []
let app
let upstream
let base
let output = ""
let verifierCookie

before(async () => {
  upstream = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1")
    const { pathname } = url
    response.setHeader("Content-Type", "application/json")
    if (pathname === "/auth/v1/otp") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      calls.push({ otp: JSON.parse(Buffer.concat(chunks).toString()), redirect: url.searchParams.get("redirect_to") })
      return response.end("{}")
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
    const user = usersByAuthorization.get(request.headers.authorization)
    if (!user) {
      response.statusCode = 401
      return response.end('{"message":"Invalid token"}')
    }
    if (pathname === "/auth/v1/user") {
      if (request.method === "PUT") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const { data } = JSON.parse(Buffer.concat(chunks).toString())
        calls.push({ updatedProfileMetadata: data })
        user.user_metadata = { ...user.user_metadata, ...data }
      }
      return response.end(JSON.stringify(user))
    }
    if (pathname === "/auth/v1/logout") {
      response.statusCode = 204
      return response.end()
    }
    if (pathname === "/rest/v1/settings") return response.end('[{"value_json":{"theme":"light"}}]')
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
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: {
      ...process.env, AFTERLIGHT_MODE: "hosted", VERCEL: "0", NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${upstream.address().port}`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-key",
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
  assert.equal((await fetch(base + "/api/store/library")).status, 401)
})

test("hosted sign-in requests allow only provisioned accounts and contain redirects", async () => {
  const response = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ email: "member@example.test", next: "/a/..//outside.example" }),
  })
  assert.equal(response.status, 303)
  const request = calls.find(value => value.otp)
  assert.equal(request?.otp.create_user, false)
  const callback = new URL(request.redirect)
  assert.equal(callback.origin, base)
  assert.equal(callback.pathname, "/auth/callback")
  assert.equal(callback.searchParams.get("next"), "/")
  verifierCookie = response.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token-code-verifier="))?.split(";")[0]
  assert.ok(verifierCookie)
})

test("the callback exchanges a PKCE code and sets a session on the same origin", async () => {
  const response = await fetch(base + "/auth/callback?code=fixture-code&next=%2Flibrary", {
    redirect: "manual", headers: { Cookie: verifierCookie },
  })
  assert.equal(response.status, 307)
  assert.equal(response.headers.get("location"), base + "/library")
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("sb-127-auth-token=base64-")))
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("theme=light;")))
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

test("hosted profiles save only allowed fields to the signed-in account", async () => {
  const profileUrl = base + "/api/profile"
  const getProfile = async (cookies = cookie) => {
    const response = await fetch(profileUrl, { headers: { Cookie: cookies } })
    assert.equal(response.status, 200)
    assert.match(response.headers.get("cache-control"), /\bno-store\b/)
    return response.json()
  }
  assert.equal((await fetch(profileUrl)).status, 401)
  assert.deepEqual(await getProfile(), { profile: { displayName: "", avatarId: null }, email: "member@example.test" })
  const update = (data, origin = base) => fetch(profileUrl, {
    method: "PUT", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  assert.equal((await update({ displayName: "Afterlight", avatarId: "hitagi" }, "https://outside.example")).status, 403)
  assert.equal((await update({ displayName: "Afterlight", avatarId: "https://outside.example/image.png" })).status, 400)
  assert.equal((await update({ displayName: "Afterlight", avatarId: "hitagi", role: "admin" })).status, 400)
  assert.equal((await update({ displayName: "x".repeat(2100), avatarId: null })).status, 413)
  const saved = await update({ displayName: "  Afterlight  ", avatarId: "hitagi" })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.ok(saved.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=hitagi;") && value.includes("HttpOnly")))
  assert.deepEqual(calls.filter(call => call.updatedProfileMetadata), [
    { updatedProfileMetadata: { afterlight_profile: { displayName: "Afterlight", avatarId: "hitagi" } } },
  ])
  assert.equal(primaryUser.user_metadata.retained, true)
  assert.deepEqual(await getProfile(), { profile: { displayName: "Afterlight", avatarId: "hitagi" }, email: "member@example.test" })
  assert.deepEqual(await getProfile(makeCookie(otherToken)), { profile: { displayName: "", avatarId: null }, email: "friend@example.test" })
  const page = await fetch(base + "/profile", { headers: { Cookie: cookie + "; afterlight-avatar=hitagi" } })
  assert.match(await page.text(), /<img[^>]+src="\/avatars\/hitagi\.webp"/)
  const reset = await update({ displayName: "", avatarId: null })
  assert.equal(reset.status, 200)
  const resetCookie = reset.headers.getSetCookie().find(value => value.startsWith("afterlight-avatar=;"))
  assert.match(resetCookie ?? "", /Expires=Thu, 01 Jan 1970/i)
  assert.deepEqual(await getProfile(), { profile: { displayName: "", avatarId: null }, email: "member@example.test" })
  const signOut = await fetch(base + "/auth/sign-out", {
    method: "POST", headers: { Cookie: cookie + "; afterlight-avatar=hitagi", Origin: base }, redirect: "manual",
  })
  assert.equal(signOut.status, 303)
  assert.ok(signOut.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=;")))
})
