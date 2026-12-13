import "server-only"

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"
import type { NextResponse } from "next/server"
import { hostedAdmin, hostedAdminKey } from "./admin"
import { getHostedSession } from "./auth"
import { hostedMode, sessionCookieOptions } from "./config"
import { sendInvitationEmail } from "./invitation-mail"

const onboardingCookie = "afterlight-onboarding"
const onboardingDuration = 15 * 60
const invitationPassword = /^AL1-[A-Za-z0-9_-]{32}$/
const invitationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const activeInvitationFields = "id,email,secret_hash"

function digest(purpose: string, value: string): string {
  const key = hostedAdminKey()
  if (!key) throw new Error("Hosted invitations require a Supabase server key.")
  return createHmac("sha256", key).update(`afterlight:${purpose}:${value}`).digest("hex")
}

function activeInvitations() {
  return hostedAdmin().from("account_invitations").select(activeInvitationFields)
    .is("used_at", null).gt("expires_at", new Date().toISOString())
}

export async function getHostedInvitationAdmin() {
  if (!hostedMode()) return null
  const session = await getHostedSession()
  return session?.user.app_metadata?.afterlight_role === "admin" ? session : null
}

export async function inviteHostedUser(email: string, adminId: string, signInUrl: URL) {
  const temporaryPassword = `AL1-${randomBytes(24).toString("base64url")}`
  const { data, error } = await hostedAdmin().rpc("issue_account_invitation", {
    p_email: email,
    p_secret_hash: digest("invitation", temporaryPassword),
    p_created_by: adminId,
  })
  if (error) throw new Error("Could not issue invitation.")
  if (data === null) return "exists"
  if (typeof data !== "string" || !invitationId.test(data)) throw new Error("Invalid invitation response.")
  await sendInvitationEmail(email, temporaryPassword, signInUrl)
  return "sent"
}

export async function findHostedInvitation(email: string, password: string) {
  if (!invitationPassword.test(password)) return null
  const { data, error } = await activeInvitations().eq("email", email)
    .eq("secret_hash", digest("invitation", password)).maybeSingle()
  if (error) throw new Error("Could not check invitation.")
  return data
}

export function setHostedOnboarding(response: NextResponse, id: string, secure: boolean) {
  const expires = Math.floor(Date.now() / 1000) + onboardingDuration
  const payload = `${id}.${expires}`
  response.cookies.set(onboardingCookie, `${payload}.${digest("onboarding", payload)}`, {
    ...sessionCookieOptions(secure), maxAge: onboardingDuration,
  })
}

export function clearHostedOnboarding(response: NextResponse, secure: boolean) {
  response.cookies.set(onboardingCookie, "", { ...sessionCookieOptions(secure), maxAge: 0 })
}

export async function getHostedOnboarding() {
  if (!hostedMode()) return null
  const jar = await cookies()
  const value = jar.get(onboardingCookie)?.value
  if (!value || !hostedAdminKey()) return null
  const [id, expires, signature, extra] = value.split(".")
  if (extra !== undefined || !invitationId.test(id) || !/^\d{10}$/.test(expires)
    || !/^[a-f0-9]{64}$/.test(signature) || Number(expires) <= Date.now() / 1000) return null
  const expected = digest("onboarding", `${id}.${expires}`)
  if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) return null

  const { data, error } = await activeInvitations().eq("id", id).maybeSingle()
  if (error) throw new Error("Could not load invitation.")
  return data as { id: string; email: string; secret_hash: string } | null
}

export function isSameInvitationPassword(invitation: { secret_hash: string }, password: string) {
  return digest("invitation", password) === invitation.secret_hash
}
