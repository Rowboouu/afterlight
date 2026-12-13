import { NextRequest, NextResponse } from "next/server"
import { loginEmail, loginUsername } from "@/lib/login"
import { hostedAdmin } from "@/server/hosted/admin"
import { redirectWithAuth, setProfileAvatarCookie } from "@/server/hosted/auth"
import { readAuthForm } from "@/server/hosted/auth-form"
import { clearHostedOnboarding, findHostedInvitation, setHostedOnboarding } from "@/server/hosted/invitations"
import { takeAuthRequestSlot } from "@/server/hosted/auth-rate-limit"
import { hostedMode, hostedOrigin, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  const back = new URL("/sign-in", origin)
  const fail = (error: string) => {
    back.searchParams.set("error", error)
    return NextResponse.redirect(back, { status: 303, headers: { "Cache-Control": "private, no-store" } })
  }
  if (!hostedMode()) return NextResponse.redirect(back, 303)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return fail("configuration")
  const form = await readAuthForm(request)
  const next = safeNextPath(form?.get("next"))
  const identifier = form?.get("identifier")
  const password = form?.get("password")
  if (next !== "/") back.searchParams.set("next", next)
  if (typeof password !== "string" || !password || password.length > 1024) return fail("credentials")
  try {
    if (!await takeAuthRequestSlot(request, "sign-in")) return fail("rate")
    let email = loginEmail(identifier)
    if (email) {
      const invitation = await findHostedInvitation(email, password)
      if (invitation) {
        const target = NextResponse.redirect(new URL("/onboarding", origin), {
          status: 303, headers: { "Cache-Control": "private, no-store" },
        })
        setHostedOnboarding(target, invitation.id, origin.startsWith("https:"))
        return target
      }
    }
    if (!email) {
      const username = loginUsername(identifier)
      if (!username) return fail("credentials")
      const { data, error } = await hostedAdmin().rpc("resolve_login_email", { p_username: username })
      if (error) return fail("unavailable")
      email = loginEmail(data)
      if (!email) return fail("credentials")
    }
    const { client, response } = redirectWithAuth(request, new URL(next, origin), config)
    const { data, error } = await client.auth.signInWithPassword({ email, password })
    if (error?.status === 429) return fail("rate")
    if (error && error.status && error.status >= 500) return fail("unavailable")
    if (error || !data.user) return fail("credentials")
    if (request.cookies.has("afterlight-onboarding")) clearHostedOnboarding(response, origin.startsWith("https:"))
    setProfileAvatarCookie(response, data.user, origin)
    return response
  } catch {
    return fail("unavailable")
  }
}
