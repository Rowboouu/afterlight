import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { hostedMode, hostedOrigin, safeNextPath, sessionCookieOptions, supabaseConfig } from "@/server/hosted/config"

export async function proxy(request: NextRequest) {
  if (!hostedMode()) return NextResponse.next()

  const { pathname } = request.nextUrl
  if (pathname === "/api/cron/anikoto-summary" || pathname === "/api/admin/episode-preview-backfill") return NextResponse.next()
  const origin = hostedOrigin(request)
  const isApi = pathname.startsWith("/api/")
  const isAuthPath = pathname === "/sign-in" || pathname === "/forgot-password" || pathname.startsWith("/auth/")
  const config = supabaseConfig()
  if (!config) {
    if (isApi) return NextResponse.json({ error: "Hosted authentication is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } })
    if (isAuthPath) return NextResponse.next()
    const target = new URL("/sign-in?error=configuration", origin)
    return NextResponse.redirect(target)
  }

  let response = NextResponse.next({ request })
  const supabase = createServerClient(config.url, config.key, {
    cookieOptions: sessionCookieOptions(origin.startsWith("https:")),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values: { name: string; value: string; options: CookieOptions }[]) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  const { data: { user }, error } = await supabase.auth.getUser()
  if (!user || error) {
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
