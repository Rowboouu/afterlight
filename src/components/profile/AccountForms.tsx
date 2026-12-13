"use client"

import { useState } from "react"
import { loginUsername, newPasswordError, newPasswordMessages } from "@/lib/login"
import PasswordChecklist from "./PasswordChecklist"

export function UsernameForm({ username, email }: { username: string | null; email: string }) {
  const [draft, setDraft] = useState(username ?? "")
  const candidate = loginUsername(draft)
  return (
    <form action="/auth/account" method="post">
      <input type="hidden" name="intent" value="username" />
      <div className="settings-fields">
        {username !== null ? (
          <label className="field-wide">
            Username
            <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
              aria-describedby="username-hint" value={draft} onChange={event => setDraft(event.target.value)}
              pattern="[A-Za-z0-9_]{3,30}" minLength={3} maxLength={30} required />
            <small id="username-hint" className="settings-help">Use 3–30 letters, numbers, or underscores.</small>
          </label>
        ) : null}
        <label className="field-wide">
          Email
          <input type="email" value={email} readOnly />
        </label>
      </div>
      {candidate && candidate !== username ? (
        <div className="form-actions"><button className="button-primary" type="submit">Save username</button></div>
      ) : null}
    </form>
  )
}

export function PasswordForm({ email, recovery }: { email: string; recovery: boolean }) {
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [passwordError, setPasswordError] = useState("")
  return (
    <form action="/auth/account" method="post" onSubmit={event => {
      const submitted = new FormData(event.currentTarget)
      const submittedPassword = String(submitted.get("password") ?? "")
      const submittedConfirmation = String(submitted.get("confirmPassword") ?? "")
      const policyError = newPasswordError(submittedPassword)
      const message = policyError ? newPasswordMessages[policyError]
        : submittedPassword !== submittedConfirmation ? "The passwords don’t match." : ""
      if (message) {
        event.preventDefault()
        setPasswordError(message)
      }
    }} onInput={passwordError ? () => setPasswordError("") : undefined}>
      <input type="hidden" name="intent" value="password" />
      {recovery ? <input type="hidden" name="recovery" value="1" /> : null}
      <input type="text" autoComplete="username" value={email} hidden readOnly />
      <div className="settings-fields mb-2">
        <label>
          New password
          <input name="password" type="password" autoComplete="new-password" aria-describedby="new-password-checklist"
            value={password} onChange={event => setPassword(event.target.value)} required />
        </label>
        <label>
          Confirm new password
          <input name="confirmPassword" type="password" autoComplete="new-password" aria-describedby="new-password-checklist"
            value={confirmation} onChange={event => setConfirmation(event.target.value)} required />
        </label>
      </div>
      <PasswordChecklist id="new-password-checklist" password={password} confirmation={confirmation} />
      {passwordError ? <p className="settings-help text-[var(--error)]" role="alert">{passwordError}</p> : null}
      {password && confirmation ? (
        <div className="form-actions"><button className="button-primary" type="submit">Save password</button></div>
      ) : null}
    </form>
  )
}
