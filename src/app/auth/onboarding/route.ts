import { NextRequest, NextResponse } from "next/server"
import { loginUsername, newPasswordError } from "@/lib/login"
import { isAvatarId } from "@/lib/profile"
import { hostedAdmin } from "@/server/hosted/admin"
import { redirectWithAuth, setProfileAvatarCookie } from "@/server/hosted/auth"
import { readAuthForm } from "@/server/hosted/auth-form"
import { hostedMode, hostedOrigin, supabaseConfig } from "@/server/hosted/config"
import { clearHostedOnboarding, getHostedOnboarding, isSameInvitationPassword } from "@/server/hosted/invitations"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  if (!hostedMode()) return new NextResponse(null, { status: 404 })
  const origin = hostedOrigin(request)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse(null, { status: 403 })
  const secure = origin.startsWith("https:")
  const redirect = (path: string) => NextResponse.redirect(new URL(path, origin), {
    status: 303, headers: { "Cache-Control": "private, no-store" },
  })

  try {
    const invitation = await getHostedOnboarding()
    if (!invitation) {
      const response = redirect("/sign-in?error=invitation")
      clearHostedOnboarding(response, secure)
      return response
    }
    const config = supabaseConfig()
    if (!config) return redirect("/onboarding?error=unavailable")

    const form = await readAuthForm(request)
    if (!form) return redirect("/onboarding?error=invalid")
    const username = loginUsername(form.get("username"))
    const avatarId = form.get("avatarId") || null
    const password = form.get("password")
    if (!username) return redirect("/onboarding?error=username")
    if (avatarId !== null && !isAvatarId(avatarId)) return redirect("/onboarding?error=avatar")
    if (typeof password !== "string") {
      return redirect("/onboarding?error=length")
    }
    if (isSameInvitationPassword(invitation, password)) return redirect("/onboarding?error=same")
    const passwordError = newPasswordError(password)
    if (passwordError) return redirect(`/onboarding?error=${passwordError}`)
    if (password !== form.get("confirmPassword")) return redirect("/onboarding?error=mismatch")

    const admin = hostedAdmin()
    const { error } = await admin.auth.admin.createUser({
      email: invitation.email, email_confirm: true, password,
      user_metadata: { afterlight_profile: { avatarId } },
      app_metadata: { afterlight_invitation_id: invitation.id, afterlight_invitation_username: username },
    })
    if (error) {
      if (error.code === "weak_password") return redirect("/onboarding?error=weak")
      const { data } = await admin.rpc("resolve_login_email", { p_username: username })
      if (typeof data === "string") return redirect("/onboarding?error=taken")
      return redirect("/onboarding?error=unavailable")
    }

    // The account and username already exist. A sign-in outage can be retried
    // using the permanent credentials from the normal sign-in page.
    const fallback = redirect("/sign-in?notice=onboarded")
    clearHostedOnboarding(fallback, secure)
    try {
      const { client, response } = redirectWithAuth(request, new URL("/", origin), config)
      const { data, error: loginError } = await client.auth.signInWithPassword({ email: invitation.email, password })
      if (loginError || !data.user) return fallback
      clearHostedOnboarding(response, secure)
      setProfileAvatarCookie(response, data.user, origin)
      return response
    } catch {
      return fallback
    }
  } catch {
    return redirect("/onboarding?error=unavailable")
  }
}
