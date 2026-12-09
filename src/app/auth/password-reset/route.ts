import { NextRequest, NextResponse } from "next/server"
import { accountSecurityPath, loginEmail } from "@/lib/login"
import { redirectWithAuth } from "@/server/hosted/auth"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  const back = new URL("/forgot-password", origin)
  if (!hostedMode()) return NextResponse.redirect(back, 303)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/forgot-password?error=unavailable", origin), 303)
  const form = await request.formData().catch(() => null)
  const email = loginEmail(form?.get("email"))
  back.searchParams.set("sent", "1")
  const next = safeNextPath(form?.get("next"))
  if (next !== "/") back.searchParams.set("next", next)
  const { client, response } = redirectWithAuth(request, back, config)
  if (email) {
    const callback = new URL("/auth/callback", origin)
    callback.searchParams.set("next", accountSecurityPath + "?recovery=1")
    await client.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() })
  }
  return response
}
