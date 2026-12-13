import Link from "next/link"
import { hostedMode, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import "../sign-in/sign-in.css"

type Props = { searchParams: Promise<{ error?: string; next?: string; sent?: string }> }

export default async function ForgotPasswordPage({ searchParams }: Props) {
  const params = await searchParams
  const configured = Boolean(supabaseConfig())
  const next = safeNextPath(params.next)
  const message = params.error === "configuration"
    ? "Hosted password recovery is not configured yet. Add the Supabase URL and publishable key to the deployment environment."
    : params.error === "unavailable"
      ? "Password recovery is temporarily unavailable. Please try again."
      : params.error === "invalid"
        ? "That password reset link is invalid or expired. Request a new link and open it in this browser."
        : params.error === "rate"
          ? "Too many password reset requests. Wait a few minutes and try again."
          : null

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="forgot-password-title">
        <Link className="brand" href="/" aria-label="Afterlight home"><span className="brand-mark" aria-hidden="true"><span /></span>Afterlight</Link>
        <p className="auth-eyebrow">Account recovery</p>
        <h1 id="forgot-password-title">Reset your password</h1>
        <p className="auth-copy">Enter the email address on your account to request a recovery link.</p>
        {params.sent === "1" ? <p className="auth-notice" role="status">Request received. If you don&apos;t see a recovery email, check your spam folder or try again in a few minutes.</p> : null}
        {message ? <p className="auth-error" role="alert">{message}</p> : null}
        {!hostedMode() ? <p className="auth-notice">Hosted password recovery is available when this app runs in hosted mode.</p> : null}
        {configured ? (
          <form className="auth-form" action="/auth/password-reset" method="post">
            <input type="hidden" name="next" value={next} />
            <label htmlFor="email">Email address</label>
            <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" />
            <button type="submit">Send reset link</button>
          </form>
        ) : null}
        <p className="auth-links"><Link href={`/sign-in${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Back to sign in</Link></p>
      </section>
    </main>
  )
}
