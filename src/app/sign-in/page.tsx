import Link from "next/link"
import { hostedMode, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import "./sign-in.css"

type Props = { searchParams: Promise<{ error?: string; next?: string; sent?: string }> }

export default async function SignInPage({ searchParams }: Props) {
  const params = await searchParams
  const configured = Boolean(supabaseConfig())
  const next = safeNextPath(params.next)
  const message = params.error === "configuration"
    ? "Hosted sign-in is not configured yet. Add the Supabase URL and publishable key to the deployment environment."
    : params.error === "invalid"
      ? "That sign-in link is invalid or has expired. Request a fresh one."
      : params.error === "unavailable"
        ? "Sign-in could not be completed. Please try again."
        : null
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="sign-in-title">
        <Link className="brand" href="/" aria-label="Afterlight home"><span className="brand-mark" aria-hidden="true"><span /></span>Afterlight</Link>
        <p className="auth-eyebrow">Your quiet corner for anime</p>
        <h1 id="sign-in-title">Welcome back</h1>
        <p className="auth-copy">Enter the email address invited to Afterlight. We’ll send you a secure sign-in link.</p>
        {params.sent === "1" ? <p className="auth-notice" role="status">If that address is provisioned, a sign-in link is on its way.</p> : null}
        {message ? <p className="auth-error" role="alert">{message}</p> : null}
        {!hostedMode() ? <p className="auth-notice">Hosted sign-in is available when this app runs in hosted mode.</p> : null}
        {configured ? (
          <form className="auth-form" action="/auth/sign-in" method="post">
            <input type="hidden" name="next" value={next} />
            <label htmlFor="email">Email address</label>
            <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" />
            <button type="submit">Email me a sign-in link</button>
          </form>
        ) : null}
        <p className="auth-footnote">Access is invite only. Ask your Afterlight administrator to provision your email address.</p>
      </section>
    </main>
  )
}
