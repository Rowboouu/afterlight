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

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

export async function sendInvitationEmail(email: string, temporaryPassword: string, signInUrl: URL): Promise<void> {
  const config = invitationWebhookConfig()
  if (!config) throw new Error("Invitation email is not configured.")

  const text = [
    "You have been invited to Afterlight.",
    "",
    `Sign-in email: ${email}`,
    `Temporary password: ${temporaryPassword}`,
    `Sign in here: ${signInUrl.toString()}`,
    "",
    "This temporary password expires in 24 hours. After signing in, choose a username, pick an avatar if you like, and set and confirm your new password.",
  ].join("\n")

  const html = `
    <div style="max-width:520px;margin:0 auto;padding:28px 20px;color:#211c24;font-family:Arial,sans-serif;line-height:1.55">
      <h1 style="margin:0 0 16px;font-size:28px">You’re invited to Afterlight</h1>
      <p>Use these details to sign in and set up your account.</p>
      <div style="margin:20px 0;padding:16px 20px;background:#f7f2ed;border:1px solid #ebe1d8;border-radius:10px;overflow-wrap:anywhere">
        <p style="margin:0 0 12px"><strong>Sign-in email</strong><br>${escapeHtml(email)}</p>
        <p style="margin:0"><strong>Temporary password</strong><br><code style="font-size:15px">${escapeHtml(temporaryPassword)}</code></p>
      </div>
      <p style="margin:24px 0"><a href="${escapeHtml(signInUrl.toString())}" style="display:inline-block;padding:12px 20px;background:#ffbd69;color:#211c24;border-radius:7px;font-weight:bold;text-decoration:none">Sign in to Afterlight</a></p>
      <p>Your temporary password <strong>expires in 24 hours</strong>. After signing in, choose a username, pick an avatar if you like, and set and confirm your new password.</p>
    </div>`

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
        text,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    })

    if (response.status !== 204) throw new Error("Invitation email could not be sent.")
  } catch {
    throw new Error("Invitation email could not be sent.")
  }
}
