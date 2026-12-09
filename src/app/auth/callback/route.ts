import { NextRequest, NextResponse } from "next/server"
import { accountSecurityPath } from "@/lib/login"
import { redirectWithAuth, setAccountPreferenceCookies } from "@/server/hosted/auth"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"

export async function GET(request: NextRequest) {
  const origin = hostedOrigin(request)
  const requestedTarget = new URL(safeNextPath(request.nextUrl.searchParams.get("next")), origin)
  const recovery = requestedTarget.pathname === accountSecurityPath && requestedTarget.searchParams.get("recovery") === "1"
  const target = recovery ? new URL("/profile?recovery=1#password", origin) : requestedTarget
  const fail = new URL(recovery ? "/forgot-password?error=invalid" : "/sign-in?error=invalid", origin)
  if (!hostedMode()) return NextResponse.redirect(fail)
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/sign-in?error=configuration", origin))
  const code = request.nextUrl.searchParams.get("code")
  if (!code) return NextResponse.redirect(fail)
  const { client, response } = redirectWithAuth(request, target, config, 307)
  const { data, error } = await client.auth.exchangeCodeForSession(code)
  if (error || !data.user) return NextResponse.redirect(fail)
  await setAccountPreferenceCookies(response, client, data.user, origin)
  return response
}
