import "server-only"

function invitationWebhookConfig(): { url: URL; secret: string } | null {
  const configuredUrl = process.env.AFTERLIGHT_INVITE_WEBHOOK_URL?.trim()
  const secret = process.env.AFTERLIGHT_INVITE_WEBHOOK_SECRET?.trim()
  if (!configuredUrl || !secret || configuredUrl.includes("#")) return null

  try {
    const url = new URL(configuredUrl)
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null
    return { url, secret }
  } catch {
    return null
  }
}

export function invitationMailConfigured(): boolean {
  return invitationWebhookConfig() !== null
}

export async function sendInvitationEmail(email: string, temporaryPassword: string, signInUrl: URL): Promise<void> {
  const config = invitationWebhookConfig()
  if (!config) throw new Error("Invitation email is not configured.")

  const body = [
    "You have been invited to Afterlight.",
    "",
    `Sign-in email: ${email}`,
    `Temporary password: ${temporaryPassword}`,
    `Sign in here: ${signInUrl.toString()}`,
    "",
    "This temporary password expires in 24 hours. After signing in, choose a username, pick an avatar if you like, and set and confirm your new password.",
  ].join("\n")

  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: email,
        subject: "Your Afterlight invitation",
        text: body,
      }),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    })

    if (response.status !== 204) throw new Error("Invitation email could not be sent.")
  } catch {
    throw new Error("Invitation email could not be sent.")
  }
}
