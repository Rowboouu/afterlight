import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextRequest, NextResponse } from "next/server"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  if (!hostedMode()) return NextResponse.redirect(new URL("/sign-in", origin), 303)
  if (!sameOriginWrite(request)) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/sign-in?error=configuration", origin), 303)
  const form = await request.formData()
  const email = String(form.get("email") ?? "").trim().toLowerCase()
  const next = safeNextPath(form.get("next"))
  const back = new URL("/sign-in", origin)
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    back.searchParams.set("error", "unavailable")
    return NextResponse.redirect(back, 303)
  }
  const sent = new URL("/sign-in?sent=1", origin)
  let response = NextResponse.redirect(sent, 303)
  const supabase = createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.redirect(sent, 303)
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  const callback = new URL("/auth/callback", origin)
  callback.searchParams.set("next", next)
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: callback.toString() },
  })
  if (error) response = NextResponse.redirect(sent, 303)
  return response
}
