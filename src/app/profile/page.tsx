import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { PasswordForm, UsernameForm } from '@/components/profile/AccountForms';
import Profile from '@/components/profile/Profile';
import { Button } from '@/components/ui/button';
import { minimumPasswordLength } from '@/lib/login';
import { getHostedSession } from '@/server/hosted/auth';
import { hostedMode } from '@/server/hosted/config';
import { readProfile } from '@/server/hosted/profile';
import '@/components/settings/settings.css';

export const metadata = { title: 'Your profile | Afterlight', description: 'Manage your Afterlight profile.' };

const errors: Record<string, string> = {
  username: 'Use 3–30 letters, numbers, or underscores for your username.',
  taken: 'That username is already taken.',
  mismatch: 'The passwords don’t match.',
  length: `Use at least ${minimumPasswordLength} characters and at most 72 bytes for your password.`,
  weak: 'Supabase rejected this password. Try a stronger one.',
  same: 'Choose a password different from your current one.',
  session: 'Use a fresh password reset link and try again.',
  unavailable: 'Your changes could not be saved. Try again.',
};

type SearchParams = { error?: string; saved?: string; recovery?: string; section?: string };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (!hostedMode()) notFound();
  const session = await getHostedSession();
  if (!session) redirect('/sign-in?next=%2Fprofile');
  const params = await searchParams;
  const { data, error } = await session.client.from('account_usernames').select('username').eq('user_id', session.userId).maybeSingle();
  const email = session.user.email ?? '';
  const recovery = params.recovery === '1';
  const message = params.error && Object.hasOwn(errors, params.error) ? errors[params.error] : null;
  const usernameError = params.error === 'username' || params.error === 'taken'
    || (params.error === 'unavailable' && params.section !== 'password' && !recovery);

  return (
    <main className="settings-page">
      <header className="settings-header">
        <h1>Your profile</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Profile sections">
          <a href="#profile-details">Profile details</a>
          <a href="#password">Password</a>
        </nav>
        <div className="settings-content">
          <section className="settings-card" id="profile-details" aria-labelledby="profile-details-heading">
            <div className="settings-card-heading">
              <h2 id="profile-details-heading">Profile details</h2>
              <p>Your username is the name on your profile. You can sign in with it or your email.</p>
            </div>
            <div className="mb-6 scroll-mt-[var(--settings-scroll-offset)]" id="username">
              {usernameError && message ? <p className="settings-help text-[var(--error)]" role="alert">{message}</p> : null}
              {params.saved === 'username' ? <p className="operation-result" role="status">Username saved.</p> : null}
              {error ? <p className="settings-help text-[var(--error)]" role="alert">Your username could not be loaded.</p> : null}
              <UsernameForm key={data?.username ?? ''} username={error ? null : data?.username ?? ''} email={email} />
            </div>
            <Profile profile={readProfile(session.user.user_metadata)} />
          </section>
          <section className="settings-card" id="password" aria-labelledby="password-heading">
            <div className="settings-card-heading">
              <h2 id="password-heading">{recovery ? 'Reset your password' : 'Password'}</h2>
              <p>Use at least {minimumPasswordLength} characters.</p>
            </div>
            {!usernameError && message ? (
              <p className="settings-help text-[var(--error)]" role="alert">
                {message}{params.error === 'session' ? <> <Link className="underline" href="/forgot-password">Request a reset link</Link></> : null}
              </p>
            ) : null}
            {params.saved === 'password' ? <p className="operation-result" role="status">Password saved.</p> : null}
            <PasswordForm email={email} recovery={recovery} />
          </section>
          <form className="form-actions" action="/auth/sign-out" method="post">
            <Button type="submit" variant="outline">Sign out</Button>
          </form>
        </div>
      </div>
    </main>
  );
}
