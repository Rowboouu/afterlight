import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { once } from "node:events"
import { DatabaseSync } from "node:sqlite"
import { setTimeout as delay } from "node:timers/promises"
import { after, before, test } from "node:test"

let app
let base
let scratch
let upstreamLog
let scheduleLog
let fixture
let testEnv
let output = ""

async function portForTest() {
  const socket = net.createServer()
  socket.listen(0, "127.0.0.1")
  await once(socket, "listening")
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  return port
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "afterlight-test-"))
  upstreamLog = join(scratch, "upstream.log")
  scheduleLog = join(scratch, "schedule.log")
  await writeFile(upstreamLog, "", "utf8")
  await writeFile(scheduleLog, "", "utf8")
  const { config } = JSON.parse(await readFile(".next/required-server-files.json", "utf8"))
  // Keep the shared schedule cache in the fixture process and off the build's disk cache.
  config.experimental.isrFlushToDisk = false
  const env = {
    ...process.env,
    AFTERLIGHT_MODE: "local",
    ANIKOTO_API_SECRET: "a".repeat(64),
    AFTERLIGHT_ANIVEXA_ORIGIN: "https://anivexa.example",
    AFTERLIGHT_ANIVEXA_MEDIA_HOSTS: "flixcloud.cc",
    AFTERLIGHT_CONSUMET_ORIGIN: "",
    AFTERLIGHT_YOUTUBE_API_KEY: "",
    VERCEL: "0",
    ANIME_DB_PATH: join(scratch, "test.sqlite"),
    AFTERLIGHT_TEST_UPSTREAM_LOG: upstreamLog,
    AFTERLIGHT_TEST_SCHEDULE_LOG: scheduleLog,
    AFTERLIGHT_TEST_STREAM_RELEASE: join(scratch, "stream-release"),
    AFTERLIGHT_TEST_RECENT_RELEASE: join(scratch, "recent-release"),
    NEXT_TELEMETRY_DISABLED: "1",
    __NEXT_PRIVATE_STANDALONE_CONFIG: JSON.stringify(config),
  }
  testEnv = env
  const init = spawnSync(process.execPath, ["scripts/db-init.mjs"], { env, encoding: "utf8" })
  assert.equal(init.status, 0, init.stderr)
  const db = new DatabaseSync(env.ANIME_DB_PATH)
  try {
    const now = Date.now()
    db.prepare("INSERT INTO anikoto_verified_counts VALUES (?, ?, ?, ?)").run(703, 0, 1, now)
    db.prepare("INSERT INTO anikoto_cache VALUES (?, ?, ?, ?, ?, ?)").run(708, 708, "708", JSON.stringify([
      { number: 8, sub: "https://megaplay.buzz/stream/s-2/708/sub" },
    ]), now, now)
  } finally {
    db.close()
  }
  const port = await portForTest()
  base = `http://127.0.0.1:${port}`
  fixture = join(scratch, "upstream-fixtures.mjs")
  await writeFile(fixture, `
import { appendFileSync, existsSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
const originalFetch = globalThis.fetch
const series = (malId, streamId) => ({ data: { anime: { mal_id: malId }, episodes: [
  { number: 1, embed_url: { sub: "https://megaplay.buzz/stream/s-2/" + streamId + "/sub", dub: "https://megaplay.buzz/stream/s-2/" + streamId + "/dub" } },
  { number: 1, embed_url: { sub: "https://megaplay.buzz/stream/s-2/" + streamId + "/sub" } },
] } })
globalThis.fetch = async (input, init) => {
  const url = String(input)
  if (url === "https://anikotoapi-rw.vercel.app/api/top-ten") {
    const authorization = new Headers(init?.headers).get("authorization")
    if (authorization !== "Bearer " + process.env.ANIKOTO_API_SECRET) {
      return Response.json({ success: false }, { status: 401 })
    }
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "top-ten\\n")
    const entry = (slug, rank, name) => ({ slug, rank, name, poster: "https://images.example/" + slug + ".jpg", sub: 12, dub: 8, type: "TV" })
    return Response.json({ success: true, results: {
      today: [entry("cowboy-bebop", 1, "Cowboy Bebop"), entry("outside-catalog", 2, "Outside Catalog")],
      week: [entry("cowboy-bebop", 1, "Cowboy Bebop")],
      month: [entry("cowboy-bebop", 1, "Cowboy Bebop")],
    } })
  }
  if (url.startsWith("https://anikotoapi.site/recent-anime?")) {
    const page = Number(new URL(url).searchParams.get("page"))
    if (process.argv[1].includes("next")) {
      appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "recent:" + page + "\\n")
      return Response.json({ ok: true, pagination: { page, per_page: 100, total: 1, total_pages: 1 },
        data: [{ id: 1001, mal_id: 2, is_sub: 1, is_dub: 0 }] })
    }
      appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "summary:" + page + "\\n")
    const data = page === 1 ? [
      { id: 1000, mal_id: "1", is_sub: 1, is_dub: process.env.AFTERLIGHT_TEST_CHANGED_SUMMARY === "1" ? 3 : 0 },
      { id: 1001, mal_id: 2, is_sub: 0, is_dub: 0 },
      ...Array.from({ length: 98 }, (_, i) => ({ id: 1002 + i, mal_id: null, is_sub: 0 })),
    ] : [{ id: 1100, mal_id: 91000, is_sub: 7, is_dub: null }]
    return Response.json({ ok: true, pagination: { page, per_page: 100, total: 101, total_pages: 2 },
      data: page === 2 && process.env.AFTERLIGHT_TEST_BAD_SUMMARY === "1" ? [] : data })
  }
  if (url === "https://graphql.anilist.co") {
    const body = JSON.parse(init.body)
    const media = { id: 1, idMal: 1, title: { english: "Cowboy Bebop", romaji: "Cowboy Bebop", native: "カウボーイビバップ" },
      coverImage: {}, genres: ["Action", "Sci-Fi"], episodes: 26, seasonYear: 1998, format: "TV", status: "FINISHED",
      startDate: { year: 1998 }, studios: { nodes: [] }, characters: { edges: [] }, relations: { nodes: [] }, recommendations: { nodes: [] },
      externalLinks: [
        { type: "STREAMING", url: "https://www.crunchyroll.com/series/FIXTURE/cowboy-bebop?tracking=1" },
        { type: "STREAMING", url: "https://www.netflix.com/title/123", isDisabled: true },
        { type: "INFO", url: "https://www.hulu.com/series/info-only" },
        { type: "STREAMING", url: "https://www.crunchyroll.com@untrusted.example/title" },
      ],
    }
    if (body.query.includes("airingSchedules(")) {
      const { from, to } = body.variables
      const scheduled = (id, name, episode, airingAt, extra = {}) => ({
        episode, airingAt, media: { ...media, id, idMal: 1, title: { english: name }, type: "ANIME", isAdult: false, ...extra },
      })
      const page = body.variables.page
      appendFileSync(process.env.AFTERLIGHT_TEST_SCHEDULE_LOG, JSON.stringify({ page, from, to }) + "\\n")
      const matches = Array.from({ length: 25 }, (_, index) =>
        scheduled(710 + index, "Available Fixture " + (index + 1), 1, to - 1200 - index))
      const schedules = page === 1 ? [
        scheduled(701, "Fallback Fixture Series", 2, to - 100),
        scheduled(702, "Unavailable Fixture Series", 1, to - 200, { idMal: 2 }),
        scheduled(703, "Above Count Fixture Series", 2, to - 300, { idMal: 703 }),
        scheduled(704, "Future Fixture Series", 1, to + 3600),
        scheduled(705, "Adult Fixture Series", 1, to - 400, { isAdult: true }),
        scheduled(706, "Manga Fixture Series", 1, to - 500, { type: "MANGA" }),
        scheduled(707, "Old Fixture Series", 1, from - 3600),
        scheduled(701, "Fallback Fixture Series", 1, to - 600),
        scheduled(708, "Sparse Fixture Series", 1, to - 620, { idMal: 708 }),
        scheduled(708, "Sparse Fixture Series", 8, to - 640, { idMal: 708 }),
        ...matches.slice(0, 6),
      ] : matches.slice(6 + (page - 2) * 7, 6 + (page - 1) * 7)
      return Response.json({ data: { Page: { airingSchedules: schedules, pageInfo: {
        hasNextPage: page < 4,
        // AniList's totals can be stale; the API must derive Discover pagination from hasNextPage.
        lastPage: 1,
        total: 1,
      } } } })
    }
    if (body.query.includes("Page(page:$page")) {
      const { q, page } = body.variables
      const hasNextPage = q === "Paged Fixture" && page === 1
      return Response.json({ data: { Page: { media: [media], pageInfo: { hasNextPage, lastPage: 500 } } } })
    }
    if (body.query.includes("trending: Page")) {
      return Response.json({ data: { trending: { media: [media] }, popular: { media: [] }, airing: { media: [] }, upcoming: { media: [] }, top: { media: [] } } })
    }
    if (body.variables?.id === 812350) return Response.json({ data: { Media: {
      ...media, id: 812350, idMal: 812350, title: { english: "Slow source fixture" }, externalLinks: [],
    } } })
    if (body.variables?.id === 212888) return Response.json({ data: { Media: {
      ...media, id: 212888, idMal: 64340, title: { english: "Overgeared" }, externalLinks: [],
    } } })
    return Response.json({ data: { Media: media } })
  }
  if (url === "https://api.jikan.moe/v4/anime/1/videos/episodes?page=1") {
    return Response.json({ data: [
      { mal_id: 7001, episode: "Episode 1", title: "Asteroid Blues", images: { jpg: { image_url: "https://cdn.myanimelist.net/images/episode/bebop-1.jpg" } } },
      { mal_id: 9, episode: "Episode 9", title: "Another Episode" },
      { mal_id: 11, episode: "Episode 11", images: { jpg: { image_url: "https://cdn.myanimelist.net/images/episode/bebop-11.jpg" } } },
    ], pagination: { last_visible_page: 1 } })
  }
  if (url === "https://api.ani.zip/mappings?mal_id=1") {
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "anizip:1\\n")
    return Response.json({ mappings: { mal_id: 1 }, episodes: {
      "1": { episode: "1", image: "https://artworks.thetvdb.com/banners/episodes/1/anizip-1.jpg" },
      "9": { episode: "9", image: "https://artworks.thetvdb.com/banners/v4/episode/9/screencap/bebop-9.jpg" },
      "10": { episode: "10", image: "https://artworks.thetvdb.com/banners/episodes/1/metadata-only-10.jpg" },
      "11": { episode: "11", image: "https://untrusted.example/banners/episodes/1/unsafe-11.jpg" },
    } })
  }
  if (url.startsWith("https://anikototvapi.vercel.app/api/search?keyword=")) {
    if (new URL(url).searchParams.get("keyword") === "Slow source fixture") {
      while (!existsSync(process.env.AFTERLIGHT_TEST_STREAM_RELEASE)) await wait(20, undefined, { signal: init.signal })
      return Response.json({ results: { data: [] } })
    }
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "search\\n")
    return Response.json({ results: { data: [
      { animeId: "1570", title: "Cowboy Bebop", japaneseTitle: "カウボーイビバップ" },
      { animeId: "1571", title: "Cowboy Bebop", japaneseTitle: "カウボーイビバップ" },
    ] } })
  }
  if (url === "https://anikotoapi.site/series/1570") {
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "wrong-series\\n")
    return Response.json(series(2, 111))
  }
  if (url === "https://anikotoapi.site/series/1571") {
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "series\\n")
    return Response.json(series(1, 222))
  }
  if (url === "https://anikotoapi.site/series/1001") {
    appendFileSync(process.env.AFTERLIGHT_TEST_UPSTREAM_LOG, "recent-series\\n")
    while (!existsSync(process.env.AFTERLIGHT_TEST_RECENT_RELEASE)) await wait(20, undefined, { signal: init.signal })
    return Response.json(series(2, 333))
  }
  return originalFetch(input, init)
}
`, "utf8")
  const seeded = syncAnikoto()
  assert.equal(seeded.status, 0, seeded.stderr)
  assert.equal(await readFile(upstreamLog, "utf8"), "summary:1\nsummary:2\n")
  app = spawn(process.execPath, ["--import", pathToFileURL(fixture).href, "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], { env })
  app.stdout.on("data", data => { output += data })
  app.stderr.on("data", data => { output += data })
  for (let attempt = 0; attempt < 80 && app.exitCode === null; attempt++) {
    try {
      if ((await fetch(base + "/api/store/settings")).ok) return
    } catch {
      // The listener may still be starting.
    }
    await delay(125)
  }
  assert.fail(`Production server did not start. Run pnpm run build first.\n${output}`)
})

after(async () => {
  if (app && app.exitCode === null && app.signalCode === null) {
    const stopped = once(app, "exit")
    app.kill()
    await stopped
  }
  if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
})

function req(path, options) {
  // Synchronous sync fixtures can pause this process past the server's idle timeout.
  const headers = new Headers(options?.headers)
  headers.set("Connection", "close")
  return fetch(base + path, { ...options, headers })
}

test("production route traces exclude private local runtime data", async () => {
  for (const route of ["store/[...action]", "media/[id]"]) {
    const { files } = JSON.parse(await readFile(`.next/server/app/api/${route}/route.js.nft.json`, "utf8"))
    assert.ok(files.every(file => !/(?:^|\/)data\/anime\.sqlite(?:$|-)|(?:^|\/)\.env(?:$|\.)/.test(file)))
  }
})

function syncAnikoto(extraEnv = {}, args = []) {
  return spawnSync(process.execPath, ["--import", pathToFileURL(fixture).href, "scripts/sync-anikoto.mjs", ...args], {
    env: { ...testEnv, ...extraEnv }, encoding: "utf8",
  })
}

function mutate(path, method, payload, origin = base) {
  return req(`/api/store/${path}`, {
    method,
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  })
}

test("retired bundled film ids are absent from catalog, detail, and playback", async () => {
  for (const id of [-1, -2, -3]) {
    assert.equal((await req(`/api/catalog/${id}`)).status, 404)
    for (const path of [`/anime/${id}`, `/watch/${id}/1`]) {
      const response = await req(path)
      if (response.status !== 404) {
        assert.equal(response.status, 200)
        assert.match(await response.text(), /This page could not be found|NEXT_HTTP_ERROR_FALLBACK;404/)
      }
    }
    assert.deepEqual(await (await req(`/api/store/episodes?animeId=${id}`)).json(), { episodes: [] })
    assert.deepEqual(await (await req(`/api/store/sources?animeId=${id}&episode=1`)).json(), { sources: [] })
  }
  const invalid = await req("/api/catalog/search?page=-1")
  assert.equal(invalid.status, 400)
})

test("provider registry omits retired providers and episode sources are capped at five", async () => {
  const providers = await (await req("/api/store/providers")).json()
  assert.ok(providers.providers.some(provider => provider.id === "remote"))
  assert.ok(providers.providers.some(provider => provider.id === "official"))
  assert.ok(providers.providers.some(provider => provider.id === "local"))
  assert.ok(providers.providers.every(provider => !["commons", "open"].includes(provider.id)))
  const disabled = await req("/api/store/sources?animeId=101922&episode=1&provider=anivexa")
  assert.deepEqual(await disabled.json(), { sources: [], episodes: [] })

  const animeId = 987654321
  const added = []
  for (let index = 0; index < 6; index++) {
    const source = {
      animeId,
      episode: 1,
      label: `Limit test ${index}`,
      type: "mp4",
      url: `https://media.example/limit-test-${index}.mp4`,
    }
    const response = await mutate("providers", "PUT", source)
    assert.ok(response.ok, await response.clone().text())
    added.push(source.url)
  }
  try {
    const response = await req(`/api/store/sources?animeId=${animeId}&episode=1`)
    const data = await response.json()
    assert.equal(data.sources.length, 5)
  } finally {
    for (const url of added) {
      const configured = await (await req("/api/store/providers")).json()
      const item = configured.sources.find(source => source.url === url)
      if (item) await mutate(`providers?id=${encodeURIComponent(item.id)}`, "DELETE")
    }
  }
})

test("local playback providers can be toggled by id and at least one configured provider stays enabled", async () => {
  const providers = async () => (await (await req("/api/store/providers")).json()).providers
  assert.ok(!(await providers()).some(provider => provider.id === "anivexa"))
  const deferredOff = await req("/api/store/sources?animeId=64340&episode=1&provider=anivexa")
  assert.deepEqual(await deferredOff.json(), { sources: [], episodes: [] })

  const update = (payload, origin = base) => req("/api/admin/playback-providers", {
    method: "PUT", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  })
  assert.equal((await update({ anivexaEnabled: true }, "https://outside.example")).status, 403)
  assert.ok(!(await providers()).some(provider => provider.id === "anivexa"))
  const enabled = await update({ id: "anivexa", enabled: true })
  assert.equal(enabled.status, 200, await enabled.clone().text())
  assert.deepEqual(Object.keys(await enabled.json()).sort(), ["providers"])
  assert.ok((await providers()).some(provider => provider.id === "anivexa"))
  const disabled = await update({ id: "anivexa", enabled: false })
  assert.equal(disabled.status, 200, await disabled.clone().text())
  assert.ok(!(await providers()).some(provider => provider.id === "anivexa"))
  assert.deepEqual(await (await req("/api/store/sources?animeId=64340&episode=1&provider=anivexa")).json(), { sources: [], episodes: [] })

  const active = (await providers()).filter(item => item.healthy)
  assert.ok(active.length > 1)
  try {
    for (const provider of active.slice(0, -1)) {
      const response = await update({ id: provider.id, enabled: false })
      assert.equal(response.status, 200, await response.clone().text())
    }
    const last = await update({ id: active.at(-1).id, enabled: false })
    assert.equal(last.status, 409, `${active.at(-1).id} was the last configured enabled provider`)
    assert.deepEqual((await providers()).filter(item => item.healthy).map(item => item.id), [active.at(-1).id])
  } finally {
    for (const provider of active) assert.equal((await update({ id: provider.id, enabled: true })).status, 200)
  }
})

test("official episode sources include the licensed YouTube episode", async () => {
  const episodes = await req("/api/store/episodes?animeId=1604")
  assert.ok((await episodes.json()).episodes.includes(1))
  const response = await req("/api/store/sources?animeId=1604&episode=1")
  const data = await response.json()
  assert.ok(data.sources.some(source => source.type === "youtube"
    && source.provider === "official"
    && source.url === "https://www.youtube.com/watch?v=3wZaEo85M_g"
    && source.label === "Muse Philippines"))
  for (const [animeId, episode, videoId] of [[196012, 3, "VCILBZP47eQ"], [1_000_033_012, 1, "ZHOh5LddxUs"]]) {
    const added = await req(`/api/store/sources?animeId=${animeId}&episode=${episode}`)
    assert.ok((await added.json()).sources.some(source => source.provider === "official"
      && source.type === "youtube" && source.url === `https://www.youtube.com/watch?v=${videoId}`))
  }
})

test("the watch page only exposes eligible publisher links separately from playback sources", async () => {
  const response = await req("/watch/1/1")
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /Watch on publisher sites/)
  assert.match(html, /href="https:\/\/www\.crunchyroll\.com\/series\/FIXTURE\/cowboy-bebop"/)
  assert.doesNotMatch(html, /tracking=1|netflix\.com\/title\/123|hulu\.com\/series\/info-only|untrusted\.example\/title/)
})

test("Overgeared exposes Crunchyroll as an external publisher link only", async () => {
  for (const id of [212888, 1_000_064_340]) {
    const response = await req(`/api/store/sources?animeId=${id}&episode=1`)
    assert.equal(response.status, 200)
    const { sources } = await response.json()
    assert.ok(!sources.some(source => source.label === "Crunchyroll"))
  }
  const episode = await req("/watch/212888/1")
  assert.equal(episode.status, 200)
  const html = await episode.text()
  assert.match(html, /Watch on publisher sites/)
  assert.match(html, /href="https:\/\/www\.crunchyroll\.com\/series\/GT00384004\/overgeared"[^>]*>Crunchyroll<\/a>/)
  assert.doesNotMatch(html, /crunchyroll\.com\/watch\/|5LM0iTQrnP4/)
})

test("automatic Anikoto lookup uses title search then confirms exact MAL ID before returning embeds", async () => {
  const arbitrary = await req("/api/store/episodes?animeId=987654320")
  assert.equal(arbitrary.status, 200)
  assert.deepEqual((await arbitrary.json()).episodes, [])

  const searchResponse = await req("/api/catalog/search?q=Cowboy%20Bebop")
  assert.equal(searchResponse.status, 200)
  const result = (await searchResponse.json()).items.find(item => item.malId === 1)
  assert.ok(result)
  const detailResponse = await req(`/api/catalog/${result.id}`)
  assert.equal(detailResponse.status, 200)
  const detail = await detailResponse.json()
  assert.equal(detail.malId, 1)
  assert.equal(detail.episodes, 26)
  const summary = await req("/api/availability?ids=1:1")
  assert.deepEqual((await summary.json()).counts, { 1: { sub: 1, dub: 0 } })

  const page = await req(`/anime/${detail.id}`)
  assert.equal(page.status, 200)
  const detailHtml = await page.text()
  assert.ok(detailHtml.includes(`href="/watch/${detail.id}/1"`))
  assert.ok(detailHtml.includes("catalog-page--wide") && detailHtml.includes("aspect-video"))
  assert.match(detailHtml, /Asteroid Blues/)
  assert.match(detailHtml, /<img[^>]+anizip-1\.jpg/)
  assert.ok(!detailHtml.includes(`href="/watch/${detail.id}/9"`))
  const episodesResponse = await req(`/api/store/episodes?animeId=${detail.id}`)
  assert.equal(episodesResponse.status, 200)
  assert.deepEqual((await episodesResponse.json()).episodes, [1])
  const sourcesResponse = await req(`/api/store/sources?animeId=${detail.id}&episode=1`)
  assert.equal(sourcesResponse.status, 200)
  const { sources } = await sourcesResponse.json()
  assert.deepEqual(sources.filter(source => source.provider === "remote").map(source => source.url), [
    "https://megaplay.buzz/stream/s-2/222/sub",
    "https://megaplay.buzz/stream/s-2/222/dub",
  ])
  const checked = await req("/api/availability?ids=1,1000000001:1")
  assert.deepEqual((await checked.json()).counts, { 1: { sub: 1, dub: 1 }, 1000000001: { sub: 1, dub: 1 } })
})

test("concurrent Home reads share ranking and refresh recent availability after rendering", async () => {
  const before = await readFile(upstreamLog, "utf8")
  const [home, parallel] = await Promise.all([req("/"), req("/")])
  assert.equal(home.status, 200)
  assert.equal(parallel.status, 200)
  const [html, otherHtml] = await Promise.all([home.text(), parallel.text()])
  assert.ok(!html.includes(testEnv.ANIKOTO_API_SECRET))
  assert.ok(!otherHtml.includes(testEnv.ANIKOTO_API_SECRET))
  assert.match(html, /lucide-captions/)
  assert.match(html, /lucide-mic/)
  assert.match(html, /26 expected/)
  assert.match(html, /Top Anime/)
  assert.match(otherHtml, /Top Anime/)
  assert.doesNotMatch(html, /\/watch\/702\/1/)
  assert.doesNotMatch(otherHtml, /\/watch\/702\/1/)
  const initialPoll = await req("/api/catalog/newly-aired?since=0")
  assert.equal(initialPoll.status, 200)
  const initialAvailability = await initialPoll.json()
  assert.ok(initialAvailability.availabilityCheckedAt > 0)
  assert.ok(html.includes(new Date(initialAvailability.availabilityCheckedAt).toISOString()))
  assert.match(html, />Day</)
  assert.match(html, /Last updated/)
  assert.match(html, /<button[^>]*aria-busy="true"[^>]*aria-label="Refresh newly aired episodes"/)
  assert.match(html, />Week</)
  assert.match(html, />Month</)
  const panel = html.match(/<aside aria-labelledby="top-anime-title"[^>]*>[\s\S]*?<\/aside>/)?.[0] ?? ""
  assert.ok(panel.includes('href="/anime/1"') && panel.includes('Cowboy Bebop'))
  assert.match(panel, /aria-label="Subbed episodes: 12, dubbed episodes: 8/)
  assert.match(panel, /href="\/discover\?q=Outside(?:%20|\+)Catalog"/)
  assert.doesNotMatch(html, /Official full episodes|Japanese animation from the Commons|Continue watching|#official-episodes/)
  const pollUrl = `/api/catalog/newly-aired?since=${initialAvailability.availabilityCheckedAt}`
  const automatic = req("/api/catalog/newly-aired", { method: "POST", headers: { Origin: base } })
  try {
    let started = false
    for (let attempt = 0; attempt < 120 && !started; attempt++) {
      started = (await readFile(upstreamLog, "utf8")).slice(before.length).includes("recent-series")
      if (!started) await delay(25)
    }
    assert.ok(started, "The automatic request starts the same availability check as manual refresh")
    const unchanged = await req(pollUrl)
    assert.equal(unchanged.status, 204, "Passive polling should report no change while the controlled refresh is blocked")
  } finally {
    await writeFile(testEnv.AFTERLIGHT_TEST_RECENT_RELEASE, "")
  }
  const automaticResponse = await automatic
  assert.equal(automaticResponse.status, 200)
  const automaticUpdate = await automaticResponse.json()
  assert.equal(automaticUpdate.availabilityRefreshed, true)
  assert.ok(automaticUpdate.items.some(item => item.anime.id === 702 && item.episode === 1))
  const db = new DatabaseSync(testEnv.ANIME_DB_PATH)
  let checkedAt
  try {
    const verified = db.prepare("SELECT sub_count, dub_count, checked_at FROM anikoto_verified_counts WHERE mal_id = 2")
    for (let attempt = 0; attempt < 100 && !verified.get(); attempt++) await delay(25)
    const { checked_at, ...counts } = verified.get()
    assert.deepEqual(counts, { sub_count: 1, dub_count: 1 })
    checkedAt = checked_at
  } finally {
    db.close()
  }
  const passive = await req(pollUrl)
  assert.equal(passive.status, 200)
  const passiveUpdate = await passive.json()
  assert.equal(passiveUpdate.availabilityCheckedAt, checkedAt)
  assert.ok(passiveUpdate.items.some(item => item.anime.id === 702 && item.episode === 1))
  const invalidSince = await req("/api/catalog/newly-aired?since=not-a-number")
  assert.equal(invalidSince.status, 400)
  const cached = await req("/")
  assert.equal(cached.status, 200)
  const updated = await cached.text()
  assert.match(updated, /Top Anime/)
  assert.match(updated, /\/watch\/702\/1/)
  const refresh = await req("/api/catalog/newly-aired", { method: "POST", headers: { Origin: base } })
  assert.equal(refresh.status, 200, await refresh.clone().text())
  const refreshed = await refresh.json()
  assert.equal(refreshed.status, "available")
  assert.ok(refreshed.availabilityCheckedAt > 0)
  assert.equal(refreshed.availabilityRefreshed, false, "Manual refresh reuses saved data during the existing cooldown")
  assert.ok(refreshed.items.some(item => item.anime.id === 702 && item.episode === 1))
  assert.equal((await req("/api/catalog/newly-aired", { method: "POST", headers: { Origin: "https://unrelated.example" } })).status, 403)
  assert.deepEqual((await readFile(upstreamLog, "utf8")).slice(before.length).trim().split("\n").sort(),
    ["recent-series", "recent:1", "top-ten"])
})

test("Home lists newly aired episodes for titles with saved counts or known sources from AniList page one", async () => {
  const response = await req("/")
  assert.equal(response.status, 200)
  const html = (await response.text()).replaceAll("<!-- -->", "")
  assert.ok(html.includes("Newly aired episodes") && html.includes("Fallback Fixture Series"))
  assert.match(html, /href="\/watch\/701\/2"/, "A positive stored AniKoto count admits the latest aired episode even above that count")
  assert.doesNotMatch(html, /\/watch\/(?:719|720)\/1/, "Home should not include page-two-only schedules")
  assert.match(html, /href="\/discover\?airing=week"[^>]*>View all</)
  assert.match(html, /Above Count Fixture Series/)
  assert.match(html, /href="\/watch\/703\/2"/, "A positive Dub count also admits the latest episode")
  assert.match(html, /href="\/watch\/708\/8"/)
  assert.doesNotMatch(html, /\/watch\/708\/1/)
  assert.doesNotMatch(html, /Future Fixture Series|Adult Fixture Series|Manga Fixture Series|Old Fixture Series/)
  const calls = (await readFile(scheduleLog, "utf8")).trim().split(/\r?\n/).map(line => JSON.parse(line))
  assert.deepEqual(calls.map(({ page }) => page), [1], "Home must only fetch schedule page one")
})

test("Discover applies the weekly airing filter alongside search and paginates eligible results", async () => {
  const first = await req("/api/catalog/search?airing=week")
  assert.equal(first.status, 200)
  const { items, hasNext, lastPage: firstLastPage } = await first.json()
  assert.equal(items.length, 24)
  assert.equal(hasNext, true)
  assert.equal(firstLastPage, 2)
  assert.equal(items[0].id, 701)
  assert.equal(items[0].airedEpisode.episode, 2)
  assert.equal(items[1].id, 702)
  assert.equal(items[2].id, 703)
  assert.equal(items[2].airedEpisode.episode, 2)
  assert.equal(items[3].id, 708)
  assert.equal(items[3].airedEpisode.episode, 8)
  assert.ok(Number.isSafeInteger(items[3].airedEpisode.airingAt))
  assert.ok(items.every(({ id }) => id === 701 || id === 702 || id === 703 || id === 708 || id >= 710))

  const next = await req("/api/catalog/search?airing=week&page=2")
  assert.equal(next.status, 200)
  const remaining = await next.json()
  assert.deepEqual(remaining.items.map(item => item.id), [730, 731, 732, 733, 734])
  assert.equal(remaining.hasNext, false)
  assert.equal(remaining.lastPage, 2)
  const calls = (await readFile(scheduleLog, "utf8")).trim().split(/\r?\n/).map(line => JSON.parse(line))
  const [{ from, to }] = calls
  assert.deepEqual(calls, [1, 2, 3, 4].map(page => ({ page, from, to })), "Discover must reuse page one and its time window")

  const filtered = await req("/api/catalog/search?airing=week&q=fixture%2013&genre=Action")
  assert.equal(filtered.status, 200)
  assert.deepEqual((await filtered.json()).items.map(item => item.id), [722])
  assert.equal((await req("/api/catalog/search?airing=month")).status, 400)
  assert.equal((await req("/api/catalog/search?sort=airing")).status, 400)

  const empty = await req("/api/catalog/search?airing=week&q=no%20matching%20fixture")
  assert.equal(empty.status, 200)
  const noResults = await empty.json()
  assert.deepEqual(noResults.items, [])
  assert.equal(noResults.lastPage, 0)
})

test("Discover learns the AniList last page from hasNextPage", async () => {
  const first = await req("/api/catalog/search?q=Paged%20Fixture")
  assert.equal(first.status, 200)
  const starting = await first.json()
  assert.equal(starting.hasNext, true)
  assert.equal(starting.lastPage, null)

  const second = await req("/api/catalog/search?q=Paged%20Fixture&page=2")
  assert.equal(second.status, 200)
  const terminal = await second.json()
  assert.equal(terminal.hasNext, false)
  assert.equal(terminal.lastPage, 2)
})

test("Home availability reads the SQLite snapshot without reaching Anikoto", async () => {
  const before = await readFile(upstreamLog, "utf8")
  const [first, second] = await Promise.all([
    req("/api/availability?ids=1:1,2:2,987:987,91000:91000,-1"),
    req("/api/availability?ids=1:1,2:2,987:987"),
  ])
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  const counts = { 1: { sub: 1, dub: 1 }, 2: { sub: 1, dub: 1 }, 987: { sub: null, dub: null } }
  assert.deepEqual((await first.json()).counts, { ...counts, 91000: { sub: 7, dub: null }, "-1": { sub: null, dub: null } })
  const now = Date.now()
  const boundary = new Date(now)
  boundary.setUTCHours(19, 0, 0, 0)
  if (+boundary <= now) boundary.setUTCDate(boundary.getUTCDate() + 1)
  const { counts: secondCounts, expiresAt } = await second.json()
  assert.deepEqual(secondCounts, counts)
  assert.ok(expiresAt > now - 5000 && expiresAt <= Math.min(now + 5 * 60_000, +boundary))
  assert.equal(await readFile(upstreamLog, "utf8"), before)
  const ids = Array.from({ length: 129 }, (_, index) => index + 1)
  const batch = await req(`/api/availability?ids=${ids.slice(0, 128).join(",")}`)
  assert.equal(batch.status, 200)
  assert.equal(Object.keys((await batch.json()).counts).length, 128)
  assert.equal((await req(`/api/availability?ids=${ids.join(",")}`)).status, 400)

  const db = new DatabaseSync(join(scratch, "test.sqlite"))
  try {
    const episodes = [
      { number: 1, sub: "https://megaplay.buzz/stream/s-2/222/sub", dub: "https://megaplay.buzz/stream/s-2/222/dub" },
      { number: 2, sub: "https://megaplay.buzz/stream/s-2/333/sub" },
    ]
    db.prepare("INSERT INTO anikoto_cache VALUES (?, ?, ?, ?, ?, ?)").run(4, 4, "4444", JSON.stringify(episodes), Date.now(), Date.now())
    const saved = await req("/api/availability?ids=4:4")
    assert.deepEqual((await saved.json()).counts, { 4: { sub: 2, dub: 1 } })
    assert.equal(await readFile(upstreamLog, "utf8"), before)
  } finally {
    db.close()
  }
})

test("daily sync preserves checked counts and the last complete snapshot", async () => {
  const db = new DatabaseSync(join(scratch, "test.sqlite"))
  try {
    const syncTime = db.prepare("SELECT summary_synced_at AS time FROM anikoto_availability_state WHERE id = 1")
    const firstTime = syncTime.get().time
    const before = await readFile(upstreamLog, "utf8")
    const skipped = syncAnikoto()
    assert.equal(skipped.status, 0, skipped.stderr)
    assert.equal(await readFile(upstreamLog, "utf8"), before)

    const incomplete = syncAnikoto({ AFTERLIGHT_TEST_CHANGED_SUMMARY: "1", AFTERLIGHT_TEST_BAD_SUMMARY: "1" }, ["--force"])
    assert.equal(incomplete.status, 1)
    assert.match(incomplete.stderr, /incomplete or invalid pagination/)
    assert.equal(syncTime.get().time, firstTime)

    const changed = syncAnikoto({ AFTERLIGHT_TEST_CHANGED_SUMMARY: "1" }, ["--force"])
    assert.equal(changed.status, 0, changed.stderr)
    assert.ok(syncTime.get().time > firstTime)
    const summary = db.prepare("SELECT dub_count AS dub, changed_at AS changed FROM anikoto_summary_snapshot WHERE mal_id = ?")
    assert.equal(summary.get(1).dub, 3)
    assert.equal(summary.get(2).changed, firstTime)
    assert.deepEqual((await (await req("/api/availability?ids=1:1")).json()).counts, { 1: { sub: 1, dub: 3 } })

    const beforeDetail = await readFile(upstreamLog, "utf8")
    const page = await req("/anime/1")
    assert.ok((await page.text()).includes('href="/watch/1/1"'))
    assert.equal(await readFile(upstreamLog, "utf8"), beforeDetail)
  } finally {
    db.close()
  }
})

test("watch bundle returns the episode list and resolves only the selected episode", async () => {
  const selected = await req("/api/store/watch?animeId=1&episode=1")
  assert.equal(selected.status, 200)
  const watch = await selected.json()
  assert.deepEqual(watch.episodes, [1])
  assert.equal(watch.sources.length, 2)
  assert.ok(watch.sources.every(source => source.url.includes("/222/")))
  assert.equal(watch.progress, null)
  assert.equal(typeof watch.settings.autoNext, "boolean")
  const missing = await req("/api/store/watch?animeId=1&episode=2")
  assert.deepEqual((await missing.json()).sources, [])

  const log = await readFile(upstreamLog, "utf8")
  const reused = await (await req("/api/store/watch?animeId=1&episode=1&includeEpisodes=0")).json()
  assert.deepEqual(reused, { sources: watch.sources, settings: watch.settings, progress: null })
  assert.equal(await readFile(upstreamLog, "utf8"), log)
})

test("a watch request refreshes a stale match when the selected episode is missing", async () => {
  const db = new DatabaseSync(join(scratch, "test.sqlite"))
  try {
    const staleTime = Date.now() - 6 * 60_000
    const episodes = [{ number: 2, sub: "https://megaplay.buzz/stream/s-2/333/sub" }]
    db.prepare("INSERT INTO anikoto_cache VALUES (?, ?, ?, ?, ?, ?)").run(5, 1, "1571", JSON.stringify(episodes), staleTime, staleTime)
    const before = await readFile(upstreamLog, "utf8")
    const response = await req("/api/store/sources?animeId=5&episode=1")
    const { sources } = await response.json()
    assert.ok(sources.some(source => source.url === "https://megaplay.buzz/stream/s-2/222/sub"))
    const read = db.prepare("SELECT checked_at FROM anikoto_cache WHERE anime_id = 5")
    for (let attempt = 0; attempt < 25 && read.get().checked_at === staleTime; attempt++) await delay(40)
    assert.ok(read.get().checked_at > staleTime)
    assert.equal(await readFile(upstreamLog, "utf8"), before + "series\n")
    const refreshed = await req("/api/store/episodes?animeId=5")
    assert.deepEqual((await refreshed.json()).episodes, [1])
  } finally {
    db.close()
  }
})

test("same-origin library writes, progress, and selective history removal", async () => {
  const anime = await (await req("/api/catalog/1")).json()
  assert.equal((await mutate("library", "PUT", { anime, status: "watching" }, "https://unrelated.example")).status, 403)
  assert.equal((await mutate("library", "PUT", { anime, status: "watching", favorite: true })).status, 200)
  assert.equal((await mutate("progress", "PUT", { anime, episode: 1, position: 83, duration: 596 })).status, 200)
  const saved = await (await req("/api/store/library")).json()
  assert.equal(saved.entries[0].status, "watching")
  assert.equal(saved.entries[0].favorite, true)
  assert.equal(saved.history[0].position, 83)
  assert.equal((await mutate("history?animeId=1&episode=1", "DELETE")).status, 200)
  assert.equal((await (await req("/api/store/library")).json()).history.length, 0)
})

test("Home watchlist hides completed titles by default and can combine statuses", async () => {
  const db = new DatabaseSync(testEnv.ANIME_DB_PATH)
  const anime = id => ({ id, title: `Home watchlist fixture ${id}`, genres: [] })
  const firstId = 900_001
  const lastId = firstId + 13
  const insert = db.prepare("INSERT INTO library_entries (anime_id, anime_json, status, favorite, updated_at) VALUES (?, ?, ?, ?, ?)")
  const now = Date.now()
  try {
    insert.run(firstId, JSON.stringify(anime(firstId)), "watching", 0, now)
    insert.run(firstId + 1, JSON.stringify(anime(firstId + 1)), null, 1, now + 1)
    for (let id = firstId + 2; id <= lastId; id++) {
      insert.run(id, JSON.stringify(anime(id)), "completed", 1, now + id - firstId)
    }
    const home = await req("/api/store/library/home-watchlist")
    assert.equal(home.status, 200)
    const { items } = await home.json()
    assert.deepEqual(items.map(item => item.id), [firstId])
    assert.ok(!items.some(item => item.id >= firstId + 2 && item.id <= lastId))

    const page = await req("/")
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<button[^>]+aria-label="Filter watchlist by status"/)
    assert.ok(html.includes(`href="/anime/${firstId}"`))
    assert.ok(!html.includes(`href="/anime/${firstId + 1}"`))
    assert.ok(!html.includes(`href="/anime/${lastId}"`))

    const favorites = await req("/api/store/library?tab=favorites")
    assert.equal(favorites.status, 200)
    assert.ok((await favorites.json()).items.some(entry => entry.anime.id === firstId + 1))

    const filtered = await req("/api/store/library/home-watchlist?status=completed")
    assert.equal(filtered.status, 200)
    const completed = (await filtered.json()).items
    assert.deepEqual(completed.map(item => item.id), Array.from({ length: 12 }, (_, index) => lastId - index))

    db.prepare("UPDATE library_entries SET updated_at = ? WHERE anime_id = ?").run(now + 100, firstId)
    const combined = await req("/api/store/library/home-watchlist?status=watching&status=completed")
    assert.equal(combined.status, 200)
    assert.deepEqual((await combined.json()).items.map(item => item.id), [firstId, ...completed.slice(0, 11).map(item => item.id)])

    const noStatus = await req("/api/store/library/home-watchlist?status=no-status")
    assert.equal(noStatus.status, 400)
    assert.equal((await req("/api/store/library/home-watchlist?status=watching&status=unknown")).status, 400)

    assert.equal((await mutate("library", "PUT", { anime: anime(firstId), status: "completed" })).status, 200)
    const refreshed = await req("/api/store/library/home-watchlist")
    assert.ok(!(await refreshed.json()).items.some(item => item.id === firstId))
  } finally {
    db.prepare("DELETE FROM library_entries WHERE anime_id BETWEEN ? AND ?").run(firstId, lastId)
    db.close()
  }
})

test("started progress creates an untimed history entry and replay preserves measured playback", async () => {
  const anime = await (await req("/api/catalog/1")).json()
  const started = await mutate("progress", "PUT", { anime, episode: 1, started: true })
  assert.equal(started.status, 200, await started.clone().text())
  let library = await (await req("/api/store/library")).json()
  assert.equal(library.history[0].position, 0)
  assert.equal(library.history[0].duration, 0)
  const home = await req("/")
  assert.equal(home.status, 200)
  assert.match(await home.text(), /Recently watched[\s\S]*Cowboy Bebop/)

  assert.equal((await mutate("progress", "PUT", { anime, episode: 1, position: 83, duration: 596 })).status, 200)
  assert.equal((await mutate("progress", "PUT", { anime, episode: 1, started: true })).status, 200)
  library = await (await req("/api/store/library")).json()
  assert.equal(library.history[0].position, 83)
  assert.equal(library.history[0].duration, 596)
  const watch = await (await req("/api/store/watch?animeId=1&episode=1")).json()
  assert.equal(watch.progress.position, 83)
  assert.equal(watch.progress.duration, 596)
})

test("recent history keeps the last played episode per anime and retains the full watch log", async () => {
  const anime = await (await req("/api/catalog/1")).json()
  const legacyFilm = { id: -1, title: "Big Buck Bunny", cover: "/big-buck-bunny-poster.jpg", genres: [] }
  try {
    assert.equal((await mutate("progress", "PUT", { anime: legacyFilm, episode: 1, started: true })).status, 200)
    await delay(10)
    assert.equal((await mutate("progress", "PUT", { anime, episode: 2, started: true })).status, 200)
    await delay(10)
    assert.equal((await mutate("progress", "PUT", { anime, episode: 1, started: true })).status, 200)
    const recent = await (await req("/api/store/history?group=anime&limit=2")).json()
    assert.deepEqual(recent.history.map(entry => [entry.anime.id, entry.episode]), [[1, 1], [-1, 1]])
    assert.equal(recent.history[1].anime.cover, legacyFilm.cover)

    const { history } = await (await req("/api/store/history")).json()
    assert.deepEqual(history.filter(entry => entry.anime.id === 1).map(entry => entry.episode), [1, 2])
    const home = await (await req("/")).text()
    assert.match(home, /aria-label="Watch Cowboy Bebop, episode 1"/)
    assert.doesNotMatch(home, /aria-label="Watch Cowboy Bebop, episode 2"/)
  } finally {
    assert.equal((await mutate("history?animeId=1", "DELETE")).status, 200)
    assert.equal((await mutate("history?animeId=-1", "DELETE")).status, 200)
  }
})

test("progress revisions reject late saves and retain a deliberate backward seek", async () => {
  const anime = { id: 812351, title: "Revision fixture", genres: [] }
  const at = Date.now()
  try {
    for (const [position, sequence] of [[50, 1], [15, 3], [75, 2]]) {
      const revision = `${at}:${"a".repeat(32)}:${String(sequence).padStart(10, "0")}`
      assert.equal((await mutate("progress", "PUT", { anime, episode: 1, position, duration: 100, revision })).status, 200)
    }
    const { progress } = await (await req("/api/store/progress?animeId=812351&episode=1")).json()
    assert.equal(progress.position, 15)
    const scoped = await (await req("/api/store/library?tab=history&page=1")).json()
    assert.ok(scoped.items.some(item => item.anime.id === anime.id && item.position === 15))
    assert.equal(scoped.entries, undefined)
  } finally {
    await mutate("history?animeId=812351", "DELETE")
  }
})

test("watch streams a configured source before an upstream lookup completes", async () => {
  const id = "12345678-1234-4123-8123-123456789012"
  const saved = await mutate("providers", "PUT", {
    id, animeId: 812350, episode: 1, label: "Fixture stream", type: "mp4", url: "https://media.example/stream.mp4",
  })
  assert.equal(saved.status, 200)
  try {
    const response = await req("/api/store/watch?animeId=812350&episode=1&stream=1", { signal: AbortSignal.timeout(5000) })
    assert.match(response.headers.get("content-type"), /application\/x-ndjson/)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let first = ""
    while (!first.includes("\n")) {
      const chunk = await reader.read()
      assert.equal(chunk.done, false)
      first += chunk.value
    }
    const initial = JSON.parse(first.split("\n", 1)[0])
    assert.equal(initial.status, "pending")
    assert.deepEqual(initial.sources.map(source => source.id), [id])
    await writeFile(testEnv.AFTERLIGHT_TEST_STREAM_RELEASE, "", "utf8")
    let final = first.slice(first.indexOf("\n") + 1)
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      final += chunk.value
    }
    assert.equal(JSON.parse(final.trim().split("\n").at(-1)).status, "ready")
  } finally {
    await writeFile(testEnv.AFTERLIGHT_TEST_STREAM_RELEASE, "", "utf8")
    await mutate(`providers?id=${id}`, "DELETE")
  }
})

test("local index exposes byte ranges through opaque media IDs", async () => {
  const media = join(scratch, "media")
  await mkdir(media)
  await writeFile(join(media, "Local Fixture E02.mp4"), "0123456789")
  await writeFile(join(media, "skip.txt"), "not a video")
  const index = await mutate("index", "POST", { directory: media, animeId: 1 })
  assert.equal(index.status, 200, await index.clone().text())
  assert.equal((await index.json()).matched, 1)
  const data = await (await req("/api/store/sources?animeId=1&episode=2")).json()
  const source = data.sources.find(source => source.provider === "local")
  assert.match(source?.url, /^\/api\/media\/[a-f0-9]{64}$/)
  const range = await req(source.url, { headers: { Range: "bytes=2-5" } })
  assert.equal(range.status, 206)
  assert.equal(range.headers.get("content-range"), "bytes 2-5/10")
  assert.equal(await range.text(), "2345")
  assert.equal((await req(source.url, { headers: { Range: "bytes=100-" } })).status, 416)
  assert.equal((await req("/api/media/not-an-index-id")).status, 404)
  await rm(join(media, "Local Fixture E02.mp4"))
  assert.equal((await req(source.url)).status, 404)
})

test("authorized source settings validate and round-trip", async () => {
  const source = { animeId: 812349, episode: 1, label: "Alternate", type: "hls", url: "https://media.example/episode.m3u8" }
  const blocked = await mutate("providers", "PUT", { ...source, url: "http://127.0.0.1/video.m3u8" })
  assert.equal(blocked.status, 400)
  const added = await mutate("providers", "PUT", source)
  assert.ok(added.ok, await added.clone().text())
  const providers = await (await req("/api/store/providers")).json()
  const item = providers.sources.find(entry => entry.url === source.url)
  assert.ok(item?.id)
  assert.ok((await mutate("providers", "PUT", { ...item, label: "Updated" })).ok)
  const updated = await (await req("/api/store/providers")).json()
  assert.equal(updated.sources.find(entry => entry.id === item.id)?.label, "Updated")
  assert.equal((await mutate(`providers?id=${encodeURIComponent(item.id)}`, "DELETE")).status, 200)
})

test("local playback settings ignore legacy browser themes", async () => {
  const initial = await (await req("/api/store/settings")).json()
  assert.equal(Object.hasOwn(initial, "theme"), false)
  const updated = { ...initial, autoplay: !initial.autoplay }
  const db = new DatabaseSync(testEnv.ANIME_DB_PATH)

  try {
    db.prepare("INSERT INTO settings (id, value_json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET value_json = excluded.value_json")
      .run(JSON.stringify({ ...initial, theme: "light" }))
    assert.deepEqual(await (await req("/api/store/settings")).json(), initial)
    assert.equal((await req("/api/store/theme")).status, 404)
    assert.equal((await mutate("theme", "PATCH", { theme: "dark" })).status, 404)

    const response = await mutate("settings", "PUT", { ...updated, theme: "system" })
    assert.equal(response.status, 200, await response.clone().text())
    assert.deepEqual(await response.json(), updated)
    const row = db.prepare("SELECT value_json FROM settings WHERE id = 1").get()
    assert.deepEqual(JSON.parse(row.value_json), updated)
  } finally {
    db.close()
    const restored = await mutate("settings", "PUT", initial)
    assert.equal(restored.status, 200, await restored.clone().text())
  }
})

test("local default playback source accepts known choices and rejects unknown ids", async () => {
  const initial = await (await req("/api/store/settings")).json()
  const save = provider => mutate("settings", "PUT", { ...initial, provider })
  try {
    for (const provider of ["", "local", "remote", "official", "consumet", "anivexa"]) {
      const response = await save(provider)
      assert.equal(response.status, 200, `provider ${JSON.stringify(provider)}: ${await response.clone().text()}`)
      assert.equal((await response.json()).provider, provider)
      assert.equal((await (await req("/api/store/settings")).json()).provider, provider)
    }
    assert.equal((await save("unknown")).status, 400)
  } finally {
    const restored = await save(initial.provider)
    assert.equal(restored.status, 200, await restored.clone().text())
  }
})

test("authorized YouTube sources require YouTube and retain a canonical watch URL", async () => {
  const source = { animeId: 1604, episode: 1, label: "Muse Philippines", type: "youtube", url: "https://youtu.be/3wZaEo85M_g" }
  const rejected = await mutate("providers", "PUT", { ...source, url: "https://video.example/watch?v=3wZaEo85M_g" })
  assert.equal(rejected.status, 400)
  const added = await mutate("providers", "PUT", source)
  assert.ok(added.ok, await added.clone().text())
  const providers = await (await req("/api/store/providers")).json()
  const item = providers.sources.find(entry => entry.label === source.label && entry.animeId === source.animeId)
  assert.equal(item?.type, "youtube")
  assert.equal(item?.url, "https://www.youtube.com/watch?v=3wZaEo85M_g")
  assert.equal((await mutate(`providers?id=${encodeURIComponent(item.id)}`, "DELETE")).status, 200)
})

test("playable episode previews prefer AniZip and fall back to Jikan", async () => {
  const ids = []
  try {
    for (const episode of [9, 11]) {
      const response = await mutate("providers", "PUT", {
        animeId: 1, episode, label: "Test source", type: "mp4", url: `https://media.example/bebop-${episode}.mp4`,
      })
      assert.equal(response.status, 200)
      ids.push((await response.json()).id)
    }
    const page = await req("/anime/1")
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /Asteroid Blues/)
    assert.match(html, /<img[^>]+anizip-1\.jpg/)
    assert.doesNotMatch(html, /<img[^>]+bebop-1\.jpg/)
    assert.match(html, /Another Episode/)
    assert.match(html, /bebop-9\.jpg/)
    assert.match(html, /<img[^>]+bebop-11\.jpg/)
    assert.match(html, /href="\/watch\/1\/11"/)
    assert.doesNotMatch(html, /metadata-only-10|unsafe-11|href="\/watch\/1\/10"/)
    await (await req("/anime/1")).text()
    const log = await readFile(upstreamLog, "utf8")
    assert.equal(log.match(/anizip:1/g)?.length, 1)
  } finally {
    for (const id of ids) {
      assert.equal((await mutate(`providers?id=${encodeURIComponent(id)}`, "DELETE")).status, 200)
    }
  }
})
