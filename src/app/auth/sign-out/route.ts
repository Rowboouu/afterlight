import { NextRequest, NextResponse } from "next/server"
import { redirectWithAuth } from "@/server/hosted/auth"
import { hostedMode, hostedOrigin, supabaseConfig } from "@/server/hosted/config"
import { sameOriginWrite } from "@/server/local-request"
import { profileAvatarCookie } from "@/lib/profile"

export async function POST(request: NextRequest) {
  const origin = hostedOrigin(request)
  const target = new URL("/sign-in", origin)
  if (!hostedMode()) return NextResponse.redirect(new URL("/", origin), 303)
  if (!sameOriginWrite(request) || request.headers.get("origin") !== origin) return new NextResponse("Same-origin request required.", { status: 403 })
  const config = supabaseConfig()
  if (!config) return NextResponse.redirect(new URL("/sign-in?error=configuration", origin), 303)
  const { client, response } = redirectWithAuth(request, target, config)
  await client.auth.signOut({ scope: "local" })
  response.cookies.delete("theme")
  response.cookies.delete(profileAvatarCookie)
  return response
}
