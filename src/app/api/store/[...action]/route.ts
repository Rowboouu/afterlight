import { NextRequest, NextResponse } from "next/server"
import { addConfiguredSource, configuredSources, defaultSettings, deleteHistory, getHistory, getHomeWatchlist, getLibrary, getLibraryFlags, getLibraryPage, getProgress, getRecentHistory, getSettings, putLibrary, putProgress, putSettings, recordEpisodeStart, removeConfiguredSource, validateProgressRevision } from "@/server/library/store"
import { discoverEpisodeAvailability, discoverEpisodes, isProviderEnabled, providerHealth, readSourceProviderSettings, resolveSources } from "@/server/providers"
import { streamWatchSources } from "@/server/providers/watch-response"
import { anivexaProvider, resolveAnivexa } from "@/server/providers/anivexa"
import { indexDirectory } from "@/server/providers/local"
import { localRead, localWrite, sameOriginWrite } from "@/server/local-request"
import { hostedMode } from "@/server/hosted/config"
import { getHostedIdentity } from "@/server/hosted/auth"
import { hostedLibrary, HostedStorageError } from "@/server/hosted/library"
import { isAnimeId } from "@/lib/anime-id"
import { isTheme } from "@/lib/theme"
import { libraryStatusOptions } from "@/lib/library-statuses"

export const runtime = "nodejs"
export const maxDuration = 60
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } })
const error = (status: number, code: string, message: string) => json({ code, error: message }, status)
const forbidden = () => error(403, "LOCAL_ONLY", "Same-origin loopback request required.")
const notFound = () => error(404, "NOT_FOUND", "Endpoint not found.")
const invalid = (message: string) => error(400, "INVALID_REQUEST", message)
const unavailable = () => error(500, "STORAGE_UNAVAILABLE", "The database is unavailable.")
const positive = (value: string | null) => value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined
const animeKey = (value: string | null) => value && /^-?[1-9]\d*$/.test(value) && isAnimeId(Number(value)) ? Number(value) : undefined
type Context = { params: Promise<{ action: string[] }> }

async function requestStore(request: Request, write = false) {
  if (!hostedMode()) return (write ? localWrite(request) : localRead(request))
    ? { hosted: false as const, store: { getLibrary, getLibraryFlags, getLibraryPage, getHomeWatchlist, getHistory, getRecentHistory, getSettings, getProgress, putLibrary, putProgress, putSettings, deleteHistory, recordEpisodeStart } }
    : { response: forbidden() }
  if (write && !sameOriginWrite(request)) return { response: error(403, "ORIGIN_REQUIRED", "Same-origin request required.") }
  const session = await getHostedIdentity()
  return session ? { hosted: true as const, store: hostedLibrary(session) }
    : { response: error(401, "AUTH_REQUIRED", "Sign in to continue.") }
}

async function readJson(request: Request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) throw new Error("Send a JSON request.")
  const reader = request.body?.getReader()
  if (!reader) throw new Error("A request body is required.")
  const decoder = new TextDecoder()
  let text = ""
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 1_000_000) {
      await reader.cancel()
      throw new Error("The request body is too large.")
    }
    text += decoder.decode(value, { stream: true })
  }
  const parsed = JSON.parse(text + decoder.decode())
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("A JSON object is required.")
  return parsed
}

export async function GET(request: NextRequest, { params }: Context) {
  const { response, store, hosted } = await requestStore(request)
  if (response) return response
  const key = (await params).action.join("/")
  const query = request.nextUrl.searchParams
  try {
    if (key === "library") {
      if (!query.has("tab") && !query.has("status") && !query.has("page") && !query.has("pageSize")) return json(await store.getLibrary())
      const tab = query.get("tab") ?? "watchlist"
      if (tab !== "watchlist" && tab !== "favorites" && tab !== "history") return invalid("A supported library tab is required.")
      const rawStatus = query.get("status")
      const status = libraryStatusOptions.find(option => option.value === rawStatus)?.value
      if (rawStatus !== null && rawStatus !== "all" && (!status || tab !== "watchlist")) return invalid("A supported watchlist status is required.")
      const page = query.has("page") ? positive(query.get("page")) : 1
      if (!page || page > 1_000_000) return invalid("A valid library page is required.")
      const pageSize = query.has("pageSize") ? positive(query.get("pageSize")) : undefined
      if (query.has("pageSize") && (!pageSize || pageSize > 100)) return invalid("A library page size from 1 to 100 is required.")
      return json(await store.getLibraryPage({ tab, status, page, pageSize }))
    }
    if (key === "library/flags") return json({ entries: await store.getLibraryFlags() })
    if (key === "library/home-watchlist") {
      const requested = new Set(query.getAll("status"))
      if (requested.size === 0) return json({ items: await store.getHomeWatchlist() })
      const statuses = libraryStatusOptions.map(option => option.value).filter(status => requested.has(status))
      if (statuses.length !== requested.size) return invalid("A supported watchlist status is required.")
      return json({ items: await store.getHomeWatchlist(statuses) })
    }
    if (key === "history") {
      const limit = positive(query.get("limit"))
      if (query.has("limit") && (!limit || limit > 100)) return invalid("A history limit from 1 to 100 is required.")
      if (query.has("group")) {
        if (query.get("group") !== "anime") return invalid("A supported history group is required.")
        return json({ history: await store.getRecentHistory(limit) })
      }
      return json({ history: await store.getHistory(limit) })
    }
    if (key === "settings") return json(await store.getSettings())
    if (key === "theme") return hosted ? json({ theme: await store.getTheme() }) : notFound()
    if (key === "providers") return json({ providers: await providerHealth(), sources: hosted ? [] : configuredSources() })
    if (key === "watch") {
      const id = animeKey(query.get("animeId"))
      const episode = positive(query.get("episode"))
      if (id === undefined) return invalid("A valid anime ID is required.")
      if (!episode || episode > 10_000) return invalid("A valid episode number is required.")
      if (query.get("stream") === "1") {
        const read = async <T,>(operation: "preferences" | "progress", readValue: () => T | Promise<T>, fallback: T) => {
          try { return await readValue() } catch {
            console.warn("Playback storage lookup unavailable", { operation })
            return fallback
          }
        }
        const context = Promise.all([
          read("preferences", store.getSettings, hosted ? { ...defaultSettings, provider: "remote" } : defaultSettings),
          read("progress", () => store.getProgress(id, episode), null),
        ])
        return streamWatchSources(id, episode, context, readSourceProviderSettings(), request.signal)
      }
      if (query.has("stream") && query.get("stream") !== "0") return invalid("stream must be 0 or 1.")
      const includeEpisodes = query.get("includeEpisodes") !== "0"
      if (query.has("includeEpisodes") && !["0", "1"].includes(query.get("includeEpisodes") ?? "")) return invalid("includeEpisodes must be 0 or 1.")
      const deferValue = query.get("deferAnivexa")
      if (query.has("deferAnivexa") && !["0", "1"].includes(deferValue ?? "")) return invalid("deferAnivexa must be 0 or 1.")
      const deferAnivexa = deferValue === "1"
      const providerSettings = readSourceProviderSettings()
      const settings = store.getSettings()
      const [[sourcesResult, episodesResult], preferences, progress, configuration] = await Promise.all([
        Promise.allSettled([
          Promise.resolve(settings).then(prefs => resolveSources({ id }, episode, prefs.provider, { deferAnivexa, providerSettings })),
          includeEpisodes ? discoverEpisodes(id, { deferAnivexa, providerSettings }) : Promise.resolve([] as number[]),
        ]),
        settings,
        store.getProgress(id, episode),
        providerSettings,
      ])
      // Availability discovery is supplementary; a provider outage should not
      // prevent an already configured source from playing.
      const sources = sourcesResult.status === "fulfilled" ? sourcesResult.value : []
      const episodes = episodesResult.status === "fulfilled" ? episodesResult.value : []
      const anivexaPending = deferAnivexa && isProviderEnabled(configuration, anivexaProvider.id) && anivexaProvider.match({ id })
      return json({ sources, ...(includeEpisodes ? { episodes } : {}), ...(deferAnivexa ? { anivexaPending } : {}), settings: preferences, progress })
    }
    if (key === "episodes" || key === "sources" || key === "progress") {
      const id = animeKey(query.get("animeId"))
      if (id === undefined) return invalid("A valid anime ID is required.")
      if (key === "sources" && query.has("provider") && query.get("provider") !== "anivexa") return invalid("A supported provider is required.")
      if (key === "episodes") {
        const options = { waitForRefresh: query.get("waitForRefresh") === "1" }
        return json(query.get("withStatus") === "1" ? await discoverEpisodeAvailability(id, options) : { episodes: await discoverEpisodes(id, options) })
      }
      const episode = positive(query.get("episode"))
      if (!episode || episode > 10_000) return invalid("A valid episode number is required.")
      if (key === "progress") return json({ progress: await store.getProgress(id, episode) })
      if (query.get("provider") === "anivexa") {
        if (!anivexaProvider.match({ id }) || !isProviderEnabled(await readSourceProviderSettings(), anivexaProvider.id)) return json({ sources: [], episodes: [] })
        const [sources, episodes] = await Promise.all([
          resolveAnivexa(id, episode, { deferred: true, signal: request.signal }),
          anivexaProvider.episodes({ id }),
        ])
        const numbers = new Set(episodes)
        if (sources.length) numbers.add(episode)
        return json({ sources, episodes: [...numbers].sort((a, b) => a - b) })
      }
      return json({ sources: await resolveSources({ id }, episode, (await store.getSettings()).provider) })
    }
    return notFound()
  } catch (cause) {
    if (cause instanceof HostedStorageError) return unavailable()
    console.warn("Store read failed", { endpoint: key, errorType: cause instanceof Error ? cause.name : typeof cause })
    return error(500, "REQUEST_FAILED", "This request could not be completed.")
  }
}

export async function PUT(request: NextRequest, { params }: Context) {
  const { response, store, hosted } = await requestStore(request, true)
  if (response) return response
  try {
    const key = (await params).action.join("/")
    if (!["library", "progress", "settings", "providers"].includes(key)) return notFound()
    if (hosted && key === "providers") return forbidden()
    const body = await readJson(request)
    if (key === "settings") return json(await store.putSettings(body))
    if (key === "providers") return json(addConfiguredSource(body))
    if (key === "library") await store.putLibrary(body.anime, body.status, body.favorite)
    else if (body.started !== undefined) {
      if (body.started !== true || body.position !== undefined || body.duration !== undefined) return invalid("Invalid episode start.")
      await store.recordEpisodeStart(body.anime, body.episode)
    }
    else {
      await store.putProgress(body.anime, body.episode, body.position, body.duration, validateProgressRevision(body.revision))
    }
    return json({ ok: true })
  } catch (cause) {
    if (cause instanceof HostedStorageError) return unavailable()
    return invalid(cause instanceof Error ? cause.message : "The change could not be saved.")
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const { response, store, hosted } = await requestStore(request, true)
  if (response) return response
  if (!hosted || (await params).action.join("/") !== "theme") return notFound()
  try {
    const body = await readJson(request)
    const { theme } = body
    if (Object.keys(body).length !== 1 || !isTheme(theme)) {
      return invalid("Send exactly one supported theme.")
    }
    return json({ theme: await store.putTheme(theme) })
  } catch (cause) {
    if (cause instanceof HostedStorageError) return unavailable()
    return invalid(cause instanceof Error ? cause.message : "The theme could not be saved.")
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { response, store, hosted } = await requestStore(request, true)
  if (response) return response
  const key = (await params).action.join("/")
  const query = request.nextUrl.searchParams
  try {
    if (key === "history") {
      const id = animeKey(query.get("animeId"))
      const episode = positive(query.get("episode"))
      if (query.has("animeId") && id === undefined || query.has("episode") && (id === undefined || !episode)) return invalid("Invalid history key.")
      await store.deleteHistory(id, episode)
      return json({ ok: true })
    }
    if (key === "providers") {
      if (hosted) return forbidden()
      const id = query.get("id")
      if (!id || !/^[a-f0-9-]{36}$/i.test(id)) return invalid("A valid source ID is required.")
      removeConfiguredSource(id)
      return json({ ok: true })
    }
    return notFound()
  } catch {
    return error(500, "STORAGE_UNAVAILABLE", "The change could not be saved.")
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  if (hostedMode() || !localWrite(request)) return forbidden()
  if ((await params).action.join("/") !== "index") return notFound()
  try {
    const body = await readJson(request)
    return json(await indexDirectory(body.directory, body.animeId))
  } catch (cause) {
    return invalid(cause instanceof Error && !("code" in cause) ? cause.message : "The local directory could not be indexed.")
  }
}
