import { NextRequest, NextResponse } from "next/server"
import { accountSecurityPath, loginEmail } from "@/lib/login"
import { redirectWithAuth } from "@/server/hosted/auth"
import { readAuthForm } from "@/server/hosted/auth-form"
import { takeAuthRequestSlot } from "@/server/hosted/auth-rate-limit"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  const back = new URL("/forgot-password", origin)
  const fail = (error: string) => {
    back.searchParams.set("error", error)
    return NextResponse.redirect(back, { status: 303, headers: { "Cache-Control": "private, no-store" } })
  }
  if (!hostedMode()) return NextResponse.redirect(back, 303)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return fail("configuration")
  const form = await readAuthForm(request)
  const email = loginEmail(form?.get("email"))
  const next = safeNextPath(form?.get("next"))
  if (next !== "/") back.searchParams.set("next", next)
  try {
    if (email && !await takeAuthRequestSlot(request, "password-reset")) return fail("rate")
    back.searchParams.set("sent", "1")
    const { client, response } = redirectWithAuth(request, back, config)
    if (email) {
      const callback = new URL("/auth/callback", origin)
      callback.searchParams.set("next", accountSecurityPath + "?recovery=1")
      await client.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() })
    }
    return response
  } catch {
    back.searchParams.delete("sent")
    return fail("unavailable")
  }
}
