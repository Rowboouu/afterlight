import { NextRequest, NextResponse } from "next/server"
import { addConfiguredSource, configuredSources, deleteHistory, getHistory, getLibrary, getProgress, getSettings, putLibrary, putProgress, putSettings, recordEpisodeStart, removeConfiguredSource } from "@/server/library/store"
import { discoverEpisodes, providerHealth, resolveSources } from "@/server/providers"
import { anivexaProvider, resolveAnivexa } from "@/server/providers/anivexa"
import { indexDirectory } from "@/server/providers/local"
import { localRead, localWrite, sameOriginWrite } from "@/server/local-request"
import { hostedMode } from "@/server/hosted/config"
import { getHostedSession } from "@/server/hosted/auth"
import { hostedLibrary, HostedStorageError } from "@/server/hosted/library"
import { isAnimeId } from "@/lib/anime-id"
import { isTheme } from "@/lib/theme"
import { mostRecentPerAnime } from "@/lib/watch-history"

export const runtime = "nodejs"
export const maxDuration = 60
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } })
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
    ? { hosted: false as const, store: { getLibrary, getHistory, getSettings, getProgress, putLibrary, putProgress, putSettings, deleteHistory, recordEpisodeStart } }
    : { response: forbidden() }
  if (write && !sameOriginWrite(request)) return { response: error(403, "ORIGIN_REQUIRED", "Same-origin request required.") }
  const session = await getHostedSession()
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
    if (key === "library") return json(await store.getLibrary())
    if (key === "history") {
      const limit = positive(query.get("limit"))
      if (query.has("limit") && (!limit || limit > 100)) return invalid("A history limit from 1 to 100 is required.")
      if (query.has("group")) {
        if (query.get("group") !== "anime") return invalid("A supported history group is required.")
        return json({ history: mostRecentPerAnime(await store.getHistory(), limit) })
      }
      return json({ history: await store.getHistory(limit) })
    }
    if (key === "settings") return json(await store.getSettings())
    if (key === "theme") return hosted ? json({ theme: await store.getTheme() }) : notFound()
    if (key === "providers") return json({ providers: providerHealth(), sources: hosted ? [] : configuredSources() })
    if (key === "watch") {
      const id = animeKey(query.get("animeId"))
      const episode = positive(query.get("episode"))
      if (id === undefined) return invalid("A valid anime ID is required.")
      if (!episode || episode > 10_000) return invalid("A valid episode number is required.")
      const includeEpisodes = query.get("includeEpisodes") !== "0"
      if (query.has("includeEpisodes") && !["0", "1"].includes(query.get("includeEpisodes") ?? "")) return invalid("includeEpisodes must be 0 or 1.")
      const deferValue = query.get("deferAnivexa")
      if (query.has("deferAnivexa") && !["0", "1"].includes(deferValue ?? "")) return invalid("deferAnivexa must be 0 or 1.")
      const deferAnivexa = deferValue === "1"
      const anivexaPending = deferAnivexa && anivexaProvider.match({ id })
      const settings = store.getSettings()
      const [[sourcesResult, episodesResult], preferences, progress] = await Promise.all([
        Promise.allSettled([
          Promise.resolve(settings).then(prefs => resolveSources({ id }, episode, prefs.provider, { deferAnivexa })),
          includeEpisodes ? discoverEpisodes(id, { deferAnivexa }) : Promise.resolve([] as number[]),
        ]),
        settings,
        store.getProgress(id, episode),
      ])
      // Availability discovery is supplementary; a provider outage should not
      // prevent an already configured source from playing.
      const sources = sourcesResult.status === "fulfilled" ? sourcesResult.value : []
      const episodes = episodesResult.status === "fulfilled" ? episodesResult.value : []
      return json({ sources, ...(includeEpisodes ? { episodes } : {}), ...(deferAnivexa ? { anivexaPending } : {}), settings: preferences, progress })
    }
    if (key === "episodes" || key === "sources" || key === "progress") {
      const id = animeKey(query.get("animeId"))
      if (id === undefined) return invalid("A valid anime ID is required.")
      if (key === "sources" && query.has("provider") && query.get("provider") !== "anivexa") return invalid("A supported provider is required.")
      if (key === "episodes") return json({ episodes: await discoverEpisodes(id) })
      const episode = positive(query.get("episode"))
      if (!episode || episode > 10_000) return invalid("A valid episode number is required.")
      if (key === "progress") return json({ progress: await store.getProgress(id, episode) })
      if (query.get("provider") === "anivexa") {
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
  } catch {
    return unavailable()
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
      await store.putProgress(body.anime, body.episode, body.position, body.duration)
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
    return json(indexDirectory(body.directory, body.animeId))
  } catch (cause) {
    return invalid(cause instanceof Error && !("code" in cause) ? cause.message : "The local directory could not be indexed.")
  }
}
