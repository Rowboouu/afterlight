export function hostedMode(): boolean {
  return process.env.VERCEL === "1" || process.env.AFTERLIGHT_MODE === "hosted"
}

export function supabaseConfig() {
  // Read the server environment at runtime so a build can run against a different Supabase project.
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, NEXT_PUBLIC_SUPABASE_ANON_KEY } = process.env
  const url = NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  return url && key ? { url, key } : null
}

export function sessionCookieOptions(secure = process.env.VERCEL === "1") {
  return { path: "/", sameSite: "lax" as const, httpOnly: true, secure }
}

export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || /^\/[/\\]/.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return "/"
  const target = new URL(value, "https://afterlight.invalid")
  if (target.pathname.startsWith("//") || target.pathname === "/sign-in" || target.pathname === "/forgot-password" || target.pathname === "/onboarding" || target.pathname.startsWith("/auth/") || target.pathname.startsWith("/api/")) return "/"
  return target.pathname + target.search
}

export function hostedOrigin(request: Request): string {
  const url = new URL(request.url)
  const host = request.headers.get("host")
  if (host && /^(?:[a-z0-9.-]+|\[[\da-f:]+\])(?::\d{1,5})?$/i.test(host)) url.host = host
  if (process.env.VERCEL === "1") url.protocol = "https:"
  return url.origin
}
