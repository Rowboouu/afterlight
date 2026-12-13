import { randomBytes } from "node:crypto"
import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { browserNonceHeader, browserPolicy } from "@/server/browser-policy"
import { hostedMode, hostedOrigin, safeNextPath, sessionCookieOptions, supabaseConfig } from "@/server/hosted/config"

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (pathname === "/api/cron/anikoto-summary" || pathname === "/api/admin/episode-preview-backfill") return NextResponse.next()
  const isApi = pathname.startsWith("/api/")
  const policy = !isApi && !pathname.startsWith("/auth/") ? randomBytes(16).toString("base64") : undefined
  const forward = () => {
    if (!policy) return NextResponse.next({ request })
    const headers = new Headers(request.headers)
    headers.set(browserNonceHeader, policy)
    headers.set("Content-Security-Policy", browserPolicy(policy))
    const response = NextResponse.next({ request: { headers } })
    response.headers.set("Content-Security-Policy-Report-Only", browserPolicy(policy))
    return response
  }
  if (!hostedMode()) return forward()
  const origin = hostedOrigin(request)
  const isAuthPath = pathname === "/sign-in" || pathname === "/forgot-password" || pathname === "/onboarding" || pathname.startsWith("/auth/")
  const config = supabaseConfig()
  if (!config) {
    if (isApi) return NextResponse.json({ error: "Hosted authentication is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } })
    if (isAuthPath) return forward()
    const target = new URL("/sign-in?error=configuration", origin)
    return NextResponse.redirect(target)
  }

  // These handlers verify identity and apply their own private response policy.
  if (pathname.startsWith("/api/store/") || pathname === "/api/availability" || pathname === "/api/profile") return forward()

  let response = forward()
  const supabase = createServerClient(config.url, config.key, {
    cookieOptions: sessionCookieOptions(origin.startsWith("https:")),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = forward()
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  // A signed token can outlive its session. Check the live session before
  // redirecting away from sign-in.
  const { data, error } = pathname === "/sign-in"
    ? await supabase.auth.getUser()
    : await supabase.auth.getClaims()
  const hasUser = data && ("user" in data ? data.user?.id : data.claims.sub)
  if (!hasUser || error) {
    if (isApi) return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } })
    if (!isAuthPath) {
      const target = new URL("/sign-in", origin)
      target.searchParams.set("next", `${pathname}${request.nextUrl.search}`)
      const redirect = NextResponse.redirect(target)
      response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie))
      return redirect
    }
  } else if (pathname === "/sign-in") {
    const redirect = NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), origin))
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie))
    return redirect
  }
  response.headers.set("Cache-Control", "private, no-store")
  return response
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|\\.well-known/workflow/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)"],
}
