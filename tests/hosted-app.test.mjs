import assert from "node:assert/strict"
import { generateKeyPairSync, sign as signJwt } from "node:crypto"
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
const { privateKey: stalePrivateKey, publicKey: stalePublicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
const staleJwk = { ...stalePublicKey.export({ format: "jwk" }), alg: "ES256", use: "sig", kid: "stale-session-fixture" }
const staleToken = (() => {
  const header = encode({ alg: "ES256", typ: "JWT", kid: staleJwk.kid })
  const payload = encode({ iss: "http://127.0.0.1/auth/v1", aud: "authenticated", exp: expiresAt,
    iat: Math.floor(Date.now() / 1_000), sub: userId, email: "member@example.test", role: "authenticated" })
  const data = `${header}.${payload}`
  return `${data}.${signJwt("sha256", Buffer.from(data), { key: stalePrivateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`
})()
const token = makeToken(userId)
const otherToken = makeToken(otherUserId)
const cookie = makeCookie(token)
const primaryUser = { id: userId, aud: "authenticated", email: "member@example.test", user_metadata: { retained: true } }
const otherUser = { id: otherUserId, aud: "authenticated", email: "friend@example.test", app_metadata: { afterlight_role: "admin" }, user_metadata: { afterlight_profile: { displayName: "Old name", avatarId: "frieren" } } }
const usersByAuthorization = new Map([[`Bearer ${token}`, primaryUser], [`Bearer ${otherToken}`, otherUser]])
const usernames = new Map([[userId, "member"]])
const hostedSettings = new Map([[userId, { theme: "light", quality: "1080p", autoplay: true }]])
let hostedAnivexaEnabled = false
let hostedDisabledProviders = []
const calls = []
let app
let upstream
let base
let output = ""
let denyAuthRequests = false
let recoveryFixture = { status: 200, body: {} }
const invitations = new Map()
const invitedUsers = new Map()
const invitationMail = []
let invitationSequence = 0
let inviteWebhookStatus = 204

before(async () => {
  upstream = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1")
    const { pathname } = url
    response.setHeader("Content-Type", "application/json")
    response.setHeader("X-Supabase-Api-Version", "2024-01-01")
    if (pathname === "/fixture/invite-mail" && request.method === "POST") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      invitationMail.push({ method: request.method, authorization: request.headers.authorization,
        contentType: request.headers["content-type"], body: JSON.parse(Buffer.concat(chunks).toString()) })
      response.statusCode = inviteWebhookStatus
      return response.end()
    }
    if (pathname === "/auth/v1/.well-known/jwks.json") return response.end(JSON.stringify({ keys: [staleJwk] }))
    if (pathname === "/auth/v1/admin/users" && request.method === "POST") {
      assert.equal(request.headers.authorization, "Bearer fixture-service-key")
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const invite = invitations.get(body.app_metadata?.afterlight_invitation_id)
      if (!invite || invite.used_at || invite.email !== body.email || !body.email_confirm || !body.password) {
        response.statusCode = 422
        return response.end('{"message":"Invitation cannot be used"}')
      }
      const id = "00000000-0000-0000-0000-000000000003"
      const created = { id, aud: "authenticated", email: body.email, user_metadata: body.user_metadata, app_metadata: body.app_metadata }
      for (const record of invitations.values()) {
        if (record.email === body.email) record.used_at = new Date().toISOString()
      }
      invitedUsers.set(body.email, { user: created, password: body.password })
      usernames.set(id, body.app_metadata.afterlight_invitation_username)
      usersByAuthorization.set(`Bearer ${makeToken(id)}`, created)
      calls.push({ invitedAccount: body })
      return response.end(JSON.stringify({ user: created }))
    }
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
      response.statusCode = recoveryFixture.status
      return response.end(JSON.stringify(recoveryFixture.body))
    }
    if (pathname === "/rest/v1/rpc/resolve_login_email") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      calls.push({ loginResolution: body, authorization: request.headers.authorization })
      const user = [...usersByAuthorization.values()].find(candidate => usernames.get(candidate.id) === body.p_username)
      return response.end(JSON.stringify(user?.email ?? null))
    }
    if (pathname === "/rest/v1/rpc/claim_episode_preview_title") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      calls.push({ previewTitleClaim: JSON.parse(Buffer.concat(chunks).toString()), authorization: request.headers.authorization })
      return response.end("[]")
    }
    if (pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      calls.push({ passwordSignIn: body })
      const invited = invitedUsers.get(body.email)
      if ((body.email !== "member@example.test" || body.password !== "fixture-password") && (!invited || invited.password !== body.password)) {
        response.statusCode = 400
        return response.end('{"message":"Invalid login credentials"}')
      }
      const signedUser = invited?.user ?? primaryUser
      return response.end(JSON.stringify({ access_token: invited ? makeToken(signedUser.id) : token, refresh_token: "fixture", expires_at: expiresAt,
        expires_in: 3_600, token_type: "bearer", user: signedUser }))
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
      if (pathname === "/rest/v1/rpc/issue_account_invitation") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const body = JSON.parse(Buffer.concat(chunks).toString())
        if ([...usersByAuthorization.values()].some(user => user.email === body.p_email)) return response.end("null")
        const id = `00000000-0000-0000-0000-${String(++invitationSequence).padStart(12, "0")}`
        invitations.set(id, { id, email: body.p_email, secret_hash: body.p_secret_hash, created_by: body.p_created_by, used_at: null, expires_at: new Date(Date.now() + 86400000).toISOString() })
        return response.end(JSON.stringify(id))
      }
      if (pathname === "/rest/v1/account_invitations") {
        const id = url.searchParams.get("id")?.replace(/^eq\./, "")
        const email = url.searchParams.get("email")?.replace(/^eq\./, "")
        const hash = url.searchParams.get("secret_hash")?.replace(/^eq\./, "")
        const record = id ? invitations.get(id) : [...invitations.values()].find(item => item.email === email && item.secret_hash === hash)
        return response.end(JSON.stringify(record && !record.used_at ? [{ id: record.id, email: record.email, secret_hash: record.secret_hash }] : []))
      }
      if (pathname === "/rest/v1/anikoto_cache") {
        const rankingFixture = url.searchParams.get("anime_id") === "eq.812349"
        if (rankingFixture) await delay(1100)
        const id = rankingFixture ? 812349 : 64340
        return response.end(JSON.stringify([{
          anime_id: id, mal_id: id, series_id: String(id),
          episodes_json: [{ number: 1, sub: `https://megaplay.buzz/stream/s-2/${id}/sub` }],
          checked_at: Date.now(),
        }]))
      }
      if (pathname === "/rest/v1/anikoto_summary_snapshot") {
        calls.push({ summaryMalIds: url.searchParams.get("mal_id") })
        return response.end('[{"mal_id":64340,"sub_count":11,"dub_count":2,"changed_at":200}]')
      }
      if (pathname === "/rest/v1/anikoto_verified_counts") return response.end('[{"mal_id":64340,"sub_count":8,"dub_count":1,"checked_at":100}]')
      if (pathname === "/rest/v1/anikoto_sync_control") {
        const lastCycle = new Date()
        lastCycle.setUTCHours(19, 0, 0, 0)
        if (+lastCycle > Date.now()) lastCycle.setUTCDate(lastCycle.getUTCDate() - 1)
        return response.end(JSON.stringify([{ updated_at: +lastCycle }]))
      }
      if (pathname === "/rest/v1/episode_preview_cache") {
        calls.push({ previewCacheRead: url.searchParams.get("mal_id"), previewCacheSelect: url.searchParams.get("select") })
        return response.end(JSON.stringify([{
          previews: { 1: { thumbnail: "https://artworks.thetvdb.com/banners/episodes/64340/fixture.webp", title: "Cached episode", stored: true } },
          image_slot: 1,
        }]))
      }
      if (pathname === "/rest/v1/playback_provider_settings") {
        calls.push({ table: "playback_provider_settings", method: request.method,
          id: url.searchParams.get("id"), select: url.searchParams.get("select") })
        if (request.method === "GET") {
          return response.end(JSON.stringify(url.searchParams.get("id") === "eq.1"
            ? [{ anivexa_enabled: hostedAnivexaEnabled, disabled_providers: hostedDisabledProviders }] : []))
        }
      }
      if (pathname === "/rest/v1/rpc/set_playback_provider_enabled") {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
        calls.push({ playbackProviderSettingsRpc: body })
        const id = body?.p_provider_id
        const nextAnivexaEnabled = id === "anivexa" ? Boolean(body.p_enabled) : hostedAnivexaEnabled
        const nextDisabledProviders = id !== "anivexa" && typeof id === "string"
          ? body.p_enabled ? hostedDisabledProviders.filter(value => value !== id) : [...new Set([...hostedDisabledProviders, id])]
          : hostedDisabledProviders
        const anyEnabled = body.p_eligible_ids.some(provider => provider === "anivexa"
          ? nextAnivexaEnabled
          : !nextDisabledProviders.includes(provider))
        if (!anyEnabled) return response.end("null")
        hostedAnivexaEnabled = nextAnivexaEnabled
        hostedDisabledProviders = nextDisabledProviders
        const result = { anivexa_enabled: hostedAnivexaEnabled, disabled_providers: hostedDisabledProviders }
        return response.end(JSON.stringify(result))
      }
    }
    const user = usersByAuthorization.get(request.headers.authorization)
    if (pathname === "/auth/v1/user" && request.headers.authorization === `Bearer ${staleToken}`) {
      response.statusCode = 403
      return response.end('{"code":"session_not_found","message":"Session from session_id claim in JWT does not exist"}')
    }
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
    if (pathname === "/rest/v1/settings") {
      const filter = url.searchParams.get("value_json")
      calls.push({ table: "settings", method: request.method, filter, userId: url.searchParams.get("user_id") })
      if (request.method === "GET") {
        const value_json = hostedSettings.get(user.id)
        return response.end(JSON.stringify(value_json ? [{ value_json }] : []))
      }
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
      if (request.method === "PATCH") {
        const expected = filter?.startsWith("eq.") ? filter.slice(3) : undefined
        const current = hostedSettings.get(user.id)
        if (url.searchParams.get("user_id") === `eq.${user.id}`
          && expected === JSON.stringify(current) && body?.value_json) {
          hostedSettings.set(user.id, body.value_json)
          return response.end(JSON.stringify([{ user_id: user.id }]))
        }
        return response.end("[]")
      }
      if (request.method === "POST") {
        if (!hostedSettings.has(user.id) && body?.value_json) hostedSettings.set(user.id, body.value_json)
        return response.end("[]")
      }
      response.statusCode = 405
      return response.end('{"message":"Method not allowed"}')
    }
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
        episodeFilter: url.searchParams.get("episode"), body, query: url.searchParams })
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
      if (url.href === "https://n8n.example.test/webhook/afterlight-invite") {
        const body = JSON.parse(init?.body ?? "{}");
        const response = await originalFetch(${JSON.stringify(`http://127.0.0.1:${upstream.address().port}/fixture/invite-mail`)}, {
          method: init?.method ?? "GET", headers: { Authorization: new Headers(init?.headers).get("authorization"), "Content-Type": new Headers(init?.headers).get("content-type") }, body: JSON.stringify(body),
        });
        return response;
      }
      if (url.origin === "https://consumet.example" && url.pathname === "/anime/fixture/watch/fixture-episode") {
        return Response.json({ sources: [
          { url: "https://media.example/fixture.m3u8", isM3U8: true },
          { url: "https://outside.example/fixture.mp4" },
        ] });
      }
      if (url.origin === "https://consumet.example" && url.pathname === "/anime/fixture/watch/blocked-episode") {
        return Response.json({ sources: [{ url: "https://outside.example/blocked.m3u8", isM3U8: true }] });
      }
      if (url.origin === "https://consumet.example" && url.pathname === "/anime/fixture/watch/progressive-episode") {
        await new Promise(resolve => setTimeout(resolve, 850));
        return Response.json({ sources: [{ url: "https://media.example/progressive.m3u8", isM3U8: true }] });
      }
      if (url.origin === "https://hianime-wrapper.example") throw new Error("Unexpected legacy wrapper request");
      if (url.origin === "https://anivexa.example" && url.pathname === "/episodes/reanime/64340") {
        console.error("ANIVEXA_FIXTURE_FETCH " + url.pathname);
        return Response.json({ reanime: { episodes: {
          sub: [1, 7].map(number => ({ number, id: "watch/reanime/64340/sub/reanime-" + number })),
          dub: [{ number: 1, id: "watch/reanime/64340/dub/reanime-1" }],
        } } });
      }
      if (url.origin === "https://anivexa.example" && url.pathname === "/watch/reanime/64340/sub/reanime-1") {
        console.error("ANIVEXA_FIXTURE_FETCH " + url.pathname);
        return Response.json({ streams: [
          { url: "https://media.anivexa.example/fixture.m3u8", type: "hls", isActive: true },
          { url: "https://outside.example/restricted.m3u8", type: "hls", isActive: true },
          { url: "https://media.anivexa.example/referer.m3u8", type: "hls", isActive: true, headers: { Referer: "https://private.example" } },
        ] });
      }
      if (url.origin === "https://anivexa.example" && url.pathname === "/watch/reanime/64340/sub/reanime-7") {
        console.error("ANIVEXA_FIXTURE_FETCH " + url.pathname);
        return Response.json({ streams: [
          { url: "https://media.anivexa.example/episode-7.m3u8", type: "hls", isActive: true },
          { url: "https://media.anivexa.example/playlist.m3u8", type: "hls", isActive: true, playlist_key: "required" },
          { embed: "https://flixcloud.cc/e/ReAnime_7-abc?v=2", url: "https://media.anivexa.example/incompatible.m3u8", type: "hls", isActive: true, playlist_key: "required" },
          { embed: "https://flixcloud.cc/e/bad?id=1", url: "https://media.anivexa.example/bad-query.m3u8", type: "hls", isActive: true, playlist_key: "required" },
          { embed: "https://flixcloud.cc/watch/wrong-path", url: "https://media.anivexa.example/bad-path.m3u8", type: "hls", isActive: true, playlist_key: "required" },
          { embed: "https://evil.example/e/foreign", url: "https://media.anivexa.example/foreign.m3u8", type: "hls", isActive: true, playlist_key: "required" },
          { embed: "https://flixcloud.cc/e/inactive", url: "https://media.anivexa.example/inactive.m3u8", type: "hls", isActive: false, playlist_key: "required" },
        ] });
      }
      if (url.hostname === "www.googleapis.com" && url.pathname === "/youtube/v3/playlists") {
        console.error("YOUTUBE_FIXTURE_FETCH " + url.pathname);
        const id = url.searchParams.get("id");
        const channelId = "UCZGEjiTMwMv-Mf-t3VLBlJQ";
        if (id === "PLfixture123" || id === "PLanikoto-order") return Response.json({ items: [{ id, snippet: { channelId, title: "Fixture Anime" } }] });
        const items = url.searchParams.get("channelId") === channelId ? [
          { id: "PLotherSeason123", snippet: { channelId, title: "Fixture Separate Season 2 - Ani-One Philippines" } },
          { id: "PLmatchedSeason123", snippet: { channelId, title: "Fixture Separate - Ani-One Philippines" } },
        ] : [];
        return Response.json({ items });
      }
      if (url.hostname === "www.googleapis.com" && url.pathname === "/youtube/v3/playlistItems") {
        const id = url.searchParams.get("playlistId");
        const ids = id === "PLfixture123" ? ["yt-valid001", "yt-blocked1", "yt-clip0001", "yt-other001", "yt-region01", "yt-noembed1"]
          : id === "PLanikoto-order" ? ["yt-aniko001"]
          : id === "PLmatchedSeason123" ? ["yt-found001"] : ["yt-wrong001"];
        return Response.json({ items: ids.map(videoId => ({
          snippet: { resourceId: { videoId } }, contentDetails: { videoId },
        })) });
      }
      if (url.hostname === "www.googleapis.com" && url.pathname === "/youtube/v3/videos") {
        const entries = {
          "yt-valid001": { title: "Fixture Anime Episode 1" },
          "yt-aniko001": { title: "Fixture Anime Episode 1" },
          "yt-blocked1": { title: "Fixture Anime Episode 2", privacyStatus: "private" },
          "yt-clip0001": { title: "Fixture Anime Episode 3", duration: "PT5M" },
          "yt-other001": { title: "Fixture Anime Episode 4", channelId: "UC-not-allowlisted" },
          "yt-region01": { title: "Fixture Anime Episode 5", regionRestriction: { blocked: ["PH"] } },
          "yt-noembed1": { title: "Fixture Anime Episode 6", embeddable: false },
          "yt-found001": { title: "Fixture Separate Episode 1" },
          "yt-wrong001": { title: "Fixture Separate Season 2 Episode 1" },
        };
        return Response.json({ items: (url.searchParams.get("id") ?? "").split(",").filter(id => entries[id]).map(id => {
          const { title, channelId = "UCZGEjiTMwMv-Mf-t3VLBlJQ", privacyStatus = "public", embeddable = true, duration = "PT24M", regionRestriction } = entries[id];
          return { id, snippet: { channelId, title, liveBroadcastContent: "none" }, status: { privacyStatus, embeddable }, contentDetails: { duration, regionRestriction } };
        }) });
      }
      if (url.origin === "https://anivexa.example") return Response.json({ error: "Embed fetch failed: 403" }, { status: 502 });
      if (url.hostname === "graphql.anilist.co") {
        const id = Number(JSON.parse(init?.body ?? "{}").variables?.id ?? 64340);
        const title = id === 812346 ? "Fixture Separate" : "Fixture Anime";
        const status = id === 104578 ? "FINISHED" : id === 812347 ? "RELEASING" : id === 812348 ? "NOT_YET_RELEASED" : undefined;
        return new Response(JSON.stringify({ data: { Media: {
        id, idMal: id === 104578 ? 38524 : id, title: { english: title, romaji: title, native: title },
        coverImage: { extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg" },
        episodes: id === 104578 ? 10 : id === 812347 || id === 812348 ? 12 : id === 812345 ? 6 : 1,
        status, nextAiringEpisode: id === 812347 ? { episode: 4 } : id === 812348 ? { episode: 1 } : undefined,
        genres: [], characters: { edges: [] }, relations: { nodes: [] }, recommendations: { nodes: [] },
        externalLinks: id === 812345 ? [{ type: "STREAMING", url: "https://www.youtube.com/playlist?list=PLfixture123" }]
          : id === 812349 ? [{ type: "STREAMING", url: "https://www.youtube.com/playlist?list=PLanikoto-order" }] : [],
      } } }), { headers: { "content-type": "application/json" } });
      }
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
      AFTERLIGHT_INVITE_WEBHOOK_URL: "https://n8n.example.test/webhook/afterlight-invite",
      AFTERLIGHT_INVITE_WEBHOOK_SECRET: "fixture shared key",
      AFTERLIGHT_CONSUMET_ORIGIN: "https://consumet.example",
      AFTERLIGHT_CONSUMET_CATALOG: "fixture",
      AFTERLIGHT_CONSUMET_EPISODES: '{"64340":{"1":"fixture-episode","2":"blocked-episode","3":"progressive-episode"}}',
      CONSUMET_API_SECRET: "a".repeat(64),
      // Simulate a hosted deployment that still has legacy wrapper configuration.
      AFTERLIGHT_HIANIME_ORIGIN: "https://hianime-wrapper.example",
      AFTERLIGHT_HIANIME_EPISODES: '{"64340":{"1":"fixture-title?ep=1"}}',
      AFTERLIGHT_ANIVEXA_ORIGIN: "https://anivexa.example",
      AFTERLIGHT_ANIVEXA_MEDIA_HOSTS: "media.anivexa.example,flixcloud.cc",
      AFTERLIGHT_YOUTUBE_API_KEY: "youtube-fixture-key",
      AFTERLIGHT_YOUTUBE_REGION: "PH",
      AFTERLIGHT_STREAM_HOSTS: "media.example",
      CRON_SECRET: "fixture-schedule-secret",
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
  assert.equal((await fetch(base + "/api/availability?ids=64340")).status, 401)
  assert.equal((await fetch(base + "/api/cron/anikoto-summary")).status, 401)
  assert.equal((await fetch(base + "/api/admin/episode-preview-backfill", {
    method: "POST",
    headers: { Cookie: cookie },
  })).status, 401)
})

test("hosted settings omit the legacy account theme and preserve playback preferences", async () => {
  const response = await fetch(base + "/api/store/settings", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200)
  const settings = await response.json()
  assert.equal(settings.theme, undefined)
  assert.equal(settings.quality, "1080p")
  assert.equal(settings.autoplay, true)
})

test("hosted default playback source is per account and controls source order", async () => {
  const memberHadSettings = hostedSettings.has(userId)
  const memberBefore = hostedSettings.get(userId)
  const adminHadSettings = hostedSettings.has(otherUserId)
  const adminBefore = hostedSettings.get(otherUserId)
  const anivexaBefore = hostedAnivexaEnabled
  const headers = authCookie => ({ Cookie: authCookie })
  const read = async authCookie => {
    const response = await fetch(base + "/api/store/settings", { headers: headers(authCookie) })
    assert.equal(response.status, 200)
    return response.json()
  }
  const save = (authCookie, current, provider) => fetch(base + "/api/store/settings", {
    method: "PUT", headers: { Cookie: authCookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ ...current, provider }),
  })
  try {
    const memberInitial = await read(cookie)
    const adminInitial = await read(makeCookie(otherToken))
    const settingsPage = await fetch(base + "/settings", { headers: headers(cookie) })
    assert.equal(settingsPage.status, 200)
    const settingsHtml = await settingsPage.text()
    assert.match(settingsHtml, /id="default-source"/)
    assert.match(settingsHtml, /for="default-source"[^>]*>\s*Default source/i)

    const consumetSaved = await save(cookie, memberInitial, "consumet")
    assert.equal(consumetSaved.status, 200, await consumetSaved.clone().text())
    assert.equal((await read(cookie)).provider, "consumet")
    assert.equal((await read(makeCookie(otherToken))).provider, adminInitial.provider)
    const consumetWatch = await fetch(base + "/api/store/watch?animeId=64340&episode=1", { headers: headers(cookie) })
    assert.equal(consumetWatch.status, 200, await consumetWatch.clone().text())
    const consumetSources = (await consumetWatch.json()).sources
    assert.ok(consumetSources.some(source => source.provider === "consumet"))
    assert.ok(consumetSources.some(source => source.provider === "remote"))
    assert.ok(consumetSources.findIndex(source => source.provider === "consumet")
      < consumetSources.findIndex(source => source.provider === "remote"), "preferred Consumet should rank ahead of AniKoto")

    assert.equal((await setProvider("anivexa", true)).status, 200)
    const anivexaSaved = await save(cookie, await read(cookie), "anivexa")
    assert.equal(anivexaSaved.status, 200, await anivexaSaved.clone().text())
    const anivexaWatch = await fetch(base + "/api/store/watch?animeId=64340&episode=1", { headers: headers(cookie) })
    assert.equal(anivexaWatch.status, 200, await anivexaWatch.clone().text())
    const anivexaSources = (await anivexaWatch.json()).sources
    assert.ok(anivexaSources.some(source => source.provider === "anivexa"))
    assert.equal(anivexaSources[0]?.provider, "anivexa", "available preferred Anivexa should rank first")
  } finally {
    hostedAnivexaEnabled = anivexaBefore
    if (memberHadSettings) hostedSettings.set(userId, memberBefore)
    else hostedSettings.delete(userId)
    if (adminHadSettings) hostedSettings.set(otherUserId, adminBefore)
    else hostedSettings.delete(otherUserId)
  }
})

const setProvider = (id, enabled, authCookie = makeCookie(otherToken), origin = base) => fetch(base + "/api/admin/playback-providers", {
  method: "PUT", headers: { Cookie: authCookie, Origin: origin, "Content-Type": "application/json" },
  body: JSON.stringify({ id, enabled }),
})

test("hosted provider toggles use the guarded RPC and only verified admins can change them", async () => {
  hostedAnivexaEnabled = false
  hostedDisabledProviders = []
  const registry = async headers => (await (await fetch(base + "/api/store/providers", { headers })).json()).providers
  const initialProviders = await registry({ Cookie: cookie })
  assert.ok(!initialProviders.some(provider => provider.id === "anivexa"))
  assert.ok(!initialProviders.some(provider => provider.id === "hianime"))
  hostedDisabledProviders = initialProviders.map(provider => provider.id)
  try {
    const inheritedFallback = await registry({ Cookie: cookie })
    assert.deepEqual(inheritedFallback.filter(provider => provider.healthy).map(provider => provider.id), ["remote"])
  } finally {
    hostedDisabledProviders = []
  }
  assert.ok(calls.some(call => call.table === "playback_provider_settings" && call.method === "GET"
    && call.id === "eq.1" && call.select === "anivexa_enabled,disabled_providers"))
  const memberSettings = await fetch(base + "/settings", { headers: { Cookie: cookie } })
  assert.doesNotMatch(await memberSettings.text(), /Anivexa/)
  const adminSettingsOff = await fetch(base + "/settings", { headers: { Cookie: makeCookie(otherToken) } })
  const initialAdminHtml = await adminSettingsOff.text()
  assert.match(initialAdminHtml, /aria-label="Anivexa"/)
  assert.doesNotMatch(initialAdminHtml, /HiAnime|Open films|Wikimedia Commons|aria-label="(?:Open|Commons)"/i)
  assert.equal((await setProvider("hianime", true)).status, 400)
  assert.equal((await setProvider("anivexa", true, cookie)).status, 403)
  assert.equal((await setProvider("anivexa", true, makeCookie(otherToken), "https://outside.example")).status, 403)
  assert.ok(!(await registry({ Cookie: cookie })).some(provider => provider.id === "anivexa"))

  const enabled = await setProvider("anivexa", true)
  assert.equal(enabled.status, 200, await enabled.clone().text())
  assert.ok((await registry({ Cookie: cookie })).some(provider => provider.id === "anivexa"))
  const adminSettings = await fetch(base + "/settings", { headers: { Cookie: makeCookie(otherToken) } })
  assert.match(await adminSettings.text(), /aria-label="Anivexa"/)
  assert.ok(calls.some(call => call.playbackProviderSettingsRpc?.p_provider_id === "anivexa"
    && call.playbackProviderSettingsRpc?.p_enabled === true
    && Array.isArray(call.playbackProviderSettingsRpc?.p_eligible_ids)))
  const disabled = await setProvider("anivexa", false)
  assert.equal(disabled.status, 200, await disabled.clone().text())
  assert.ok(!(await registry({ Cookie: cookie })).some(provider => provider.id === "anivexa"))
  const disableRemote = await setProvider("remote", false)
  assert.equal(disableRemote.status, 200, await disableRemote.clone().text())
  const remoteSources = await fetch(base + "/api/store/sources?animeId=64340&episode=1", { headers: { Cookie: cookie } })
  assert.equal(remoteSources.status, 200)
  assert.ok((await remoteSources.json()).sources.every(source => source.provider !== "remote"))
  assert.equal((await setProvider("remote", true)).status, 200)
  const remaining = (await registry({ Cookie: cookie })).filter(provider => provider.healthy).map(provider => provider.id)
  assert.ok(remaining.includes("remote") && remaining.includes("consumet"))
  assert.ok(remaining.every(id => !["open", "commons"].includes(id)))
  try {
    const responses = await Promise.all(remaining.map(id => setProvider(id, false)))
    assert.deepEqual(responses.map(response => response.status).sort(), [...remaining.slice(1).map(() => 200), 409])
    assert.equal((await registry({ Cookie: cookie })).filter(provider => provider.healthy).length, 1)
  } finally {
    for (const id of remaining) assert.equal((await setProvider(id, true)).status, 200)
  }
})

test("hosted theme sync persists independently from playback settings", async () => {
  const themeUrl = base + "/api/store/theme"
  assert.equal((await fetch(themeUrl)).status, 401)
  const foreign = await fetch(themeUrl, {
    method: "PATCH", headers: { Cookie: cookie, Origin: "https://outside.example", "Content-Type": "application/json" },
    body: JSON.stringify({ theme: "dark" }),
  })
  assert.equal(foreign.status, 403)
  const invalid = await fetch(themeUrl, {
    method: "PATCH", headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ theme: "dark", extra: true }),
  })
  assert.equal(invalid.status, 400)
  const saveTheme = theme => fetch(themeUrl, {
    method: "PATCH", headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
  })
  const savedTheme = await saveTheme("dark")
  assert.equal(savedTheme.status, 200, await savedTheme.clone().text())
  assert.deepEqual(await savedTheme.json(), { theme: "dark" })
  assert.deepEqual(await (await fetch(themeUrl, { headers: { Cookie: cookie } })).json(), { theme: "dark" })

  const playback = await fetch(base + "/api/store/settings", { headers: { Cookie: cookie } })
  assert.equal(playback.status, 200)
  const beforePut = await playback.json()
  assert.equal(beforePut.theme, undefined)
  assert.equal(beforePut.quality, "1080p")
  assert.equal(beforePut.autoplay, true)
  const updated = await fetch(base + "/api/store/settings", {
    method: "PUT", headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ quality: "720p", speed: 1, subtitle: "off", autoplay: false, autoNext: true,
      provider: "remote", directory: "", autoSkip: false }),
  })
  assert.equal(updated.status, 200, await updated.clone().text())
  const afterPut = await updated.json()
  assert.equal(afterPut.theme, undefined)
  assert.equal(afterPut.quality, "720p")
  assert.equal(afterPut.autoplay, false)
  assert.deepEqual(await (await fetch(themeUrl, { headers: { Cookie: cookie } })).json(), { theme: "dark" })
})

test("hosted availability resolves cached MAL IDs and refreshes badges within five minutes", async () => {
  const response = await fetch(base + "/api/availability?ids=64340,2:2", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200)
  const { counts, expiresAt } = await response.json()
  assert.deepEqual(counts, { 64340: { sub: 11, dub: 2 }, 2: { sub: null, dub: null } })
  assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 5 * 60_000)
})

test("hosted playback merges AniKoto, Consumet, and compatible Anivexa sources", async () => {
  assert.equal((await setProvider("anivexa", true)).status, 200)
  const request = episode => fetch(base + `/api/store/sources?animeId=64340&episode=${episode}`, { headers: { Cookie: cookie } })
  const response = await request(1)
  assert.equal(response.status, 200)
  const { sources } = await response.json()
  assert.ok(sources.some(source => source.provider === "remote"))
  const consumet = sources.filter(source => source.provider === "consumet")
  assert.deepEqual(consumet.map(({ url, type }) => [url, type]), [
    ["https://media.example/fixture.m3u8", "hls"],
  ])
  const anivexa = sources.filter(source => /rean/i.test(source.label ?? "") || source.provider === "anivexa")
  assert.ok(anivexa.some(source => source.url === "https://media.anivexa.example/fixture.m3u8"), JSON.stringify(sources))
  assert.ok(anivexa.every(source => source.url !== "https://outside.example/restricted.m3u8"
    && source.url !== "https://media.anivexa.example/referer.m3u8"))
  const additionalEpisode = await request(7)
  assert.equal(additionalEpisode.status, 200)
  const episodeSevenSources = (await additionalEpisode.json()).sources
  assert.ok(episodeSevenSources.some(source => /rean/i.test(source.label ?? "") || source.provider === "anivexa"),
    "Anivexa catalog episode 7 should be available")
  const flixCloud = episodeSevenSources.find(source => source.url === "https://flixcloud.cc/e/ReAnime_7-abc?v=2")
  assert.deepEqual(flixCloud && [flixCloud.type, flixCloud.provider, flixCloud.audio], ["embed", "anivexa", "sub"])
  assert.ok(episodeSevenSources.some(source => source.url === "https://media.anivexa.example/episode-7.m3u8"),
    "compatible direct streams should remain available")
  assert.ok(episodeSevenSources.every(source => !["https://flixcloud.cc/e/bad?id=1", "https://flixcloud.cc/watch/wrong-path", "https://evil.example/e/foreign",
    "https://flixcloud.cc/e/inactive"].includes(source.url)), "invalid and inactive embeds must be omitted")
  const catalog = await fetch(base + "/api/store/episodes?animeId=64340", { headers: { Cookie: cookie } })
  assert.equal(catalog.status, 200)
  assert.ok((await catalog.json()).episodes.includes(7))
  assert.equal((await setProvider("anivexa", false)).status, 200)
})

test("the watch stream publishes a pending Consumet lookup and its playable source", async () => {
  const response = await fetch(base + "/api/store/watch?animeId=64340&episode=3&stream=1", {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(8000),
  })
  assert.equal(response.status, 200)
  const messages = (await response.text()).trim().split("\n").map(line => JSON.parse(line))
  assert.equal(messages[0].type, "initial")
  assert.deepEqual(messages[0].sources, [])
  assert.deepEqual(messages[0].providerLookups.find(lookup => lookup.id === "consumet"),
    { id: "consumet", label: "Consumet", status: "pending" })
  const completed = messages.at(-1)
  assert.equal(completed.status, "ready")
  assert.deepEqual(completed.sources.map(({ provider, url }) => [provider, url]), [
    ["consumet", "https://media.example/progressive.m3u8"],
  ])
  assert.ok(!completed.providerLookups.some(lookup => lookup.id === "consumet"))
  assert.ok(messages.every(message => !message.providerLookups.some(lookup => lookup.id === "official")))

  const blocked = await fetch(base + "/api/store/watch?animeId=64340&episode=2&stream=1", {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(8000),
  })
  assert.equal(blocked.status, 200)
  const unavailable = JSON.parse((await blocked.text()).trim().split("\n").at(-1))
  assert.ok(unavailable.sources.every(source => source.provider !== "consumet"))
  assert.ok(unavailable.providerLookups.some(lookup => lookup.id === "consumet" && lookup.status === "unavailable"))
})

test("the watch stream delivers early YouTube sources and ranks AniKoto first once available", async () => {
  const response = await fetch(base + "/api/store/watch?animeId=812349&episode=1&stream=1", {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(8000),
  })
  assert.equal(response.status, 200)
  const messages = (await response.text()).trim().split("\n").map(line => JSON.parse(line))
  const interim = messages.find(message => message.status === "pending" && message.sources.some(source => source.type === "youtube"))
  assert.equal(interim?.anikotoPending, true, "the stream should deliver YouTube while AniKoto is loading")
  assert.ok(interim.providerLookups.some(lookup => lookup.label === "AniKoto" && lookup.status === "pending"))
  const completed = messages.at(-1)
  assert.equal(completed.status, "ready")
  assert.equal(completed.anikotoPending, false)
  assert.ok(!completed.providerLookups.some(lookup => lookup.label === "AniKoto"))
  assert.ok(messages.every(message => !message.providerLookups.some(lookup => lookup.id === "official")))
  assert.equal(completed.sources[0]?.id, "anikoto-812349-1-sub")
  assert.ok(completed.sources.some(source => source.type === "youtube"))
})

test("YouTube publisher playlists expose only eligible official episodes", async () => {
  const headers = { Cookie: cookie }
  const response = await fetch(base + "/api/store/sources?animeId=812345&episode=1", { headers })
  assert.equal(response.status, 200, await response.clone().text())
  const { sources } = await response.json()
  assert.deepEqual(sources.filter(source => source.provider === "official").map(({ type, url }) => [type, url]),
    [["youtube", "https://www.youtube.com/watch?v=yt-valid001"]])
  const catalog = await fetch(base + "/api/store/episodes?animeId=812345", { headers })
  assert.equal(catalog.status, 200, await catalog.clone().text())
  assert.deepEqual((await catalog.json()).episodes, [1])
  const fallback = await fetch(base + "/api/store/sources?animeId=812346&episode=1", { headers })
  assert.equal(fallback.status, 200, await fallback.clone().text())
  assert.deepEqual((await fallback.json()).sources.filter(source => source.provider === "official").map(source => source.url),
    ["https://www.youtube.com/watch?v=yt-found001"])
})

test("deferred Anivexa sources are fetched separately from the initial watch bundle", async () => {
  assert.equal((await setProvider("anivexa", true)).status, 200)
  const start = output.length
  const response = await fetch(base + "/api/store/watch?animeId=64340&episode=1&deferAnivexa=1", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200, await response.clone().text())
  const watch = await response.json()
  assert.equal(watch.anivexaPending, true)
  assert.ok(watch.sources.some(source => source.provider === "remote"), "AniKoto should be available immediately")
  assert.ok(watch.sources.some(source => source.provider === "consumet"), "Consumet should be available immediately")
  assert.ok(watch.sources.every(source => source.provider !== "anivexa"), "deferred bundle must omit Anivexa sources")
  await delay(150)
  assert.doesNotMatch(output.slice(start), /ANIVEXA_FIXTURE_FETCH/,
    "initial watch bundle must not start Anivexa episode or stream requests")

  const exact = await fetch(base + "/api/store/sources?animeId=64340&episode=7&provider=anivexa", { headers: { Cookie: cookie } })
  assert.equal(exact.status, 200, await exact.clone().text())
  const anivexa = await exact.json()
  assert.deepEqual(anivexa.episodes, [1, 7])
  assert.ok(anivexa.sources.length > 0)
  assert.ok(anivexa.sources.every(source => source.provider === "anivexa"))
  const flixCloud = anivexa.sources.find(source => source.url === "https://flixcloud.cc/e/ReAnime_7-abc?v=2")
  assert.deepEqual(flixCloud && [flixCloud.type, flixCloud.audio], ["embed", "sub"])
  assert.ok(anivexa.sources.some(source => source.url === "https://media.anivexa.example/episode-7.m3u8"))
  assert.ok(anivexa.sources.every(source => !["https://flixcloud.cc/e/bad?id=1", "https://flixcloud.cc/watch/wrong-path",
    "https://evil.example/e/foreign", "https://flixcloud.cc/e/inactive"].includes(source.url)))
  const invalid = await fetch(base + "/api/store/sources?animeId=64340&episode=1&provider=unknown", { headers: { Cookie: cookie } })
  assert.equal(invalid.status, 400)
  assert.equal((await setProvider("anivexa", false)).status, 200)
  const disabledWatch = await fetch(base + "/api/store/watch?animeId=64340&episode=1&deferAnivexa=1", { headers: { Cookie: cookie } })
  assert.equal(disabledWatch.status, 200)
  assert.equal((await disabledWatch.json()).anivexaPending, false)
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
  const signInCheckpoint = calls.length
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
  assert.ok(!response.headers.getSetCookie().some(value => value.startsWith("theme=")))
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("afterlight-avatar=")))
  assert.ok(!calls.slice(signInCheckpoint).some(value => value.table === "settings"), "sign-in must not read account settings")
  const emailSignIn = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "MEMBER@example.test", password: "fixture-password", next: "/a/..//outside.example" }),
  })
  assert.equal(emailSignIn.status, 303)
  assert.equal(emailSignIn.headers.get("location"), base + "/")
})

test("admin invitations onboard a new account without granting a session before setup", async () => {
  const adminSettings = await fetch(base + "/settings", { headers: { Cookie: makeCookie(otherToken) } })
  assert.equal(adminSettings.status, 200)
  const adminSettingsHtml = await adminSettings.text()
  assert.match(adminSettingsHtml, /id="invitations"/)
  assert.match(adminSettingsHtml, /name="email"/)
  const memberSettings = await fetch(base + "/settings", { headers: { Cookie: cookie } })
  assert.equal(memberSettings.status, 200)
  assert.doesNotMatch(await memberSettings.text(), /id="invitations"|name="email"/)
  const forbidden = await fetch(base + "/auth/invitations", {
    method: "POST", redirect: "manual", headers: { Origin: base, Cookie: cookie },
    body: new URLSearchParams({ email: "new-member@example.test" }),
  })
  assert.equal(forbidden.status, 403)

  const sent = await fetch(base + "/auth/invitations", {
    method: "POST", redirect: "manual", headers: { Origin: base, Cookie: makeCookie(otherToken) },
    body: new URLSearchParams({ email: "New-Member@example.test" }),
  })
  const sentLocation = new URL(sent.headers.get("location"), base)
  assert.equal(sentLocation.pathname, "/settings")
  assert.equal(sentLocation.searchParams.get("invitationStatus"), "sent")
  assert.equal(sentLocation.hash, "#invitations")
  const sentSettings = await fetch(sentLocation, { headers: { Cookie: makeCookie(otherToken) } })
  assert.match(await sentSettings.text(), /Invitation sent\./)
  assert.equal(invitationMail.length, 1)
  const webhook = invitationMail[0]
  assert.equal(webhook.method, "POST")
  assert.equal(webhook.authorization, "Bearer fixture shared key")
  assert.match(webhook.contentType, /^application\/json\b/i)
  assert.equal(webhook.body.to, "new-member@example.test")
  assert.equal(typeof webhook.body.subject, "string")
  const mailText = webhook.body.text
  const temporaryPassword = /Temporary password: (AL1-[A-Za-z0-9_-]{32})/.exec(mailText)?.[1]
  assert.ok(temporaryPassword, "fixture email should include a temporary password")
  assert.match(mailText, /Sign-in email: new-member@example\.test/)
  assert.match(mailText, new RegExp(`Sign in here: ${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/sign-in`))
  assert.match(webhook.body.html, /<strong>Sign-in email<\/strong><br>new-member@example\.test/)
  assert.ok(webhook.body.html.includes(`${temporaryPassword}</code>`))
  assert.ok(webhook.body.html.includes(`href="${base}/sign-in"`))
  assert.match(webhook.body.html, /<strong>expires in 24 hours<\/strong>/)
  assert.doesNotMatch(JSON.stringify({ location: sent.headers.get("location"), body: await sent.clone().text() }), /fixture shared key/)

  inviteWebhookStatus = 200
  const unavailable = await fetch(base + "/auth/invitations", {
    method: "POST", redirect: "manual", headers: { Origin: base, Cookie: makeCookie(otherToken) },
    body: new URLSearchParams({ email: "second-member@example.test" }),
  })
  inviteWebhookStatus = 204
  const unavailableLocation = new URL(unavailable.headers.get("location"), base)
  assert.equal(unavailableLocation.pathname, "/settings")
  assert.equal(unavailableLocation.searchParams.get("invitationStatus"), "unavailable")
  assert.equal(unavailableLocation.hash, "#invitations")
  const unavailableSettings = await fetch(unavailableLocation, { headers: { Cookie: makeCookie(otherToken) } })
  assert.match(await unavailableSettings.text(), /Invitations are temporarily unavailable\./)
  assert.doesNotMatch(JSON.stringify({ location: unavailable.headers.get("location"), body: await unavailable.clone().text() }), /fixture shared key/)

  const signIn = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "new-member@example.test", password: temporaryPassword }),
  })
  assert.equal(signIn.headers.get("location"), base + "/onboarding")
  const setupCookie = signIn.headers.getSetCookie().find(value => value.startsWith("afterlight-onboarding="))
  assert.ok(setupCookie?.includes("HttpOnly"))
  assert.ok(!signIn.headers.getSetCookie().some(value => value.startsWith("sb-127-auth-token=")))
  const onboardingCookies = setupCookie.split(";", 1)[0]
  assert.equal((await fetch(base + "/api/profile", { headers: { Cookie: onboardingCookies } })).status, 401)
  const onboardingPage = await fetch(base + "/onboarding", { headers: { Cookie: onboardingCookies } })
  assert.equal(onboardingPage.status, 200)
  const onboardingHtml = await onboardingPage.text()
  const stepper = /<ol\b(?=[^>]*\bclass="[^"]*\bonboarding-stepper\b)[^>]*>([\s\S]*?)<\/ol>/i.exec(onboardingHtml)
  assert.ok(stepper, "onboarding should render its three-step indicator")
  const steps = [...stepper[1].matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)]
  assert.deepEqual(steps.map(([, , content]) => content.replace(/<[^>]+>/g, "").trim()), ["Account", "Avatar", "Password"])
  assert.ok(/\baria-current="step"/.test(steps[0][1]), "Account should be the initial active step")
  assert.ok(steps.slice(1).every(([, attributes]) => !/\baria-current=/.test(attributes)), "only the active step should have aria-current")
  const onboardingForm = [...onboardingHtml.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)]
    .filter(([, attributes]) => /\baction="\/auth\/onboarding"/.test(attributes) && /\bmethod="post"/i.test(attributes))
  assert.equal(onboardingForm.length, 1, "onboarding should use one native POST form")
  for (const step of ["account", "avatar", "password"]) {
    assert.match(onboardingForm[0][2], new RegExp(`<section\\b(?=[^>]*\\bid="onboarding-step-${step}")[^>]*>`, "i"),
      `the ${step} panel should remain inside the native form`)
  }
  assert.match(onboardingHtml, /<input\b(?=[^>]*\bvalue="new-member@example\.test")(?=[^>]*\breadonly\b)[^>]*>/i)
  const avatarRadios = [...onboardingHtml.matchAll(/<input\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter(tag => /\btype="radio"/i.test(tag) && /\bname="avatarId"/i.test(tag))
  assert.ok(avatarRadios.some(tag => /\bvalue=""/i.test(tag) && /\bchecked(?:\s|=|$)/i.test(tag)),
    "the empty avatar choice should be selected by default")
  assert.ok(avatarRadios.some(tag => /\bvalue="frieren"/i.test(tag)), "the avatar picker should use native radio inputs")
  assert.match(onboardingHtml, /src="\/avatars\/frieren\.webp"/)

  const permanentPassword = "Permanent-Fixture-15!"
  const finish = (confirmPassword, password = permanentPassword) => fetch(base + "/auth/onboarding", {
    method: "POST", redirect: "manual", headers: { Origin: base, Cookie: onboardingCookies },
    body: new URLSearchParams({ username: "new_member", avatarId: "frieren", password, confirmPassword }),
  })
  const mismatch = await finish("different-permanent-password")
  assert.equal(mismatch.headers.get("location"), base + "/onboarding?error=mismatch")
  assert.equal(invitedUsers.size, 0, "mismatched passwords must not create an account")
  assert.equal((await finish(temporaryPassword, temporaryPassword)).headers.get("location"), base + "/onboarding?error=same")

  const incompleteClasses = await finish("long-enough-password", "long-enough-password")
  assert.equal(incompleteClasses.headers.get("location"), base + "/onboarding?error=requirements")
  assert.equal(invitedUsers.size, 0, "passwords missing required character classes must not create an account")

  const completed = await finish(permanentPassword)
  assert.equal(completed.headers.get("location"), base + "/")
  const sessionCookie = completed.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token="))
  assert.ok(sessionCookie?.includes("HttpOnly"), "successful onboarding should establish a normal auth session")
  assert.ok(completed.headers.getSetCookie().some(value => value.startsWith("afterlight-onboarding=;") && /Max-Age=0/i.test(value)))
  const newAuthCookie = sessionCookie.split(";", 1)[0]
  const profile = await fetch(base + "/api/profile", { headers: { Cookie: newAuthCookie } })
  assert.equal(profile.status, 200)
  assert.equal((await profile.json()).profile.avatarId, "frieren")
  const replay = await fetch(base + "/auth/sign-in", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ identifier: "new-member@example.test", password: temporaryPassword }),
  })
  assert.match(replay.headers.get("location"), /error=credentials/)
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
  assert.ok(!completed.headers.getSetCookie().some(value => value.startsWith("theme=")))
  const sessionCookie = completed.headers.getSetCookie().find(value => value.startsWith("sb-127-auth-token=base64-"))?.split(";")[0]
  assert.ok(sessionCookie)
  const page = await fetch(completed.headers.get("location"), { headers: { Cookie: sessionCookie } })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /id="password"/)
  const permanentPassword = "Recovery-Fixture-15!"
  const setPassword = async (confirmPassword, origin = base, password = permanentPassword) => fetch(base + "/auth/account", {
    method: "POST", redirect: "manual", headers: { Cookie: sessionCookie, Origin: origin },
    body: new URLSearchParams({ intent: "password", recovery: "1", password, confirmPassword }),
  })
  assert.equal((await setPassword("new-fixture-password", "https://outside.example")).status, 403)
  assert.equal((await setPassword("short-password", base, "short-password")).headers.get("location"), base + "/profile?error=length&recovery=1#password")
  assert.equal((await setPassword("long-enough-password", base, "long-enough-password")).headers.get("location"), base + "/profile?error=requirements&recovery=1#password")
  assert.equal((await setPassword("different-password")).headers.get("location"), base + "/profile?error=mismatch&recovery=1#password")
  assert.equal((await setPassword(permanentPassword)).headers.get("location"), base + "/profile?saved=password#password")
  assert.deepEqual(calls.filter(value => value.updatedPassword), [{ updatedPassword: permanentPassword, userId }])
})

test("password recovery maps provider throttling and outages without sending or exposing recipient state", async () => {
  const request = email => fetch(base + "/auth/password-reset", {
    method: "POST", redirect: "manual", headers: { Origin: base },
    body: new URLSearchParams({ email, next: "/library?tab=saved" }),
  })
  const checkpoint = calls.length
  const locationParams = response => new URL(response.headers.get("location"), base).searchParams
  const cookieShape = response => response.headers.getSetCookie().map(value => ({
    name: value.split("=", 1)[0].replace(/-flow-[A-Za-z0-9_-]{8,64}-code-verifier$/, "-flow-<id>-code-verifier"),
    deleted: /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(value),
  })).sort((a, b) => a.name.localeCompare(b.name))
  try {
    recoveryFixture = { status: 429, body: { code: "over_request_rate_limit", message: "too many" } }
    const limited = await request("member@example.test")
    assert.equal(locationParams(limited).get("error"), "rate")
    assert.equal(locationParams(limited).get("next"), "/library?tab=saved")
    assert.equal(locationParams(limited).has("sent"), false)

    recoveryFixture = { status: 503, body: { message: "gateway unavailable" } }
    const unavailable = await request("member@example.test")
    assert.equal(locationParams(unavailable).get("error"), "unavailable")
    assert.equal(locationParams(unavailable).get("next"), "/library?tab=saved")
    assert.equal(locationParams(unavailable).has("sent"), false)

    for (const [status, body] of [
      [429, { code: "user_not_found", message: "unknown recipient" }],
      [429, { code: "over_email_send_rate_limit", message: "recipient cooldown" }],
      [500, { message: "internal error" }],
      [504, { message: "email delivery timeout" }],
    ]) {
      recoveryFixture = { status, body }
      const generic = await request(body.code === "user_not_found" ? "missing@example.test" : "member@example.test")
      assert.equal(locationParams(generic).get("sent"), "1")
      assert.equal(locationParams(generic).has("error"), false)
      assert.equal(locationParams(generic).get("next"), "/library?tab=saved")
      if (body.code === "over_email_send_rate_limit") {
        recoveryFixture = { status: 200, body: {} }
        const success = await request("member@example.test")
        assert.deepEqual(cookieShape(generic), cookieShape(success))
        assert.ok(cookieShape(generic).some(cookie => /-flows-code-verifier$/.test(cookie.name)))
        assert.ok(cookieShape(generic).some(cookie => /-flow-<id>-code-verifier$/.test(cookie.name)))
        assert.ok(cookieShape(generic).every(cookie => !cookie.deleted), "generic provider failures preserve active PKCE cookies")
        recoveryFixture = { status, body }
      }
    }
  } finally {
    recoveryFixture = { status: 200, body: {} }
  }
  assert.equal(calls.slice(checkpoint).filter(value => value.recovery).length, 7)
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

test("hosted Home watchlist scopes default and selected statuses to the signed-in account", async () => {
  const checkpoint = calls.length
  const response = await fetch(base + "/api/store/library/home-watchlist", { headers: { Cookie: makeCookie(otherToken) } })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { items: [] })
  const reads = calls.slice(checkpoint).filter(call => call.table === "library_entries")
  assert.equal(reads.length, 1)
  const [{ query }] = reads
  assert.equal(query.get("user_id"), `eq.${otherUserId}`)
  assert.equal(query.get("status"), "neq.completed")
  assert.equal(query.has("or"), false)
  assert.equal(query.get("order"), "updated_at.desc,anime_id.asc")
  assert.equal(query.get("limit"), "12")

  const filtered = await fetch(base + "/api/store/library/home-watchlist?status=completed&status=watching", {
    headers: { Cookie: makeCookie(otherToken) },
  })
  assert.equal(filtered.status, 200)
  assert.deepEqual(await filtered.json(), { items: [] })
  const filteredQuery = calls.slice(checkpoint).filter(call => call.table === "library_entries").at(-1).query
  assert.equal(filteredQuery.get("user_id"), `eq.${otherUserId}`)
  assert.equal(filteredQuery.get("status"), "in.(watching,completed)")
  assert.equal(filteredQuery.has("or"), false)
  assert.equal(filteredQuery.get("limit"), "12")
})

test("episode grids render known aired numbers without waiting for playback providers", async () => {
  const headers = { Cookie: cookie }
  const start = output.length
  const complete = await fetch(base + "/anime/104578", { headers })
  assert.equal(complete.status, 200)
  const details = await complete.text()
  assert.match(details, /href="\/watch\/104578\/1"/)
  assert.match(details, /href="\/watch\/104578\/10"/)
  assert.doesNotMatch(details, /href="\/watch\/104578\/11"/)
  assert.match(details, /Source unconfirmed/)
  assert.ok(calls.some(call => call.summaryMalIds === "in.(38524)"), "the AniList entry must look up counts by its MAL ID")

  const watch = await fetch(base + "/watch/104578/1", { headers })
  assert.equal(watch.status, 200)
  const watchHtml = await watch.text()
  assert.match(watchHtml, /aria-label="Episode 10"[^>]*aria-description="Playback source unconfirmed"/)
  assert.doesNotMatch(watchHtml, /aria-label="Episode 11"/)

  const airing = await fetch(base + "/anime/812347", { headers })
  assert.equal(airing.status, 200)
  const airingHtml = await airing.text()
  assert.match(airingHtml, /href="\/watch\/812347\/3"/)
  assert.doesNotMatch(airingHtml, /href="\/watch\/812347\/4"/)
  const upcoming = await fetch(base + "/anime/812348", { headers })
  assert.equal(upcoming.status, 200)
  assert.doesNotMatch(await upcoming.text(), /href="\/watch\/812348\/\d+"/)
  assert.doesNotMatch(output.slice(start), /(?:YOUTUBE|ANIVEXA)_FIXTURE_FETCH/)
})

test("hosted anime details use cached episode artwork and claim title-only previews", async () => {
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
  const claimed = () => calls.some(call => call.previewTitleClaim?.p_mal_id === 64340
    && call.authorization === "Bearer fixture-service-key")
  for (let attempt = 0; attempt < 50 && !claimed(); attempt++) await delay(20)
  assert.ok(claimed())
})

test("hosted started progress writes are scoped to the verified account", async () => {
  const anime = { id: 812349, malId: null, title: "Hosted Progress Fixture", image: "https://images.example/hosted-fixture.jpg",
    episodes: 1, year: null, genres: [], synopsis: "A progress fixture.", rating: null }
  const response = await fetch(base + "/api/store/progress", {
    method: "PUT", headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ anime, episode: 1, started: true }),
  })
  assert.equal(response.status, 200, await response.clone().text())
  const writes = calls.filter(call => call.table === "progress" && ["POST", "PATCH"].includes(call.method))
  assert.ok(writes.some(call => call.method === "POST" && call.body?.user_id === userId
    && call.body?.position === 0 && call.body?.duration === 0 && call.body?.episode === 1))
  assert.ok(writes.some(call => call.method === "PATCH" && call.filter === `eq.${userId}`
    && call.animeFilter === "eq.812349" && call.episodeFilter === "eq.1"))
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
  assert.match(profilePage, /<input\b(?=[^>]*\btype="radio")(?=[^>]*\bname="avatar")/i)
  assert.match(profilePage, /<img[^>]+src="\/avatars\/hitagi\.webp"/)
  const header = profilePage.match(/<header class="site-header">([\s\S]*?)<\/header>/)?.[1] ?? ""
  assert.match(header, /<button\b(?=[^>]*aria-label="Profile")(?=[^>]*aria-expanded="false")/)
  assert.match(header, /<a\b[^>]*href="\/profile"[^>]*>[\s\S]*?Profile Settings<\/a>/)
  assert.match(header, /<form\b(?=[^>]*action="\/auth\/sign-out")(?=[^>]*method="post")[^>]*>[\s\S]*?Sign Out<\/button><\/form>/i)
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
  assert.ok(signOut.headers.getSetCookie().some(value => value.startsWith("sb-127-auth-token=;")), "sign-out must clear the session cookie")
  assert.ok(!signOut.headers.getSetCookie().some(value => value.startsWith("theme=")))
  const signedOutProfile = await fetch(base + "/profile", { redirect: "manual" })
  assert.equal(signedOutProfile.status, 307)
  assert.match(signedOutProfile.headers.get("location"), /^\/sign-in\?next=%2Fprofile$/)
})

test("a stale signed JWT returns the profile to sign-in and clears the stale auth cookie", async () => {
  const staleCookie = makeCookie(staleToken)
  const profile = await fetch(base + "/profile", { headers: { Cookie: staleCookie }, redirect: "manual" })
  const signInPath = "/sign-in?next=%2Fprofile"
  if (profile.status === 200) {
    // Next.js can send a server component redirect in the already-streaming page.
    assert.match(await profile.text(), /http-equiv="refresh"[^>]+url=\/sign-in\?next=%2Fprofile/)
  } else {
    assert.equal(profile.status, 307)
    assert.equal(profile.headers.get("location"), signInPath)
  }

  const signIn = await fetch(base + signInPath, {
    headers: { Cookie: staleCookie }, redirect: "manual",
  })
  assert.equal(signIn.status, 200)
  assert.match(await signIn.text(), /Welcome back/)
  const cleared = signIn.headers.getSetCookie()
  assert.ok(cleared.some(value => value.startsWith("sb-127-auth-token=;")
    && /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(value)), "stale session cookie must be deleted")
})
