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
const hostedSettings = new Map([[userId, { theme: "light", quality: "1080p", autoplay: true }]])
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
        anime_id: 64340, mal_id: 64340, series_id: "64340", episodes_json: [{ number: 1, sub: "https://megaplay.buzz/stream/s-2/64340/sub" }],
        checked_at: Date.now(),
      }]))
      if (pathname === "/rest/v1/anikoto_summary_snapshot") {
        calls.push({ summaryMalIds: url.searchParams.get("mal_id") })
        return response.end('[{"mal_id":64340,"sub_count":11,"dub_count":2}]')
      }
      if (pathname === "/rest/v1/anikoto_verified_counts") return response.end("[]")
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
      if (url.origin === "https://consumet.example" && url.pathname === "/anime/fixture/watch/fixture-episode") {
        return Response.json({ sources: [
          { url: "https://media.example/fixture.m3u8", isM3U8: true },
          { url: "https://outside.example/fixture.mp4" },
        ] });
      }
      if (url.origin === "https://consumet.example" && url.pathname === "/anime/fixture/watch/progressive-episode") {
        await new Promise(resolve => setTimeout(resolve, 850));
        return Response.json({ sources: [{ url: "https://media.example/progressive.m3u8", isM3U8: true }] });
      }
      if (url.origin === "https://hianime-wrapper.example" && url.pathname === "/api/v2/hianime/episode/sources") {
        const episodeId = url.searchParams.get("animeEpisodeId");
        if (episodeId === "fixture-title?ep=3") await new Promise(resolve => setTimeout(resolve, 2200));
        return Response.json({ success: true, data: {
          anilistID: 64340,
          headers: episodeId === "fixture-title?ep=2" ? { Referer: "https://private.example" } : {},
          sources: [{ url: "https://media.example/fixture.mp4" }],
        } });
      }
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
        if (id === "PLfixture123") return Response.json({ items: [{ id, snippet: { channelId, title: "Fixture Anime" } }] });
        const items = url.searchParams.get("channelId") === channelId ? [
          { id: "PLotherSeason123", snippet: { channelId, title: "Fixture Separate Season 2 - Ani-One Philippines" } },
          { id: "PLmatchedSeason123", snippet: { channelId, title: "Fixture Separate - Ani-One Philippines" } },
        ] : [];
        return Response.json({ items });
      }
      if (url.hostname === "www.googleapis.com" && url.pathname === "/youtube/v3/playlistItems") {
        const id = url.searchParams.get("playlistId");
        const ids = id === "PLfixture123" ? ["yt-valid001", "yt-blocked1", "yt-clip0001", "yt-other001", "yt-region01", "yt-noembed1"]
          : id === "PLmatchedSeason123" ? ["yt-found001"] : ["yt-wrong001"];
        return Response.json({ items: ids.map(videoId => ({
          snippet: { resourceId: { videoId } }, contentDetails: { videoId },
        })) });
      }
      if (url.hostname === "www.googleapis.com" && url.pathname === "/youtube/v3/videos") {
        const entries = {
          "yt-valid001": { title: "Fixture Anime Episode 1" },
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
        externalLinks: id === 812345 ? [{ type: "STREAMING", url: "https://www.youtube.com/playlist?list=PLfixture123" }] : [],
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
      AFTERLIGHT_CONSUMET_ORIGIN: "https://consumet.example",
      AFTERLIGHT_CONSUMET_CATALOG: "fixture",
      AFTERLIGHT_CONSUMET_EPISODES: '{"64340":{"1":"fixture-episode","3":"progressive-episode"}}',
      AFTERLIGHT_HIANIME_ORIGIN: "https://hianime-wrapper.example",
      AFTERLIGHT_HIANIME_EPISODES: '{"64340":{"1":"fixture-title?ep=1","2":"fixture-title?ep=2","3":"fixture-title?ep=3"}}',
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

test("hosted availability resolves cached MAL IDs and expires at the Manila sync boundary", async () => {
  const response = await fetch(base + "/api/availability?ids=64340,2:2", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200)
  const { counts, expiresAt } = await response.json()
  assert.deepEqual(counts, { 64340: { sub: 11, dub: 2 }, 2: { sub: null, dub: null } })
  assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 86_400_000)
  assert.equal(expiresAt % 86_400_000, 19 * 3_600_000)
})

test("hosted playback merges AniKoto and compatible wrapper sources", async () => {
  const request = episode => fetch(base + `/api/store/sources?animeId=64340&episode=${episode}`, { headers: { Cookie: cookie } })
  const response = await request(1)
  assert.equal(response.status, 200)
  const { sources } = await response.json()
  assert.ok(sources.some(source => source.provider === "remote"))
  const wrapperSources = sources.filter(source => ["consumet", "hianime"].includes(source.provider))
  assert.deepEqual(wrapperSources.map(({ provider, url, type }) => [provider, url, type]), [
    ["consumet", "https://media.example/fixture.m3u8", "hls"],
    ["hianime", "https://media.example/fixture.mp4", "mp4"],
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
  const blocked = await request(2)
  assert.equal(blocked.status, 200)
  assert.ok(!(await blocked.json()).sources.some(source => source.provider === "hianime"))
})

test("the watch stream publishes a ready source while another provider is pending", async () => {
  const response = await fetch(base + "/api/store/watch?animeId=64340&episode=3&stream=1", {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(8000),
  })
  assert.equal(response.status, 200)
  const messages = (await response.text()).trim().split("\n").map(line => JSON.parse(line))
  assert.equal(messages[0].type, "initial")
  assert.deepEqual(messages[0].sources, [])
  const interim = messages.find(message => message.type === "sources" && message.status === "pending")
  assert.deepEqual(interim?.sources.map(source => source.provider), ["consumet"])
  assert.equal(messages.at(-1).status, "ready")
  assert.deepEqual(messages.at(-1).sources.map(source => source.provider), ["consumet", "hianime"])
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
  const start = output.length
  const response = await fetch(base + "/api/store/watch?animeId=64340&episode=1&deferAnivexa=1", { headers: { Cookie: cookie } })
  assert.equal(response.status, 200, await response.clone().text())
  const watch = await response.json()
  assert.equal(watch.anivexaPending, true)
  assert.ok(watch.sources.some(source => source.provider === "remote"), "AniKoto should be available immediately")
  assert.ok(watch.sources.some(source => source.provider === "consumet" || source.provider === "hianime"),
    "wrapper sources should be available immediately")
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
  assert.ok(!signOut.headers.getSetCookie().some(value => value.startsWith("theme=")))
})
