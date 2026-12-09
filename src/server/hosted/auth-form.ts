import "server-only"

const MAX_AUTH_FORM_BYTES = 16 * 1024
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded"

function acceptsFormContentType(value: string | null): boolean {
  if (!value) return false
  const [mediaType, ...parameters] = value.split(";")
  if (mediaType.trim().toLowerCase() !== FORM_CONTENT_TYPE || parameters.length > 1) return false
  if (parameters.length === 0) return true

  const charset = /^\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))\s*$/i.exec(parameters[0])
  return Boolean(charset && (charset[1] ?? charset[2]).toLowerCase() === "utf-8")
}

export async function readAuthForm(request: Request): Promise<URLSearchParams | null> {
  if (!acceptsFormContentType(request.headers.get("content-type"))) return null

  const declaredLength = request.headers.get("content-length")
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return null
    const length = Number(declaredLength)
    if (!Number.isSafeInteger(length) || length > MAX_AUTH_FORM_BYTES) return null
  }

  const body = request.body
  if (!body) return null

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_AUTH_FORM_BYTES) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  try {
    return new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}
