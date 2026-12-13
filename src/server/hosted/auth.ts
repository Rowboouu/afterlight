import "server-only"
import { createServerClient, type CookieOptions } from "@supabase/ssr"
import type { SupabaseClient, User } from "@supabase/supabase-js"
import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"
import { cache } from "react"
import { profileAvatarCookie } from "@/lib/profile"
import { sessionCookieOptions, supabaseConfig } from "./config"
import { readProfile } from "./profile"

export function redirectWithAuth(
  request: NextRequest,
  target: URL,
  config: NonNullable<ReturnType<typeof supabaseConfig>>,
  { status = 303, authFetch }: { status?: number; authFetch?: typeof fetch } = {},
) {
  const response = NextResponse.redirect(target, { status, headers: { "Cache-Control": "private, no-store" } })
  const client = createServerClient(config.url, config.key, {
    global: { fetch: authFetch },
    cookieOptions: sessionCookieOptions(target.protocol === "https:"),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        for (const { name, value, options } of values) {
          request.cookies.set(name, value)
          response.cookies.set(name, value, options)
        }
      },
    },
  })
  return { client, response }
}

export function setProfileAvatarCookie(response: NextResponse, user: User, origin: string) {
  const options = { path: "/", sameSite: "lax" as const, secure: origin.startsWith("https:"), maxAge: 31_536_000 }
  const { avatarId } = readProfile(user.user_metadata)
  if (avatarId) response.cookies.set(profileAvatarCookie, avatarId, { ...options, httpOnly: true })
  else response.cookies.delete(profileAvatarCookie)
}

async function hostedRequestClient(): Promise<SupabaseClient | null> {
  const config = supabaseConfig()
  if (!config) return null
  const jar = await cookies()
  return createServerClient(config.url, config.key, {
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values: { name: string; value: string; options: CookieOptions }[]) => {
        try { for (const { name, value, options } of values) jar.set(name, value, options) } catch { /* Server components cannot write cookies. */ }
      },
    },
  })
}

export const getHostedIdentity = cache(async () => {
  const client = await hostedRequestClient()
  if (!client) return null
  const { data, error } = await client.auth.getClaims()
  return !error && data?.claims.sub ? { client, userId: data.claims.sub } : null
})

export async function getHostedSession(): Promise<{ client: SupabaseClient; userId: string; user: User } | null> {
  const client = await hostedRequestClient()
  if (!client) return null
  const { data: { user }, error } = await client.auth.getUser()
  return !error && user ? { client, userId: user.id, user } : null
}

