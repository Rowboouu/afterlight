import "server-only"
import type { Item, LibraryEntry, LibraryStatus, Progress, Settings } from "@/lib/contracts"
import { isTheme, type Theme } from "@/lib/theme"
import * as local from "@/server/library/store"
import { getHostedSession } from "./auth"
import { hostedMode } from "./config"

type Session = NonNullable<Awaited<ReturnType<typeof getHostedSession>>>
type ProgressRow = { anime_json: Item; episode: number; position: number; duration: number; updated_at: number }
type EntryRow = { anime_json: Item; status: LibraryStatus | null; favorite: boolean; updated_at: number }
const progressFields = "anime_json,episode,position,duration,updated_at"

export class HostedStorageError extends Error {
  constructor() { super("Hosted storage is unavailable.") }
}

function checked<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw new HostedStorageError()
  return data
}

function toProgress(row: ProgressRow): Progress {
  return { anime: row.anime_json, episode: row.episode, position: row.position, duration: row.duration, updatedAt: row.updated_at }
}

export function hostedLibrary({ client, userId }: Session) {
  const pageSize = 500
  const fetchPages = async <T,>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) => {
    const rows: T[] = []
    for (let from = 0; ; from += pageSize) {
      const page = checked(await read(from, from + pageSize - 1)) ?? []
      rows.push(...page)
      if (page.length < pageSize) return rows
    }
  }
  async function getHistory(limit?: number): Promise<Progress[]> {
    const query = () => client.from("progress").select(progressFields).eq("user_id", userId)
      .order("updated_at", { ascending: false }).order("anime_id").order("episode")
    const rows = limit === undefined ? await fetchPages<ProgressRow>((from, to) => query().range(from, to))
      : checked(await query().limit(limit)) ?? []
    return rows.map(toProgress)
  }
  async function mergeSettings(update: (previous: Record<string, unknown>) => Record<string, unknown>) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = checked(await client.from("settings").select("value_json").eq("user_id", userId).maybeSingle())
      const previous = { ...row?.value_json }
      const next = update(previous)
      if (!row) {
        checked(await client.from("settings").upsert({ user_id: userId, value_json: next }, { onConflict: "user_id", ignoreDuplicates: true }))
        continue
      }
      const result = checked(await client.from("settings").update({ value_json: next })
        .eq("user_id", userId).eq("value_json", JSON.stringify(previous)).select("user_id"))
      if (result?.length) return next
    }
    throw new HostedStorageError()
  }
  return {
    async getLibrary(): Promise<{ entries: LibraryEntry[]; history: Progress[] }> {
      const [entries, history] = await Promise.all([
        fetchPages<EntryRow>((from, to) => client.from("library_entries").select("anime_json,status,favorite,updated_at")
          .eq("user_id", userId).order("updated_at", { ascending: false }).order("anime_id").range(from, to)),
        getHistory(),
      ])
      return {
        entries: entries.map(row => ({ anime: row.anime_json, status: row.status ?? undefined, favorite: row.favorite, updatedAt: row.updated_at })),
        history,
      }
    },
    getHistory,
    async putLibrary(item: Item, status?: LibraryStatus | null, favorite?: boolean) {
      const anime = local.animeSnapshot(item)
      local.validateLibraryChange(status, favorite)
      checked(await client.rpc("update_library_entry", {
        p_anime_id: anime.id, p_anime: anime, p_status: status ?? null, p_set_status: status !== undefined,
        p_favorite: favorite ?? null, p_updated_at: Date.now(),
      }))
    },
    async getProgress(animeId: number, episode: number) {
      const row = checked(await client.from("progress").select(progressFields).eq("user_id", userId)
        .eq("anime_id", animeId).eq("episode", episode).maybeSingle())
      return row ? toProgress(row) : null
    },
    async putProgress(item: Item, episode: number, position: number, duration: number) {
      const anime = local.animeSnapshot(item)
      local.validateProgress(episode, position, duration)
      checked(await client.from("progress").upsert({
        user_id: userId, anime_id: anime.id, anime_json: anime, episode,
        position: Math.min(position, duration), duration, updated_at: Date.now(),
      }, { onConflict: "user_id,anime_id,episode" }))
    },
    async recordEpisodeStart(item: Item, episode: number) {
      const anime = local.animeSnapshot(item)
      local.validateEpisodeStart(episode)
      const now = Date.now()
      checked(await client.from("progress").upsert({
        user_id: userId, anime_id: anime.id, anime_json: anime, episode,
        position: 0, duration: 0, updated_at: now,
      }, { onConflict: "user_id,anime_id,episode", ignoreDuplicates: true }))
      checked(await client.from("progress").update({ updated_at: now })
        .eq("user_id", userId).eq("anime_id", anime.id).eq("episode", episode).lt("updated_at", now))
    },
    async deleteHistory(animeId?: number, episode?: number) {
      let query = client.from("progress").delete().eq("user_id", userId)
      if (animeId !== undefined) query = query.eq("anime_id", animeId)
      if (episode !== undefined) query = query.eq("episode", episode)
      checked(await query)
    },
    async getSettings(): Promise<Settings> {
      const row = checked(await client.from("settings").select("value_json").eq("user_id", userId).maybeSingle())
      const saved = { ...row?.value_json }
      delete saved.theme
      return { ...local.defaultSettings, provider: "remote", ...saved, directory: "" }
    },
    async putSettings(input: Settings) {
      const saved = local.validateSettings({ ...input, directory: "" })
      await mergeSettings(previous => ({ ...saved, ...(Object.hasOwn(previous, "theme") ? { theme: previous.theme } : {}) }))
      return saved
    },
    async getTheme(): Promise<Theme | null> {
      const row = checked(await client.from("settings").select("value_json").eq("user_id", userId).maybeSingle())
      const theme = row?.value_json?.theme
      return isTheme(theme) ? theme : null
    },
    async putTheme(theme: Theme): Promise<Theme> {
      if (!isTheme(theme)) throw new Error("Invalid theme.")
      await mergeSettings(previous => ({ ...previous, theme }))
      return theme
    },
  }
}

export async function getLibraryForRequest() {
  if (!hostedMode()) return local.getLibrary()
  const session = await getHostedSession()
  return session ? hostedLibrary(session).getLibrary() : { entries: [], history: [] }
}
