import { NextResponse } from "next/server"
import { profileAvatarCookie } from "@/lib/profile"
import { getHostedSession } from "@/server/hosted/auth"
import { hostedMode, hostedOrigin } from "@/server/hosted/config"
import { readProfile, validateProfile } from "@/server/hosted/profile"
import { sameOriginWrite } from "@/server/local-request"

const maxBodyBytes = 2048
const privateHeaders = { "Cache-Control": "private, no-store" }

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: privateHeaders })
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) throw new RangeError("too-large")
  if (!request.body) throw new SyntaxError("invalid-json")
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBodyBytes) {
        await reader.cancel()
        throw new RangeError("too-large")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
}

export async function GET() {
  if (!hostedMode()) return failure(404, "Profile is available in hosted mode only.")
  try {
    const session = await getHostedSession()
    if (!session) return failure(401, "Sign in to view your profile.")
    return NextResponse.json({ profile: readProfile(session.user.user_metadata), email: session.user.email ?? null }, { headers: privateHeaders })
  } catch {
    return failure(503, "Profile service is temporarily unavailable.")
  }
}

export async function PUT(request: Request) {
  if (!hostedMode()) return failure(404, "Profile is available in hosted mode only.")
  const origin = hostedOrigin(request)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return failure(403, "Request origin is not allowed.")
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return failure(400, "Send a JSON request.")
  let body: unknown
  try {
    body = await readBoundedJson(request)
  } catch (error) {
    return error instanceof RangeError
      ? failure(413, "Profile request is too large.")
      : failure(400, "Profile request must contain valid JSON.")
  }
  const profile = validateProfile(body)
  if (!profile) return failure(400, "Profile fields are invalid.")
  try {
    const session = await getHostedSession()
    if (!session) return failure(401, "Sign in to update your profile.")
    const { error } = await session.client.auth.updateUser({ data: { afterlight_profile: profile } })
    if (error) return failure(503, "Profile could not be saved.")
    const response = NextResponse.json({ profile, email: session.user.email ?? null }, { headers: privateHeaders })
    const cookie = { path: "/", sameSite: "lax" as const, secure: origin.startsWith("https:"), httpOnly: true }
    if (profile.avatarId) response.cookies.set(profileAvatarCookie, profile.avatarId, { ...cookie, maxAge: 31_536_000 })
    else response.cookies.delete({ name: profileAvatarCookie, ...cookie })
    return response
  } catch {
    return failure(503, "Profile service is temporarily unavailable.")
  }
}
