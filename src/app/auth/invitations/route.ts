import { NextRequest, NextResponse } from "next/server"
import { loginEmail } from "@/lib/login"
import { readAuthForm } from "@/server/hosted/auth-form"
import { hostedMode, hostedOrigin } from "@/server/hosted/config"
import { invitationMailConfigured } from "@/server/hosted/invitation-mail"
import { getHostedInvitationAdmin, inviteHostedUser } from "@/server/hosted/invitations"
import { sameOriginWrite } from "@/server/local-request"

export async function POST(request: NextRequest) {
  if (!hostedMode()) return new NextResponse(null, { status: 404 })
  const origin = hostedOrigin(request)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse(null, { status: 403 })
  const admin = await getHostedInvitationAdmin()
  if (!admin) return new NextResponse(null, { status: 403 })

  const back = (status: string) => {
    const target = new URL("/settings", origin)
    target.searchParams.set("invitationStatus", status)
    target.hash = "invitations"
    return NextResponse.redirect(target, { status: 303, headers: { "Cache-Control": "private, no-store" } })
  }
  const email = loginEmail((await readAuthForm(request))?.get("email"))
  if (!email) return back("invalid")
  if (!invitationMailConfigured()) return back("unavailable")

  try {
    return back(await inviteHostedUser(email, admin.userId, new URL("/sign-in", origin)))
  } catch {
    console.error("Hosted invitation could not be sent.")
    return back("unavailable")
  }
}
