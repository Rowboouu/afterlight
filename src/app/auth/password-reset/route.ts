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
    back.searchParams.delete("sent")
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
    let verifierCookies: string[] = []
    const { client, response } = redirectWithAuth(request, back, config, {
      authFetch: (input, init) => {
        verifierCookies = response.headers.getSetCookie()
        return fetch(input, init)
      },
    })
    if (email) {
      const callback = new URL("/auth/callback", origin)
      callback.searchParams.set("next", accountSecurityPath + "?recovery=1")
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() })
      if (error) {
        const { code, status } = error
        if (code === "over_request_rate_limit") return fail("rate")
        if (status === 0 || status === 502 || status === 503) return fail("unavailable")

        // Supabase cleans up the new PKCE cookies on error. Keep the same cookie
        // writes as an accepted request so delivery errors stay private.
        response.headers.delete("Set-Cookie")
        for (const cookie of verifierCookies) response.headers.append("Set-Cookie", cookie)
        if (code !== "user_not_found" && code !== "over_email_send_rate_limit") {
          const safeCode = code && /^[a-z0-9_]{1,80}$/.test(code) ? code : "unknown"
          console.warn("Password recovery request returned an error", { status, code: safeCode })
        }
      }
    }
    return response
  } catch {
    return fail("unavailable")
  }
}
