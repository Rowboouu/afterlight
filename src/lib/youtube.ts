export function youtubeVideoId(input: string) {
  try {
    const url = new URL(input)
    if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined
    const path = url.pathname.split("/").filter(Boolean)
    let id: string | null | undefined
    if (url.hostname === "youtu.be" && path.length === 1) id = path[0]
    if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) {
      if (url.pathname === "/watch") id = url.searchParams.get("v")
      else if (path[0] === "embed" && path.length === 2) id = path[1]
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : undefined
  } catch {
    return undefined
  }
}
