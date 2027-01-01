import { Readable } from "node:stream"
import { isProviderEnabled, readSourceProviderSettings } from "@/server/providers"
import { openMediaFile } from "@/server/providers/local"
import { localRead } from "@/server/local-request"
import { hostedMode } from "@/server/hosted/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function bounds(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match || !match[1] && !match[2] || size === 0) return null
  const [first, last] = [match[1] ? Number(match[1]) : undefined, match[2] ? Number(match[2]) : undefined]
  if (first === undefined && (!last || !Number.isSafeInteger(last))) return null
  const start = first ?? Math.max(0, size - (last ?? 0))
  const end = first === undefined ? size - 1 : Math.min(last ?? size - 1, size - 1)
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end ? { start, end } : null
}

async function serve(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (hostedMode() || !localRead(request)) return new Response("Forbidden", { status: 403 })
  if (!isProviderEnabled(await readSourceProviderSettings(), "local")) return new Response("Not found", { status: 404 })
  const media = await openMediaFile((await params).id)
  if (!media) return new Response("Not found", { status: 404 })
  const { size, handle } = media
  const range = request.headers.get("range")
  const selection = range ? bounds(range, size) : { start: 0, end: size - 1 }
  if (!selection) {
    await handle.close()
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } })
  }
  const { start, end } = selection
  const mime: Record<string, string> = { ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime" }
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Content-Type": mime[media.extension] ?? "video/mp4",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  })
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`)
  if (request.method === "HEAD" || size === 0) {
    await handle.close()
    return new Response(null, { headers, status: range ? 206 : 200 })
  }
  const nodeStream = handle.createReadStream({ start, end, autoClose: true })
  const stream = Readable.toWeb(nodeStream)
  return new Response(stream as ReadableStream<Uint8Array> | null, { headers, status: range ? 206 : 200 })
}

export const GET = serve
export const HEAD = serve
