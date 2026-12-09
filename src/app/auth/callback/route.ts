import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextRequest, NextResponse } from "next/server"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import { hostedLibrary } from "@/server/hosted/library"
import { readProfile } from "@/server/hosted/profile"
import { profileAvatarCookie } from "@/lib/profile"

export async function GET(request: NextRequest) {
  const origin = hostedOrigin(request)
  const fail = new URL("/sign-in?error=invalid", origin)
  if (!hostedMode()) return NextResponse.redirect(fail)
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/sign-in?error=configuration", origin))
  const code = request.nextUrl.searchParams.get("code")
  if (!code) return NextResponse.redirect(fail)
  const target = new URL(safeNextPath(request.nextUrl.searchParams.get("next")), origin)
  let response = NextResponse.redirect(target)
  const supabase = createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.redirect(target)
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  const { data, error } = await supabase.auth.exchangeCodeForSession(code)
  if (error || !data.user) return NextResponse.redirect(fail)
  const settings = await hostedLibrary({ client: supabase, userId: data.user.id, user: data.user }).getSettings().catch(() => undefined)
  const theme = settings?.theme === "light" || settings?.theme === "system" ? settings.theme : "dark"
  const preferencesCookie = { path: "/", sameSite: "lax" as const, secure: origin.startsWith("https:"), maxAge: 31_536_000 }
  response.cookies.set("theme", theme, preferencesCookie)
  const { avatarId } = readProfile(data.user.user_metadata)
  if (avatarId) response.cookies.set(profileAvatarCookie, avatarId, { ...preferencesCookie, httpOnly: true })
  else response.cookies.delete(profileAvatarCookie)
  return response
}
