import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextRequest, NextResponse } from "next/server"
import { hostedMode, hostedOrigin, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"
import { profileAvatarCookie } from "@/lib/profile"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  const target = new URL("/sign-in", origin)
  if (!hostedMode()) return NextResponse.redirect(new URL("/", origin), 303)
  if (!sameOriginWrite(request)) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/sign-in?error=configuration", origin), 303)
  let response = NextResponse.redirect(target, 303)
  const client = createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.redirect(target, 303)
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  await client.auth.signOut({ scope: "local" })
  response.cookies.delete("theme")
  response.cookies.delete(profileAvatarCookie)
  return response
}
