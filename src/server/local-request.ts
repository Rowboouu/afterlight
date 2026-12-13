const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i

export function localRead(request: Pick<Request, "headers">) {
  return loopback.test(request.headers.get("host") ?? "") && request.headers.get("sec-fetch-site") !== "cross-site"
}

export function localWrite(request: Request) {
  return localRead(request) && sameOriginWrite(request)
}

export function sameOriginWrite(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false
  try {
    const origin = new URL(request.headers.get("origin") ?? "")
    return ["http:", "https:"].includes(origin.protocol) && origin.host.toLowerCase() === request.headers.get("host")?.toLowerCase()
  } catch {
    return false
  }
}
