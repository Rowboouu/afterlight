import Link from "next/link"
import { hostedMode, safeNextPath, supabaseConfig } from "@/server/hosted/config"
import "./sign-in.css"

type Props = { searchParams: Promise<{ error?: string; next?: string; notice?: string }> }

export default async function SignInPage({ searchParams }: Props) {
  const params = await searchParams
  const configured = Boolean(supabaseConfig())
  const next = safeNextPath(params.next)
  const message = params.error === "invitation"
    ? "Your setup session expired. Sign in with your temporary password again or ask for a new invitation."
    : params.error === "configuration"
    ? "Hosted sign-in is not configured yet. Add the Supabase URL and publishable key to the deployment environment."
    : params.error === "credentials"
      ? "That username or email and password combination was not recognized."
      : params.error === "invalid"
        ? "Your sign-in could not be completed. Please try again."
        : params.error === "rate"
          ? "Too many sign-in attempts. Wait a moment and try again."
          : params.error === "unavailable"
            ? "Sign-in is temporarily unavailable. Please try again."
            : null

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="sign-in-title">
        <Link className="brand" href="/" aria-label="Afterlight home"><span className="brand-mark" aria-hidden="true"><span /></span>Afterlight</Link>
        <p className="auth-eyebrow">Your quiet corner for anime</p>
        <h1 id="sign-in-title">Welcome back</h1>
        <p className="auth-copy">Sign in with your Afterlight username or email address.</p>
        {params.notice === "onboarded" ? <p className="auth-notice" role="status">Your account is ready. Sign in with your new password.</p> : null}
        {message ? <p className="auth-error" role="alert">{message}</p> : null}
        {!hostedMode() ? <p className="auth-notice">Hosted sign-in is available when this app runs in hosted mode.</p> : null}
        {configured ? (
          <form className="auth-form" action="/auth/sign-in" method="post">
            <input type="hidden" name="next" value={next} />
            <label htmlFor="identifier">Username or email</label>
            <input id="identifier" name="identifier" type="text" autoComplete="username" required maxLength={254} placeholder="Username or email" />
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={256} />
            <button type="submit">Sign in</button>
          </form>
        ) : null}
        <p className="auth-links"><Link href={`/forgot-password${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Forgot password?</Link></p>
        <p className="auth-footnote">Have an invitation? Sign in with the email and temporary password from your invitation.</p>
      </section>
    </main>
  )
}
