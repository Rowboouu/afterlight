import { NextRequest, NextResponse } from "next/server"
import { loginUsername, newPasswordError } from "@/lib/login"
import { getHostedSession } from "@/server/hosted/auth"
import { readAuthForm } from "@/server/hosted/auth-form"
import { hostedMode, hostedOrigin } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  if (!hostedMode()) return new NextResponse(null, { status: 404 })
  const origin = hostedOrigin(request)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse("Same-origin request required.", { status: 403 })
  const back = (field: "error" | "saved", value: string, section: "username" | "password" = "username", recovery = false) => {
    const url = new URL("/profile", origin)
    url.searchParams.set(field, value)
    if (field === "error" && value === "unavailable" && section === "password") url.searchParams.set("section", "password")
    if (recovery) url.searchParams.set("recovery", "1")
    url.hash = section
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "private, no-store" } })
  }
  const session = await getHostedSession()
  if (!session) {
    const target = new URL("/sign-in", origin)
    target.searchParams.set("next", "/profile")
    return NextResponse.redirect(target, 303)
  }
  const form = await readAuthForm(request)
  const intent = form?.get("intent")
  if (intent === "username") {
    const username = loginUsername(form?.get("username"))
    if (!username) return back("error", "username", "username")
    const { error } = await session.client.from("account_usernames").upsert({ user_id: session.userId, username }, { onConflict: "user_id" })
    if (error) return back("error", error.code === "23505" ? "taken" : "unavailable", "username")
    return back("saved", "username", "username")
  }
  if (intent === "password") {
    const recovery = form?.get("recovery") === "1"
    const password = form?.get("password")
    if (typeof password !== "string") return back("error", "length", "password", recovery)
    const passwordError = newPasswordError(password)
    if (passwordError) return back("error", passwordError, "password", recovery)
    if (password !== form?.get("confirmPassword")) return back("error", "mismatch", "password", recovery)
    const { error } = await session.client.auth.updateUser({ password })
    if (!error) return back("saved", "password", "password")
    switch (error.code) {
      case "weak_password": return back("error", "weak", "password", recovery)
      case "same_password": return back("error", "same", "password", recovery)
      case "reauthentication_needed":
      case "session_not_found": return back("error", "session", "password", recovery)
      default: return back("error", "unavailable", "password", recovery)
    }
  }
  return back("error", "unavailable")
}
