const messages: Record<string, string> = {
  sent: 'Invitation sent.',
  exists: 'An account already exists for that email.',
  invalid: 'Enter a valid email address and try again.',
  unavailable: 'Invitations are temporarily unavailable. Try again later.',
};

export default function InvitationsSection({ status, configured }: { status?: string; configured: boolean }) {
  const message = status && Object.hasOwn(messages, status) ? messages[status] : null;

  return <section className="settings-card" id="invitations" aria-labelledby="invite-heading">
    <div className="settings-card-heading"><h2 id="invite-heading">Invitations</h2></div>
    {message ? <p className={status === 'sent' ? 'operation-result' : 'settings-help text-[var(--error)]'} role={status === 'sent' ? 'status' : 'alert'}>{message}</p> : null}
    {!configured ? <p className="settings-help" role="status">Invitation email is not configured yet.</p> : <form className="index-form invitation-form" action="/auth/invitations" method="post">
      <label htmlFor="invitation-email">Email address</label>
      <input id="invitation-email" type="email" name="email" autoComplete="email" maxLength={254} required />
      <button className="button-primary" type="submit">Send invitation</button>
    </form>}
  </section>;
}
