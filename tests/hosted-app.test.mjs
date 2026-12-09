import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:http"
import { createServer as createSocket } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { after, before, test } from "node:test"

const userId = "00000000-0000-0000-0000-000000000001"
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url")
const expiresAt = Math.floor(Date.now() / 1_000) + 3_600
const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ exp: expiresAt, sub: userId })}.fixture`
const cookie = `sb-127-auth-token=base64-${encode({ access_token: token, refresh_token: "fixture", expires_at: expiresAt })}`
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
        token_type: "bearer", user: { id: userId, aud: "authenticated" },
      }))
    }
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.statusCode = 401
      return response.end('{"message":"Invalid token"}')
    }
    if (pathname === "/auth/v1/user") return response.end(JSON.stringify({ id: userId, aud: "authenticated" }))
    if (pathname === "/rest/v1/settings") return response.end('[{"value_json":{"theme":"light"}}]')
    if (pathname === "/rest/v1/library_entries" || pathname === "/rest/v1/progress") {
      calls.push({ table: pathname.split("/").at(-1), filter: url.searchParams.get("user_id") })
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
