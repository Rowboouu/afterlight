const services = new Map([
  ["crunchyroll.com", "Crunchyroll"],
  ["hidive.com", "HIDIVE"],
  ["netflix.com", "Netflix"],
  ["hulu.com", "Hulu"],
  ["bilibili.tv", "Bilibili"],
  ["iq.com", "iQIYI"],
  ["primevideo.com", "Prime Video"],
  ["disneyplus.com", "Disney+"],
  ["tubitv.com", "Tubi"],
  ["tv.apple.com", "Apple TV"],
  ["youtube.com", "YouTube"],
])

export function publisherLinks(entries?: { url?: unknown }[] | null, animeId?: number) {
  const links = new Map<string, { name: string; url: string }>()
  for (const entry of entries ?? []) {
    if (typeof entry?.url !== "string") continue
    let url: URL
    try { url = new URL(entry.url) } catch { continue }
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/") continue
    const hostname = url.hostname.replace(/^www\./, "")
    const name = services.get(hostname)
    if (!name || links.has(name)) continue

    if (hostname === "youtube.com") {
      const playlist = url.searchParams.get("list")
      if (url.pathname !== "/playlist" || !playlist || !/^[\w-]{10,}$/.test(playlist)) continue
      url = new URL(`https://www.youtube.com/playlist?list=${playlist}`)
    } else {
      url.hash = ""
      url.search = ""
    }
    links.set(name, { name, url: url.href })
  }
  if (!links.has("Crunchyroll") && (animeId === 212888 || animeId === 1_000_064_340)) {
    links.set("Crunchyroll", { name: "Crunchyroll", url: "https://www.crunchyroll.com/series/GT00384004/overgeared" })
  }
  return links.size ? [...links.values()] : undefined
}
